import { ENEMY_COLUMNS, PLAYER_COLUMNS, writeCell } from "./arena.js";
import { SHOVEL_PERIMETER } from "./classicItems.js";
import { COLS, ROWS } from "./model.js";
import { readDraft, readStage } from "./packReader.js";
import type { LocalStage } from "./packReader.js";
import { DEFENSE_TERRAIN } from "./terrain.js";

export const DRAFT_KEY = "ironwood.map-draft.v1";
export const MAX_STAGE_BYTES = 1024;
const MAX_UNDOS = 50;
const DEFAULT_HEADER = " ".repeat(20);
const TEXT_FILE = /\.txt$/i;

export type Cell = readonly [column: number, row: number];

export function fixedCell(column: number, row: number): string | undefined {
  if (row === 0 && ENEMY_COLUMNS.includes(column)) return "Enemy spawn";
  if (row === ROWS - 1 && PLAYER_COLUMNS.includes(column)) return "Player spawn";
  if (row === ROWS - 1 && column === Math.floor(COLS / 2)) return "Depot";
  if (SHOVEL_PERIMETER.some(([x, y]) => x === column && y === row)) return "Depot wall";
}

export function parseDraft(filename: string, contents: string): LocalStage {
  const id = filename.replace(TEXT_FILE, "");
  if (id === filename) throw new Error("Choose a named stage .txt file.");
  if (new TextEncoder().encode(contents).length > MAX_STAGE_BYTES) {
    throw new Error("Stage files can be up to 1 KiB.");
  }
  const [header, ...tiles] = contents.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n").replace(/\n$/, "").split("\n");
  return readDraft({ id, header, tiles }, 0);
}

export function stageText(stage: LocalStage): string {
  return [stage.header, ...stage.tiles, ""].join("\n");
}

export function traceCells(from: Cell, to: Cell): Cell[] {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const distance = Math.max(Math.abs(dx), Math.abs(dy));
  if (distance === 0) return [to];
  return Array.from({ length: distance }, (_, index) => {
    const offset = (index + 1) / distance;
    return [from[0] + Math.round(dx * offset), from[1] + Math.round(dy * offset)];
  });
}

export class MapDraft {
  private current: LocalStage;
  private readonly history: LocalStage[] = [];
  private stroke?: LocalStage;

  constructor(private readonly template: LocalStage) { this.current = template; }

  get stage(): LocalStage { return this.current; }
  get canUndo(): boolean { return this.history.length > 0 || !!this.stroke; }

  static fromTemplate(id: string, tiles: readonly string[]): MapDraft {
    return new MapDraft({ id, header: DEFAULT_HEADER, tiles: [...tiles] });
  }

  paint(cells: readonly Cell[], tile: string): void {
    if (tile.length !== 1 || tile === "B" || !DEFENSE_TERRAIN.includes(tile)) return;
    const tiles = [...this.current.tiles];
    let changed = false;
    for (const [column, row] of cells) {
      if (!tiles[row]?.[column] || tiles[row][column] === tile || fixedCell(column, row)) continue;
      writeCell(tiles, column, row, tile);
      changed = true;
    }
    if (!changed) return;
    this.stroke ??= this.current;
    this.current = { ...this.current, tiles };
  }

  finishStroke(): void {
    if (this.stroke) this.remember(this.stroke);
    this.stroke = undefined;
  }

  replace(stage: LocalStage): void {
    this.finishStroke();
    this.remember(this.current);
    this.current = stage;
  }

  reset(): void {
    if (this.current !== this.template) this.replace(this.template);
  }

  undo(): void {
    this.finishStroke();
    this.current = this.history.pop() ?? this.current;
  }

  playable(): LocalStage { return readStage(this.current, 0); }

  save(storage: Storage): void {
    storage.setItem(DRAFT_KEY, JSON.stringify([`${this.current.id}.txt`, stageText(this.current)]));
  }

  load(storage: Storage): void {
    const raw = storage.getItem(DRAFT_KEY);
    if (raw === null) throw new Error("There is no saved draft on this device.");
    const file: unknown = JSON.parse(raw);
    if (!Array.isArray(file) || file.length !== 2 || typeof file[0] !== "string" || typeof file[1] !== "string") {
      throw new Error("The saved draft is unreadable.");
    }
    this.replace(parseDraft(file[0], file[1]));
  }

  private remember(stage: LocalStage): void {
    this.history.push(stage);
    if (this.history.length > MAX_UNDOS) this.history.shift();
  }
}
