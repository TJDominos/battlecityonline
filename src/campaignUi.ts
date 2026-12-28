import { element, text } from "./hud.js";
import { HZ } from "./model.js";
import type { State } from "./model.js";
import { isVersus } from "./modes.js";
import { readStagePack } from "./packReader.js";
import { LOCAL_SLOT_KEY, parseLocalSlot } from "./saveState.js";
import { DEFAULT_PACK, registerStagePack, STAGE_COUNT, stageName } from "./stages.js";
import { isRecord } from "./stateValidation.js";

const PACK_KEY = "ironwood.campaign.local";
const MAX_PACK_BYTES = 64 * 1024;
const STAGE_INTRO_TICKS = HZ;
type PackSource = { manifest: unknown; active: boolean };

function stageNumber(stage: number): string {
  return String(stage).padStart(2, "0");
}

export function renderContinueStage(stage?: number): void {
  const label = element("continue-stage");
  label.hidden = stage === undefined;
  text(label, stage === undefined ? "" : "Stage " + stageNumber(stage));
}

export function renderStage(state: State, visible: boolean): void {
  const stage = element("campaign-stage");
  const countdown = element("campaign-countdown");
  const campaign = visible ? state.campaign : undefined;
  stage.hidden = !campaign;
  countdown.hidden = true;
  if (!campaign) {
    text(element("field-name"), isVersus(state.mode) ? "Base battle" : "Battlefield");
    return;
  }
  text(stage, `Stage ${stageNumber(campaign.stage)} / ${STAGE_COUNT}`);
  text(element("field-name"), stageName(campaign.stage, campaign.pack));
  const opening = campaign.stage > 1 && state.tick - campaign.startTick < STAGE_INTRO_TICKS;
  const message = campaign.advanceTicks > 0
    ? `Cleared · Next in ${Math.ceil(campaign.advanceTicks / HZ)}s`
    : opening ? "New stage" : "";
  countdown.hidden = !message;
  text(countdown, message);
}

function readStoredPack(): PackSource | undefined {
  const raw = localStorage.getItem(PACK_KEY);
  if (!raw) return;
  const value: unknown = JSON.parse(raw);
  if (!isRecord(value) || typeof value.active !== "boolean") throw new Error("Saved pack settings are invalid.");
  return { manifest: value.manifest, active: value.active };
}

function savedPackId(): string | undefined {
  const raw = localStorage.getItem(LOCAL_SLOT_KEY);
  if (!raw) return;
  const slot = parseLocalSlot(raw);
  if (!isRecord(slot) || !isRecord(slot.data) || slot.data.resumable !== true) return;
  const state = slot.data.state;
  if (!isRecord(state) || !isRecord(state.campaign)) return;
  const pack = state.campaign.pack;
  return typeof pack === "string" && pack.startsWith("local-") ? pack : undefined;
}

export class CampaignPacks {
  private readonly panel = element("stage-pack-settings");
  private readonly file = element<HTMLInputElement>("stage-pack-file");
  private readonly choose = element<HTMLSelectElement>("stage-pack-select");
  private readonly status = element("stage-pack-status");
  private readonly standalone = window === window.parent;
  private stored?: PackSource;
  private packId?: string;

  constructor(private readonly inMenu: () => boolean, private readonly onPackChanged: () => void) {
    if (this.standalone) this.restore();
    this.renderChoice();
    this.file.addEventListener("change", () => { void this.readFile(); });
    this.choose.addEventListener("change", () => this.changeSelection());
  }

  private restore(): void {
    try {
      const saved = readStoredPack();
      if (saved) {
        this.packId = registerStagePack(saved.manifest);
        this.stored = saved;
      }
    } catch {
      this.report("The saved stage pack could not be loaded.");
    }
  }

  private report(message: string): void {
    this.status.hidden = !message;
    text(this.status, message);
  }

  private renderChoice(): void {
    this.choose.options[1].disabled = !this.stored;
    this.choose.value = this.stored?.active ? "local" : "built-in";
  }

  private persist(next: PackSource): void {
    localStorage.setItem(PACK_KEY, JSON.stringify(next));
    this.stored = next;
  }

  private async importPack(selected: File): Promise<void> {
    if (selected.size > MAX_PACK_BYTES) throw new Error("The stage pack must be 64 KB or smaller.");
    const content = await selected.text();
    if (!this.inMenu()) return;
    let manifest: unknown;
    try {
      manifest = JSON.parse(content);
    } catch {
      throw new Error("Choose a valid JSON stage pack.");
    }
    const candidate = readStagePack(manifest, STAGE_COUNT);
    const required = savedPackId();
    if (required && required !== candidate.id) throw new Error("Your saved solo run uses a different imported pack.");
    this.persist({ manifest, active: true });
    this.packId = registerStagePack(manifest);
    this.report("Imported stages selected for new local games.");
    this.onPackChanged();
  }

  private async readFile(): Promise<void> {
    const selected = this.file.files?.[0];
    if (!selected || !this.inMenu()) return;
    this.file.disabled = true;
    this.choose.disabled = true;
    this.report("Reading stage pack…");
    try {
      await this.importPack(selected);
    } catch (error) {
      this.report(error instanceof Error ? error.message : "The stage pack could not be imported.");
    } finally {
      this.file.value = "";
      this.file.disabled = false;
      this.choose.disabled = false;
      this.renderChoice();
    }
  }

  private changeSelection(): void {
    if (!this.stored || !this.inMenu()) return;
    try {
      const active = this.choose.value === "local";
      this.persist({ ...this.stored, active });
      this.report(active ? "New local games use imported stages." : "New local games use built-in stages.");
      this.onPackChanged();
    } catch {
      this.report("The stage selection could not be saved.");
    }
    this.renderChoice();
  }

  selected(): string {
    return this.stored?.active && this.packId ? this.packId : DEFAULT_PACK;
  }

  show(menu: boolean): void {
    this.panel.hidden = !menu || !this.standalone;
  }
}
