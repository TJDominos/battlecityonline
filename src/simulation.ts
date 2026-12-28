import { ROWS } from "./model.js";
import type { Input, Mode, State, Tank } from "./model.js";
import { ENEMY_COLUMNS, MAP, PLAYER_COLUMNS, TANK_RADIUS, center, makeTank, moveTank, touchesTank } from "./arena.js";
import { advanceEnemies } from "./ai.js";
import { advanceCombat, fire } from "./combat.js";
import { STARTING_LIVES, defenseLoss } from "./defense.js";
import { isVersus, seatsFor } from "./modes.js";
import { PICKUP_REACH, advancePickups, playerCooldown } from "./pickups.js";
import { VERSUS_MAP, createVersusPlayers, resolveVersus, respawnReadyPlayers } from "./versus.js";

const PLAYER_SPEED = 3;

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
  state.enemies = columns.map((column, index) => makeTank(`e${index + 1}`, center(column), center(0), "down", 1, 20));
  state.remaining = mode === "coop4" ? 21 : mode === "coop" ? 13 : 9;
  return state;
}

function movePlayer(state: State, { player, input }: PlayerAction): void {
  if (input.dir) moveTank(state, player, input.dir, PLAYER_SPEED);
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
    if (player.lives === 0 || !input || input.seq <= player.lastSeq) continue;
    player.lastSeq = input.seq;
    actions.push({ player, input });
  }
  movePlayers(state, actions);
  for (const { player, input } of actions) {
    const newTap = input.fireSeq > player.lastFireSeq;
    if ((input.fire || newTap) && fire(state, player, playerCooldown(player)) && newTap) {
      player.lastFireSeq = input.fireSeq;
    }
  }
}

function nextTank(tank: Tank): Tank {
  const next = { ...tank, cooldown: Math.max(0, tank.cooldown - 1) };
  if (tank.respawnTicks !== undefined) next.respawnTicks = Math.max(0, tank.respawnTicks - 1);
  if (tank.shieldTicks !== undefined) next.shieldTicks = Math.max(0, tank.shieldTicks - 1);
  if (tank.starShieldTicks !== undefined) next.starShieldTicks = Math.max(0, tank.starShieldTicks - 1);
  if (tank.rapidTicks !== undefined) next.rapidTicks = Math.max(0, tank.rapidTicks - 1);
  if (tank.pickupTicks !== undefined) {
    next.pickupTicks = Math.max(0, tank.pickupTicks - 1);
    if (next.pickupTicks === 0) delete next.pickupKind;
  }
  return next;
}

export function step(state: State, inputs: Readonly<Record<string, Input>>): State {
  if (state.phase !== "playing") return state;
  const next: State = {
    ...state,
    tick: state.tick + 1,
    tiles: [...state.tiles],
    players: state.players.map(nextTank),
    enemies: state.enemies.map(nextTank),
    bullets: state.bullets.map(bullet => ({ ...bullet })),
    effects: state.effects.filter(effect => effect.ttl > 1).map(effect => ({ ...effect, ttl: effect.ttl - 1 })),
    pickups: state.pickups.filter(pickup => pickup.ttl > 1).map(pickup => ({ ...pickup, ttl: pickup.ttl - 1 })),
  };
  advancePlayers(next, inputs);
  const versus = isVersus(next.mode);
  if (!versus) advanceEnemies(next);
  advancePickups(next);
  advanceCombat(next);
  if (versus) {
    resolveVersus(next);
    if (next.phase === "playing") respawnReadyPlayers(next);
  } else if (defenseLoss(next)) next.phase = "lost";
  else if (next.enemies.length === 0 && next.remaining === 0) next.phase = "won";
  return next;
}
