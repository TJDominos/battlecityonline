import assert from "node:assert/strict";
import { test } from "node:test";
import { canSpawn, center, makeTank, writeCell } from "../.local/tests/arena.js";
import { CARRIER_NUMBERS, FREEZE_TICKS, defenseCount } from "../.local/tests/classic.js";
import { isShovelCell } from "../.local/tests/classicItems.js";
import { POINTS_PER_ENEMY } from "../.local/tests/defense.js";
import { COLS, MAX_SQUAD_PICKUPS, ROWS, TILE } from "../.local/tests/model.js";
import { PICKUP_LIFETIME, collectClassicPickup } from "../.local/tests/pickups.js";
import { createCampaign, createState, step } from "../.local/tests/simulation.js";
import { STAGE_BREAK_TICKS } from "../.local/tests/stages.js";
import { wait } from "../tests/fixtures.js";

function quietBattle(state = createState("coop4", 24)) {
  state.enemies = [];
  state.classic.freezeTicks = FREEZE_TICKS;
  return state;
}

function carrierShot(state, number) {
  const enemy = { ...makeTank(`e${number}`, center(0), center(1), "down", 1), carrier: true };
  state.enemies.push(enemy);
  state.classic.spawned = number;
  state.remaining = defenseCount(state.mode) - number;
  state.bullets.push({ x: enemy.x, y: enemy.y - 14, dir: "down", owner: "p1" });
  return state;
}

function pickupAt({ x, y }, kind) {
  return { x, y, kind, ttl: PICKUP_LIFETIME };
}

function assertNoQueue(state) {
  assert.equal(Object.hasOwn(state.classic, "pendingDrops"), false);
}

function filledBattle(state = quietBattle()) {
  for (const number of CARRIER_NUMBERS.slice(0, MAX_SQUAD_PICKUPS)) {
    const prepared = carrierShot(state, number);
    const copy = structuredClone(prepared);
    state = step(prepared, {});
    assert.deepEqual(state, step(copy, {}));
    assert.deepEqual(prepared, copy);
    assertNoQueue(state);
  }
  assert.equal(state.pickups.length, MAX_SQUAD_PICKUPS);
  return state;
}

function queueFourth(state) {
  // The slice's base has three carriers. Insert one more marked target to exercise capacity.
  const number = CARRIER_NUMBERS[MAX_SQUAD_PICKUPS - 1] + 1;
  const waiting = step(carrierShot(state, number), {});
  assert.equal(waiting.pickups.length, MAX_SQUAD_PICKUPS);
  assert.equal(waiting.classic.pendingDrops, 1);
  assert.equal(waiting.seed, state.seed);
  return waiting;
}

test("three shell kills leave distinct, legal pickups with independent lifetimes", () => {
  const battle = filledBattle();
  assert.deepEqual(battle.pickups.map(pickup => pickup.ttl), [PICKUP_LIFETIME - 2, PICKUP_LIFETIME - 1, PICKUP_LIFETIME]);
  assert.equal(new Set(battle.pickups.map(({ x, y }) => `${x},${y}`)).size, MAX_SQUAD_PICKUPS);
  assert.equal(battle.score, MAX_SQUAD_PICKUPS * POINTS_PER_ENEMY);
  assert.equal(battle.coopScores.bySeat.p1, battle.score);
  for (const { x, y } of battle.pickups) {
    assert(canSpawn(battle, { id: "probe" }, x, y));
    assert.equal(isShovelCell(Math.floor(x / TILE), Math.floor(y / TILE)), false);
  }
});

test("a fourth drop waits for expiry and receives its full lifetime when placed", () => {
  const state = queueFourth(filledBattle());
  const beforeExpiry = wait(state, state.pickups[0].ttl - 1);
  assert.equal(beforeExpiry.pickups[0].ttl, 1);
  assert.equal(beforeExpiry.classic.pendingDrops, 1);
  assert.equal(beforeExpiry.seed, state.seed);

  const refilled = step(beforeExpiry, {});
  assertNoQueue(refilled);
  assert.deepEqual(refilled.pickups.map(pickup => pickup.ttl), [1, 2, PICKUP_LIFETIME]);
  assert(refilled.players.every(player => player.pickupKind === undefined));
  assert.equal(wait(refilled, PICKUP_LIFETIME - 1).pickups[0].ttl, 1);
  assert.deepEqual(wait(refilled, PICKUP_LIFETIME).pickups, []);
});

test("distinct pilots collect together and a freed slot is replenished after claims", () => {
  const state = queueFourth(filledBattle());
  const [first, second] = state.players;
  const [untouched] = state.pickups;
  state.pickups = [pickupAt(first, "star"), pickupAt(second, "helmet"), untouched];

  const result = step(state, {});
  assert.equal(result.players[0].level, 2);
  assert.deepEqual(result.players.map(player => player.pickupKind), ["star", "helmet", undefined, undefined]);
  assert.deepEqual(result.pickups[0], { ...untouched, ttl: untouched.ttl - 1 });
  assert.equal(result.pickups[1].ttl, PICKUP_LIFETIME);
  assert.equal(result.pickups.length, 2);
  assertNoQueue(result);
  assert.deepEqual(result, step(structuredClone(state), {}));
});

test("lack of reachable space retains the queue until a legal cell opens", () => {
  const state = quietBattle();
  state.tiles = Array(ROWS).fill("X".repeat(COLS));
  for (const player of state.players) writeCell(state.tiles, Math.floor(player.x / TILE), ROWS - 1, ".");
  writeCell(state.tiles, 0, 0, ".");
  writeCell(state.tiles, 0, 1, ".");
  const queued = step(carrierShot(state, CARRIER_NUMBERS[0]), {});
  assert.equal(queued.classic.pendingDrops, 1);
  assert.deepEqual(queued.pickups, []);
  assert.equal(queued.seed, state.seed);

  const blocked = step(queued, {});
  assert.equal(blocked.classic.pendingDrops, 1);
  assert.equal(blocked.seed, state.seed);
  assert.deepEqual(blocked.pickups, []);
  writeCell(blocked.tiles, 4, ROWS - 2, ".");
  const refilled = step(blocked, {});
  assert.deepEqual(refilled.pickups.map(({ x, y, ttl }) => [x, y, ttl]),
    [[center(4), center(ROWS - 2), PICKUP_LIFETIME]]);
  assertNoQueue(refilled);
});

test("a simultaneous grenade grant takes precedence and never creates a carrier drop", () => {
  const state = createState("coop4");
  carrierShot(state, CARRIER_NUMBERS[0]);
  state.bullets = [];
  const [first, second] = state.players;
  state.pickups = [pickupAt(first, "grenade"), pickupAt(second, "star")];

  assert.equal(collectClassicPickup(structuredClone(state)), "grenade");
  const result = step(state, {});
  assert.deepEqual(result.players.slice(0, 2).map(player => player.pickupKind), ["grenade", "star"]);
  assert.equal(result.score, state.enemies.length * POINTS_PER_ENEMY);
  assert.equal(result.coopScores.bySeat.p1, result.score);
  assert.equal(result.remaining, state.remaining);
  assert.equal(result.seed, state.seed);
  assert.deepEqual(result.enemies, []);
  assert.deepEqual(result.pickups, []);
  assertNoQueue(result);
});

test("the next campaign stage starts without active pickups or queued opportunities", () => {
  const state = queueFourth(filledBattle(quietBattle(createCampaign("coop4"))));
  state.remaining = 0;
  const cleared = step(state, {});
  assert.equal(cleared.campaign.advanceTicks, STAGE_BREAK_TICKS);
  assert.equal(cleared.classic.pendingDrops, 1);
  assert.equal(cleared.pickups.length, MAX_SQUAD_PICKUPS);

  const next = wait(cleared, STAGE_BREAK_TICKS);
  assert.equal(next.campaign.stage, 2);
  assert.deepEqual(next.pickups, []);
  assertNoQueue(next);
});
