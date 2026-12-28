import type { Input, RoomMode, Seat, State } from "../src/model.js";
import { isRoomMode, seatsFor } from "../src/modes.js";
import { assertReplayStart, freezeReplayValue, replayChecksum } from "../src/replay.js";
import {
  REPLAY_CHUNK_TICKS, REPLAY_DIRECTIONS, REPLAY_MAP_VERSION, REPLAY_RULES_VERSION, REPLAY_VERSION,
} from "../src/replayTypes.js";
import type { ReplayChunk, ReplayInputRun, ReplayInputs, ReplayRecord, ReplaySummary } from "../src/replayTypes.js";
import { isReplayBattlefield, isReplayInput, readReplaySummary } from "../src/replayValidation.js";
import { isInteger } from "../src/stateValidation.js";

interface PendingChunk {
  checkpoint: State;
  length: number;
  timing: number[];
  inputs: ReplayInputRun[][];
}

function addTiming(timing: number[], length: number): void {
  const last = timing.length - 1;
  if (Math.sign(timing[last]) === Math.sign(length)) timing[last] += length;
  else timing.push(length);
}

export function appendReplayInput(runs: ReplayInputRun[], input?: Input): void {
  const lastIndex = runs.length - 1;
  const last = runs[lastIndex];
  if (!input) {
    if (last?.length === 1) runs[lastIndex] = [last[0] + 1];
    else runs.push([1]);
    return;
  }
  const action = REPLAY_DIRECTIONS.indexOf(input.dir) + (input.fire ? REPLAY_DIRECTIONS.length : 0);
  if (last?.length === 4 && last[1] === action && last[2] + last[0] === input.seq && last[3] === input.fireSeq) {
    runs[lastIndex] = [last[0] + 1, action, last[2], last[3]];
  } else {
    runs.push([1, action, input.seq, input.fireSeq]);
  }
}

/** Captures one private, in-progress round. Only completed rounds have a public summary. */
export class ReplayEncoder {
  readonly #mode: RoomMode;
  readonly #seats: readonly Seat[];
  readonly #initialStage: number | null;
  #state: State;
  #pending: PendingChunk;
  #timelineTick = 0;
  #chunkCount = 0;
  #completed: ReplayChunk[] = [];
  #finished = false;

  constructor(initial: State) {
    if (!isRoomMode(initial.mode)) throw new Error("Only online battle modes can be recorded.");
    assertReplayStart(initial);
    this.#mode = initial.mode;
    this.#seats = seatsFor(this.#mode);
    this.#initialStage = initial.campaign?.stage ?? null;
    this.#state = structuredClone(initial);
    this.#pending = this.#newChunk();
  }

  recordTick(inputs: ReplayInputs, next: State): void {
    this.#assertPlaying();
    if (next.mode !== this.#mode || next.tick !== this.#state.tick + 1
      || !isInteger(this.#timelineTick + 1)) throw new Error("Replay tick is not contiguous.");
    for (const [seat, input] of Object.entries(inputs)) {
      if (!this.#seats.some(id => id === seat) || !isReplayInput(input)) throw new Error("Invalid replay input.");
    }
    const { timing, inputs: streams } = this.#pending;
    for (const [index, seat] of this.#seats.entries()) appendReplayInput(streams[index], inputs[seat]);
    addTiming(timing, 1);
    this.#state = next;
    this.#advance(1);
  }

  recordPause(ticks = 1): void {
    this.#assertPlaying();
    if (!isInteger(ticks, 1) || !isInteger(this.#timelineTick + ticks)) throw new RangeError("Invalid replay pause.");
    while (ticks > 0) {
      const length = Math.min(ticks, REPLAY_CHUNK_TICKS - this.#pending.length);
      addTiming(this.#pending.timing, -length);
      this.#advance(length);
      ticks -= length;
    }
  }

  /** Transfers sealed chunks to a private spool. The final summary covers every sealed chunk. */
  drainChunks(): ReplayChunk[] {
    const chunks = this.#completed;
    this.#completed = [];
    return chunks;
  }

  finish(id: string, endedAt: number): ReplayRecord {
    const { phase, winner, score, coopScores, tick, campaign } = this.#state;
    if (this.#finished || phase === "playing") throw new Error("Only a completed round can be published once.");
    const summary: ReplaySummary = {
      version: REPLAY_VERSION, rulesVersion: REPLAY_RULES_VERSION, mapVersion: REPLAY_MAP_VERSION,
      id, endedAt, mode: this.#mode, seats: [...this.#seats],
      initialStage: this.#initialStage, finalStage: campaign?.stage ?? null, pack: campaign?.pack ?? null,
      outcome: phase, winner: winner ?? null, score, coopScores: structuredClone(coopScores ?? null),
      ticks: tick, pausedTicks: this.#timelineTick - tick,
      chunkCount: this.#chunkCount + (this.#pending.length > 0 ? 1 : 0),
    };
    readReplaySummary(summary);
    if (this.#pending.length > 0) this.#sealChunk();
    this.#finished = true;
    return freezeReplayValue({ summary, chunks: this.drainChunks() });
  }

  #assertPlaying(): void {
    if (this.#finished || this.#state.phase !== "playing") throw new Error("Replay round is already complete.");
  }

  #newChunk(): PendingChunk {
    return { checkpoint: structuredClone(this.#state), length: 0, timing: [], inputs: this.#seats.map(() => []) };
  }

  #advance(length: number): void {
    this.#timelineTick += length;
    this.#pending.length += length;
    if (this.#pending.length === REPLAY_CHUNK_TICKS) this.#sealChunk();
  }

  #sealChunk(): void {
    if (!isReplayBattlefield(this.#state, this.#mode)) throw new Error("Invalid replay end state.");
    const { checkpoint, length, timing, inputs } = this.#pending;
    const content: Omit<ReplayChunk, "streamChecksum"> = {
      version: REPLAY_VERSION, index: this.#chunkCount, startTick: this.#timelineTick - length,
      checkpoint, checkpointChecksum: replayChecksum(checkpoint), timing, inputs, checksum: replayChecksum(this.#state),
    };
    this.#completed.push(freezeReplayValue({ ...content, streamChecksum: replayChecksum(content) }));
    this.#chunkCount++;
    this.#pending = this.#newChunk();
  }
}
