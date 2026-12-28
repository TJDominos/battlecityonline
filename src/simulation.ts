import { ROWS } from "./model.js";
import type { Input, Mode, State, Tank } from "./model.js";
import { ENEMY_COLUMNS, MAP, PLAYER_COLUMNS, TANK_RADIUS, cellAt, center, makeTank, moveTank, touchesTank } from "./arena.js";
import { advanceEnemies } from "./ai.js";
import { advanceStageBreak, resolveDefense, startStage } from "./campaign.js";
import { defenseCount, deployClassicEnemy } from "./classic.js";
import { advanceClassicTimers } from "./classicItems.js";
import { advanceCombat, fire } from "./combat.js";
import { copyCoopScores } from "./coopScore.js";
import { STARTING_LIVES } from "./defense.js";
import { isVersus, seatsFor } from "./modes.js";
import { PICKUP_REACH, advancePickups, collectClassicPickup, playerCooldown } from "./pickups.js";
import { DEFAULT_PACK } from "./stages.js";
import { ICE, ICE_COAST_TICKS } from "./terrain.js";
import { VERSUS_MAP, createVersusPlayers, resolveVersus, respawnReadyPlayers } from "./versus.js";

const PLAYER_SPEED = 3;
const ICE_COAST_SPEED = 2;

interface PlayerAction {
  player: Tank;
  input: Input;
}

function newPlayer(id: string, column: number): Tank {
  return makeTank(id, center(column), center(ROWS - 1), "up", STARTING_LIVES);
}

export function createState(mode: Mode, seed = 1): State {
  const versus = isVersus(mode);
  const players = versus ? createVersusPlayers(mode)
    : seatsFor(mode).map((seat, index) => newPlayer(seat, PLAYER_COLUMNS[index]));
  const state: State = {
    tick: 0,
    seed: seed >>> 0,
    mode,
    phase: "playing",
    score: 0,
    tiles: [...(versus ? VERSUS_MAP : MAP)],
    players: players.map(player => ({ ...player, level: 1, armor: false, rapidTicks: 0, pickupTicks: 0 })),
    enemies: [],
    bullets: [],
    effects: [],
    pickups: [],
    baseAlive: true,
    remaining: 0,
  };
  if (versus) return { ...state, enemyBaseAlive: true, winner: null };
  const columns = mode === "solo" ? [ENEMY_COLUMNS[0], ENEMY_COLUMNS[2]] : ENEMY_COLUMNS;
  state.classic = { spawned: 0, freezeTicks: 0, shovelTicks: 0 };
  state.remaining = defenseCount(mode);
  for (const column of columns) deployClassicEnemy(state, column);
  return { ...state, ...copyCoopScores(state) };
}

export function createCampaign(mode: Mode, seed = 1, pack = DEFAULT_PACK, firstStage = 1): State {
  const state = createState(mode, seed);
  return isVersus(mode) ? state : startStage(state, firstStage, pack, firstStage);
}

function onIce(state: State, player: Tank): boolean {
  return cellAt(state.tiles, player.x, player.y) === ICE;
}

function coastOnIce(state: State, player: Tank): boolean {
  for (let distance = 0; distance < ICE_COAST_SPEED; distance++) {
    if (!moveTank(state, player, player.dir, 1) || !onIce(state, player)) return false;
  }
  return true;
}

function movePlayer(state: State, { player, input }: PlayerAction): void {
  const drift = player.iceTicks ?? 0;
  const changingDirection = input.dir !== null && input.dir !== player.dir;
  delete player.iceTicks;
  if (!input.dir && (drift === 0 || !onIce(state, player))) return;
  const moved = input.dir ? moveTank(state, player, input.dir, PLAYER_SPEED) : coastOnIce(state, player);
  if (!moved || !onIce(state, player) || (changingDirection && drift > 0)) return;
  const remaining = input.dir ? ICE_COAST_TICKS : drift - 1;
  if (remaining > 0) player.iceTicks = remaining;
}

function movePlayers(state: State, actions: readonly PlayerAction[]): void {
  const pickup = isVersus(state.mode) ? state.pickups[0] : undefined;
  const contenders = pickup ? actions.filter(({ player, input }) => input.dir
    && touchesTank(pickup.x, pickup.y, player, PICKUP_REACH + PLAYER_SPEED)) : [];
  if (contenders.length < 2) {
    for (const action of actions) movePlayer(state, action);
    return;
  }

  for (const action of actions) {
    if (!contenders.includes(action)) movePlayer(state, action);
  }
  // Each approach sees the same starting positions. Conflicting approaches hold both positions.
  const moved = contenders.map(({ player, input }) => {
    const next = { ...player };
    movePlayer(state, { player: next, input });
    return next;
  });
  for (const [index, next] of moved.entries()) {
    const { player } = contenders[index];
    player.dir = next.dir;
    if (moved.some(other => other !== next && touchesTank(next.x, next.y, other, TANK_RADIUS * 2))) continue;
    player.x = next.x;
    player.y = next.y;
  }
}

function advancePlayers(state: State, inputs: Readonly<Record<string, Input>>): void {
  const actions: PlayerAction[] = [];
  for (const player of state.players) {
    const input = inputs[player.id];
    if (player.lives === 0 || !input || input.seq <= player.lastSeq) {
      delete player.iceTicks;
      continue;
    }
    player.lastSeq = input.seq;
    actions.push({ player, input });
  }
  movePlayers(state, actions);
  for (const { player, input } of actions) {
    const newTap = input.fireSeq > player.lastFireSeq;
    if ((input.fire || newTap) && fire(state, player, playerCooldown(player, state.classic !== undefined)) && newTap) {
      player.lastFireSeq = input.fireSeq;
    }
  }
}

function tickDown(value: number): number {
  return Math.max(0, value - 1);
}

function nextTank(tank: Tank): Tank {
  const next = { ...tank, cooldown: tickDown(tank.cooldown) };
  if (tank.respawnTicks !== undefined) next.respawnTicks = Math.max(0, tank.respawnTicks - 1);
  if (tank.shieldTicks !== undefined) next.shieldTicks = Math.max(0, tank.shieldTicks - 1);
  if (tank.starShieldTicks !== undefined) next.starShieldTicks = Math.max(0, tank.starShieldTicks - 1);
  if (tank.rapidTicks !== undefined) next.rapidTicks = Math.max(0, tank.rapidTicks - 1);
  if (tank.helmetTicks !== undefined) next.helmetTicks = Math.max(0, tank.helmetTicks - 1);
  if (tank.pickupTicks !== undefined) {
    next.pickupTicks = Math.max(0, tank.pickupTicks - 1);
    if (next.pickupTicks === 0) delete next.pickupKind;
  }
  return next;
}

function advanceDefense(state: State): void {
  if (!state.classic) {
    advanceEnemies(state);
    advancePickups(state);
    return;
  }
  const collected = collectClassicPickup(state);
  if (collected === "grenade" || state.classic.freezeTicks > 0) return;
  for (const enemy of state.enemies) enemy.cooldown = tickDown(enemy.cooldown);
  advanceEnemies(state);
}

export function step(state: State, inputs: Readonly<Record<string, Input>>): State {
  if (state.phase !== "playing") return state;
  const { campaign } = state;
  if (campaign && campaign.advanceTicks > 0) {
    return advanceStageBreak(state, campaign, () => createState(state.mode, state.seed));
  }
  const next: State = {
    ...state,
    ...copyCoopScores(state),
    tick: state.tick + 1,
    tiles: [...state.tiles],
    players: state.players.map(nextTank),
    enemies: state.enemies.map(tank => state.classic ? { ...tank } : nextTank(tank)),
    bullets: state.bullets.map(bullet => ({ ...bullet })),
    effects: state.effects.filter(effect => effect.ttl > 1).map(effect => ({ ...effect, ttl: effect.ttl - 1 })),
    pickups: state.pickups.filter(pickup => pickup.ttl > 1).map(pickup => ({ ...pickup, ttl: pickup.ttl - 1 })),
  };
  if (state.classic) {
    next.classic = { ...state.classic };
    advanceClassicTimers(next);
  }
  advancePlayers(next, inputs);
  const versus = isVersus(next.mode);
  if (versus) advancePickups(next);
  else advanceDefense(next);
  advanceCombat(next);
  if (versus) {
    resolveVersus(next);
    if (next.phase === "playing") respawnReadyPlayers(next);
  } else {
    resolveDefense(next);
    for (const player of next.players) {
      if (player.iceTicks !== undefined
        && (next.phase !== "playing" || next.campaign?.advanceTicks || !onIce(next, player))) delete player.iceTicks;
    }
  }
  return next;
}
