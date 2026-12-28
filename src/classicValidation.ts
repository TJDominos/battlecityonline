import { MAP, TANK_RADIUS, cellAt, center, passable } from "./arena.js";
import { carrierCount, defenseCount, isCarrier } from "./classic.js";
import { isShovelCell } from "./classicItems.js";
import { POINTS_PER_ENEMY, STARTING_LIVES, defenseLoss } from "./defense.js";
import { COLS, ROWS, TILE } from "./model.js";
import type { ClassicDefense, Mode, State, Tank } from "./model.js";
import { PICKUP_LIFETIME } from "./pickups.js";
import { ICE, legalTerrainChange, tankFitsTerrain } from "./terrain.js";

export const STATE_KEYS = [
  "tick", "seed", "mode", "phase", "score", "tiles", "players", "enemies",
  "bullets", "effects", "pickups", "baseAlive", "remaining",
];
export const TANK_KEYS = ["id", "x", "y", "dir", "lives", "cooldown", "lastSeq", "lastFireSeq"];
export const PLAYER_KEYS = [...TANK_KEYS, "level", "armor", "rapidTicks", "pickupKind", "pickupTicks"];
export const MAX_TRANSIENTS = 256;

const CLASSIC_KEYS = [...STATE_KEYS, "classic", "coopScores"];
const CAMPAIGN_KEYS = [...CLASSIC_KEYS, "campaign"];
const CLASSIC_PLAYER_KEYS = [...PLAYER_KEYS, "helmetTicks", "iceTicks"];
const CLASSIC_ENEMY_KEYS = [...TANK_KEYS, "carrier"];
const MAX_PLAYER_COOLDOWN = 14;
const MAX_ENEMY_COOLDOWN = 50;
const MAX_EFFECT_TICKS = 16;
const CLASSIC_ENEMY_ID = /^e[1-9]\d{0,2}$/;
const MAX_PLAYER_SHELLS = 2;

interface Position {
  x: number;
  y: number;
}

interface ClassicStageRules {
  tiles: readonly string[];
  startScore: number;
  previousLifeAwards: number;
  clearedPhase: "playing" | "won";
}

export function allowedKeys(value: object, keys: readonly string[]): boolean {
  return Object.keys(value).every(key => keys.includes(key));
}

export function denseArray(value: unknown, maximum: number): boolean {
  if (!Array.isArray(value) || value.length > maximum) return false;
  const keys = Object.keys(value);
  return keys.length === value.length && keys.every((key, index) => key === String(index));
}

export function onField({ x, y }: Position, margin = 0): boolean {
  return Number.isInteger(x) && x >= margin && x <= COLS * TILE - Math.max(1, margin)
    && Number.isInteger(y) && y >= margin && y <= ROWS * TILE - Math.max(1, margin);
}

export function roomForTank(tiles: readonly string[], tank: Tank): boolean {
  return onField(tank, TANK_RADIUS) && tankFitsTerrain(tiles, tank.x, tank.y, TANK_RADIUS);
}

export function defensePhase(state: State, cleared: "playing" | "won" = "won"): boolean {
  if (defenseLoss(state)) return state.phase === "lost";
  if (state.enemies.length === 0 && state.remaining === 0) return state.phase === cleared;
  return state.phase === "playing";
}

export function defenseTerrain(tiles: readonly string[], classic?: ClassicDefense, layout: readonly string[] = MAP): boolean {
  return layout.every((row, y) => [...row].every((original, x) => {
    const tile = tiles[y][x];
    if (classic && isShovelCell(x, y)) return tile === "." || tile === (classic.shovelTicks > 0 ? "X" : "#");
    return legalTerrainChange(original, tile, classic !== undefined);
  }));
}

export function defensePlayer(player: Tank): boolean {
  return player.cooldown <= MAX_PLAYER_COOLDOWN && player.lastFireSeq >= 0 && player.level !== undefined
    && player.armor !== undefined && player.rapidTicks !== undefined && player.pickupTicks !== undefined
    && (player.pickupKind !== undefined) === (player.pickupTicks > 0);
}

export function defenseEnemy(enemy: Tank, tiles: readonly string[]): boolean {
  return roomForTank(tiles, enemy) && enemy.lives === 1 && enemy.cooldown <= MAX_ENEMY_COOLDOWN
    && enemy.lastSeq === -1 && enemy.lastFireSeq === 0;
}

export function defenseTransients(state: State): boolean {
  return state.pickups.every(pickup => onField(pickup)
    && pickup.ttl <= PICKUP_LIFETIME && allowedKeys(pickup, ["x", "y", "kind", "ttl"])
    && passable(cellAt(state.tiles, pickup.x, pickup.y)))
    && state.effects.every(effect => onField(effect)
      && allowedKeys(effect, ["x", "y", "ttl"]) && effect.ttl > 0 && effect.ttl <= MAX_EFFECT_TICKS);
}

function enemyNumber(id: string, spawned: number): number {
  if (!CLASSIC_ENEMY_ID.test(id)) return 0;
  const number = Number(id.slice(1));
  return number <= spawned ? number : 0;
}

function classicEnemies(state: State, spawned: number): boolean {
  const ids = new Set(state.enemies.map(enemy => enemy.id));
  return ids.size === state.enemies.length && state.enemies.every(enemy => {
    const number = enemyNumber(enemy.id, spawned);
    const carrier = isCarrier(state.mode, number) ? true : undefined;
    return number > 0 && allowedKeys(enemy, CLASSIC_ENEMY_KEYS)
      && enemy.carrier === carrier && defenseEnemy(enemy, state.tiles);
  });
}

function legalMomentum(state: State, player: Tank): boolean {
  return player.iceTicks === undefined || (player.lives > 0 && state.phase === "playing"
    && !state.campaign?.advanceTicks && cellAt(state.tiles, player.x, player.y) === ICE);
}

function availableLifeAwards(state: State, classic: ClassicDefense): number {
  const activeCarriers = state.enemies.filter(enemy => enemy.carrier).length;
  const retiredCarriers = carrierCount(state.mode, classic.spawned) - activeCarriers;
  const reservedDrops = state.mode === "coop4" ? (classic.pendingDrops ?? 0) + state.pickups.length : 0;
  return retiredCarriers - reservedDrops;
}

function classicPlayers(state: State, lifeAwards: number): boolean {
  const totalLives = state.players.reduce((total, player) => total + player.lives, 0);
  return totalLives <= state.players.length * STARTING_LIVES + lifeAwards
    && state.players.every(player => allowedKeys(player, CLASSIC_PLAYER_KEYS) && defensePlayer(player)
      && legalMomentum(state, player) && player.lives <= STARTING_LIVES + lifeAwards && player.armor === false && player.rapidTicks === 0
      && (player.lives > 0 ? roomForTank(state.tiles, player) : onField(player, TANK_RADIUS)));
}

function classicProjectiles(state: State, spawned: number): boolean {
  return state.bullets.every(bullet => {
    if (!onField(bullet)) return false;
    if (state.players.some(player => player.id === bullet.owner)) {
      return bullet.level !== undefined && allowedKeys(bullet, ["x", "y", "dir", "owner", "level"]);
    }
    return enemyNumber(bullet.owner, spawned) > 0 && allowedKeys(bullet, ["x", "y", "dir", "owner"]);
  }) && state.players.every(player => state.bullets.filter(bullet => bullet.owner === player.id).length <= MAX_PLAYER_SHELLS);
}

function classicPickups(state: State): boolean {
  const unique = new Set(state.pickups.map(({ x, y }) => `${x},${y}`));
  return unique.size === state.pickups.length && state.pickups.every(({ x, y }) => {
    const column = Math.floor(x / TILE);
    const row = Math.floor(y / TILE);
    return x === center(column) && y === center(row) && !isShovelCell(column, row);
  });
}

export function initialDeployment(mode: Mode): number {
  return mode === "solo" ? 2 : 3;
}

export function classicDefense(state: State, classic: ClassicDefense, stage?: ClassicStageRules): boolean {
  const { spawned } = classic;
  const lifeAwards = availableLifeAwards(state, classic);
  return allowedKeys(state, stage ? CAMPAIGN_KEYS : CLASSIC_KEYS) && spawned >= initialDeployment(state.mode)
    && spawned + state.remaining === defenseCount(state.mode, state.campaign?.stage)
    && state.score === (stage?.startScore ?? 0) + (spawned - state.enemies.length) * POINTS_PER_ENEMY
    && defenseTerrain(state.tiles, classic, stage?.tiles) && defensePhase(state, stage?.clearedPhase)
    && classicEnemies(state, spawned) && lifeAwards >= 0
    && classicPlayers(state, lifeAwards + (stage?.previousLifeAwards ?? 0))
    && defenseTransients(state) && classicPickups(state) && classicProjectiles(state, spawned);
}
