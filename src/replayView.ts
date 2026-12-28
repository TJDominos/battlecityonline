import { element, text } from "./hud.js";
import { HZ } from "./model.js";
import type { State } from "./model.js";
import { isVersus } from "./modes.js";
import { replayChunkIndex } from "./replay.js";
import { loadReplayChunk, replayMessage } from "./replayApi.js";
import type { ReplayFrame, ReplayPlaybackChunk, ReplaySummary } from "./replayTypes.js";
import { startScene } from "./scene.js";
import { formatPoints, renderCoopScores } from "./scoreHud.js";

const TICK_MS = 1000 / HZ;
const RATES = new Set([.5, 1, 2, 4]);

export function replayTime(ticks: number, precise = false): string {
  const seconds = Math.floor(ticks / HZ);
  const hours = Math.floor(seconds / 3600);
  const minute = Math.floor(seconds / 60) % 60;
  const mm = hours ? `${hours}:${String(minute).padStart(2, "0")}` : String(minute);
  const ss = String(seconds % 60).padStart(2, "0");
  const fraction = String((ticks % HZ) * (100 / HZ)).padStart(2, "0");
  return `${mm}:${ss}${precise ? "." + fraction : ""}`;
}

function fieldStatus(state: State): string {
  const base = state.baseAlive ? "secure" : "lost";
  if (isVersus(state.mode)) return `Amber base ${base} · Cyan base ${state.enemyBaseAlive ? "secure" : "lost"}`;
  return `Stage ${state.campaign?.stage ?? 1} · Base ${base} · Team score ${formatPoints(state.score)} pts`;
}

export class ReplayView {
  private readonly slider = element<HTMLInputElement>("replay-position");
  private readonly toggle = element<HTMLButtonElement>("replay-toggle");
  private readonly speed = element<HTMLSelectElement>("replay-speed");
  private readonly retry = element<HTMLButtonElement>("replay-retry");
  private readonly status = element("replay-status");
  private readonly board = element("replay-arena");
  private readonly facts = element("replay-field-status");
  private readonly scores = element("replay-scores");
  private readonly total: number;
  private readonly listeners = new AbortController();
  private chunk?: ReplayPlaybackChunk;
  private load?: { index: number; controller: AbortController };
  private scene?: ReturnType<typeof startScene>;
  private frame?: ReplayFrame;
  private tick = 0;
  private target = 0;
  private running = true;
  private scrubbing = false;
  private rate = 1;
  private animation = 0;
  private last = 0;
  private credit = 0;
  private error = "";

  constructor(private readonly summary: ReplaySummary) {
    this.total = summary.ticks + summary.pausedTicks;
    const options = { signal: this.listeners.signal };
    this.slider.max = String(this.total);
    this.slider.addEventListener("input", () => this.seek(this.slider.valueAsNumber), options);
    this.slider.addEventListener("pointerdown", () => {
      this.scrubbing = true;
      this.resetClock();
    }, options);
    window.addEventListener("pointerup", () => this.resumeAfterDrag(), options);
    window.addEventListener("pointercancel", () => this.resumeAfterDrag(), options);
    this.toggle.addEventListener("click", () => this.togglePlayback(), options);
    this.speed.value = "1";
    this.speed.addEventListener("change", () => {
      const rate = Number(this.speed.value);
      if (RATES.has(rate)) this.rate = rate;
      this.resetClock();
      this.schedule();
    }, options);
    this.retry.addEventListener("click", () => this.seek(this.target), options);
    this.seek(0);
  }

  private resetClock(): void {
    cancelAnimationFrame(this.animation);
    this.animation = 0;
    this.last = 0;
    this.credit = 0;
  }

  private resumeAfterDrag(): void {
    this.scrubbing = false;
    this.schedule();
  }

  private schedule(): void {
    if (this.running && !this.scrubbing && !this.load && !this.error && !this.animation && this.tick < this.total) {
      this.animation = requestAnimationFrame(time => this.advance(time));
    }
  }

  private advance(time: number): void {
    this.animation = 0;
    if (!this.last) this.last = time;
    this.credit += Math.min(time - this.last, TICK_MS * 3) * this.rate / TICK_MS;
    this.last = time;
    const steps = Math.floor(this.credit);
    if (steps) {
      this.credit -= steps;
      this.goTo(Math.min(this.tick + steps, this.total));
    }
    this.schedule();
  }

  private togglePlayback(): void {
    this.running = !this.running;
    this.resetClock();
    if (this.running && this.target === this.total) this.seek(0);
    this.render();
    this.schedule();
  }

  private seek(tick: number): void {
    this.resetClock();
    this.error = "";
    this.goTo(tick);
    this.schedule();
  }

  private goTo(tick: number): void {
    this.target = tick;
    const index = replayChunkIndex(this.summary, tick);
    if (this.chunk?.index === index) {
      this.load?.controller.abort();
      this.load = undefined;
      this.showFrame(this.chunk.frameAt(tick), tick);
    } else if (this.load?.index !== index) {
      void this.loadSegment(index);
    }
    this.render();
  }

  private async loadSegment(index: number): Promise<void> {
    this.load?.controller.abort();
    this.resetClock();
    const controller = new AbortController();
    this.load = { index, controller };
    try {
      const chunk = await loadReplayChunk(this.summary, index, controller.signal);
      if (controller.signal.aborted) return;
      this.load = undefined;
      this.chunk = chunk;
      this.showFrame(chunk.frameAt(this.target), this.target);
      this.render();
      this.schedule();
    } catch (error) {
      if (controller.signal.aborted) return;
      this.load = undefined;
      this.error = replayMessage(error);
      this.render();
    }
  }

  private showFrame(frame: ReplayFrame, tick: number): void {
    this.frame = frame;
    this.tick = tick;
    if (tick === this.total) this.running = false;
    this.board.hidden = false;
    this.facts.hidden = false;
    text(this.facts, fieldStatus(frame.state));
    renderCoopScores(this.scores, frame.state.mode, frame.state.coopScores);
    this.scene ??= startScene(() => this.frame!.state, () => {}, () => undefined, this.board);
  }

  private render(): void {
    const finished = this.tick === this.total;
    const stamp = replayTime(this.target, true);
    const duration = replayTime(this.total, true);
    this.slider.value = String(this.target);
    this.slider.setAttribute("aria-valuetext", `${stamp} of ${duration}`);
    text(element("replay-time"), `${stamp} / ${duration}`);
    this.toggle.disabled = !!this.error;
    text(this.toggle, finished && !this.load ? "Replay from start" : this.running ? "Pause" : "Play");
    this.retry.hidden = !this.error;
    const [state, message] = this.presentation();
    this.status.dataset.state = state;
    text(this.status, message);
  }

  private presentation(): [string, string] {
    if (this.error) return ["error", this.error];
    if (this.load) return ["loading", "Loading replay segment…"];
    if (this.tick === this.total) return ["finished", "Replay finished."];
    if (this.frame?.paused) return ["reconnect", "Match paused while a player reconnects."];
    return this.running ? ["playing", "Playing replay"] : ["paused", "Playback paused."];
  }

  close(): void {
    this.load?.controller.abort();
    this.listeners.abort();
    this.resetClock();
    this.scene?.destroy(true);
    this.board.hidden = true;
    this.facts.hidden = true;
    renderCoopScores(this.scores, this.summary.mode);
  }
}
