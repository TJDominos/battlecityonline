import { COLS, ROWS, TILE } from "./model.js";
import type { Direction } from "./model.js";

export const ICE = "I";
export const ICE_COAST_TICKS = 3;
export const BASE_TERRAIN = ".#X~*B";

const BRICK_HALF: Record<Direction, string> = { up: "u", right: "r", down: "d", left: "l" };
const BRICK_HALVES = Object.values(BRICK_HALF).join("");
const STEEL_HALVES = BRICK_HALVES.toUpperCase();

export const DEFENSE_TERRAIN = BASE_TERRAIN + ICE + BRICK_HALVES + STEEL_HALVES + "+=";

type Bounds = readonly [left: number, top: number, right: number, bottom: number];

const MID = TILE / 2;
const WHOLE_TILE: Bounds = [0, 0, TILE, TILE];
const HALF_BOUNDS: Record<Direction, Bounds> = {
  up: [0, 0, TILE, MID],
  right: [MID, 0, TILE, TILE],
  down: [0, MID, TILE, TILE],
  left: [0, 0, MID, TILE],
};
const HALF_TILES = new Map<string, Bounds>();
for (const side of Object.keys(BRICK_HALF) as Direction[]) {
  const tile = BRICK_HALF[side];
  HALF_TILES.set(tile, HALF_BOUNDS[side]);
  HALF_TILES.set(tile.toUpperCase(), HALF_BOUNDS[side]);
}

export function passable(tile: string): boolean {
  return tile === "." || tile === "*" || tile === ICE;
}

export function isBrick(tile: string): boolean {
  return tile === "#" || tile === "+" || (tile.length === 1 && BRICK_HALVES.includes(tile));
}

export function isSteel(tile: string): boolean {
  return tile === "X" || tile === "=" || (tile.length === 1 && STEEL_HALVES.includes(tile));
}

export function terrainRow(value: unknown, alphabet = DEFENSE_TERRAIN): value is string {
  return typeof value === "string" && value.length === COLS && [...value].every(tile => alphabet.includes(tile));
}

export function routeTile(tile: string, direction?: Direction): boolean {
  if (passable(tile)) return true;
  if (!isBrick(tile)) return false;
  if (!direction) return true;
  const [left, top, right, bottom] = HALF_TILES.get(tile) ?? WHOLE_TILE;
  // Enemies use tile-center lanes. A shot along the split can miss an occupied half.
  return direction === "up" || direction === "down" ? MID >= left && MID < right : MID >= top && MID < bottom;
}

export function terrainAfterHit(tile: string, heading: Direction): string {
  // Heading points away from the side the shell entered, toward the surviving half.
  if (tile === "+") return BRICK_HALF[heading];
  if (tile === "=") return BRICK_HALF[heading].toUpperCase();
  return ".";
}

export function legalTerrainChange(original: string, tile: string, classic: boolean): boolean {
  if (tile === original) return true;
  if (tile === ".") return isBrick(original) || (classic && isSteel(original));
  if (original === "+") return tile.length === 1 && BRICK_HALVES.includes(tile);
  return classic && original === "=" && tile.length === 1 && STEEL_HALVES.includes(tile);
}

export function outsideField(x: number, y: number): boolean {
  return x < 0 || y < 0 || x >= COLS * TILE || y >= ROWS * TILE;
}

export function occupiesPoint(tile: string, x: number, y: number): boolean {
  const [left, top, right, bottom] = HALF_TILES.get(tile) ?? WHOLE_TILE;
  const localX = x % TILE;
  const localY = y % TILE;
  return !outsideField(x, y) && localX >= left && localX < right && localY >= top && localY < bottom;
}

function overlapsTile(bounds: Bounds, tile: string, column: number, row: number): boolean {
  if (passable(tile)) return false;
  const [left, top, right, bottom] = HALF_TILES.get(tile) ?? WHOLE_TILE;
  const x = column * TILE;
  const y = row * TILE;
  return bounds[0] < x + right && bounds[2] > x + left
    && bounds[1] < y + bottom && bounds[3] > y + top;
}

function someTerrainCell(
  tiles: readonly string[], bounds: Bounds, match: (tile: string, column: number, row: number) => boolean,
): boolean {
  const [left, top, right, bottom] = bounds;
  for (let row = Math.floor(top / TILE); row < Math.ceil(bottom / TILE); row++) {
    for (let column = Math.floor(left / TILE); column < Math.ceil(right / TILE); column++) {
      if (match(tiles[row]?.[column] ?? "X", column, row)) return true;
    }
  }
  return false;
}

export function tankFitsTerrain(tiles: readonly string[], x: number, y: number, radius: number): boolean {
  const bounds: Bounds = [x - radius, y - radius, x + radius, y + radius];
  const [left, top, right, bottom] = bounds;
  if (left < 0 || top < 0 || right > COLS * TILE || bottom > ROWS * TILE) return false;
  return !someTerrainCell(tiles, bounds, (tile, column, row) => overlapsTile(bounds, tile, column, row));
}

export function nearHalfTile(tiles: readonly string[], x: number, y: number, radius: number): boolean {
  return someTerrainCell(tiles, [x - radius, y - radius, x + radius, y + radius], tile => HALF_TILES.has(tile));
}
