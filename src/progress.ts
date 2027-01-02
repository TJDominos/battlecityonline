import type { RuntimeStorage, SaveSyncEvent } from "#browser-sdk";
import { HZ } from "./model.js";
import type { State } from "./model.js";
import { LOCAL_SLOT_KEY, SCHEMA_VERSION, SLOT, captureCheckpoint, parseLocalSlot, readCheckpoint } from "./saveState.js";
import type { SoloCheckpoint } from "./saveState.js";
import { MEMORY_ONLY, REOPEN_TO_SAVE, lostStorageAuthority } from "./soloAccess.js";
import type { ProgressReady } from "./soloAccess.js";
import { hasStagePack } from "./stages.js";
import { isRecord } from "./stateValidation.js";

const AUTOSAVE_TICKS = 5 * HZ;
const CONFLICT = "Save conflict. Existing progress is preserved.";
const MIGRATION = "This save needs a game-data migration. Existing progress is preserved.";
const LOAD_FAILED = "Solo progress could not be loaded. Play continues without saving.";
const INVALID_SLOT = "Existing solo progress is invalid. Saving is paused.";
const LOCAL_SAVED = "Solo progress saved on this browser.";
const CLOUD_QUEUED = "Solo progress saved in the Player Shell. Cloud sync pending.";
const CLOUD_SYNCED = "Solo progress synced to the cloud.";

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
  private access: "solo" | "suspended" | "closed" = "solo";
  private generation = 0;
  private hostedStorage?: RuntimeStorage;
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
      if (this.access === "solo") this.storageFailed(error, LOAD_FAILED);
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
    this.pending = undefined;
    this.awaitingSync = undefined;
    this.publish(status);
  }

  private storageFailed(error: unknown, status: string): void {
    const code = isRecord(error) ? error.code : undefined;
    if (code === "SAVE_CONFLICT") this.stop(CONFLICT);
    else if (code === "SAVE_VERSION_UNSUPPORTED") this.stop(MIGRATION);
    else if (lostStorageAuthority(code)) this.retire();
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

  private async loadHosted(storage: RuntimeStorage): Promise<void> {
    this.hostedStorage = storage;
    const generation = this.generation;
    const target = { kind: "host", storage } as const;
    let loadingIssue: SaveSyncEvent | undefined;
    storage.onSyncStatusChanged(event => {
      if (generation !== this.generation || event.slotId !== SLOT) return;
      if (this.source === target) this.syncStatus(event);
      else if (event.status === "conflict" || event.status === "migration-required") loadingIssue = event;
    });
    try {
      const value = await storage.getProgress({ slotId: SLOT });
      if (generation !== this.generation) return;
      this.access = "solo";
      this.source = target;
      if (loadingIssue) this.syncStatus(loadingIssue);
      this.loadSlot(value);
    } catch (error) {
      if (generation !== this.generation) return;
      if (this.access === "suspended") this.retire();
      else this.storageFailed(error, LOAD_FAILED);
    }
  }

  private async load({ hosted, standalone = !hosted, storage }: ProgressReady): Promise<void> {
    if (this.access !== "solo") return;
    if (!standalone) {
      if (storage) await this.loadHosted(storage);
      else this.publish(MEMORY_ONLY);
      return;
    }
    const local = window.localStorage;
    const existing = local.getItem(LOCAL_SLOT_KEY);
    this.source = { kind: "local", storage: local, original: existing };
    this.loadSlot(existing === null ? null : parseLocalSlot(existing));
  }

  private invalidate(access: "suspended" | "closed", status: string): void {
    this.access = access;
    this.generation++;
    this.sequence++;
    this.lastTerminal = 0;
    this.lastObserved = undefined;
    this.checkpoint = undefined;
    this.hostedStorage?.onSyncStatusChanged(null);
    this.stop(status);
  }

  suspend(): { settled?: Promise<void> } | undefined {
    if (this.access !== "solo") return;
    const settled = this.loaded ? this.writing : undefined;
    this.invalidate("suspended", "Solo saving is paused while opening multiplayer.");
    return { settled };
  }

  restore(storage: RuntimeStorage): void {
    if (this.access !== "suspended") return;
    this.publish("Checking solo progress…");
    void this.loadHosted(storage);
  }

  retire(): void {
    if (this.access !== "closed") this.invalidate("closed", REOPEN_TO_SAVE);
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

  private async writeHosted(target: Extract<ProgressSource, { kind: "host" }>, write: Write): Promise<void> {
    const { storage } = target;
    this.awaitingSync = undefined;
    const result = await storage.saveProgress(write.checkpoint.input);
    if (target !== this.source) return;
    this.remember(write);
    this.awaitingSync = result.status === "queued" ? write.checkpoint : undefined;
    this.publish(this.awaitingSync ? CLOUD_QUEUED : CLOUD_SYNCED);
    if (!write.flush || target !== this.source) return;
    try {
      const flushed = await storage.flush();
      if (target !== this.source) return;
      if (flushed.conflicts) this.stop(CONFLICT);
      else if (this.awaitingSync && flushed.pending === 0) {
        this.awaitingSync = undefined;
        this.publish(CLOUD_SYNCED);
      }
    } catch (error) {
      if (target === this.source) this.storageFailed(error, "Solo progress was saved, but cloud sync failed.");
    }
  }

  private async write(target: ProgressSource, write: Write): Promise<void> {
    try {
      if (target.kind === "local") this.writeLocal(target, write);
      else await this.writeHosted(target, write);
    } catch (error) {
      if (target === this.source) this.storageFailed(error, "Solo progress could not be saved.");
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
    if (state.mode !== "solo" || this.access !== "solo") return Promise.resolve();
    const saved = captureCheckpoint(state, !this.loaded || this.source?.kind === "local");
    if (!saved) {
      if (this.source) this.publish("Solo progress could not be saved.");
      return Promise.resolve();
    }
    const sequence = ++this.sequence;
    if (!this.loaded && state.campaign?.pack.startsWith("local-")) {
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

  async resumeAuthorized(): Promise<State | undefined> {
    const storage = this.hostedStorage;
    if (!storage) return this.resume();
    if (!this.checkpoint || this.access !== "solo") return;
    const generation = this.generation;
    try {
      const value = await storage.getProgress({ slotId: SLOT });
      if (generation !== this.generation) return;
      this.checkpoint = undefined;
      this.loadSlot(value);
      return this.resume();
    } catch (error) {
      if (generation === this.generation) this.retire();
    }
  }

  observe(state: State): void {
    if (state.mode !== "solo" || this.access !== "solo") return;
    const previous = this.lastObserved;
    this.lastObserved = state;
    if (state.phase !== "playing") {
      if (previous?.phase !== state.phase || previous.tick !== state.tick) void this.requestWrite(state, false);
      return;
    }
    if (previous && (previous.phase !== "playing" || state.tick < previous.tick)) this.nextAutosave = AUTOSAVE_TICKS;
    const atStageStart = state.campaign && state.campaign.startTick > 0 && state.campaign.startTick === state.tick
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
    resumeAuthorized: () => progress.resumeAuthorized(),
    suspend: () => progress.suspend(),
    restore: (storage: RuntimeStorage) => progress.restore(storage),
    retire: () => progress.retire(),
    observe: (state: State) => progress.observe(state),
    save: (state: State) => progress.save(state),
  };
}
