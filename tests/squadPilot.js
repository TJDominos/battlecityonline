import { cellAt, center, DELTA, DIRECTIONS, moveTank, TANK_RADIUS } from "../.local/host/src/arena.js";
import { BASE_PROJECTILE_SPEED, CLASSIC_LEVELS, projectileSpeed } from "../.local/host/src/classic.js";
import { COLS, ROWS, TILE } from "../.local/host/src/model.js";
import { isBrick, isSteel, occupiesPoint, outsideField } from "../.local/host/src/terrain.js";

const OPTIONS = [null, ...DIRECTIONS];
const DEPOT = { x: center(6), y: center(12) };
const CELL_COUNT = COLS * ROWS;
const MOVE_SPEED = 3;
const ROUTE_INTERVAL = 9;
const FALLBACK_LANES = [4, 8, 1, 11];
const cellIndex = (x, y) => Math.floor(y / TILE) * COLS + Math.floor(x / TILE);
const distanceInPixels = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

function travelCost(tile, level) {
  if (tile === "B" || tile === "~" || ("X=".includes(tile) && level < CLASSIC_LEVELS)) return Infinity;
  if (isBrick(tile) || isSteel(tile)) return 2;
  return 1;
}

// Work backward from the goal. Brick lanes cost more because they need clearing.
function distancesTo(state, goal, player) {
  const distances = Array(CELL_COUNT).fill(Infinity);
  const queue = [cellIndex(goal.x, goal.y)];
  distances[queue[0]] = 0;
  for (let index = 0; index < queue.length; index++) {
    const current = queue[index];
    const col = current % COLS;
    const row = Math.floor(current / COLS);
    const cost = travelCost(state.tiles[row][col], player.level);
    if (!Number.isFinite(cost)) continue;
    for (const [dx, dy] of Object.values(DELTA)) {
      const x = col + dx;
      const y = row + dy;
      if (x < 0 || x >= COLS || y < 0 || y >= ROWS) continue;
      const next = y * COLS + x;
      if (distances[next] <= distances[current] + cost) continue;
      distances[next] = distances[current] + cost;
      queue.push(next);
    }
  }
  return distances;
}

function distanceTo(player, goal, distances) {
  const index = cellIndex(player.x, player.y);
  const col = index % COLS;
  const row = Math.floor(index / COLS);
  if (index === cellIndex(goal.x, goal.y)) return distanceInPixels(player, goal);
  const here = distances[index];
  const x = player.x - center(col);
  const y = player.y - center(row);
  const nextX = col + Math.sign(x);
  const nextY = row + Math.sign(y);
  const horizontal = nextX >= 0 && nextX < COLS && distances[row * COLS + nextX] < here;
  const vertical = nextY >= 0 && nextY < ROWS && distances[nextY * COLS + col] < here;
  return here * TILE + (horizontal ? -Math.abs(x) : Math.abs(x)) + (vertical ? -Math.abs(y) : Math.abs(y));
}

function firstWall(state, bullet, max) {
  const [dx, dy] = DELTA[bullet.dir];
  for (let offset = 1; offset <= max; offset += 3) {
    const x = bullet.x + offset * dx;
    const y = bullet.y + offset * dy;
    const tile = cellAt(state.tiles, x, y);
    if (outsideField(x, y) || tile === "B" || (isBrick(tile) || isSteel(tile)) && occupiesPoint(tile, x, y)) {
      return { distance: offset, tile, x, y };
    }
  }
  return { distance: Infinity };
}

function lineDistance(bullet, tank, margin = TANK_RADIUS) {
  const [dx, dy] = DELTA[bullet.dir];
  const x = tank.x - bullet.x;
  const y = tank.y - bullet.y;
  const ahead = x * dx + y * dy;
  const across = Math.abs(x * dy - y * dx);
  return ahead > -margin && across <= margin ? Math.max(0, ahead - margin) : Infinity;
}

function aim(state, player) {
  const muzzle = shotOrigin(player);
  const wall = firstWall(state, muzzle, 180);
  const targets = state.enemies.map(enemy => lineDistance(muzzle, enemy)).filter(distance => distance < wall.distance);
  const distance = Math.min(...targets);
  const fire = !isBrick(wall.tile ?? "") || wall.y < TILE * 11 || Math.abs(wall.x - DEPOT.x) > TILE * 1.5;
  const eta = distance / projectileSpeed(player);
  return { fire, value: Math.max(0, 42 - 1.6 * eta) };
}

function shotOrigin(tank) {
  const [dx, dy] = DELTA[tank.dir];
  return { x: tank.x + dx * TANK_RADIUS, y: tank.y + dy * TANK_RADIUS, dir: tank.dir };
}

function risk(player, incoming, time) {
  if (player.helmetTicks > time + 3) return 0;
  let value = 0;
  for (const bullet of incoming) {
    const distance = lineDistance(bullet, player, 12);
    if (distance >= bullet.wall) continue;
    const eta = distance / BASE_PROJECTILE_SPEED + bullet.delay;
    if (eta < time - 2 || eta > time + 11) continue;
    value += Math.max(0, 14 - Math.abs(eta - time)) ** 2 * (bullet.delay >= 0 ? 2.2 : 3.0);
  }
  return value;
}

function incomingFor(state) {
  const existing = state.bullets.filter(bullet => bullet.owner.startsWith("e"));
  const potential = state.enemies.filter(enemy => enemy.cooldown < 11);
  return [
    ...existing.map(bullet => ({ ...bullet, delay: -1 })),
    ...potential.map(enemy => ({ ...shotOrigin(enemy), delay: enemy.cooldown })),
  ].map(bullet => ({ ...bullet, wall: firstWall(state, bullet, 136).distance }));
}

function flankGoal(state, player, enemy) {
  const candidates = DIRECTIONS.map(dir => {
    const [dx, dy] = DELTA[dir];
    return { x: enemy.x + dx * TILE * 2, y: enemy.y + dy * TILE * 2 };
  });
  return candidates.filter(goal => travelCost(cellAt(state.tiles, goal.x, goal.y), 1) === 1)
    .map(goal => ({ goal, distances: distancesTo(state, goal, player), pickup: false }))
    .sort((a, b) => distanceTo(player, a.goal, a.distances) - distanceTo(player, b.goal, b.distances))[0];
}

function goalFor(state, player, prior, profile, stalled) {
  const unclaimed = state.pickups.filter(p => !prior.includes(p));
  const targets = [...unclaimed, ...state.enemies];
  let best = Infinity;
  let result;
  for (const goal of targets) {
    const distances = distancesTo(state, goal, player);
    const distance = distanceTo(player, goal, distances);
    const pickup = unclaimed.includes(goal);
    const eta = distance / MOVE_SPEED;
    if (pickup && eta + 8 > goal.ttl) continue;
    const depotDistance = distanceInPixels(goal, DEPOT);
    const combatPriority = 0.18 * depotDistance;
    const score = distance + (pickup ? -145 : combatPriority) + (prior.includes(goal) ? 55 : 0);
    if (score >= best) continue;
    result = { goal, distances, pickup };
    best = score;
  }
  if (result) {
    const flank = profile.flank && stalled && !result.pickup && flankGoal(state, player, result.goal);
    return flank || result;
  }
  const goal = { x: center(FALLBACK_LANES[Number(player.id[1]) - 1]), y: center(3) };
  return { goal, distances: distancesTo(state, goal, player), pickup: false };
}

function rateAction(state, player, dir, target, incoming, profile) {
  const tank = { ...player };
  if (dir) moveTank(state, tank, dir, MOVE_SPEED);
  const immediate = aim(state, tank);
  let danger = risk(tank, incoming, 1);
  for (let tick = 2; tick <= 4; tick++) {
    if (dir) moveTank(state, tank, dir, MOVE_SPEED);
    danger = Math.max(danger, risk(tank, incoming, tick));
  }
  const later = aim(state, tank);
  const projected = distanceTo(tank, target.goal, target.distances);
  const distance = Number.isFinite(projected) ? projected : distanceInPixels(tank, target.goal) + 1000;
  const shooting = target.pickup ? 0.25 : 1;
  const shoot = Math.max(immediate.value, later.value * 0.8) * shooting;
  const delay = Math.max(0, 12 - player.cooldown) / 12;
  const value = -distance * (target.pickup ? 2 : 1) + shoot * (0.65 + delay) - danger * profile.caution;
  const fire = immediate.fire && (immediate.value > 0 || Boolean(dir) || player.dir !== "down");
  return { dir, fire, value };
}

// Preview short moves on a copy of each tank. The real battlefield changes only through player inputs.
export function createSquadPilot({ order, caution, flank = false }) {
  const profile = { caution, flank };
  let seekAt = 0;
  let targets = new Map();
  let enemyCount = 0;
  let pickups = [];
  let lastKill = 0;
  let score = 0;
  return state => {
    if (score !== state.score) {
      lastKill = state.tick;
      score = state.score;
    }
    const incoming = incomingFor(state);
    const players = state.players.filter(player => player.lives > 0);
    const priority = player => (Number(player.id[1]) + order) % FALLBACK_LANES.length;
    const orderedPlayers = players.slice().sort((a, b) => priority(a) - priority(b));
    const pickupKeys = state.pickups.map(pickup => cellIndex(pickup.x, pickup.y));
    if (state.tick >= seekAt || enemyCount !== state.enemies.length || pickupKeys.join() !== pickups.join()) {
      const goals = [];
      targets = new Map();
      for (const player of orderedPlayers) {
        const target = goalFor(state, player, goals, profile, state.tick - lastKill > 100);
        goals.push(target.goal);
        targets.set(player.id, target);
      }
      seekAt = state.tick + ROUTE_INTERVAL;
      pickups = pickupKeys;
      enemyCount = state.enemies.length;
    }
    return Object.fromEntries(players.map(player => {
      const target = targets.get(player.id);
      const options = OPTIONS.map(dir => rateAction(state, player, dir, target, incoming, profile));
      const { dir, fire } = options.sort((a, b) => b.value - a.value)[0];
      return [player.id, { dir, fire, seq: state.tick, fireSeq: 0 }];
    }));
  };
}
