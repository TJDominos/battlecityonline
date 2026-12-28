import { element, text } from "./hud.js";
import { drawMap } from "./homeArt.js";
import { DEFAULT_PACK, STAGE_COUNT, stageName, stageTiles } from "./stages.js";

export const STAGE_SELECT = "stage-select";

function stageLabel(stage: number): string {
  return `Stage ${String(stage).padStart(2, "0")}`;
}

function pickStage(stage: number): void {
  document.dispatchEvent(new CustomEvent(STAGE_SELECT, { detail: stage }));
}

function mapThumbnail(stage: number, pack: string, dialog: HTMLDialogElement): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "map-thumbnail";
  button.dataset.stage = String(stage);
  const preview = document.createElement("canvas");
  preview.width = 156;
  preview.height = 156;
  preview.setAttribute("aria-hidden", "true");
  drawMap(preview, stageTiles(stage, pack));
  const label = document.createElement("small");
  label.textContent = stageLabel(stage);
  const name = document.createElement("b");
  name.textContent = stageName(stage, pack);
  button.append(preview, label, name);
  button.addEventListener("click", () => {
    pickStage(stage);
    dialog.close();
  });
  return button;
}

function moveFocus(event: KeyboardEvent, grid: HTMLElement): void {
  const current = event.target;
  if (!(current instanceof HTMLButtonElement)) return;
  const stage = Number(current.dataset.stage);
  const columns = getComputedStyle(grid).gridTemplateColumns.split(" ").length;
  const targets: Record<string, number> = {
    ArrowLeft: stage - 1,
    ArrowRight: stage + 1,
    ArrowUp: stage - columns,
    ArrowDown: stage + columns,
    Home: 1,
    End: STAGE_COUNT,
  };
  const target = targets[event.key];
  if (target === undefined) return;
  event.preventDefault();
  grid.querySelector<HTMLButtonElement>(`[data-stage="${target}"]`)?.focus();
}

export class MapBrowser {
  private readonly dialog = element<HTMLDialogElement>("maps-dialog");
  private readonly grid = element("maps-grid");
  private readonly openButton = element<HTMLButtonElement>("show-maps");
  private readonly previous = element<HTMLButtonElement>("stage-prev");
  private readonly next = element<HTMLButtonElement>("stage-next");
  private readonly preview = element<HTMLCanvasElement>("map-preview");
  private stage = 1;
  private pack = DEFAULT_PACK;
  private renderedPack?: string;

  constructor() {
    this.openButton.addEventListener("click", () => this.open());
    this.previous.addEventListener("click", () => pickStage(this.stage - 1));
    this.next.addEventListener("click", () => pickStage(this.stage + 1));
    this.grid.addEventListener("keydown", event => moveFocus(event, this.grid));
  }

  open(): void {
    if (this.renderedPack !== this.pack) {
      this.grid.replaceChildren(...Array.from({ length: STAGE_COUNT },
        (_, index) => mapThumbnail(index + 1, this.pack, this.dialog)));
      this.renderedPack = this.pack;
    }
    this.highlight();
    this.dialog.showModal();
    this.grid.querySelector<HTMLButtonElement>('[aria-current="true"]')?.focus();
  }

  private highlight(): void {
    this.grid.querySelector('[aria-current="true"]')?.removeAttribute("aria-current");
    this.grid.querySelector(`[data-stage="${this.stage}"]`)?.setAttribute("aria-current", "true");
  }

  render(stage: number, pack: string): void {
    this.stage = stage;
    this.pack = pack;
    this.openButton.dataset.stage = String(stage);
    this.openButton.dataset.pack = pack;
    text(element("map-stage"), `${stageLabel(stage)} / ${STAGE_COUNT}`);
    const name = stageName(stage, pack);
    text(element("map-name"), name);
    const source = pack === DEFAULT_PACK ? "Built-in" : "Imported";
    text(element("map-source"), source);
    text(element("maps-source"), `${source} campaign · ${STAGE_COUNT} stages`);
    this.preview.setAttribute("aria-label", `${stageLabel(stage)} map, ${name}`);
    this.previous.disabled = stage === 1;
    this.next.disabled = stage === STAGE_COUNT;
    drawMap(this.preview, stageTiles(stage, pack));
    if (this.dialog.open) this.highlight();
  }
}
