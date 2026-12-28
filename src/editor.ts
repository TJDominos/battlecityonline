import { DELTA } from "./arena.js";
import { DRAFT_KEY, MAX_STAGE_BYTES, MapDraft, fixedCell, parseDraft, stageText, traceCells } from "./editorData.js";
import type { Cell } from "./editorData.js";
import { drawMap } from "./homeArt.js";
import { element, text } from "./hud.js";
import { COLS, ROWS } from "./model.js";
import type { LocalStage } from "./packReader.js";
import { TERRAIN_GROUPS, terrainIcon, terrainName } from "./rules.js";
import { stageName, stageTiles } from "./stages.js";

const ARROWS = { ArrowUp: DELTA.up, ArrowRight: DELTA.right, ArrowDown: DELTA.down, ArrowLeft: DELTA.left };
const GRID_KEYS = new Map<string, Cell>(Object.entries(ARROWS));

function cellIndex(column: number, row: number): number { return row * COLS + column; }

function downloadStage(stage: LocalStage): void {
  const url = URL.createObjectURL(new Blob([stageText(stage)], { type: "text/plain;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${stage.id}.txt`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export class Editor {
  private readonly dialog = element<HTMLDialogElement>("editor-dialog");
  private readonly grid = element("editor-grid");
  private readonly canvas = element<HTMLCanvasElement>("editor-map");
  private readonly file = element<HTMLInputElement>("editor-file");
  private readonly test = element<HTMLButtonElement>("editor-test");
  private readonly undo = element<HTMLButtonElement>("editor-undo");
  private readonly cells: HTMLButtonElement[] = [];
  private draft?: MapDraft;
  private template?: string;
  private brush = "#";
  private active = 0;
  private session = 0;
  private stroke?: { pointer: number; last?: Cell };

  constructor(private readonly startTest: (stage: LocalStage) => boolean) {
    this.buildGrid();
    this.buildPalette();
    this.bindGrid();
    this.file.addEventListener("change", () => { void this.importFile(); });
    this.dialog.addEventListener("close", () => {
      this.finishStroke();
      this.session++;
      const open = element("show-editor");
      if (open.getClientRects().length) open.focus({ preventScroll: true });
    });
    this.bindActions();
  }

  open(stage: number, pack: string): void {
    const template = `${pack}/${stage}`;
    if (this.template !== template) {
      this.draft = MapDraft.fromTemplate(stageName(stage, pack), stageTiles(stage, pack));
      this.template = template;
    }
    this.report("");
    this.show();
  }

  close(): void { if (this.dialog.open) this.dialog.close(); }

  resume(): void {
    this.report("Test ended. Your draft is ready to edit.");
    this.show();
    this.test.focus({ preventScroll: true });
  }

  private show(): void {
    this.session++;
    this.render();
    if (!this.dialog.open) this.dialog.showModal();
  }

  private buildPalette(): void {
    const palette = element("editor-palette");
    for (const { name, glyphs } of TERRAIN_GROUPS) {
      const group = document.createElement("div");
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", name);
      for (const tile of glyphs) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "mode editor-brush";
        button.dataset.brush = tile;
        button.setAttribute("aria-pressed", String(this.brush === tile));
        button.title = terrainName(tile);
        button.setAttribute("aria-label", button.title);
        button.append(terrainIcon(tile));
        button.addEventListener("click", () => this.chooseBrush(tile));
        group.append(button);
      }
      palette.append(group);
    }
    text(element("editor-brush-name"), terrainName(this.brush));
  }

  private chooseBrush(tile: string): void {
    this.brush = tile;
    element("editor-palette").querySelectorAll<HTMLButtonElement>("[data-brush]").forEach(button => {
      button.setAttribute("aria-pressed", String(button.dataset.brush === tile));
    });
    text(element("editor-brush-name"), terrainName(tile));
  }

  private buildGrid(): void {
    for (let row = 0; row < ROWS; row++) {
      const line = document.createElement("div");
      line.setAttribute("role", "row");
      for (let column = 0; column < COLS; column++) {
        const cell = document.createElement("button");
        cell.type = "button";
        cell.dataset.cell = `${column},${row}`;
        cell.setAttribute("role", "gridcell");
        cell.tabIndex = cellIndex(column, row) === this.active ? 0 : -1;
        if (fixedCell(column, row)) cell.setAttribute("aria-readonly", "true");
        this.cells.push(cell);
        line.append(cell);
      }
      this.grid.append(line);
    }
  }

  private bindGrid(): void {
    this.grid.addEventListener("pointerdown", event => this.startStroke(event));
    this.grid.addEventListener("pointermove", event => this.moveStroke(event));
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
      this.grid.addEventListener(type, event => {
        if (this.stroke?.pointer === event.pointerId) this.finishStroke();
      });
    }
    this.grid.addEventListener("focusin", event => {
      const index = this.cells.indexOf(event.target as HTMLButtonElement);
      if (index < 0) return;
      this.cells[this.active].tabIndex = -1;
      this.active = index;
      this.cells[index].tabIndex = 0;
    });
    this.grid.addEventListener("keydown", event => this.moveFocus(event));
    this.grid.addEventListener("click", event => {
      if (event.detail > 0 || !(event.target instanceof HTMLButtonElement)) return;
      const index = this.cells.indexOf(event.target);
      if (index < 0) return;
      this.paint([[index % COLS, Math.floor(index / COLS)]]);
      this.finishStroke();
    });
  }

  private pointerCell(event: PointerEvent): Cell | undefined {
    const box = this.grid.getBoundingClientRect();
    const x = Math.floor((event.clientX - box.left) / box.width * COLS);
    const y = Math.floor((event.clientY - box.top) / box.height * ROWS);
    if (x >= 0 && x < COLS && y >= 0 && y < ROWS) return [x, y];
  }

  private startStroke(event: PointerEvent): void {
    if (event.button !== 0 || this.stroke) return;
    const cell = this.pointerCell(event);
    if (!cell) return;
    event.preventDefault();
    this.focusCell(...cell);
    this.grid.setPointerCapture(event.pointerId);
    this.stroke = { pointer: event.pointerId, last: cell };
    this.paint([cell]);
  }

  private moveStroke(event: PointerEvent): void {
    if (this.stroke?.pointer !== event.pointerId) return;
    const cell = this.pointerCell(event);
    if (cell) this.paint(traceCells(this.stroke.last ?? cell, cell));
    this.stroke.last = cell;
  }

  private finishStroke(): void {
    this.stroke = undefined;
    this.draft?.finishStroke();
  }

  private paint(cells: readonly Cell[]): void {
    const before = this.draft?.stage;
    this.draft?.paint(cells, this.brush);
    if (before !== this.draft?.stage) {
      this.report("");
      this.render();
    }
  }

  private moveFocus(event: KeyboardEvent): void {
    const delta = GRID_KEYS.get(event.key);
    if (!delta) return;
    event.preventDefault();
    this.focusCell(Math.max(0, Math.min(COLS - 1, this.active % COLS + delta[0])),
      Math.max(0, Math.min(ROWS - 1, Math.floor(this.active / COLS) + delta[1])));
  }

  private focusCell(column: number, row: number): void {
    this.cells[cellIndex(column, row)].focus({ preventScroll: true });
  }

  private bindActions(): void {
    const action = (name: string, apply: (draft: MapDraft) => string) => {
      element(`editor-${name}`).addEventListener("click", () => {
        if (!this.draft) return;
        try {
          this.report(apply(this.draft));
          this.render();
        } catch (error) {
          this.report(error instanceof Error ? error.message : "The draft action failed.", true);
        }
      });
    };
    action("undo", draft => { draft.undo(); return "Change undone."; });
    action("reset", draft => { draft.reset(); return "Map reset to the selected template."; });
    action("save", draft => { draft.save(localStorage); return "Draft saved on this device."; });
    action("load", draft => { draft.load(localStorage); return "Saved draft loaded."; });
    action("delete", () => {
      if (!localStorage.getItem(DRAFT_KEY)) return "There is no saved draft on this device.";
      if (!window.confirm("Delete the saved map draft from this device?")) return "";
      localStorage.removeItem(DRAFT_KEY);
      return "Saved draft deleted.";
    });
    action("export", draft => { downloadStage(draft.stage); return "Stage file exported."; });
    action("test", draft => this.startTest(draft.playable()) ? "" : "Leave the online match or waiting room to test a map.");
    action("import", () => { this.file.click(); return ""; });
  }

  private async importFile(): Promise<void> {
    const file = this.file.files?.[0];
    this.file.value = "";
    const draft = this.draft;
    if (!file || !draft) return;
    const session = ++this.session;
    const before = draft.stage;
    try {
      if (file.size > MAX_STAGE_BYTES) throw new Error("Stage files can be up to 1 KiB.");
      const raw = await file.arrayBuffer();
      if (!this.dialog.open || this.session !== session || draft.stage !== before) return;
      const contents = new TextDecoder("utf-8", { fatal: true }).decode(raw);
      draft.replace(parseDraft(file.name, contents));
      this.report("Stage file imported.");
      this.render();
    } catch (error) {
      if (this.dialog.open && this.session === session) {
        this.report(error instanceof Error ? error.message : "The stage file could not be read.", true);
      }
    }
  }

  private render(): void {
    if (!this.draft) return;
    const { id, tiles } = this.draft.stage;
    text(element("editor-name"), id);
    drawMap(this.canvas, tiles);
    this.undo.disabled = !this.draft.canUndo;
    this.cells.forEach((button, index) => {
      const column = index % COLS;
      const row = Math.floor(index / COLS);
      const tile = tiles[row][column];
      if (button.dataset.tile === tile) return;
      button.dataset.tile = tile;
      const name = fixedCell(column, row) ?? terrainName(tile);
      button.setAttribute("aria-label", `Row ${row + 1}, column ${column + 1}, ${name}`);
    });
  }

  private report(message: string, error = false): void {
    const status = element("editor-status");
    status.dataset.error = String(error);
    text(status, message);
  }
}
