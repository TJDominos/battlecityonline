import type { RuntimeStorage, SaveSyncEvent } from "#browser-sdk";
import { HZ } from "./model.js";
import type { State } from "./model.js";
import { LOCAL_SLOT_KEY, SCHEMA_VERSION, SLOT, captureCheckpoint, parseLocalSlot, readCheckpoint } from "./saveState.js";
import type { SoloCheckpoint } from "./saveState.js";
import { DEFAULT_PACK, hasStagePack } from "./stages.js";
import { isRecord } from "./stateValidation.js";

const AUTOSAVE_TICKS = 5 * HZ;
const CONFLICT = "Save conflict. Existing progress is preserved.";
const MIGRATION = "This save needs a game-data migration. Existing progress is preserved.";
const LOAD_FAILED = "Solo progress could not be loaded. Saving is paused.";
const INVALID_SLOT = "Existing solo progress is invalid. Saving is paused.";
const LOCAL_SAVED = "Solo progress saved on this browser.";
const CLOUD_QUEUED = "Solo progress saved in the Player Shell. Cloud sync pending.";
const CLOUD_SYNCED = "Solo progress synced to the cloud.";

type ProgressReady = { hosted: boolean; storage?: RuntimeStorage };
type ProgressSource =
  | { kind: "local"; storage: Storage; original: string | null }
  | { kind: "host"; storage: RuntimeStorage };
type Write = { checkpoint: SoloCheckpoint; sequence: number; flush: boolean };

function sameSnapshot(left: unknown, right: unknown): boolean {
  const ordered = (_key: string, value: unknown) => isRecord(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
    : value;
  return JSON.stringify(left, ordered) === JSON.stringify(right, ordered);
}

class SoloProgress {
  private source?: ProgressSource;
  private checkpoint?: State;
  private loaded = false;
  private message = "Loading solo progress…";
  private pending?: Write;
  private writing?: Promise<void>;
  private awaitingSync?: SoloCheckpoint;
  private sequence = 0;
  private lastTerminal = 0;
  private nextAutosave = AUTOSAVE_TICKS;
  private lastObserved?: State;
  private readonly initialized: Promise<void>;

  constructor(
    ready: Promise<ProgressReady>,
    private readonly onChange: (message: string, canContinue: boolean, canSave: boolean, stage?: number) => void,
  ) {
    this.initialized = ready.then(platform => this.load(platform)).catch((error: unknown) => {
      this.storageFailed(error, LOAD_FAILED);
      this.source = undefined;
    }).then(() => {
      this.loaded = true;
      this.publish();
    });
  }

  private publish(status = this.message): void {
    this.message = status;
    this.onChange(this.message, this.checkpoint !== undefined, this.loaded && this.source !== undefined,
      this.checkpoint?.campaign?.stage);
  }

  private stop(status: string): void {
    this.source = undefined;
    this.awaitingSync = undefined;
    this.publish(status);
  }

  private storageFailed(error: unknown, status: string): void {
    const code = isRecord(error) ? error.code : undefined;
    if (code === "SAVE_CONFLICT") this.stop(CONFLICT);
    else if (code === "SAVE_VERSION_UNSUPPORTED") this.stop(MIGRATION);
    else this.publish(status);
  }

  private syncStatus(event: SaveSyncEvent): void {
    if (event.slotId !== SLOT || !this.source) return;
    if (event.status === "conflict") this.stop(CONFLICT);
    else if (event.status === "migration-required") this.stop(MIGRATION);
    else if (event.status === "error") this.publish("Solo progress could not sync.");
    else if (!this.writing && this.awaitingSync && event.current && readCheckpoint(event.current)
      && sameSnapshot(event.current.data, this.awaitingSync.input.data)) {
      this.awaitingSync = undefined;
      this.publish(CLOUD_SYNCED);
    }
  }

  private loadSlot(value: unknown): void {
    if (value === null) {
      if (this.source) this.publish(this.source.kind === "local" ? "No local solo save yet." : "No solo save yet.");
      return;
    }
    const restored = readCheckpoint(value, this.source?.kind === "local");
    if (!restored) {
      if (this.source) this.stop(isRecord(value) && value.schemaVersion !== undefined
        && value.schemaVersion !== SCHEMA_VERSION ? MIGRATION : INVALID_SLOT);
      return;
    }
    if (this.lastTerminal === 0 && restored.phase === "playing") this.checkpoint = structuredClone(restored);
    if (!this.source || this.lastTerminal > 0) this.publish();
    else this.publish(this.checkpoint ? "Solo progress is ready to continue." : "The saved solo run is complete.");
  }

  private async load({ hosted, storage }: ProgressReady): Promise<void> {
    if (hosted) {
      if (!storage) {
        this.publish("Solo saving is unavailable in this mode.");
        return;
      }
      this.source = { kind: "host", storage };
      storage.onSyncStatusChanged(event => this.syncStatus(event));
      this.loadSlot(await storage.getProgress({ slotId: SLOT }));
      return;
    }
    const local = window.localStorage;
    const existing = local.getItem(LOCAL_SLOT_KEY);
    this.source = { kind: "local", storage: local, original: existing };
    this.loadSlot(existing === null ? null : parseLocalSlot(existing));
  }

  private remember(write: Write): void {
    if (write.sequence > this.lastTerminal && write.checkpoint.state.phase === "playing") {
      this.checkpoint = write.checkpoint.state;
    }
  }

  private writeLocal(target: Extract<ProgressSource, { kind: "local" }>, write: Write): void {
    if (target.storage.getItem(LOCAL_SLOT_KEY) !== target.original) {
      this.stop(CONFLICT);
      return;
    }
    const next = JSON.stringify(write.checkpoint.input);
    target.storage.setItem(LOCAL_SLOT_KEY, next);
    target.original = next;
    this.remember(write);
    this.publish(LOCAL_SAVED);
  }

  private async writeHosted(storage: RuntimeStorage, write: Write): Promise<void> {
    this.awaitingSync = undefined;
    const result = await storage.saveProgress(write.checkpoint.input);
    if (!this.source) return;
    this.remember(write);
    this.awaitingSync = result.status === "queued" ? write.checkpoint : undefined;
    this.publish(this.awaitingSync ? CLOUD_QUEUED : CLOUD_SYNCED);
    if (!write.flush || !this.source) return;
    try {
      const flushed = await storage.flush();
      if (!this.source) return;
      if (flushed.conflicts) this.stop(CONFLICT);
      else if (this.awaitingSync && flushed.pending === 0) {
        this.awaitingSync = undefined;
        this.publish(CLOUD_SYNCED);
      }
    } catch (error) {
      this.storageFailed(error, "Solo progress was saved, but cloud sync failed.");
    }
  }

  private async write(target: ProgressSource, write: Write): Promise<void> {
    try {
      if (target.kind === "local") this.writeLocal(target, write);
      else await this.writeHosted(target.storage, write);
    } catch (error) {
      this.storageFailed(error, "Solo progress could not be saved.");
    }
  }

  private async drain(): Promise<void> {
    try {
      while (this.pending && this.source) {
        const write = this.pending;
        this.pending = undefined;
        await this.write(this.source, write);
      }
    } finally {
      this.pending = undefined;
      this.writing = undefined;
    }
  }

  private requestWrite(state: State, flush: boolean): Promise<void> {
    if (state.mode !== "solo") return Promise.resolve();
    const saved = captureCheckpoint(state, !this.loaded || this.source?.kind === "local");
    if (!saved) {
      if (this.source) this.publish("Solo progress could not be saved.");
      return Promise.resolve();
    }
    const sequence = ++this.sequence;
    if (!this.loaded && state.campaign && state.campaign.pack !== DEFAULT_PACK) {
      return this.initialized.then(() => {
        if (sequence === this.sequence && this.source?.kind === "local") return this.queue(saved, sequence, flush);
      });
    }
    return this.queue(saved, sequence, flush);
  }

  private queue(saved: SoloCheckpoint, sequence: number, flush: boolean): Promise<void> {
    if (!this.loaded || this.source) {
      this.pending = { checkpoint: saved, sequence, flush: flush || this.pending?.flush === true };
      this.writing ??= this.initialized.then(() => this.drain());
    }
    if (saved.state.phase !== "playing") {
      this.lastTerminal = sequence;
      this.checkpoint = undefined;
      this.publish();
    }
    return this.writing ?? Promise.resolve();
  }

  resume(): State | undefined {
    if (!this.checkpoint) return;
    if (this.checkpoint.campaign && !hasStagePack(this.checkpoint.campaign.pack)) return;
    this.lastObserved = this.checkpoint;
    this.nextAutosave = this.checkpoint.tick + AUTOSAVE_TICKS;
    return structuredClone(this.checkpoint);
  }

  observe(state: State): void {
    if (state.mode !== "solo") return;
    const previous = this.lastObserved;
    this.lastObserved = state;
    if (state.phase !== "playing") {
      if (previous?.phase !== state.phase || previous.tick !== state.tick) void this.requestWrite(state, false);
      return;
    }
    if (previous && (previous.phase !== "playing" || state.tick < previous.tick)) this.nextAutosave = AUTOSAVE_TICKS;
    const atStageStart = state.campaign && state.campaign.stage > 1 && state.campaign.startTick === state.tick
      && (previous?.tick !== state.tick || previous.campaign?.stage !== state.campaign.stage);
    if (!atStageStart && state.tick < this.nextAutosave) return;
    this.nextAutosave = state.tick + AUTOSAVE_TICKS;
    if (!this.loaded || this.source) void this.requestWrite(state, false);
  }

  save(state: State): Promise<void> {
    return this.requestWrite(state, true);
  }
}

export function createProgress(
  ready: Promise<ProgressReady>,
  onChange: (message: string, canContinue: boolean, canSave: boolean, stage?: number) => void,
) {
  const progress = new SoloProgress(ready, onChange);
  return {
    resume: () => progress.resume(),
    observe: (state: State) => progress.observe(state),
    save: (state: State) => progress.save(state),
  };
}
