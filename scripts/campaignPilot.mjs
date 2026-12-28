import { writeFileSync } from "node:fs";
import { cellAt, center, DELTA, DIRECTIONS, TANK_RADIUS } from "../.local/tests/arena.js";
import { BASE_PROJECTILE_SPEED, CLASSIC_LEVELS, projectileSpeed } from "../.local/tests/classic.js";
import { COLS, ROWS, TILE } from "../.local/tests/model.js";
import { createCampaign, step } from "../.local/tests/simulation.js";
import { stageName } from "../.local/tests/stages.js";
import { isBrick, isSteel, occupiesPoint, outsideField } from "../.local/tests/terrain.js";

const COMMANDS = [null, ...DIRECTIONS];
const INPUT_VARIANTS = COMMANDS.length * 2;
const MAX_RUN = 25;
const STAGE_TICK_LIMIT = 2_400;
const CAMPAIGN_SEED = 1;
const PROFILES = [
  { hunt: 0.7, caution: 1, roam: 1, lane: 4, ticks: 6, aggressive: false },
  { hunt: 1.6, caution: 0.85, roam: 2, lane: 3, ticks: 6, aggressive: false },
  { hunt: 1.2, caution: 1.4, roam: 2, lane: 8, ticks: 4, aggressive: false },
  { hunt: 1.9, caution: 0.6, roam: 2, lane: 5, ticks: 7, aggressive: true },
  ...[1, 2.5].map(weight => ({
    hunt: 1.25, caution: 1.4, roam: 1.8, lane: 4, ticks: 6, aggressive: false,
    guard: { start: 610, row: 9, weight },
  })),
  ...[4, 6, 8].map(ticks => ({
    hunt: 2, caution: 0.8, roam: 2, lane: 4, ticks, aggressive: false, depotWeight: 2,
  })),
];
const MOVE_TICKS = 7;
const CELL_COUNT = COLS * ROWS;
const HUNT_RANGE = TILE * 5;
const COMBAT_RANGE = TILE * 3;
const DEPOT_CENTER = Math.floor(COLS / 2);
const LAST_ENEMIES_TO_CHASE = 2;
const DEPOT_COLUMNS = [5, 6, 7];
const DEPOT_WALL_ROW = ROWS - 2;
const DEPOT_X = center(DEPOT_CENTER);
const DEFENSE_START = 600;
const LIFE_VALUE = 1600;
const LEVEL_VALUE = 250;

function blocksShot(tile, x, y) {
  return tile === "B" || ((isBrick(tile) || isSteel(tile)) && occupiesPoint(tile, x, y));
}

function safeFire(state, dir) {
  const [tank] = state.players;
  const [dx, dy] = DELTA[dir ?? tank.dir];
  for (let offset = TANK_RADIUS; offset < TILE * ROWS; offset += 2) {
    const x = tank.x + dx * offset;
    const y = tank.y + dy * offset;
    const col = Math.floor(x / TILE);
    const row = Math.floor(y / TILE);
    if (outsideField(x, y)) return true;
    const tile = cellAt(state.tiles, x, y);
    if (!blocksShot(tile, x, y)) continue;
    return !isBrick(tile) || !DEPOT_COLUMNS.includes(col) || row < DEPOT_WALL_ROW;
  }
  return true;
}

function appendInput(route, input) {
  const action = COMMANDS.indexOf(input.dir) + (input.fire ? COMMANDS.length : 0);
  const last = route.at(-1);
  if (last % INPUT_VARIANTS === action && last + INPUT_VARIANTS < INPUT_VARIANTS * MAX_RUN) {
    route[route.length - 1] += INPUT_VARIANTS;
  } else {
    route.push(action);
  }
}

function replayMacro(state, dir, profile, route) {
  for (let i = 0; i < profile.ticks; i++) {
    const input = { dir, fire: profile.aggressive || safeFire(state, dir), seq: state.tick, fireSeq: 0 };
    if (route) appendInput(route, input);
    state = step(state, { p1: input });
    if (state.phase !== "playing" || state.campaign.advanceTicks > 0) break;
  }
  return state;
}

function projectedHit(state, x, y, dir, target, speed, margin = TANK_RADIUS) {
  const [dx, dy] = DELTA[dir];
  const ahead = (target.x - x) * dx + (target.y - y) * dy;
  const across = Math.abs((target.x - x) * dy - (target.y - y) * dx);
  if (ahead < -margin || across > margin) return Infinity;
  for (let offset = 1; offset <= ahead; offset += 3) {
    const shotX = x + offset * dx;
    const shotY = y + offset * dy;
    if (blocksShot(cellAt(state.tiles, shotX, shotY), shotX, shotY)) return Infinity;
  }
  return Math.max(0, ahead - margin) / speed;
}

function firePotential(state) {
  const [tank] = state.players;
  let value = 0;
  const [dx, dy] = DELTA[tank.dir];
  for (const enemy of state.enemies) {
    const eta = projectedHit(state, tank.x + dx * TANK_RADIUS, tank.y + dy * TANK_RADIUS,
      tank.dir, enemy, projectileSpeed(tank));
    if (eta < 17) value = Math.max(value, 37 - 1.7 * eta);
  }
  for (const bullet of state.bullets) {
    if (bullet.owner !== tank.id) continue;
    for (const enemy of state.enemies) {
      const eta = projectedHit(state, bullet.x, bullet.y, bullet.dir, enemy, projectileSpeed(bullet));
      if (eta < 16) value = Math.max(value, 43 - 1.6 * eta);
    }
  }
  return value;
}

function projectileRisk(state, tank) {
  const [player] = state.players;
  let value = 0;
  for (const bullet of state.bullets) {
    if (bullet.owner === player.id) continue;
    const eta = projectedHit(state, bullet.x, bullet.y, bullet.dir, tank, BASE_PROJECTILE_SPEED, 14);
    if (eta >= 18) continue;
    value += Math.max(0, 17 - eta) ** 2 * 0.7;
  }
  return value;
}

function opponentRisk(state, tank) {
  let risk = 0;
  for (const enemy of state.enemies) {
    const x = Math.abs(enemy.x - tank.x);
    const y = Math.abs(enemy.y - tank.y);
    if (x + y > COMBAT_RANGE) continue;
    const [dx, dy] = DELTA[enemy.dir];
    const toward = (tank.x - enemy.x) * dx + (tank.y - enemy.y) * dy > 0;
    const cross = dx === 0 ? x : y;
    const direct = projectedHit(state, enemy.x + dx * TANK_RADIUS, enemy.y + dy * TANK_RADIUS,
      enemy.dir, tank, BASE_PROJECTILE_SPEED, 20);
    risk += Math.max(0, 61 - x - y);
    if (toward && direct < 12) risk += (12 - direct) * 5 + Math.max(0, 11 - enemy.cooldown) * 4;
    if (toward && cross < 22) risk += (22 - cross);
  }
  return risk;
}

function cellIndex(x, y) {
  return Math.floor(y / TILE) * COLS + Math.floor(x / TILE);
}

function travelCost(state, index) {
  const [tank] = state.players;
  const tile = state.tiles[Math.floor(index / COLS)][index % COLS];
  const wholeSteel = tile === "X" || tile === "=";
  if (tile === "B" || tile === "~" || (wholeSteel && tank.level < CLASSIC_LEVELS)) return Infinity;
  // The search may approach a half wall off center. Simulation decides whether the tank fits.
  if (isBrick(tile) || isSteel(tile)) return 2.8;
  return 1;
}

function gridDistances(state, goal) {
  const distances = Array(CELL_COUNT).fill(Infinity);
  const queue = [goal];
  distances[goal] = 0;
  while (queue.length) {
    const current = queue.shift();
    const cost = travelCost(state, current);
    if (!Number.isFinite(cost)) continue;
    for (const [dx, dy] of Object.values(DELTA)) {
      const x = current % COLS + dx;
      const y = Math.floor(current / COLS) + dy;
      if (x < 0 || x >= COLS || y < 0 || y >= ROWS) continue;
      const next = y * COLS + x;
      const distance = distances[current] + cost;
      if (distance >= distances[next]) continue;
      distances[next] = distance;
      queue.push(next);
    }
  }
  return distances;
}

function weightedDistance(tank, distances) {
  const index = cellIndex(tank.x, tank.y);
  const x = center(index % COLS);
  const y = center(Math.floor(index / COLS));
  let distance = distances[index] * TILE;
  const [dx, dy] = [tank.x - x, tank.y - y];
  const xAdjacent = dx === 0 ? index : index + Math.sign(dx);
  const yAdjacent = dy === 0 ? index : index + Math.sign(dy) * COLS;
  if (distances[xAdjacent] < distances[index]) distance -= Math.abs(dx);
  else distance += Math.abs(dx) / 2;
  if (distances[yAdjacent] < distances[index]) distance -= Math.abs(dy);
  else distance += Math.abs(dy) / 2;
  return distance;
}

function guardObjective(state, profile) {
  const startTick = state.campaign.startTick;
  if (!profile.guard || state.tick - startTick < profile.guard.start) return undefined;
  if (state.remaining === 0 && state.enemies.length <= LAST_ENEMIES_TO_CHASE) return undefined;
  const spot = profile.guard.row * COLS + DEPOT_CENTER;
  if (!Number.isFinite(travelCost(state, spot))) return undefined;
  return { distances: gridDistances(state, spot), weight: profile.guard.weight };
}

function depotDistance(tank) {
  return Math.abs(tank.x - DEPOT_X) + center(ROWS - 1) - tank.y;
}

function target(state, profile, stagnation) {
  const [tank] = state.players;
  const guard = guardObjective(state, profile);
  if (guard) return guard;
  const pickup = state.pickups[0];
  if (pickup && (pickup.kind === "life" || (pickup.kind === "star" && tank.level < CLASSIC_LEVELS))) {
    return { distances: gridDistances(state, cellIndex(pickup.x, pickup.y)), weight: 1.2 };
  }
  const elapsed = state.tick - state.campaign.startTick;
  const depotWeight = elapsed >= DEFENSE_START ? profile.depotWeight ?? 0 : 0;
  const candidates = state.enemies.map(enemy => {
    const distances = gridDistances(state, cellIndex(enemy.x, enemy.y));
    const distance = weightedDistance(tank, distances);
    return { distances, distance, priority: distance + depotWeight * depotDistance(enemy) };
  }).sort((left, right) => left.priority - right.priority);
  const closest = candidates[0];
  if (closest) return { distances: closest.distances, weight: closest.distance <= HUNT_RANGE ? profile.hunt : 0.8 };
  return { distances: gridDistances(state, (ROWS - 4) * COLS + profile.lane), weight: stagnation > 60 ? 0.5 : 0.25 };
}

// Score kills in game points and weigh a lost life above any short-term gain.
function actionRating(state, next, objective, visited, profile) {
  if (next.phase === "lost") return -10_000;
  if (next.phase === "won" || next.campaign.advanceTicks > 0) return 10_000 + next.players[0].lives * LIFE_VALUE;
  const [before] = state.players;
  const [tank] = next.players;
  const point = cellIndex(tank.x, tank.y);
  const progress = weightedDistance(before, objective.distances) - weightedDistance(tank, objective.distances);
  const moved = Number.isFinite(progress) ? progress * objective.weight : 0;
  const danger = tank.helmetTicks > MOVE_TICKS ? 0
    : (projectileRisk(next, tank) + opponentRisk(next, tank)) * profile.caution;
  const broken = state.tiles.reduce((sum, line, index) => sum + Number(line !== next.tiles[index]), 0);
  return next.score - state.score + (tank.lives - before.lives) * LIFE_VALUE
    + (tank.level - before.level) * LEVEL_VALUE + moved + firePotential(next)
    + broken * 3 + Math.min(9, (tank.helmetTicks ?? 0) / 12)
    - danger - Math.min(20, (visited.get(point) ?? 0) * profile.roam);
}

function chooseAction(state, goal, visited, profile) {
  const options = COMMANDS.map(dir => {
    const next = replayMacro(state, dir, profile);
    return { dir, next, value: actionRating(state, next, goal, visited, profile) };
  });
  // Try a second move from each candidate, then execute only the first move.
  for (const option of options) {
    if (option.next.phase !== "playing" || option.next.campaign.advanceTicks) continue;
    let future = -Infinity;
    for (const second of COMMANDS) {
      const end = replayMacro(option.next, second, profile);
      future = Math.max(future, actionRating(state, end, goal, visited, profile));
    }
    option.value = option.value * 0.2 + future * 0.8;
  }
  return options.sort((a, b) => b.value - a.value)[0];
}

function pilotStage(initial, profile) {
  const route = [];
  const visited = new Map();
  let state = initial;
  let lastKill = initial.tick;
  while (state.phase === "playing" && state.campaign.advanceTicks === 0 && state.tick - initial.tick < STAGE_TICK_LIMIT) {
    const goal = target(state, profile, state.tick - lastKill);
    const best = chooseAction(state, goal, visited, profile);
    const [tank] = best.next.players;
    const position = cellIndex(tank.x, tank.y);
    if (best.next.score > state.score) {
      lastKill = best.next.tick;
      visited.clear();
    }
    visited.set(position, (visited.get(position) ?? 0) + 1);
    state = replayMacro(state, best.dir, profile, route);
  }
  const [{ lives, level }] = state.players;
  return {
    route: Buffer.from(route).toString("base64"),
    checkpoint: [state.tick - initial.tick, lives, level, state.seed],
    state,
  };
}

function searchStage(initial) {
  const cleared = [];
  const outcomes = [];
  const name = stageName(initial.campaign.stage);
  for (const profile of PROFILES) {
    const result = pilotStage(initial, profile);
    const { state } = result;
    outcomes.push({ ticks: result.checkpoint[0], score: state.score - initial.score, depot: state.baseAlive });
    if (state.phase !== "won" && state.campaign.advanceTicks === 0) continue;
    cleared.push(result);
    if (result.checkpoint[1] >= initial.players[0].lives) break;
  }
  if (!cleared.length) throw new Error(`Could not clear ${name}: ${JSON.stringify(outcomes)}`);
  return cleared.sort((a, b) => b.checkpoint[1] - a.checkpoint[1] || b.checkpoint[2] - a.checkpoint[2])[0];
}

function searchCampaign() {
  const stages = [];
  let state = createCampaign("solo", CAMPAIGN_SEED);
  while (state.phase === "playing") {
    const result = searchStage(state);
    state = result.state;
    stages.push({ checkpoint: result.checkpoint, route: result.route });
    const evidence = { seed: CAMPAIGN_SEED, stages, finalTick: state.tick, finalScore: state.score };
    writeFileSync(new URL("../.local/campaign-win-search.json", import.meta.url), JSON.stringify(evidence));
    console.log(`Cleared stage ${state.campaign.stage} at tick ${state.tick}`);
    while (state.campaign.advanceTicks) state = step(state, {});
  }
}

searchCampaign();
