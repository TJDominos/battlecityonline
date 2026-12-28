import { MAX_TRANSIENTS, PLAYER_KEYS, STATE_KEYS, allowedKeys, denseArray, onField } from "./classicValidation.js";
import { ROWS } from "./model.js";
import type { Input, RoomMode, State } from "./model.js";
import { isRoomMode, isVersus, seatsFor } from "./modes.js";
import {
  REPLAY_CHUNK_TICKS, REPLAY_DIRECTIONS, REPLAY_MAP_VERSION, REPLAY_RULES_VERSION, REPLAY_VERSION,
} from "./replayTypes.js";
import type { ReplayChunk, ReplaySummary } from "./replayTypes.js";
import { DEFAULT_PACK, STAGE_COUNT } from "./stages.js";
import { isBattlefield, isInteger, isRecord } from "./stateValidation.js";

const SUMMARY_KEYS = [
  "version", "rulesVersion", "mapVersion", "id", "mode", "seats", "initialStage", "finalStage", "pack",
  "outcome", "winner", "score", "endedAt", "ticks", "pausedTicks", "chunkCount",
];
const CHUNK_KEYS = [
  "version", "index", "startTick", "checkpoint", "checkpointChecksum", "timing", "inputs", "checksum", "streamChecksum",
];
const VERSUS_STATE_KEYS = [...STATE_KEYS, "enemyBaseAlive", "winner"];
const VERSUS_PLAYER_KEYS = [...PLAYER_KEYS, "respawnTicks", "shieldTicks", "starShieldTicks"];
const VERSUS_SHELL_KEYS = ["x", "y", "dir", "owner"];
const EFFECT_KEYS = ["x", "y", "ttl"];
const PICKUP_KEYS = [...EFFECT_KEYS, "kind"];
const CHECKSUM = /^[0-9a-f]{8}$/;
const RECORD_ID = /^[0-9a-f]{64}$/;
const MAX_UNIX_MILLISECONDS = 8_640_000_000_000_000;

function hasKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function exactRoster(value: unknown, mode: RoomMode): boolean {
  const seats = seatsFor(mode);
  return Array.isArray(value) && denseArray(value, seats.length) && value.length === seats.length
    && seats.every((seat, index) => value[index] === seat);
}

function summaryResult(value: Record<string, unknown>, mode: RoomMode): boolean {
  const { initialStage, finalStage, pack, outcome, winner } = value;
  if (isVersus(mode)) {
    return initialStage === null && finalStage === null && pack === null
      && (outcome === "draw" ? winner === null : outcome === "won" && (winner === "amber" || winner === "cyan"));
  }
  return isInteger(initialStage, 1, STAGE_COUNT) && isInteger(finalStage, Number(initialStage), STAGE_COUNT)
    && pack === DEFAULT_PACK && winner === null
    && (outcome === "lost" || (outcome === "won" && finalStage === STAGE_COUNT));
}

function summaryTiming(value: Record<string, unknown>): boolean {
  const { ticks, pausedTicks, chunkCount } = value;
  if (!isInteger(ticks, 1) || !isInteger(pausedTicks)) return false;
  const length = Number(ticks) + Number(pausedTicks);
  return Number.isSafeInteger(length) && chunkCount === Math.ceil(length / REPLAY_CHUNK_TICKS);
}

export function readReplaySummary(value: unknown): ReplaySummary {
  if (!isRecord(value)) throw new Error("Invalid replay summary.");
  if (value.version !== REPLAY_VERSION || value.mapVersion !== REPLAY_MAP_VERSION
    || value.rulesVersion !== REPLAY_RULES_VERSION) throw new Error("Unsupported replay version.");
  if (!hasKeys(value, SUMMARY_KEYS) || typeof value.id !== "string" || value.id.length !== 64
    || !RECORD_ID.test(value.id) || !isRoomMode(value.mode)
    || !exactRoster(value.seats, value.mode) || !summaryResult(value, value.mode) || !summaryTiming(value)
    || !isInteger(value.endedAt, 0, MAX_UNIX_MILLISECONDS) || !isInteger(value.score)) throw new Error("Invalid replay summary.");
  return value as unknown as ReplaySummary;
}

function versusFields(state: State): boolean {
  const seats = seatsFor(state.mode);
  return allowedKeys(state, VERSUS_STATE_KEYS) && denseArray(state.players, seats.length)
    && denseArray(state.enemies, 0) && denseArray(state.pickups, 1)
    && denseArray(state.bullets, MAX_TRANSIENTS) && denseArray(state.effects, MAX_TRANSIENTS)
    && state.players.every(player => allowedKeys(player, VERSUS_PLAYER_KEYS) && onField(player))
    && state.bullets.every(bullet => allowedKeys(bullet, VERSUS_SHELL_KEYS) && onField(bullet)
      && seats.some(seat => seat === bullet.owner))
    && state.effects.every(effect => allowedKeys(effect, EFFECT_KEYS) && onField(effect))
    && state.pickups.every(pickup => allowedKeys(pickup, PICKUP_KEYS) && onField(pickup));
}

function boundedBattlefield(value: Record<string, unknown>, mode: RoomMode): boolean {
  return denseArray(value.tiles, ROWS) && denseArray(value.players, seatsFor(mode).length)
    && denseArray(value.enemies, MAX_TRANSIENTS) && denseArray(value.bullets, MAX_TRANSIENTS)
    && denseArray(value.effects, MAX_TRANSIENTS) && denseArray(value.pickups, 1);
}

export function isReplayBattlefield(value: unknown, mode: RoomMode): value is State {
  if (!isRecord(value) || !boundedBattlefield(value, mode) || !isBattlefield(value, mode)) return false;
  return isVersus(mode) ? versusFields(value) : value.campaign?.pack === DEFAULT_PACK;
}

export function isReplayInput(value: unknown): value is Input {
  return isRecord(value) && hasKeys(value, ["dir", "fire", "seq", "fireSeq"])
    && REPLAY_DIRECTIONS.some(direction => direction === value.dir) && typeof value.fire === "boolean"
    && isInteger(value.seq) && isInteger(value.fireSeq, -1);
}

function activeLength(value: unknown, length: number): number {
  if (!Array.isArray(value) || !denseArray(value, length)) throw new Error("Invalid replay timing.");
  let total = 0;
  let active = 0;
  let previous = 0;
  for (const run of value) {
    if (!isInteger(run, -length, length) || run === 0 || Math.sign(run) === Math.sign(previous)) {
      throw new Error("Invalid replay timing.");
    }
    previous = run;
    total += Math.abs(run);
    active += Math.max(0, run);
  }
  if (total !== length) throw new Error("Invalid replay timing.");
  return active;
}

function inputRunLength(value: unknown, maximum: number): number {
  if (!Array.isArray(value) || !denseArray(value, 4)) throw new Error("Invalid replay input run.");
  const [ticks, action, seq, fireSeq] = value;
  if (!isInteger(ticks, 1, maximum)) throw new Error("Invalid replay input run.");
  if (value.length === 1) return ticks;
  if (value.length !== 4 || !isInteger(action, 0, REPLAY_DIRECTIONS.length * 2 - 1)
    || !isInteger(seq, 0, Number.MAX_SAFE_INTEGER - (ticks - 1)) || !isInteger(fireSeq, -1)) {
    throw new Error("Invalid replay input run.");
  }
  return ticks;
}

function validInputs(value: unknown, seats: number, active: number): boolean {
  return Array.isArray(value) && denseArray(value, seats) && value.length === seats
    && value.every(runs => Array.isArray(runs) && denseArray(runs, active)
      && runs.reduce((total, run) => total + inputRunLength(run, active), 0) === active);
}

function isChecksum(value: unknown): value is string {
  return typeof value === "string" && value.length === 8 && CHECKSUM.test(value);
}

function validCheckpoint(value: unknown, summary: ReplaySummary, startTick: number, active: number, length: number): boolean {
  return isReplayBattlefield(value, summary.mode) && value.phase === "playing"
    && (value.campaign?.firstStage ?? (value.campaign ? 1 : null)) === summary.initialStage
    && (value.campaign?.stage ?? 0) <= (summary.finalStage ?? 0)
    && value.tick <= startTick && startTick - value.tick + (length - active) <= summary.pausedTicks
    && value.tick + active <= summary.ticks;
}

export function readReplayChunk(summary: ReplaySummary, value: unknown): ReplayChunk {
  if (!isRecord(value)) throw new Error("Invalid replay chunk.");
  if (value.version !== REPLAY_VERSION) throw new Error("Unsupported replay version.");
  if (!hasKeys(value, CHUNK_KEYS) || !isInteger(value.index, 0, summary.chunkCount - 1)
    || value.startTick !== Number(value.index) * REPLAY_CHUNK_TICKS
    || !isChecksum(value.checksum) || !isChecksum(value.checkpointChecksum) || !isChecksum(value.streamChecksum)) {
    throw new Error("Invalid replay chunk.");
  }
  const startTick = Number(value.startTick);
  const length = Math.min(REPLAY_CHUNK_TICKS, summary.ticks + summary.pausedTicks - startTick);
  const active = activeLength(value.timing, length);
  if (!validCheckpoint(value.checkpoint, summary, startTick, active, length)
    || !validInputs(value.inputs, summary.seats.length, active)) throw new Error("Invalid replay chunk.");
  return value as unknown as ReplayChunk;
}
