import { HZ, TILE } from "../.local/tests/model.js";
import { DELTA } from "../.local/tests/arena.js";
import { createState, step } from "../.local/tests/simulation.js";

const intent = (seq, dir) => ({ dir, fire: true, seq, fireSeq: 0 });

function metalInLane(state, tank, dir, distance) {
  const [dx, dy] = DELTA[dir];
  for (let offset = 12; offset < distance; offset += 4) {
    const col = Math.floor((tank.x + offset * dx) / TILE);
    const row = Math.floor((tank.y + offset * dy) / TILE);
    if ("XB".includes(state.tiles[row]?.[col] ?? "X")) return true;
  }
  return false;
}

function aimAndMove(state, tank, choice) {
  const offsets = state.enemies.map(enemy => ({ dx: enemy.x - tank.x, dy: enemy.y - tank.y }))
    .sort((a, b) => Math.abs(a.dx) + Math.abs(a.dy) - Math.abs(b.dx) - Math.abs(b.dy));
  for (const { dx, dy } of offsets) {
    const horizontal = dx < 0 ? "left" : "right";
    const vertical = dy < 0 ? "up" : "down";
    if (Math.abs(dx) < 10 && !metalInLane(state, tank, vertical, Math.abs(dy))) {
      return tank.dir === vertical ? null : vertical;
    }
    if (Math.abs(dx) >= 10 && Math.abs(dy) < 10 && !metalInLane(state, tank, horizontal, Math.abs(dx))) {
      return tank.dir === horizontal ? null : horizontal;
    }
  }
  const { dx, dy } = offsets[0] ?? { dx: NaN, dy: NaN };
  const chooseHorizontal = choice % 2 ? Math.abs(dx) >= Math.abs(dy) : Math.abs(dx) <= Math.abs(dy);
  const towardEnemy = chooseHorizontal ? (dx < 0 ? "left" : "right") : (dy < 0 ? "up" : "down");
  const dir = choice % 7 > 2 ? towardEnemy : ["up", "left", "right", "down"][choice % 4];
  return metalInLane(state, tank, dir, 28) ? ["up", "right", "down", "left", null][choice % 5] : dir;
}

export function playThrough(mode, seed, initial = createState(mode), onFrame) {
  const nextRoute = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed;
  };
  let state = initial;
  let remainingRoute = 0;
  let choices = [0, 0];
  const timeout = HZ * (mode === "coop4" && initial.classic ? 240 : 90);
  for (let tick = 0; tick < timeout && state.phase === "playing" && !state.campaign?.advanceTicks; tick++) {
    if (remainingRoute-- <= 0) {
      remainingRoute = nextRoute() % 26 + 7;
      choices = state.players.map(nextRoute);
    }
    const inputs = state.players.map((tank, index) => [tank.id, intent(tick, aimAndMove(state, tank, choices[index]))]);
    state = step(state, Object.fromEntries(inputs));
    onFrame?.(state);
  }
  return state;
}

const SOLO_VICTORY_ROUTE = [
  "LLLLLUUUUUR.UUURUUUUUUURRRRRRURLLULLLRRR",
  "RRRRRDURLLDDDD.UULLLLLLLURRRRRDRRDDDDDU.",
  ".U.LULLLDULLDU.LU.DRDDUU..RR.U.RULLLLLLR",
  "URRRRRURRR.LDDDD.DUUULLLLLLLUDUURRDRRRD.",
  "RDDLD...U",
].join("");

export const FIRST_CARRIER_ROUTE = "....LLLUUURUUUULU.RUUURRUUURUUUDUR.L.L";
const REPLAY_DIRECTIONS = { ".": null, U: "up", D: "down", L: "left", R: "right" };
const ROUTE_TICKS = 8;

export function* soloFrames(seed, route = SOLO_VICTORY_ROUTE, initial = createState("solo", seed)) {
  let state = initial;
  for (const key of route) {
    const dir = REPLAY_DIRECTIONS[key];
    for (let frame = 0; frame < ROUTE_TICKS; frame++) {
      const [tank] = state.players;
      const aimedDown = (dir ?? tank.dir) === "down";
      const aimAwayFromDepot = !aimedDown || tank.x < 159 || tank.x > 255 || tank.y > 390;
      const fire = route === FIRST_CARRIER_ROUTE || aimAwayFromDepot;
      state = step(state, { p1: { seq: state.tick, dir, fire, fireSeq: Number(fire) } });
      yield state;
      if (state.phase !== "playing") return;
    }
  }
}
