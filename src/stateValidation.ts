import { DIRECTIONS } from "./arena.js";
import { campaignDefense } from "./campaignValidation.js";
import { CLASSIC_LEVELS, FREEZE_TICKS, HELMET_TICKS, SHOVEL_TICKS, carrierCount, defenseCount } from "./classic.js";
import { MAX_TRANSIENTS, allowedKeys, classicDefense, denseArray } from "./classicValidation.js";
import { isCoop } from "./coopScore.js";
import { enemyCapacity } from "./coopWaves.js";
import { POINTS_PER_ENEMY } from "./defense.js";
import {
  CLASSIC_KINDS, COLS, MAX_PICKUP_TICKS, MAX_RAPID_TICKS, MAX_SQUAD_PICKUPS, MAX_TANK_LEVEL,
  PICKUP_KINDS, ROWS, STAR_SHIELD_TICKS, TILE,
} from "./model.js";
import type { Campaign, ClassicDefense, CoopScores, Mode, State } from "./model.js";
import { isVersus, seatsFor } from "./modes.js";
import { STAGE_BREAK_TICKS, STAGE_COUNT } from "./stages.js";
import { BASE_TERRAIN, DEFENSE_TERRAIN, ICE_COAST_TICKS, terrainRow } from "./terrain.js";

const MAX_UINT32 = 0xffff_ffff;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function isInteger(value: unknown, minimum = 0, maximum = Number.MAX_SAFE_INTEGER): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

function enemyPoints(value: unknown): value is number {
  return typeof value === "number" && isInteger(value) && value % POINTS_PER_ENEMY === 0;
}

export function isCoopScores(value: unknown, mode: Mode, score: unknown): value is CoopScores {
  if (!isCoop(mode) || !isRecord(value) || !Object.hasOwn(value, "bySeat") || !Object.hasOwn(value, "unassigned")
    || Reflect.ownKeys(value).length !== 2 || !isRecord(value.bySeat) || !enemyPoints(value.unassigned)) return false;
  const { bySeat, unassigned } = value;
  const roster = seatsFor(mode);
  if (Reflect.ownKeys(bySeat).length !== roster.length) return false;
  let total = unassigned;
  for (const seat of roster) {
    const points = bySeat[seat];
    if (!Object.hasOwn(bySeat, seat) || !enemyPoints(points)) return false;
    total += points;
  }
  return Number.isSafeInteger(total) && total === score;
}

function point(value: Record<string, unknown>): value is Record<string, unknown> & { x: number; y: number } {
  return typeof value.x === "number" && Number.isFinite(value.x)
    && typeof value.y === "number" && Number.isFinite(value.y);
}

function direction(value: unknown): boolean {
  return typeof value === "string" && DIRECTIONS.some(direction => direction === value);
}

function pickupKind(value: unknown, classic: boolean): boolean {
  return (classic ? CLASSIC_KINDS : PICKUP_KINDS).some(kind => kind === value);
}

function pickup(value: unknown, classic: boolean): boolean {
  return isRecord(value) && point(value) && value.x >= 0 && value.x < COLS * TILE
    && value.y >= 0 && value.y < ROWS * TILE && pickupKind(value.kind, classic) && isInteger(value.ttl, 1);
}

function tankProgression(value: Record<string, unknown>, classic: boolean): boolean {
  const maxLevel = classic ? CLASSIC_LEVELS : MAX_TANK_LEVEL;
  return (value.level === undefined || isInteger(value.level, 1, maxLevel))
    && (value.armor === undefined || typeof value.armor === "boolean")
    && (value.rapidTicks === undefined || isInteger(value.rapidTicks, 0, MAX_RAPID_TICKS))
    && (value.starShieldTicks === undefined || isInteger(value.starShieldTicks, 0, STAR_SHIELD_TICKS))
    && (value.pickupKind === undefined || pickupKind(value.pickupKind, classic))
    && (value.pickupTicks === undefined || isInteger(value.pickupTicks, 0, MAX_PICKUP_TICKS));
}

function tank(value: unknown, classic: boolean, expectedId?: string): boolean {
  return isRecord(value) && point(value) && typeof value.id === "string"
    && (expectedId === undefined || value.id === expectedId)
    && direction(value.dir) && isInteger(value.lives) && isInteger(value.cooldown)
    && isInteger(value.lastSeq, -1) && isInteger(value.lastFireSeq, -1)
    && (value.respawnTicks === undefined || isInteger(value.respawnTicks))
    && (value.shieldTicks === undefined || isInteger(value.shieldTicks))
    && tankProgression(value, classic)
    && (!("iceTicks" in value) || (classic && isInteger(value.iceTicks, 1, ICE_COAST_TICKS)))
    && (classic ? (!("helmetTicks" in value) || isInteger(value.helmetTicks, 0, HELMET_TICKS))
      : !("helmetTicks" in value) && !("carrier" in value));
}

function bullet(value: unknown, classic: boolean): boolean {
  return isRecord(value) && point(value) && typeof value.owner === "string" && direction(value.dir)
    && (!("level" in value) || (classic && isInteger(value.level, 1, CLASSIC_LEVELS)));
}

function result(state: Record<string, unknown>, mode: Mode): boolean {
  if (!isVersus(mode)) return state.phase === "playing" || state.phase === "won" || state.phase === "lost";
  if (typeof state.enemyBaseAlive !== "boolean") return false;
  if (state.baseAlive && state.enemyBaseAlive) return state.phase === "playing" && state.winner == null;
  if (!state.baseAlive && !state.enemyBaseAlive) return state.phase === "draw" && state.winner === null;
  return state.phase === "won" && state.winner === (state.baseAlive ? "amber" : "cyan");
}

function battlefieldShape(value: Record<string, unknown>, mode: Mode, classic: boolean): value is Record<string, unknown> & State {
  const roster = seatsFor(mode);
  const alphabet = classic ? DEFENSE_TERRAIN : BASE_TERRAIN + (isVersus(mode) ? "C" : "");
  return isInteger(value.tick) && value.mode === mode
    && isInteger(value.seed, 0, MAX_UINT32) && Array.isArray(value.pickups)
    && value.pickups.every(item => pickup(item, classic))
    && isInteger(value.score) && isInteger(value.remaining) && typeof value.baseAlive === "boolean"
    && result(value, mode)
    && Array.isArray(value.tiles) && value.tiles.length === ROWS
    && value.tiles.every(row => terrainRow(row, alphabet))
    && Array.isArray(value.players) && value.players.length === roster.length
    && value.players.every((player, index) => tank(player, classic, roster[index]))
    && Array.isArray(value.enemies) && value.enemies.every(enemy => tank(enemy, classic))
    && (!isVersus(mode) || (value.enemies.length === 0 && value.remaining === 0))
    && Array.isArray(value.bullets) && value.bullets.every(shell => bullet(shell, classic))
    && Array.isArray(value.effects)
    && value.effects.every(effect => isRecord(effect) && point(effect) && isInteger(effect.ttl));
}

function classicCounters(value: unknown, mode: Mode, stage: number): value is ClassicDefense {
  const count = defenseCount(mode, stage);
  return isRecord(value) && allowedKeys(value, ["spawned", "freezeTicks", "shovelTicks", "pendingDrops"])
    && isInteger(value.spawned, 0, count)
    && isInteger(value.freezeTicks, 0, FREEZE_TICKS)
    && isInteger(value.shovelTicks, 0, SHOVEL_TICKS)
    && (!("pendingDrops" in value) || (mode === "coop4" && isInteger(value.pendingDrops, 1, carrierCount(mode, count))));
}

function classicArrays(value: Record<string, unknown>, mode: Mode, stage: number): boolean {
  const pickups = mode === "coop4" ? MAX_SQUAD_PICKUPS : 1;
  return denseArray(value.tiles, ROWS) && denseArray(value.players, seatsFor(mode).length)
    && denseArray(value.enemies, enemyCapacity(mode, stage)) && denseArray(value.pickups, pickups)
    && denseArray(value.bullets, MAX_TRANSIENTS) && denseArray(value.effects, MAX_TRANSIENTS);
}

function campaignFields(value: unknown): value is Campaign {
  return isRecord(value) && allowedKeys(value, ["stage", "firstStage", "startTick", "startScore", "advanceTicks", "pack"])
    && isInteger(value.stage, 1, STAGE_COUNT) && typeof value.pack === "string"
    && (!("firstStage" in value) || isInteger(value.firstStage, 1, STAGE_COUNT))
    && isInteger(value.startTick) && isInteger(value.startScore)
    && isInteger(value.advanceTicks, 0, STAGE_BREAK_TICKS);
}

export function isBattlefield(value: unknown, mode: Mode, allowLocalCampaign = false): value is State {
  if (!isRecord(value)) return false;
  if (isCoop(mode) ? !Object.hasOwn(value, "coopScores") || !isCoopScores(value.coopScores, mode, value.score)
    : "coopScores" in value) return false;
  if (!("classic" in value)) return !("campaign" in value) && battlefieldShape(value, mode, false);
  const { classic } = value;
  const campaign = campaignFields(value.campaign) ? value.campaign : undefined;
  if ("campaign" in value && !campaign) return false;
  const stage = campaign?.stage ?? 1;
  if (isVersus(mode) || !classicCounters(classic, mode, stage) || !classicArrays(value, mode, stage)
    || !battlefieldShape(value, mode, true)) return false;
  return campaign ? campaignDefense(value, classic, campaign, allowLocalCampaign) : classicDefense(value, classic);
}
