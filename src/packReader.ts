import { DELTA, DIRECTIONS, ENEMY_COLUMNS, PLAYER_COLUMNS, passable } from "./arena.js";
import { SHOVEL_PERIMETER } from "./classicItems.js";
import { COLS, ROWS } from "./model.js";
import { DEFENSE_TERRAIN, routeTile, terrainRow } from "./terrain.js";

export interface StageLayout {
  readonly id: string;
  readonly tiles: readonly string[];
}

export interface StagePack {
  readonly id: string;
  readonly stages: readonly StageLayout[];
}

export interface LocalStage extends StageLayout {
  readonly header: string;
}

const PACK_VERSION = 1;
const HEADER_LENGTH = 20;
const STAGE_ID = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,63}$/;
const DEPOT_COLUMN = Math.floor(COLS / 2);
const DEPOT_ROW = ROWS - 1;
const SPAWN_ZONES = [
  { columns: ENEMY_COLUMNS, row: 0, side: "enemy" },
  { columns: PLAYER_COLUMNS, row: DEPOT_ROW, side: "player" },
] as const;
const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;

type Cell = readonly [column: number, row: number];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function printableHeader(value: unknown): value is string {
  return typeof value === "string" && [...value].length === HEADER_LENGTH
    && !/[\p{C}\p{Z}]/u.test(value.replaceAll(" ", ""));
}

function cellKey(column: number, row: number): number {
  return row * COLS + column;
}

function depotRoutes(tiles: readonly string[]): Set<number> {
  const entrance: Cell = [DEPOT_COLUMN, DEPOT_ROW - 1];
  const seen = new Set([cellKey(...entrance)]);
  const pending = [entrance];
  for (const [column, row] of pending) {
    for (const direction of DIRECTIONS) {
      if (!routeTile(tiles[row][column], direction)) continue;
      const [dx, dy] = DELTA[direction];
      const next: Cell = [column + dx, row + dy];
      const tile = tiles[next[1]]?.[next[0]] ?? "X";
      const key = cellKey(...next);
      if (!routeTile(tile) || seen.has(key)) continue;
      seen.add(key);
      pending.push(next);
    }
  }
  return seen;
}

function validateDepot(tiles: readonly string[], id: string): void {
  if (tiles[DEPOT_ROW][DEPOT_COLUMN] !== "B" || tiles.join("").split("B").length !== 2) {
    throw new Error(`Stage ${id} needs one depot at the bottom center.`);
  }
  if (SHOVEL_PERIMETER.some(([column, row]) => tiles[row][column] !== "#")) {
    throw new Error(`Stage ${id} needs all five brick walls around the depot.`);
  }
}

function validateSpawns(tiles: readonly string[], id: string, routes?: ReadonlySet<number>): void {
  for (const { columns, row, side } of SPAWN_ZONES) {
    for (const column of columns) {
      if (!passable(tiles[row][column])) {
        throw new Error(`Stage ${id} has a blocked ${side} spawn in column ${column + 1}.`);
      }
      if (routes && !routes.has(cellKey(column, row))) {
        throw new Error(`Stage ${id} needs a route from the ${side} spawn in column ${column + 1} to the depot.`);
      }
    }
  }
}

function validateRoutes(tiles: readonly string[], id: string): void {
  const routes = depotRoutes(tiles);
  validateSpawns(tiles, id, routes);
  const isolatedGround = tiles.some((line, row) => [...line].some((tile, column) =>
    passable(tile) && !routes.has(cellKey(column, row)),
  ));
  if (isolatedGround) throw new Error(`Stage ${id} has ground isolated from the depot.`);
}

function readTiles(value: unknown, id: string): string[] {
  if (!Array.isArray(value) || value.length !== ROWS) {
    throw new Error(`Stage ${id} needs ${ROWS} terrain rows.`);
  }
  return Array.from(value, (row: unknown) => {
    if (!terrainRow(row)) {
      throw new Error(`Stage ${id} needs ${COLS} terrain cells per row using ${DEFENSE_TERRAIN}.`);
    }
    return row;
  });
}

function readStageDocument(value: unknown, index: number): LocalStage {
  if (!isRecord(value) || typeof value.id !== "string" || !STAGE_ID.test(value.id)) {
    throw new Error(`Stage ${index + 1} needs a safe filename-based ID.`);
  }
  const { id, header } = value;
  if (!printableHeader(header)) throw new Error(`Stage ${id} needs ${HEADER_LENGTH} printable header characters.`);
  const tiles = readTiles(value.tiles, id);
  validateDepot(tiles, id);
  return { id, header, tiles };
}

export function readDraft(value: unknown, index: number): LocalStage {
  const stage = readStageDocument(value, index);
  validateSpawns(stage.tiles, stage.id);
  return stage;
}

export function readStage(value: unknown, index: number): LocalStage {
  const stage = readStageDocument(value, index);
  validateRoutes(stage.tiles, stage.id);
  return stage;
}

function contentId(stages: readonly LocalStage[]): string {
  // FNV-1a gives the ordered normalized JSON a portable, synchronous fingerprint.
  const bytes = new TextEncoder().encode(JSON.stringify({ version: PACK_VERSION, stages }));
  let hash = FNV_OFFSET;
  for (const byte of bytes) hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * FNV_PRIME);
  return `local-${hash.toString(16).padStart(16, "0")}`;
}

export function readStagePack(value: unknown, stageCount: number): StagePack {
  if (!isRecord(value) || value.version !== PACK_VERSION || !Array.isArray(value.stages)) {
    throw new Error(`A local campaign needs a version ${PACK_VERSION} stage manifest.`);
  }
  if (value.stages.length !== stageCount) throw new Error(`A local campaign needs exactly ${stageCount} stages.`);
  const stages = Array.from(value.stages, readStage);
  if (new Set(stages.map(({ id }) => id.toLowerCase())).size !== stageCount) {
    throw new Error("Stage IDs must be unique, ignoring case.");
  }
  if (new Set(stages.map(({ tiles }) => tiles.join(""))).size !== stageCount) {
    throw new Error("A local campaign needs distinct stage layouts.");
  }
  return { id: contentId(stages), stages };
}
