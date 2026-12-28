import { COLS, ROWS, TILE } from "./model.js";
import type { Bullet, State, Tank } from "./model.js";
import { DELTA, TANK_RADIUS, cellAt, touchesTank, tryRespawn } from "./arena.js";
import { BASE_PROJECTILE_SPEED, canFireClassic, projectileSpeed, usesClassicProjectiles } from "./classic.js";
import { isVersus, teamFor } from "./modes.js";
import { loseProgress } from "./pickups.js";
import { queueRespawn } from "./versus.js";

function enemyOwner(owner: string): boolean {
  return owner.startsWith("e");
}

export function fire(state: State, tank: Tank, cooldown: number): boolean {
  if (tank.lives === 0 || tank.cooldown > 0) return false;
  const classicShot = usesClassicProjectiles(state, tank.id);
  if (classicShot && !canFireClassic(state, tank)) return false;
  const [dx, dy] = DELTA[tank.dir];
  const offset = TANK_RADIUS;
  const bullet: Bullet = { owner: tank.id, dir: tank.dir, x: tank.x + dx * offset, y: tank.y + dy * offset };
  if (classicShot) bullet.level = tank.level ?? 1;
  state.bullets.push(bullet);
  tank.cooldown = cooldown;
  if (tank.shieldTicks !== undefined) tank.shieldTicks = 0;
  return true;
}

function explode(state: State, x: number, y: number, ttl: number): void {
  state.effects.push({ x, y, ttl });
}

function destroyTile(state: State, bullet: Bullet): void {
  const column = Math.floor(bullet.x / TILE);
  const row = Math.floor(bullet.y / TILE);
  const line = state.tiles[row];
  state.tiles[row] = line.slice(0, column) + "." + line.slice(column + 1);
}

function hitTerrain(state: State, bullet: Bullet): boolean {
  const tile = cellAt(state.tiles, bullet.x, bullet.y);
  if (tile === "#") {
    destroyTile(state, bullet);
    explode(state, bullet.x, bullet.y, 9);
    return true;
  }
  if (tile === "B" || tile === "C") {
    hitBase(state, bullet, tile);
    return true;
  }
  if (tile === "X") {
    if (bullet.x >= 0 && bullet.y >= 0 && bullet.x < COLS * TILE
      && bullet.y < ROWS * TILE) explode(state, bullet.x, bullet.y, 5);
    return true;
  }
  return false;
}

function hitBase(state: State, bullet: Bullet, tile: "B" | "C"): void {
  const team = teamFor(state.mode, bullet.owner);
  const damageAmber = tile === "B" && state.baseAlive && (team === "cyan" || enemyOwner(bullet.owner));
  const damageCyan = tile === "C" && state.enemyBaseAlive === true && team === "amber";
  if (damageAmber) state.baseAlive = false;
  if (damageCyan) state.enemyBaseAlive = false;
  explode(state, bullet.x, bullet.y, damageAmber || damageCyan ? 16 : 5);
}

function absorbPlayerHit(state: State, tank: Tank, bullet: Bullet): boolean {
  const shielded = (tank.shieldTicks ?? 0) > 0 || (tank.starShieldTicks ?? 0) > 0;
  if (!shielded) {
    if (!tank.armor) return false;
    tank.armor = false;
  }
  explode(state, bullet.x, bullet.y, 5);
  return true;
}

function hitOpponent(state: State, bullet: Bullet): boolean {
  const ownerTeam = teamFor(state.mode, bullet.owner);
  if (ownerTeam === null) return false;
  const target = state.players.find(tank => teamFor(state.mode, tank.id) !== ownerTeam
    && touchesTank(bullet.x, bullet.y, tank, TANK_RADIUS + 1));
  if (!target) return false;
  if (absorbPlayerHit(state, target, bullet)) return true;
  explode(state, target.x, target.y, 13);
  loseProgress(target);
  queueRespawn(target);
  return true;
}

function hitTank(state: State, bullet: Bullet): boolean {
  if (isVersus(state.mode)) return hitOpponent(state, bullet);
  const hostile = enemyOwner(bullet.owner);
  const targets = hostile ? state.players : state.enemies;
  const target = targets.find(tank => touchesTank(bullet.x, bullet.y, tank, TANK_RADIUS + 1));
  if (target === undefined) return false;
  if (hostile && absorbPlayerHit(state, target, bullet)) return true;
  explode(state, target.x, target.y, 13);
  target.lives--;
  if (hostile) {
    loseProgress(target);
    if (target.lives > 0) tryRespawn(state, target);
  } else if (target.lives === 0) state.score += 100;
  return true;
}

function advanceBullet(state: State, bullet: Bullet): boolean {
  const [dx, dy] = DELTA[bullet.dir];
  const speed = bullet.level !== undefined && usesClassicProjectiles(state, bullet.owner)
    ? projectileSpeed(bullet) : BASE_PROJECTILE_SPEED;
  for (let step = 0; step < speed; step++) {
    bullet.x += dx;
    bullet.y += dy;
    if (hitTerrain(state, bullet) || hitTank(state, bullet)) return false;
  }
  return true;
}

export function advanceCombat(state: State): void {
  state.bullets = state.bullets.filter(bullet => advanceBullet(state, bullet));
  state.enemies = state.enemies.filter(tank => tank.lives > 0);
}
