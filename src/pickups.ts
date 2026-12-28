import { DELTA, DIRECTIONS, PLAYER_COLUMNS, canSpawn, cellAt, center, makeTank, passable } from "./arena.js";
import { COLS, MAX_PICKUP_TICKS, MAX_RAPID_TICKS, MAX_TANK_LEVEL, PICKUP_KINDS, ROWS, STAR_SHIELD_TICKS, TILE } from "./model.js";
import type { Pickup, PickupKind, State, Tank } from "./model.js";
import { isVersus } from "./modes.js";

export const PICKUP_REACH = 14;

const WAVE_TICKS = 200;
const INTRO_ROW = 10;
const DEFENSE_WAVE_SIZE = 2;
const BASE_COOLDOWN = 9;
const LEVEL_COOLDOWN_REDUCTION = 2;
const RAPID_COOLDOWN = 3;
const spawnProbe = makeTank("pickup", 0, 0, "up", 1);

interface Cell {
  column: number;
  row: number;
}

function randomIndex(state: State, count: number): number {
  // Advance the 32-bit generator and use its upper bits for selection.
  state.seed = (Math.imul(state.seed, 1664525) + 1013904223) >>> 0;
  return (state.seed >>> 8) % count;
}

function randomKind(state: State): PickupKind {
  return PICKUP_KINDS[randomIndex(state, PICKUP_KINDS.length)];
}

function available(state: State, { column, row }: Cell): boolean {
  const x = center(column);
  const y = center(row);
  return canSpawn(state, spawnProbe, x, y) && !state.pickups.some(pickup => pickup.x === x && pickup.y === y);
}

function addPickup(state: State, { column, row }: Cell, kind: PickupKind): void {
  state.pickups.push({ x: center(column), y: center(row), kind, ttl: WAVE_TICKS });
}

function reachableCells(state: State): Cell[] {
  const visited = new Set<number>();
  const queue: Cell[] = [];
  const visit = (column: number, row: number) => {
    if (!passable(cellAt(state.tiles, center(column), center(row)))) return;
    const key = row * COLS + column;
    if (visited.has(key)) return;
    visited.add(key);
    queue.push({ column, row });
  };
  for (const tank of state.players) {
    if (tank.lives > 0) visit(Math.floor(tank.x / TILE), Math.floor(tank.y / TILE));
  }
  for (const { column, row } of queue) {
    for (const dir of DIRECTIONS) {
      const [dx, dy] = DELTA[dir];
      visit(column + dx, row + dy);
    }
  }
  return queue;
}

function deployDefenseWave(state: State): void {
  if (state.tick === 1) {
    for (const column of PLAYER_COLUMNS.slice(0, state.players.length)) {
      if (state.pickups.length >= state.players.length) break;
      const cell = { column, row: INTRO_ROW };
      if (available(state, cell)) addPickup(state, cell, "star");
    }
    return;
  }
  const capacity = Math.min(DEFENSE_WAVE_SIZE, state.players.length - state.pickups.length);
  if (capacity <= 0) return;
  const cells = reachableCells(state).filter(cell => available(state, cell));
  for (let i = 0; i < capacity && cells.length > 0; i++) {
    const [cell] = cells.splice(randomIndex(state, cells.length), 1);
    addPickup(state, cell, randomKind(state));
  }
}

function deployWave(state: State): void {
  if ((state.tick - 1) % WAVE_TICKS !== 0) return;
  if (!isVersus(state.mode)) {
    deployDefenseWave(state);
    return;
  }
  const middle = { column: Math.floor(COLS / 2), row: Math.floor(ROWS / 2) };
  if (state.pickups.length === 0 && available(state, middle)) addPickup(state, middle, randomKind(state));
}

export function playerCooldown(tank: Tank): number {
  if ((tank.rapidTicks ?? 0) > 0) return RAPID_COOLDOWN;
  return BASE_COOLDOWN - ((tank.level ?? 1) - 1) * LEVEL_COOLDOWN_REDUCTION;
}

export function loseProgress(tank: Tank): void {
  tank.level = Math.max(1, (tank.level ?? 1) - 1);
  tank.armor = false;
  tank.rapidTicks = 0;
  if (tank.starShieldTicks !== undefined) tank.starShieldTicks = 0;
  tank.pickupTicks = 0;
  delete tank.pickupKind;
}

function canBenefit(tank: Tank, kind: PickupKind): boolean {
  if (kind === "star") return true;
  if (kind === "armor") return !tank.armor;
  return (tank.rapidTicks ?? 0) < MAX_RAPID_TICKS;
}

function applyPickup(tank: Tank, kind: PickupKind): void {
  if (kind === "star") tank.starShieldTicks = STAR_SHIELD_TICKS;
  if (kind === "armor") tank.armor = true;
  else if (kind === "star" && (tank.level ?? 1) < MAX_TANK_LEVEL) tank.level = (tank.level ?? 1) + 1;
  else tank.rapidTicks = MAX_RAPID_TICKS;
  tank.cooldown = Math.min(tank.cooldown, playerCooldown(tank));
  tank.pickupTicks = MAX_PICKUP_TICKS;
  tank.pickupKind = kind;
}

function collector(players: readonly Tank[], pickup: Pickup): Tank | undefined {
  let nearest: Tank | undefined;
  let shortest = PICKUP_REACH ** 2;
  for (const tank of players) {
    if (tank.lives === 0 || !canBenefit(tank, pickup.kind)) continue;
    const distance = (tank.x - pickup.x) ** 2 + (tank.y - pickup.y) ** 2;
    if (distance < shortest) {
      shortest = distance;
      nearest = tank;
    } else if (distance === shortest) {
      nearest = undefined;
    }
  }
  return nearest;
}

export function advancePickups(state: State): void {
  deployWave(state);
  state.pickups = state.pickups.filter(pickup => {
    const tank = collector(state.players, pickup);
    if (!tank) return true;
    applyPickup(tank, pickup.kind);
    return false;
  });
}
