import { COLS, TILE } from "./model.js";
import type { Direction, State, Tank } from "./model.js";
import {
  DELTA, DIRECTIONS, ENEMY_COLUMNS, TANK_RADIUS, cellAt, center, makeTank, moveTank, touchesTank,
} from "./arena.js";
import { fire } from "./combat.js";
import { deployClassicEnemy } from "./classic.js";
import { stageTick } from "./campaign.js";
import { defenseCount, enemyCapacity, reinforcementInterval } from "./coopWaves.js";
import { isBrick, routeTile } from "./terrain.js";

type Cell = readonly [column: number, row: number];

const BASE: Cell = [6, 12];
const ENEMY_SPEED = 1;
const BASE_ATTACK_TICK = 720;
const FOUR_PLAYER_BASE_ATTACK_TICK = 1080;
const SQUAD_SIEGE_GROUPS = 4;
const SQUAD_SIEGE_STEP = FOUR_PLAYER_BASE_ATTACK_TICK / 2;

function cellOf(tank: Tank): Cell {
  return [Math.floor(tank.x / TILE), Math.floor(tank.y / TILE)];
}

function cellKey([x, y]: Cell): number {
  return y * COLS + x;
}

function enemyNumber(tank: Tank): number {
  return Number(tank.id.slice(1));
}

function baseAttackTick(state: State): number {
  return state.mode === "coop4" ? FOUR_PLAYER_BASE_ATTACK_TICK : BASE_ATTACK_TICK;
}

function squadSiege(state: State, elapsed: number): number {
  const total = defenseCount(state.mode, state.campaign?.stage);
  const deployedGroups = Math.floor(SQUAD_SIEGE_GROUPS * (total - state.remaining) / total);
  const sinceSiege = elapsed - FOUR_PLAYER_BASE_ATTACK_TICK;
  const elapsedGroups = 1 + Math.floor(sinceSiege / SQUAD_SIEGE_STEP);
  // Elapsed time still opens new siege groups when the reinforcement lanes stay blocked.
  const fallbackGroups = 1 + Math.floor(sinceSiege / FOUR_PLAYER_BASE_ATTACK_TICK);
  return Math.max(fallbackGroups, Math.min(deployedGroups, elapsedGroups));
}

function targetsBase(state: State, enemy: Tank, elapsed: number): boolean {
  const number = enemyNumber(enemy);
  const siegeTick = baseAttackTick(state);
  if (elapsed < siegeTick) return false;
  if (state.mode === "coop4" && state.classic) return number % SQUAD_SIEGE_GROUPS < squadSiege(state, elapsed);
  return number % 2 === 0 || elapsed >= siegeTick * 2;
}

function targetFor(state: State, enemy: Tank, siege: boolean): Cell {
  if (siege) return BASE;
  const elapsed = stageTick(state);
  const living = state.players.filter(player => player.lives > 0);
  const preferred = living[(enemyNumber(enemy) + Math.floor(elapsed / 240)) % living.length];
  return preferred ? cellOf(preferred) : BASE;
}

function neighbor([x, y]: Cell, dir: Direction): Cell {
  const [dx, dy] = DELTA[dir];
  return [x + dx, y + dy];
}

function canTraverse(state: State, tank: Tank, cell: Cell, direction?: Direction): boolean {
  const x = center(cell[0]);
  const y = center(cell[1]);
  const tile = cellAt(state.tiles, x, y);
  return routeTile(tile, direction) && !state.enemies.some(other =>
    other.id !== tank.id && touchesTank(x, y, other, TANK_RADIUS * 2),
  );
}

function routesTo(state: State, tank: Tank, target: Cell): Map<number, number> {
  const distances = new Map([[cellKey(target), 0]]);
  const queue = [target];
  for (const cell of queue) {
    const distance = distances.get(cellKey(cell)) ?? 0;
    const tile = state.tiles[cell[1]][cell[0]];
    for (const dir of DIRECTIONS) {
      if (isBrick(tile) && !routeTile(tile, dir)) continue;
      const next = neighbor(cell, dir);
      if (!canTraverse(state, tank, next) || distances.has(cellKey(next))) continue;
      distances.set(cellKey(next), distance + 1);
      queue.push(next);
    }
  }
  return distances;
}

function centered(tank: Tank): boolean {
  const [column, row] = cellOf(tank);
  return tank.x === center(column) && tank.y === center(row);
}

function travelDirection(state: State, tank: Tank, target: Cell): Direction | undefined {
  if (!centered(tank)) return tank.dir;
  const cell = cellOf(tank);
  const distances = routesTo(state, tank, target);
  const here = distances.get(cellKey(cell)) ?? Infinity;
  const alternate: Direction[] = [];
  for (const dir of [tank.dir, ...DIRECTIONS.filter(value => value !== tank.dir)]) {
    const next = neighbor(cell, dir);
    if (!canTraverse(state, tank, next, dir)) continue;
    if ((distances.get(cellKey(next)) ?? Infinity) < here) return dir;
    alternate.push(dir);
  }
  if (here <= 1) {
    return DIRECTIONS.find(dir => cellKey(neighbor(cell, dir)) === cellKey(target));
  }
  return alternate[enemyNumber(tank) % alternate.length];
}

function aimingAt(tank: Tank, cell: Cell): boolean {
  const [dx, dy] = DELTA[tank.dir];
  const x = center(cell[0]) - tank.x;
  const y = center(cell[1]) - tank.y;
  return dx !== 0 ? x * dx > 0 && Math.abs(y) < TANK_RADIUS : y * dy > 0 && Math.abs(x) < TANK_RADIUS;
}

function moveEnemy(state: State, enemy: Tank, direction: Direction): void {
  const x = enemy.x;
  const y = enemy.y;
  moveTank(state, enemy, direction, ENEMY_SPEED);
  if (enemy.x !== x || enemy.y !== y || centered(enemy)) return;

  const [dx, dy] = DELTA[direction];
  const behind = DIRECTIONS.find(dir => DELTA[dir][0] === -dx && DELTA[dir][1] === -dy);
  const allyInFront = state.enemies.some(ally => ally.id !== enemy.id
    && touchesTank(x + dx * 2, y + dy * 2, ally, TANK_RADIUS * 2));
  if (behind && allyInFront) moveTank(state, enemy, behind, ENEMY_SPEED);
}

function updateEnemy(state: State, enemy: Tank): void {
  const elapsed = stageTick(state);
  const siege = targetsBase(state, enemy, elapsed);
  const target = targetFor(state, enemy, siege);
  const direction = travelDirection(state, enemy, target);
  if (direction !== undefined) moveEnemy(state, enemy, direction);
  const [dx, dy] = DELTA[enemy.dir];
  const ahead = cellAt(state.tiles, enemy.x + dx * TILE, enemy.y + dy * TILE);
  const threatensBase = enemy.dir === "down" && Math.abs(enemy.x - center(BASE[0])) < TANK_RADIUS;
  if (threatensBase && (state.mode === "coop4" && state.classic ? !siege : elapsed < baseAttackTick(state))) return;
  if (aimingAt(enemy, target) || isBrick(ahead)) fire(state, enemy, 38 + enemyNumber(enemy) % 13);
}

export { reinforcementInterval } from "./coopWaves.js";

export function advanceEnemies(state: State): void {
  for (const enemy of state.enemies) updateEnemy(state, enemy);
  const stage = state.campaign?.stage;
  const classic = state.classic !== undefined;
  const capacity = enemyCapacity(state.mode, stage, classic);
  const interval = reinforcementInterval(state.mode, stage, classic);
  if (state.remaining <= 0 || state.enemies.length >= capacity || stageTick(state) % interval !== 0) return;
  deployReinforcement(state);
}

function deployReinforcement(state: State): void {
  const offset = state.remaining % ENEMY_COLUMNS.length;
  for (let index = 0; index < ENEMY_COLUMNS.length; index++) {
    const column = ENEMY_COLUMNS[(index + offset) % ENEMY_COLUMNS.length];
    const x = center(column);
    const y = center(0);
    if (state.enemies.some(tank => touchesTank(x, y, tank, TILE))) continue;
    if (state.players.some(tank => touchesTank(x, y, tank, TILE))) continue;
    if (state.classic) deployClassicEnemy(state, column);
    else {
      state.enemies.push(makeTank(`e${state.remaining + 10}`, x, y, "down", 1, 20));
      state.remaining--;
    }
    return;
  }
}
