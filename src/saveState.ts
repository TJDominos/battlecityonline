import type { JsonValue, SaveProgressInput, SaveSummary } from "#browser-sdk";
import { MAP, TANK_RADIUS, cellAt, passable } from "./arena.js";
import { STARTING_LIVES, defenseLoss } from "./defense.js";
import { COLS, HZ, ROWS, TILE } from "./model.js";
import type { State, Tank } from "./model.js";
import { isBattlefield, isInteger, isRecord } from "./stateValidation.js";

export const SLOT = "auto";
export const SCHEMA_VERSION = 1;
export const LOCAL_SLOT_KEY = "ironwood.progress.auto";
const SAVE_SIZE_LIMIT = 64 * 1024;
const ENVELOPE_OVERHEAD = 1024;
const INITIAL_REMAINING = 9;
const TOTAL_ENEMIES = INITIAL_REMAINING + 2;
const POINTS_PER_ENEMY = 100;
const MAX_ENEMIES_ON_FIELD = 3;
const MAX_PLAYER_COOLDOWN = 14;
const MAX_ENEMY_COOLDOWN = 50;
const MAX_EFFECT_TICKS = 16;
const MAX_PICKUP_LIFETIME = 200;
const MAX_TRANSIENTS = 256;
const ENEMY_ID = /^e(?:[12]|1[1-9])$/;
const STATE_KEYS = [
  "tick", "seed", "mode", "phase", "score", "tiles", "players", "enemies",
  "bullets", "effects", "pickups", "baseAlive", "remaining",
];
const TANK_KEYS = ["id", "x", "y", "dir", "lives", "cooldown", "lastSeq", "lastFireSeq"];
const PLAYER_KEYS = [...TANK_KEYS, "level", "armor", "rapidTicks", "starShieldTicks", "pickupKind", "pickupTicks"];

interface Position {
  x: number;
  y: number;
}

export interface SoloCheckpoint {
  state: State;
  input: SaveProgressInput;
}

function allowedKeys(value: object, keys: readonly string[]): boolean {
  return Object.keys(value).every(key => keys.includes(key));
}

function denseArray(value: unknown, maximum: number): boolean {
  if (!Array.isArray(value) || value.length > maximum) return false;
  const keys = Object.keys(value);
  return keys.length === value.length && keys.every((key, index) => key === String(index));
}

function onField({ x, y }: Position, margin = 0): boolean {
  return isInteger(x, margin, COLS * TILE - Math.max(1, margin))
    && isInteger(y, margin, ROWS * TILE - Math.max(1, margin));
}

function roomForTank(tiles: readonly string[], tank: Tank): boolean {
  return onField(tank, TANK_RADIUS) && [-TANK_RADIUS, TANK_RADIUS - 1].every(dx =>
    [-TANK_RADIUS, TANK_RADIUS - 1].every(dy => passable(cellAt(tiles, tank.x + dx, tank.y + dy))));
}

function soloPlayer(player: Tank, tiles: readonly string[]): boolean {
  return allowedKeys(player, PLAYER_KEYS) && roomForTank(tiles, player)
    && player.lives <= STARTING_LIVES && player.cooldown <= MAX_PLAYER_COOLDOWN
    && player.lastFireSeq >= 0 && player.lastSeq < Number.MAX_SAFE_INTEGER
    && player.lastFireSeq < Number.MAX_SAFE_INTEGER && player.level !== undefined
    && player.armor !== undefined && player.rapidTicks !== undefined && player.pickupTicks !== undefined
    && (player.pickupKind !== undefined) === (player.pickupTicks > 0);
}

function soloEnemies(state: State): boolean {
  return new Set(state.enemies.map(enemy => enemy.id)).size === state.enemies.length
    && state.enemies.every(enemy => allowedKeys(enemy, TANK_KEYS) && roomForTank(state.tiles, enemy)
      && ENEMY_ID.test(enemy.id) && enemy.lives === 1 && enemy.cooldown <= MAX_ENEMY_COOLDOWN
      && enemy.lastSeq === -1 && enemy.lastFireSeq === 0);
}

function soloTerrain(tiles: readonly string[]): boolean {
  return MAP.every((original, y) => original.split("").every((tile, x) =>
    tiles[y][x] === tile || (tile === "#" && tiles[y][x] === ".")));
}

function soloPhase(state: State): boolean {
  if (defenseLoss(state)) return state.phase === "lost";
  if (state.enemies.length === 0 && state.remaining === 0) return state.phase === "won";
  return state.phase === "playing";
}

function soloTransients(state: State): boolean {
  return state.pickups.every(pickup => onField(pickup)
    && pickup.ttl <= MAX_PICKUP_LIFETIME && allowedKeys(pickup, ["x", "y", "kind", "ttl"])
    && passable(cellAt(state.tiles, pickup.x, pickup.y)))
    && state.bullets.every(bullet => onField(bullet)
      && allowedKeys(bullet, ["x", "y", "dir", "owner"]) && (bullet.owner === "p1" || ENEMY_ID.test(bullet.owner)))
    && state.effects.every(effect => onField(effect)
      && allowedKeys(effect, ["x", "y", "ttl"]) && isInteger(effect.ttl, 1, MAX_EFFECT_TICKS));
}

function isSoloState(value: unknown): value is State {
  return isRecord(value) && allowedKeys(value, STATE_KEYS)
    && denseArray(value.tiles, ROWS) && denseArray(value.players, 1) && denseArray(value.enemies, MAX_ENEMIES_ON_FIELD)
    && denseArray(value.pickups, 1) && denseArray(value.bullets, MAX_TRANSIENTS) && denseArray(value.effects, MAX_TRANSIENTS)
    && isBattlefield(value, "solo") && value.remaining <= INITIAL_REMAINING && value.score <= TOTAL_ENEMIES * POINTS_PER_ENEMY
    && soloTerrain(value.tiles) && soloPlayer(value.players[0], value.tiles)
    && soloEnemies(value) && soloPhase(value) && soloTransients(value);
}

function summarize(state: State): SaveSummary {
  return {
    level: state.players[0].level ?? 1,
    score: state.score,
    playTimeSec: Math.floor(state.tick / HZ),
    milestones: state.phase === "won" ? ["solo_cleared"] : [],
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

export function readCheckpoint(value: unknown): State | undefined {
  if (!isRecord(value) || value.slotId !== SLOT || value.schemaVersion !== SCHEMA_VERSION) return;
  const data = value.data;
  if (!isRecord(data) || !allowedKeys(data, ["resumable", "state"]) || !isSoloState(data.state)) return;
  if (data.resumable !== (data.state.phase === "playing")) return;
  return data.state;
}

export function captureCheckpoint(state: State): SoloCheckpoint | undefined {
  if (!isSoloState(state)) return;
  const serialized = JSON.stringify({ resumable: state.phase === "playing", state });
  if (!withinSize(serialized, SAVE_SIZE_LIMIT - ENVELOPE_OVERHEAD)) return;
  const data = JSON.parse(serialized) as JsonValue;
  const input: SaveProgressInput = { slotId: SLOT, schemaVersion: SCHEMA_VERSION, summary: summarize(state), data };
  const captured = readCheckpoint(input);
  if (captured) return { state: captured, input };
}
