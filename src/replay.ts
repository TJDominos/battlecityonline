import { denseArray } from "./classicValidation.js";
import type { Input, State } from "./model.js";
import { isRoomMode } from "./modes.js";
import { REPLAY_CHUNK_TICKS, REPLAY_DIRECTIONS } from "./replayTypes.js";
import type { ReplayChunk, ReplayFrame, ReplayInputRun, ReplayPlaybackChunk, ReplaySummary } from "./replayTypes.js";
import { isReplayBattlefield, readReplayChunk, readReplaySummary } from "./replayValidation.js";
import { createCampaign, step } from "./simulation.js";
import { isInteger, isRecord } from "./stateValidation.js";

export { readReplaySummary } from "./replayValidation.js";

/** Stable FNV-1a checksum for accidental corruption across JSON round trips. */
export function replayChecksum(value: unknown): string {
  const json = JSON.stringify(value, (_key, entry: unknown) => isRecord(entry)
    ? Object.fromEntries(Object.keys(entry).sort().map(key => [key, entry[key]])) : entry);
  let hash = 2166136261;
  for (let index = 0; index < json.length; index++) hash = Math.imul(hash ^ json.charCodeAt(index), 16777619);
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function freezeReplayValue<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeReplayValue(child);
    Object.freeze(value);
  }
  return value;
}

export function assertReplayStart(state: State): void {
  if (!isRoomMode(state.mode) || !isReplayBattlefield(state, state.mode) || state.tick !== 0
    || replayChecksum(state) !== replayChecksum(createCampaign(state.mode, state.seed, undefined, state.campaign?.firstStage))) {
    throw new Error("Invalid replay start.");
  }
}

export function replayChunkIndex(summary: ReplaySummary, timelineTick: number): number {
  if (!isInteger(timelineTick, 0, summary.ticks + summary.pausedTicks)) throw new RangeError("Replay tick is out of range.");
  return Math.min(Math.floor(timelineTick / REPLAY_CHUNK_TICKS), summary.chunkCount - 1);
}

function* slots(timing: readonly number[]): Generator<boolean> {
  for (const run of timing) {
    for (let slot = 0; slot < Math.abs(run); slot++) yield run < 0;
  }
}

function* seatInputs(runs: readonly ReplayInputRun[]): Generator<Input | undefined> {
  for (const run of runs) {
    for (let offset = 0; offset < run[0]; offset++) {
      if (run.length === 1) yield undefined;
      else {
        const [, action, seq, fireSeq] = run;
        yield {
          dir: REPLAY_DIRECTIONS[action % REPLAY_DIRECTIONS.length],
          fire: action >= REPLAY_DIRECTIONS.length,
          seq: seq + offset,
          fireSeq,
        };
      }
    }
  }
}

function replayFrames(chunk: ReplayChunk, summary: ReplaySummary): ReplayFrame[] {
  const streams = chunk.inputs.map(seatInputs);
  let state = freezeReplayValue(structuredClone(chunk.checkpoint));
  const frames: ReplayFrame[] = [];
  for (const paused of slots(chunk.timing)) {
    if (state.phase !== "playing") throw new Error("Replay continues past the match result.");
    frames.push({ state, paused });
    if (paused) continue;
    const inputs: Record<string, Input> = {};
    for (const [index, seat] of summary.seats.entries()) {
      const input = streams[index].next().value;
      if (input) inputs[seat] = input;
    }
    state = freezeReplayValue(step(state, inputs));
  }
  frames.push({ state, paused: false });
  return frames;
}

function matchesCoopScores(state: State, summary: ReplaySummary): boolean {
  const { coopScores } = state;
  if (summary.coopScores === null) return coopScores === undefined;
  const { bySeat, unassigned } = summary.coopScores;
  return coopScores !== undefined && coopScores.unassigned === unassigned
    && summary.seats.every(seat => coopScores.bySeat[seat] === bySeat[seat]);
}

function matchesResult(state: State, summary: ReplaySummary): boolean {
  return state.tick === summary.ticks && state.phase === summary.outcome && state.score === summary.score
    && (state.winner ?? null) === summary.winner && (state.campaign?.stage ?? null) === summary.finalStage
    && matchesCoopScores(state, summary);
}

function verifyChunkChecksums(chunk: ReplayChunk): void {
  const { streamChecksum, ...content } = chunk;
  if (streamChecksum !== replayChecksum(content) || chunk.checkpointChecksum !== replayChecksum(chunk.checkpoint)) {
    throw new Error("Replay chunk checksum mismatch.");
  }
}

export function openReplayChunk(summary: ReplaySummary, value: unknown, expectedIndex?: number): ReplayPlaybackChunk {
  readReplaySummary(summary);
  const chunk = readReplayChunk(summary, value);
  const { index, startTick } = chunk;
  if (expectedIndex !== undefined && index !== expectedIndex) throw new Error("Unexpected replay chunk index.");
  verifyChunkChecksums(chunk);
  if (index === 0) assertReplayStart(chunk.checkpoint);
  const frames = replayFrames(chunk, summary);
  const endTick = startTick + frames.length - 1;
  const end = frames[frames.length - 1].state;
  if (chunk.checksum !== replayChecksum(end) || !isReplayBattlefield(end, summary.mode)) {
    throw new Error("Replay end state checksum mismatch.");
  }
  const validEnd = index === summary.chunkCount - 1 ? matchesResult(end, summary) : end.phase === "playing";
  if (!validEnd) throw new Error("Replay result mismatch.");
  return {
    index, startTick, endTick,
    frameAt(timelineTick) {
      if (!isInteger(timelineTick, startTick, endTick)) throw new RangeError("Replay tick is outside this chunk.");
      return Object.freeze(frames[timelineTick - startTick]);
    },
  };
}

export function verifyReplayRecord(summary: ReplaySummary, chunks: readonly unknown[]): void {
  readReplaySummary(summary);
  if (!denseArray(chunks, summary.chunkCount) || chunks.length !== summary.chunkCount) {
    throw new Error("Incomplete replay chunks.");
  }
  let previousChecksum: string | undefined;
  for (const [index, value] of chunks.entries()) {
    const chunk = readReplayChunk(summary, value);
    if (previousChecksum !== undefined && chunk.checkpointChecksum !== previousChecksum) {
      throw new Error("Replay chunks are not contiguous.");
    }
    openReplayChunk(summary, chunk, index);
    previousChecksum = chunk.checksum;
  }
}
