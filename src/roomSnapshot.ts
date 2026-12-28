import type { RoomSnapshot } from "#browser-sdk";
import { COLS, ROWS } from "./model.js";
import type { RoomMode, State } from "./model.js";
import { isVersus, seatsFor } from "./modes.js";

const DIRECTIONS = ["up", "down", "left", "right"];

function object(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function integer(value: unknown, minimum = 0): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum;
}

function point(value: Record<string, unknown>): boolean {
  return typeof value.x === "number" && Number.isFinite(value.x)
    && typeof value.y === "number" && Number.isFinite(value.y);
}

function direction(value: unknown): boolean {
  return typeof value === "string" && DIRECTIONS.includes(value);
}

function tank(value: unknown, expectedId?: string): boolean {
  return object(value) && point(value) && typeof value.id === "string"
    && (expectedId === undefined || value.id === expectedId)
    && direction(value.dir) && integer(value.lives) && integer(value.cooldown)
    && integer(value.lastSeq, -1) && integer(value.lastFireSeq, -1)
    && (value.respawnTicks === undefined || integer(value.respawnTicks))
    && (value.shieldTicks === undefined || integer(value.shieldTicks));
}

function bullet(value: unknown): boolean {
  return object(value) && point(value) && typeof value.owner === "string" && direction(value.dir);
}

function result(state: Record<string, unknown>, mode: RoomMode): boolean {
  if (!isVersus(mode)) return state.phase === "playing" || state.phase === "won" || state.phase === "lost";
  if (typeof state.enemyBaseAlive !== "boolean") return false;
  if (state.baseAlive && state.enemyBaseAlive) return state.phase === "playing" && state.winner == null;
  if (!state.baseAlive && !state.enemyBaseAlive) return state.phase === "draw" && state.winner === null;
  return state.phase === "won" && state.winner === (state.baseAlive ? "amber" : "cyan");
}

function battlefield(value: unknown, mode: RoomMode): value is State {
  const roster = seatsFor(mode);
  const symbols = isVersus(mode) ? /^[.#X~*BC]+$/ : /^[.#X~*B]+$/;
  return object(value) && integer(value.tick) && value.mode === mode
    && integer(value.score) && integer(value.remaining) && typeof value.baseAlive === "boolean"
    && result(value, mode)
    && Array.isArray(value.tiles) && value.tiles.length === ROWS
    && value.tiles.every(row => typeof row === "string" && row.length === COLS && symbols.test(row))
    && Array.isArray(value.players) && value.players.length === roster.length
    && value.players.every((player, index) => tank(player, roster[index]))
    && Array.isArray(value.enemies) && value.enemies.every(enemy => tank(enemy))
    && (!isVersus(mode) || (value.enemies.length === 0 && value.remaining === 0))
    && Array.isArray(value.bullets) && value.bullets.every(bullet)
    && Array.isArray(value.effects)
    && value.effects.every(effect => object(effect) && point(effect) && integer(effect.ttl));
}

export function ownBattlefield(snapshot: RoomSnapshot, player: string | undefined, mode: RoomMode) {
  const payload = snapshot.state;
  if (!player || !object(payload) || !object(payload.seats) || !battlefield(payload.battlefield, mode)) return;
  const { battlefield: state, seats } = payload;
  const roster = seatsFor(mode);
  const ids = roster.map(seat => seats[seat]);
  if (Object.keys(seats).length !== roster.length || new Set(ids).size !== roster.length
    || ids.some(id => typeof id !== "string" || !id)) return;
  const seat = roster[ids.indexOf(player)];
  if (!seat || state.tick !== snapshot.tick || !object(snapshot.gameResult)
    || snapshot.gameResult.over !== (state.phase !== "playing")) return;
  return { state, seat };
}
