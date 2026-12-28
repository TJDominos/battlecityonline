import { COLS, ROWS, TILE } from "./model.js";
import type { Direction, State, Tank } from "./model.js";
import { nearHalfTile, tankFitsTerrain } from "./terrain.js";

export { passable } from "./terrain.js";

export const DELTA: Record<Direction, readonly [number, number]> = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
};

export const DIRECTIONS = Object.keys(DELTA) as Direction[];
export const PLAYER_COLUMNS = [4, 8, 2, 10];
export const ENEMY_COLUMNS = [1, 6, 11];
export const TANK_RADIUS = 10;

export const MAP = [
  ".............",
  "..##.....##..",
  ".X...#.#...X.",
  "...*.....*...",
  ".##.X...X.##.",
  ".....#.#.....",
  ".~~..*.*..~~.",
  ".....#.#.....",
  ".##.X...X.##.",
  "...**...**...",
  ".X.........X.",
  ".....###.....",
  ".....#B#.....",
];

export function center(index: number): number {
  return index * TILE + TILE / 2;
}

export function cellAt(tiles: readonly string[], x: number, y: number): string {
  return tiles[Math.floor(y / TILE)]?.[Math.floor(x / TILE)] ?? "X";
}

export function writeCell(tiles: string[], column: number, row: number, tile: string): void {
  const line = tiles[row];
  tiles[row] = line.slice(0, column) + tile + line.slice(column + 1);
}

export function overlapsCell(tank: Tank, column: number, row: number): boolean {
  const left = column * TILE;
  const top = row * TILE;
  return tank.lives > 0 && tank.x + TANK_RADIUS > left && tank.x - TANK_RADIUS < left + TILE
    && tank.y + TANK_RADIUS > top && tank.y - TANK_RADIUS < top + TILE;
}

export function touchesTank(x: number, y: number, tank: Tank, margin: number): boolean {
  return tank.lives > 0 && Math.abs(tank.x - x) < margin && Math.abs(tank.y - y) < margin;
}

export function makeTank(
  id: string, x: number, y: number, dir: Direction, lives: number, cooldown = 0,
): Tank {
  return { id, x, y, dir, lives, cooldown, lastSeq: -1, lastFireSeq: 0 };
}

function fits(state: State, tank: Tank, x: number, y: number): boolean {
  return tankFitsTerrain(state.tiles, x, y, TANK_RADIUS)
    && !state.players.some(other => other.id !== tank.id && touchesTank(x, y, other, TANK_RADIUS * 2))
    && !state.enemies.some(other => other.id !== tank.id && touchesTank(x, y, other, TANK_RADIUS * 2));
}

function alignTurn(state: State, tank: Tank, dir: Direction, speed: number): boolean {
  const [dx, dy] = DELTA[dir];
  const axis = dx === 0 ? "x" : "y";
  const position = tank[axis];
  const offset = center(Math.floor(position / TILE)) - position;
  if (offset === 0) return true;
  const previous = DELTA[tank.dir];
  const changedAxis = (previous[0] === 0) !== (dx === 0);
  const adjustment = Math.min(Math.abs(offset), speed) * Math.sign(offset);
  const x = axis === "x" ? tank.x + adjustment : tank.x;
  const y = axis === "y" ? tank.y + adjustment : tank.y;
  if (!changedAxis) return true;
  // Keep an off-center approach when a tank can turn into the gap beside a half wall.
  if (nearHalfTile(state.tiles, tank.x + dx * TILE / 2, tank.y + dy * TILE / 2, TANK_RADIUS)
    && fits(state, tank, tank.x + dx, tank.y + dy)) return true;
  if (!fits(state, tank, x, y)) return false;
  tank.x = x;
  tank.y = y;
  return adjustment === offset;
}

export function moveTank(state: State, tank: Tank, dir: Direction, speed: number): boolean {
  if (!alignTurn(state, tank, dir, speed)) return false;
  tank.dir = dir;
  const [dx, dy] = DELTA[dir];
  for (let index = 0; index < speed; index++) {
    const x = tank.x + dx;
    const y = tank.y + dy;
    if (!fits(state, tank, x, y)) return false;
    tank.x = x;
    tank.y = y;
  }
  return true;
}

export function tryRespawn(state: State, tank: Tank): void {
  const preferred = PLAYER_COLUMNS[Number(tank.id.slice(1)) - 1];
  const columns = [...Array<number>(COLS).keys()]
    .sort((left, right) => Math.abs(left - preferred) - Math.abs(right - preferred));
  for (let row = ROWS - 1; row >= 0; row--) {
    const spawn = columns.find(column => canSpawn(state, tank, center(column), center(row)));
    if (spawn === undefined) continue;
    tank.x = center(spawn);
    tank.y = center(row);
    tank.dir = "up";
    tank.cooldown = 14;
    return;
  }
}

export function canSpawn(state: State, tank: Tank, x: number, y: number): boolean {
  return fits(state, tank, x, y) && !state.bullets.some(bullet =>
    Math.abs(bullet.x - x) < TANK_RADIUS * 2 && Math.abs(bullet.y - y) < TANK_RADIUS * 2,
  );
}
