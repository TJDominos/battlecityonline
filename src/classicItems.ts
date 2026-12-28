import { canSpawn, cellAt, center, overlapsCell, passable, writeCell } from "./arena.js";
import { CLASSIC_LEVELS, FREEZE_TICKS, HELMET_TICKS, SHOVEL_TICKS } from "./classic.js";
import { defeatEnemy } from "./defense.js";
import { CLASSIC_KINDS, COLS, ROWS, TILE } from "./model.js";
import type { ClassicKind, PickupKind, State, Tank } from "./model.js";

export const SHOVEL_PERIMETER = [[5, 11], [6, 11], [7, 11], [5, 12], [7, 12]] as const;

export function isClassicKind(kind: PickupKind): kind is ClassicKind {
  return CLASSIC_KINDS.some(candidate => candidate === kind);
}

export function isShovelCell(column: number, row: number): boolean {
  return SHOVEL_PERIMETER.some(([x, y]) => x === column && y === row);
}

function relocateTank(state: State, tank: Tank): boolean {
  let nearest: { x: number; y: number } | undefined;
  let shortest = Infinity;
  for (let row = 0; row < ROWS; row++) {
    for (let column = 0; column < COLS; column++) {
      const x = center(column);
      const y = center(row);
      const distance = (x - tank.x) ** 2 + (y - tank.y) ** 2;
      if (distance >= shortest || !canSpawn(state, tank, x, y)) continue;
      shortest = distance;
      nearest = { x, y };
    }
  }
  if (!nearest) return false;
  Object.assign(tank, nearest);
  return true;
}

function rebuildPerimeter(state: State, tile: "#" | "X"): void {
  const previous = [...state.tiles];
  for (const [column, row] of SHOVEL_PERIMETER) writeCell(state.tiles, column, row, tile);
  for (const tank of [...state.players, ...state.enemies]) {
    const occupied = SHOVEL_PERIMETER.filter(([column, row]) => overlapsCell(tank, column, row));
    if (!occupied.length || relocateTank(state, tank)) continue;
    for (const [column, row] of occupied) writeCell(state.tiles, column, row, previous[row][column]);
  }
  state.bullets = state.bullets.filter(({ x, y }) => !isShovelCell(Math.floor(x / TILE), Math.floor(y / TILE))
    || passable(cellAt(state.tiles, x, y)));
}

export function advanceClassicTimers(state: State): void {
  const classic = state.classic;
  if (!classic) return;
  classic.freezeTicks = Math.max(0, classic.freezeTicks - 1);
  if (classic.shovelTicks > 0 && --classic.shovelTicks === 0) rebuildPerimeter(state, "#");
}

export function applyClassicPickup(state: State, tank: Tank, kind: ClassicKind): void {
  const classic = state.classic;
  if (!classic) return;
  switch (kind) {
    case "star":
      tank.level = Math.min(CLASSIC_LEVELS, (tank.level ?? 1) + 1);
      break;
    case "helmet":
      tank.helmetTicks = HELMET_TICKS;
      break;
    case "shovel":
      classic.shovelTicks = SHOVEL_TICKS;
      rebuildPerimeter(state, "X");
      break;
    case "grenade":
      for (const enemy of state.enemies) defeatEnemy(state, enemy, tank.id);
      state.enemies = [];
      break;
    case "clock":
      classic.freezeTicks = FREEZE_TICKS;
      break;
    case "life":
      tank.lives++;
      break;
  }
}
