import { drawPickupLegend } from "./art.js";
import { drawHomeWordmark, drawLobbyArt } from "./homeArt.js";
import { element, text } from "./hud.js";
import { CLASSIC_KINDS } from "./model.js";
import { MapBrowser, STAGE_SELECT } from "./mapBrowser.js";
import { DEFAULT_PACK, stageName, STAGE_COUNT } from "./stages.js";

export function lockLocalLaunch(blocked: boolean): void {
  for (const id of ["solo", "coop", "continue-solo", "room", "coop4", "duel", "teams"]) {
    element<HTMLButtonElement>(id).disabled = blocked;
  }
}

function setupRules(): void {
  const dialog = element<HTMLDialogElement>("rules-dialog");
  const toggle = element("show-rules");
  const pickups = document.querySelectorAll("#classic-guide li");
  const list = element("rules-pickups");
  list.append(...Array.from(pickups, item => item.cloneNode(true)));
  for (const kind of CLASSIC_KINDS) {
    const canvas = list.querySelector<HTMLCanvasElement>(`canvas[data-pickup="${kind}"]`);
    if (canvas) drawPickupLegend(canvas, kind);
  }
  toggle.addEventListener("click", () => dialog.showModal());
}

export class Home {
  private readonly maps = new MapBrowser();
  private readonly onlineStage = element<HTMLInputElement>("online-stage");
  private readonly randomStage = element<HTMLInputElement>("online-stage-random");
  private stage = 1;

  constructor(private readonly pack: () => string) {
    drawHomeWordmark(element("wordmark"));
    drawLobbyArt(element("lobby-art"));
    setupRules();
    this.refresh();
    document.addEventListener(STAGE_SELECT, event => {
      if (!(event instanceof CustomEvent) || !Number.isInteger(event.detail)) return;
      const stage: number = event.detail;
      if (stage < 1 || stage > STAGE_COUNT) return;
      this.stage = stage;
      this.refresh();
    });
  }

  refresh(): void {
    const pack = this.pack();
    const builtIn = pack === DEFAULT_PACK;
    this.maps.render(this.stage, pack);
    const stage = `Stage ${String(this.stage).padStart(2, "0")}`;
    text(element("online-stage-name"), builtIn ? `${stage} · ${stageName(this.stage)}` : "Selected stage");
    const description = element("online-stage-description");
    description.hidden = builtIn;
    text(description, "Online co-op uses built-in maps. Select the built-in pack in Settings to choose a stage.");
    if (!builtIn) this.randomStage.checked = true;
    this.onlineStage.disabled = !builtIn;
  }

  closeDialogs(): void {
    for (const id of ["rules-dialog", "maps-dialog"]) {
      const dialog = element<HTMLDialogElement>(id);
      if (dialog.open) dialog.close();
    }
  }

  selectedStage(): number {
    return this.stage;
  }

  selectedOnlineStage(): number | "random" {
    return this.onlineStage.checked && this.pack() === DEFAULT_PACK ? this.stage : "random";
  }
}
