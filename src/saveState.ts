import type { JsonValue, SaveProgressInput, SaveSummary } from "#browser-sdk";
import {
  MAX_TRANSIENTS, PLAYER_KEYS, STATE_KEYS, TANK_KEYS, allowedKeys, defenseEnemy, defensePhase,
  defensePlayer, defenseTerrain, defenseTransients, denseArray, onField, roomForTank,
} from "./classicValidation.js";
import { POINTS_PER_ENEMY, STARTING_LIVES } from "./defense.js";
import { HZ, ROWS } from "./model.js";
import type { State, Tank } from "./model.js";
import { isBattlefield, isRecord } from "./stateValidation.js";

export const SLOT = "auto";
export const SCHEMA_VERSION = 1;
export const LOCAL_SLOT_KEY = "ironwood.progress.auto";
const SAVE_SIZE_LIMIT = 64 * 1024;
const ENVELOPE_OVERHEAD = 1024;
const INITIAL_REMAINING = 9;
const TOTAL_ENEMIES = INITIAL_REMAINING + 2;
const MAX_ENEMIES_ON_FIELD = 3;
const ENEMY_ID = /^e(?:[12]|1[1-9])$/;
const LEGACY_PLAYER_KEYS = [...PLAYER_KEYS, "starShieldTicks"];

export interface SoloCheckpoint {
  state: State;
  input: SaveProgressInput;
}

function resumableSequences(player: Tank): boolean {
  return player.lastSeq < Number.MAX_SAFE_INTEGER && player.lastFireSeq < Number.MAX_SAFE_INTEGER;
}

function soloPlayer(player: Tank, tiles: readonly string[]): boolean {
  return allowedKeys(player, LEGACY_PLAYER_KEYS) && roomForTank(tiles, player)
    && player.lives <= STARTING_LIVES && defensePlayer(player);
}

function soloEnemies(state: State): boolean {
  return new Set(state.enemies.map(enemy => enemy.id)).size === state.enemies.length
    && state.enemies.every(enemy => allowedKeys(enemy, TANK_KEYS) && ENEMY_ID.test(enemy.id)
      && defenseEnemy(enemy, state.tiles));
}

function soloTransients(state: State): boolean {
  return defenseTransients(state) && state.bullets.every(bullet => onField(bullet)
    && allowedKeys(bullet, ["x", "y", "dir", "owner"]) && (bullet.owner === "p1" || ENEMY_ID.test(bullet.owner)));
}

function legacySoloShape(value: Record<string, unknown>): boolean {
  return allowedKeys(value, STATE_KEYS)
    && denseArray(value.tiles, ROWS) && denseArray(value.players, 1) && denseArray(value.enemies, MAX_ENEMIES_ON_FIELD)
    && denseArray(value.pickups, 1) && denseArray(value.bullets, MAX_TRANSIENTS) && denseArray(value.effects, MAX_TRANSIENTS);
}

function legacySoloState(value: State): boolean {
  return value.remaining <= INITIAL_REMAINING && value.score <= TOTAL_ENEMIES * POINTS_PER_ENEMY
    && defenseTerrain(value.tiles) && soloPlayer(value.players[0], value.tiles)
    && soloEnemies(value) && defensePhase(value) && soloTransients(value);
}

function isSoloState(value: unknown, allowLocalCampaign: boolean): value is State {
  return isRecord(value) && ("classic" in value || legacySoloShape(value))
    && isBattlefield(value, "solo", allowLocalCampaign)
    && resumableSequences(value.players[0]) && (value.classic !== undefined || legacySoloState(value));
}

function summarize(state: State): SaveSummary {
  const fullClear = state.phase === "won" && (state.campaign?.firstStage ?? 1) === 1;
  return {
    level: state.players[0].level ?? 1,
    score: state.score,
    playTimeSec: Math.floor(state.tick / HZ),
    milestones: fullClear ? ["solo_cleared"] : [],
    leaderboards: [],
  };
}

function withinSize(serialized: string, limit: number): boolean {
  return serialized.length <= limit && new TextEncoder().encode(serialized).byteLength <= limit;
}

export function parseLocalSlot(serialized: string): unknown {
  if (!withinSize(serialized, SAVE_SIZE_LIMIT)) return undefined;
  try {
    return JSON.parse(serialized) ?? undefined;
  } catch {
    return undefined;
  }
}

export function readCheckpoint(value: unknown, allowLocalCampaign = false): State | undefined {
  if (!isRecord(value) || value.slotId !== SLOT || value.schemaVersion !== SCHEMA_VERSION) return;
  const data = value.data;
  if (!isRecord(data) || !allowedKeys(data, ["resumable", "state"]) || !isSoloState(data.state, allowLocalCampaign)) return;
  if (data.resumable !== (data.state.phase === "playing")) return;
  return data.state;
}

export function captureCheckpoint(state: State, allowLocalCampaign = false): SoloCheckpoint | undefined {
  if (!isSoloState(state, allowLocalCampaign)) return;
  const serialized = JSON.stringify({ resumable: state.phase === "playing", state });
  if (!withinSize(serialized, SAVE_SIZE_LIMIT - ENVELOPE_OVERHEAD)) return;
  const data = JSON.parse(serialized) as JsonValue;
  const input: SaveProgressInput = { slotId: SLOT, schemaVersion: SCHEMA_VERSION, summary: summarize(state), data };
  const captured = readCheckpoint(input, allowLocalCampaign);
  if (captured) return { state: captured, input };
}
