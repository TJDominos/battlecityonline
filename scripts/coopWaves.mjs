import assert from "node:assert/strict";
import { test } from "node:test";
import { advanceEnemies } from "../.local/host/src/ai.js";
import { center } from "../.local/host/src/arena.js";
import { defenseCount, enemyCapacity, reinforcementInterval } from "../.local/host/src/coopWaves.js";
import { POINTS_PER_ENEMY, STARTING_LIVES } from "../.local/host/src/defense.js";
import { isRoomBattlefield } from "../.local/host/src/roomSnapshot.js";
import { createCampaign, step } from "../.local/host/src/simulation.js";
import { DEFAULT_PACK, STAGE_BREAK_TICKS, STAGE_COUNT } from "../.local/host/src/stages.js";
import { playThrough } from "../tests/playthrough.js";

const mode = "coop4";
const points = POINTS_PER_ENEMY;
const initialEnemies = 3;
const wave = stage => {
  const fraction = (stage - 1) / 34;
  const count = Math.round(40 + 80 * fraction);
  const interval = Math.round(40 - 20 * fraction);
  return {
    count, interval, capacity: Math.round(5 + 3 * fraction),
    carriers: Math.floor((count + 1) / 5), clearTick: (count - initialEnemies) * interval,
  };
};
const campaignAt = (stage, seed = 1) => createCampaign(mode, seed, DEFAULT_PACK, stage);
const valid = state => assert(isRoomBattlefield(JSON.parse(JSON.stringify(state)), state.mode),
  `Invalid snapshot at stage ${state.campaign?.stage}, tick ${state.tick}`);

function rejected(state, change) {
  const tampered = structuredClone(state);
  change(tampered);
  assert.equal(isRoomBattlefield(tampered, tampered.mode), false, change.toString());
}

function creditRetired(state) {
  const score = state.campaign.startScore + (state.classic.spawned - state.enemies.length) * points;
  return { ...state, score, coopScores: { ...state.coopScores, unassigned: score } };
}

function proveDeployment(start, { count, interval, carriers }) {
  let state = start;
  let appeared = 0;
  while (state.remaining > 0) {
    const nextNumber = state.classic.spawned + 1;
    const boundary = (nextNumber - initialEnemies) * interval;
    const before = creditRetired({ ...state, tick: boundary - 2, enemies: [] });
    const waiting = step(before, {});
    assert.equal(waiting.classic.spawned, nextNumber - 1);
    state = step(waiting, {});
    assert.equal(state.classic.spawned, nextNumber);
    assert.equal(state.classic.spawned + state.remaining, count);
    const [enemy] = state.enemies;
    assert.equal(enemy.id, `e${nextNumber}`);
    if (enemy.carrier) {
      assert.equal(nextNumber % 5, 4);
      appeared++;
    }
    valid(state);
  }
  assert.equal(appeared, carriers);
}

function proveCapacity(start, { capacity, interval }) {
  const template = start.enemies[0];
  const enemies = Array.from({ length: capacity }, (_, index) => ({ ...template, id: `e${index + 1}` }));
  const full = step({ ...start, enemies, tick: interval - 1 }, {});
  const room = step({ ...start, enemies: enemies.slice(1), tick: interval - 1 }, {});
  assert.equal(full.remaining, start.remaining);
  assert.equal(room.remaining, start.remaining - 1);
}

test("each four-player stage uses its own valid count, reserves, cap, cadence and carrier roster", () => {
  let previousCount = 0;
  for (let stage = 1; stage <= STAGE_COUNT; stage++) {
    const expected = wave(stage);
    const start = campaignAt(stage);
    assert(expected.count > previousCount);
    previousCount = expected.count;
    assert.deepEqual(
      [defenseCount(mode, stage), enemyCapacity(mode, stage), reinforcementInterval(mode, stage)],
      [expected.count, expected.capacity, expected.interval],
    );
    assert.deepEqual(start.enemies.map(enemy => enemy.id), ["e1", "e2", "e3"]);
    assert.equal(start.remaining, expected.count - initialEnemies);
    valid(start);
    proveCapacity(start, expected);
    proveDeployment(start, expected);
  }
});

function clearAtEarliestTick(start) {
  const { stage, startTick } = start.campaign;
  const { count, clearTick } = wave(stage);
  return step(creditRetired({
    ...start, tick: startTick + clearTick - 1, enemies: [], remaining: 0,
    classic: { ...start.classic, spawned: count },
  }), {});
}

function advanceBreak(state) {
  while (state.campaign.advanceTicks > 0) {
    state = step(state, {});
    valid(state);
  }
  return state;
}

function checkPrefix(state, { score, ticks, carrierAwards }) {
  assert.equal(state.campaign.startScore, score);
  assert.equal(state.campaign.startTick, ticks);
  assert.equal(state.players[0].lives, STARTING_LIVES + carrierAwards);
  valid(state);
  rejected(state, value => { value.players[0].lives++; });
  if (ticks === 0) return;
  rejected(state, value => { value.campaign.startTick--; value.tick--; });
  rejected(state, value => {
    value.campaign.startScore -= points;
    value.score -= points;
    value.coopScores.unassigned -= points;
  });
}

function playPrefix(firstStage) {
  let state = campaignAt(firstStage);
  const prefix = { score: 0, ticks: 0, carrierAwards: 0 };
  for (let stage = firstStage; stage <= STAGE_COUNT; stage++) {
    assert.equal(state.campaign.stage, stage);
    assert.equal(state.campaign.firstStage ?? 1, firstStage);
    checkPrefix(state, prefix);
    const { count, clearTick, carriers } = wave(stage);
    const cleared = clearAtEarliestTick(state);
    prefix.score += count * points;
    prefix.ticks += clearTick + STAGE_BREAK_TICKS;
    prefix.carrierAwards += carriers;
    assert.equal(cleared.score, prefix.score);
    assert.equal(cleared.players[0].lives, state.players[0].lives);
    cleared.players[0].lives = STARTING_LIVES + prefix.carrierAwards;
    valid(cleared);
    rejected(cleared, value => { value.tick--; });
    rejected(cleared, value => { value.players[0].lives++; });
    state = advanceBreak(cleared);
  }
  assert.equal(state.phase, "won");
}

test("stage breaks preserve exact score, minimum elapsed time and life bounds from selected starts", () => {
  for (const first of [1, 7, 18, 34, 35]) playPrefix(first);
});

test("room snapshots accept real e100–e120 shell owners and reject future or malformed IDs", () => {
  const start = campaignAt(35);
  for (let number = 100; number <= 120; number++) {
    const id = `e${number}`;
    const enemy = { ...start.enemies[0], id };
    if (number % 5 === 4) enemy.carrier = true;
    const target = start.players[0];
    const shell = { owner: id, dir: "down", x: target.x, y: target.y - 12 };
    const snapshot = creditRetired({
      ...start, enemies: [enemy], bullets: [shell], remaining: 120 - number,
      tick: (number - initialEnemies) * 20 + 1,
      classic: { ...start.classic, spawned: number, freezeTicks: 2 },
    });
    valid(snapshot);
    assert.equal(step(snapshot, {}).players[0].lives, target.lives - 1);
    rejected(snapshot, value => { value.bullets[0].owner = `e${number + 1}`; });
    rejected(snapshot, value => { value.enemies[0].id = `e0${number}`; });
    rejected(snapshot, value => { value.enemies[0].carrier = !enemy.carrier; });
  }
});

test("pickup capacity and life awards cannot exceed retired carriers, and the queue clears between stages", () => {
  const state = clearAtEarliestTick(campaignAt(34));
  state.classic.pendingDrops = 1;
  state.pickups = [0, 1, 2].map(column => ({ x: center(column), y: center(0), kind: "life", ttl: 200 }));
  state.players[0].lives = STARTING_LIVES + wave(34).carriers - 4;
  valid(state);
  rejected(state, value => { value.classic.pendingDrops = 0; });
  rejected(state, value => { value.classic.pendingDrops = 25; });
  rejected(state, value => { value.classic.pendingDrops++; });
  rejected(state, value => { value.players[0].lives++; });
  rejected(state, value => { value.pickups.push({ ...value.pickups[0], x: center(3) }); });
  rejected(state, value => { value.pickups[1].x = value.pickups[0].x; });
  rejected(campaignAt(35), value => { value.classic.pendingDrops = 1; });
  const start = campaignAt(35);
  const [tank] = start.enemies;
  const liveCarrier = creditRetired({
    ...start, tick: 20, enemies: [{ ...tank, id: "e4", carrier: true }], remaining: 116,
    classic: { ...start.classic, spawned: 4 },
  });
  valid(liveCarrier);
  rejected(liveCarrier, value => { value.classic.pendingDrops = 1; });
  rejected(liveCarrier, value => { value.pickups = [state.pickups[0]]; });
  const soloPair = createCampaign("coop");
  rejected(soloPair, value => { value.classic.pendingDrops = 1; });
  const next = advanceBreak(state);
  assert.deepEqual(next.pickups, []);
  assert.equal(Object.hasOwn(next.classic, "pendingDrops"), false);
  assert.equal(next.players[0].lives, state.players[0].lives);
  assert.equal(next.remaining, 117);
});

function siegeShot(tick, remaining, enemyId) {
  const state = campaignAt(35);
  const [enemy] = state.enemies;
  Object.assign(enemy, { id: enemyId, x: center(6), y: center(0) + 1, cooldown: 0 });
  Object.assign(state, { tick, remaining, enemies: [enemy] });
  advanceEnemies(state);
  return state.bullets.some(shell => shell.owner === enemyId);
}

test("siege pressure follows deployment and can eventually advance even when reserves stall", () => {
  assert.equal(siegeShot(1079, 4, "e2"), false);
  assert.equal(siegeShot(2160, 117, "e2"), false);
  assert.equal(siegeShot(2160, 4, "e2"), true);
  assert.equal(siegeShot(4319, 117, "e3"), false);
  assert.equal(siegeShot(4320, 117, "e3"), true);
});

function driveStage(stage, seed, choices) {
  let peak = initialEnemies;
  const end = playThrough(mode, choices, campaignAt(stage, seed), state => {
    peak = Math.max(peak, state.enemies.length);
    valid(state);
  });
  assert.equal(end.coopScores.unassigned, 0);
  assert.equal(Object.values(end.coopScores.bySeat).reduce((sum, score) => sum + score, 0), end.score);
  return { end, peak };
}

for (const [stage, seed, choices, tick, score, outcome] of [
  [1, 1, 0, 1549, 4000, "clear"],
  [18, 4, 35, 2757, 7400, "lost"],
  [35, 8, 127, 1798, 6000, "lost"],
]) {
  test(`Stage ${stage} produces the same scored end state twice from legal four-player inputs`, () => {
    const first = driveStage(stage, seed, choices);
    const { end, peak } = first;
    assert.deepEqual(driveStage(stage, seed, choices), first);
    assert.deepEqual([end.tick, end.score, end.campaign.advanceTicks ? "clear" : end.phase], [tick, score, outcome]);
    assert(peak > initialEnemies && peak <= wave(stage).capacity);
    console.log(`Stage ${stage}: ${outcome}, ${tick} ticks, ${peak} peak enemies, ${score} points`);
  });
}
