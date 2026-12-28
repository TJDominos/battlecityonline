import { HZ } from "./model.js";
import type { CoopScores, Input, Phase, RoomMode, Seat, State, Team } from "./model.js";

export const REPLAY_VERSION = 2;
export const REPLAY_RULES_VERSION = 2;
export const REPLAY_MAP_VERSION = 1;
export const REPLAY_CHUNK_TICKS = 20 * HZ;
export const REPLAY_MAX_CHUNK_BYTES = 256 * 1024;

// A wire contract. Keep this order stable across changes to the simulation.
export const REPLAY_DIRECTIONS = [null, "up", "down", "left", "right"] as const;
export type ReplayInputs = Readonly<Partial<Record<Seat, Input>>>;

export interface ReplaySummary {
  version: typeof REPLAY_VERSION;
  rulesVersion: typeof REPLAY_RULES_VERSION;
  mapVersion: typeof REPLAY_MAP_VERSION;
  id: string;
  mode: RoomMode;
  seats: readonly Seat[];
  initialStage: number | null;
  finalStage: number | null;
  pack: string | null;
  outcome: Exclude<Phase, "playing">;
  winner: Team | null;
  score: number;
  coopScores: CoopScores | null;
  /** UTC Unix time in milliseconds. */
  endedAt: number;
  /** Simulation ticks. Pauses do not advance them. */
  ticks: number;
  /** Slots on the 20 Hz playback timeline in which simulation was paused. */
  pausedTicks: number;
  chunkCount: number;
}

/** A missing-input run or an action with consecutive seq values and fixed fireSeq. */
export type ReplayInputRun = readonly [ticks: number]
  | readonly [ticks: number, action: number, seq: number, fireSeq: number];

export interface ReplayChunk {
  version: typeof REPLAY_VERSION;
  index: number;
  /** Offset on the timeline, including pauses. */
  startTick: number;
  checkpoint: State;
  checkpointChecksum: string;
  /** Consecutive active slots are positive; consecutive paused slots are negative. */
  timing: readonly number[];
  /** In roster order. These runs cover only active ticks. */
  inputs: readonly (readonly ReplayInputRun[])[];
  /** Checksum of the authoritative end state. */
  checksum: string;
  /** Checksum of all other chunk fields, including input and pause timing. */
  streamChecksum: string;
}

export interface ReplayRecord {
  summary: ReplaySummary;
  chunks: readonly ReplayChunk[];
}

export interface ReplayFrame {
  state: State;
  /** The interval immediately following this frame is paused. */
  paused: boolean;
}

export interface ReplayPlaybackChunk {
  index: number;
  startTick: number;
  /** Final reconstructed frame. Use replayChunkIndex to select the next segment at a shared boundary. */
  endTick: number;
  frameAt(timelineTick: number): ReplayFrame;
}
