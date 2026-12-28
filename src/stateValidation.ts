import { DIRECTIONS } from "./arena.js";
import { COLS, MAX_PICKUP_TICKS, MAX_RAPID_TICKS, MAX_TANK_LEVEL, PICKUP_KINDS, ROWS, STAR_SHIELD_TICKS, TILE } from "./model.js";
import type { Mode, State } from "./model.js";
import { isVersus, seatsFor } from "./modes.js";

const MAX_UINT32 = 0xffff_ffff;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function isInteger(value: unknown, minimum = 0, maximum = Number.MAX_SAFE_INTEGER): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

function point(value: Record<string, unknown>): value is Record<string, unknown> & { x: number; y: number } {
  return typeof value.x === "number" && Number.isFinite(value.x)
    && typeof value.y === "number" && Number.isFinite(value.y);
}

function direction(value: unknown): boolean {
  return typeof value === "string" && DIRECTIONS.some(direction => direction === value);
}

function pickupKind(value: unknown): boolean {
  return PICKUP_KINDS.some(kind => kind === value);
}

function pickup(value: unknown): boolean {
  return isRecord(value) && point(value) && value.x >= 0 && value.x < COLS * TILE
    && value.y >= 0 && value.y < ROWS * TILE && pickupKind(value.kind) && isInteger(value.ttl, 1);
}

function tankProgression(value: Record<string, unknown>): boolean {
  return (value.level === undefined || isInteger(value.level, 1, MAX_TANK_LEVEL))
    && (value.armor === undefined || typeof value.armor === "boolean")
    && (value.rapidTicks === undefined || isInteger(value.rapidTicks, 0, MAX_RAPID_TICKS))
    && (value.starShieldTicks === undefined || isInteger(value.starShieldTicks, 0, STAR_SHIELD_TICKS))
    && (value.pickupKind === undefined || pickupKind(value.pickupKind))
    && (value.pickupTicks === undefined || isInteger(value.pickupTicks, 0, MAX_PICKUP_TICKS));
}

function tank(value: unknown, expectedId?: string): boolean {
  return isRecord(value) && point(value) && typeof value.id === "string"
    && (expectedId === undefined || value.id === expectedId)
    && direction(value.dir) && isInteger(value.lives) && isInteger(value.cooldown)
    && isInteger(value.lastSeq, -1) && isInteger(value.lastFireSeq, -1)
    && (value.respawnTicks === undefined || isInteger(value.respawnTicks))
    && (value.shieldTicks === undefined || isInteger(value.shieldTicks))
    && tankProgression(value);
}

function bullet(value: unknown): boolean {
  return isRecord(value) && point(value) && typeof value.owner === "string" && direction(value.dir);
}

function result(state: Record<string, unknown>, mode: Mode): boolean {
  if (!isVersus(mode)) return state.phase === "playing" || state.phase === "won" || state.phase === "lost";
  if (typeof state.enemyBaseAlive !== "boolean") return false;
  if (state.baseAlive && state.enemyBaseAlive) return state.phase === "playing" && state.winner == null;
  if (!state.baseAlive && !state.enemyBaseAlive) return state.phase === "draw" && state.winner === null;
  return state.phase === "won" && state.winner === (state.baseAlive ? "amber" : "cyan");
}

export function isBattlefield(value: unknown, mode: Mode): value is State {
  const roster = seatsFor(mode);
  const symbols = isVersus(mode) ? /^[.#X~*BC]+$/ : /^[.#X~*B]+$/;
  return isRecord(value) && isInteger(value.tick) && value.mode === mode
    && isInteger(value.seed, 0, MAX_UINT32) && Array.isArray(value.pickups) && value.pickups.every(pickup)
    && isInteger(value.score) && isInteger(value.remaining) && typeof value.baseAlive === "boolean"
    && result(value, mode)
    && Array.isArray(value.tiles) && value.tiles.length === ROWS
    && value.tiles.every(row => typeof row === "string" && row.length === COLS && symbols.test(row))
    && Array.isArray(value.players) && value.players.length === roster.length
    && value.players.every((player, index) => tank(player, roster[index]))
    && Array.isArray(value.enemies) && value.enemies.every(enemy => tank(enemy))
    && (!isVersus(mode) || (value.enemies.length === 0 && value.remaining === 0))
    && Array.isArray(value.bullets) && value.bullets.every(bullet)
    && Array.isArray(value.effects)
    && value.effects.every(effect => isRecord(effect) && point(effect) && isInteger(effect.ttl));
}
