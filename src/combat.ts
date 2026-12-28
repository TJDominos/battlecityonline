import { COLS, ROWS, TILE } from "./model.js";
import type { Bullet, State, Tank } from "./model.js";
import { DELTA, TANK_RADIUS, cellAt, touchesTank, tryRespawn } from "./arena.js";

const PROJECTILE_SPEED = 8;

function enemyOwner(owner: string): boolean {
  return owner.startsWith("e");
}

export function fire(state: State, tank: Tank, cooldown: number): boolean {
  if (tank.lives === 0 || tank.cooldown > 0) return false;
  const [dx, dy] = DELTA[tank.dir];
  const offset = TANK_RADIUS;
  state.bullets.push({ owner: tank.id, dir: tank.dir, x: tank.x + dx * offset, y: tank.y + dy * offset });
  tank.cooldown = cooldown;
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
  if (tile === "#" || (tile === "B" && enemyOwner(bullet.owner))) {
    if (tile === "B") state.baseAlive = false;
    else destroyTile(state, bullet);
    explode(state, bullet.x, bullet.y, tile === "B" ? 16 : 9);
    return true;
  }
  if (tile === "X" || tile === "B") {
    if (bullet.x >= 0 && bullet.y >= 0 && bullet.x < COLS * TILE
      && bullet.y < ROWS * TILE) explode(state, bullet.x, bullet.y, 5);
    return true;
  }
  return false;
}

function hitTank(state: State, bullet: Bullet): boolean {
  const hostile = enemyOwner(bullet.owner);
  const targets = hostile ? state.players : state.enemies;
  const target = targets.find(tank => touchesTank(bullet.x, bullet.y, tank, TANK_RADIUS + 1));
  if (target === undefined) return false;
  explode(state, target.x, target.y, 13);
  target.lives--;
  if (hostile && target.lives > 0) tryRespawn(state, target);
  if (!hostile && target.lives === 0) state.score += 100;
  return true;
}

function advanceBullet(state: State, bullet: Bullet): boolean {
  const [dx, dy] = DELTA[bullet.dir];
  for (let step = 0; step < PROJECTILE_SPEED; step++) {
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
