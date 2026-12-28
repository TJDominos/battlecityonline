import assert from "node:assert/strict";
import test from "node:test";
import { center } from "../.local/tests/arena.js";
import { HZ, MAX_PICKUP_TICKS, MAX_RAPID_TICKS, MAX_TANK_LEVEL, STAR_SHIELD_TICKS } from "../.local/tests/model.js";
import { ROOM_MODES } from "../.local/tests/modes.js";
import { createState, step } from "../.local/tests/simulation.js";
import { intent, legacyDefense, shotAt, wait } from "./fixtures.js";

const modes = ["solo", ...ROOM_MODES];

test("each mode starts with an unsigned seed and default player progression", () => {
  for (const mode of modes) {
    const state = createState(mode, -1);
    assert.equal(state.seed, 0xffff_ffff);
    assert.equal(createState(mode).seed, 1);
    assert.equal(createState(mode, 0).seed, 0);
    assert.equal(createState(mode, 2 ** 32 + 7).seed, 7);
    assert.deepEqual(state.pickups, []);
    for (const { level, armor, rapidTicks, pickupKind, pickupTicks, starShieldTicks } of state.players) {
      assert.deepEqual([level, armor, rapidTicks, pickupKind, pickupTicks, starShieldTicks], [1, false, 0, undefined, 0, undefined]);
    }
    for (const enemy of state.enemies) {
      for (const field of ["level", "armor", "rapidTicks", "pickupKind", "pickupTicks", "starShieldTicks"]) {
        assert.equal(Object.hasOwn(enemy, field), false);
      }
    }
  }
});

test("a playing tick deep-copies pickups and preserves them through JSON", () => {
  const initial = createState("coop", 72);
  initial.tick = 1;
  const pickup = Object.freeze({ x: center(6), y: center(6), kind: "star", ttl: 80 });
  initial.pickups = Object.freeze([pickup]);
  const next = step(initial, { p1: intent(1, "up", true) });
  assert.equal(next.tick, 2);
  assert.equal(next.seed, 72);
  assert.deepEqual(next.pickups, [{ ...pickup, ttl: 79 }]);
  assert.equal(initial.pickups[0].ttl, 80);
  assert.notEqual(next.pickups, initial.pickups);
  assert.notEqual(next.pickups[0], pickup);
  assert.deepEqual(JSON.parse(JSON.stringify(next)), next);
});

function replay(state) {
  for (let seq = 0; seq < 250; seq++) {
    const dir = ["up", "right", "down", "left"][Math.floor(seq / 30) % 4];
    const inputs = Object.fromEntries(state.players.map(({ id }) => [id, intent(seq, dir, seq % 2 === 0)]));
    state = step(state, inputs);
  }
  return state;
}

test("all modes replay the same inputs deterministically from a serialized state", () => {
  for (const mode of modes) {
    const initial = createState(mode, 23);
    const roundTripped = JSON.parse(JSON.stringify(initial));
    const next = replay(initial);
    assert.ok(next.tick >= 201);
    if (!initial.classic) assert.notEqual(next.seed, 23);
    assert.deepEqual(replay(roundTripped), next);
    assert.deepEqual(initial, createState(mode, 23));
  }
});

function openDuel() {
  const state = createState("duel");
  state.tick = 1;
  Object.assign(state.players[0], { x: center(4), y: center(11) });
  return state;
}

function pickupFor(tank, kind) {
  return { x: tank.x, y: tank.y, kind, ttl: 200 };
}

function grant(state, kind) {
  const [tank] = state.players;
  return step({ ...state, pickups: [pickupFor(tank, kind)] }, {});
}

function fireOnce(state, seq) {
  return step(state, { p1: intent(seq, null, true) });
}

test("stars increase level and shorten firing cooldown, with rapid fire at the cap", () => {
  let state = openDuel();
  for (const [level, cooldown] of [[1, 9], [2, 7], [3, 5]]) {
    assert.equal(state.players[0].level, level);
    assert.equal(fireOnce(state, level).players[0].cooldown, cooldown);
    state = grant(state, "star");
    assert.equal(state.pickups.length, 0);
    assert.equal(state.players[0].pickupKind, "star");
    assert.equal(state.players[0].pickupTicks, MAX_PICKUP_TICKS);
    assert.equal(state.players[0].starShieldTicks, STAR_SHIELD_TICKS);
  }
  assert.equal(state.players[0].level, MAX_TANK_LEVEL);
  assert.equal(state.players[0].rapidTicks, MAX_RAPID_TICKS);
  assert.equal(fireOnce(state, 4).players[0].cooldown, 3);
});

test("a star refreshes protection at max level and can be collected with full boosts", () => {
  const state = grant(grant(openDuel(), "star"), "star");
  const elapsed = wait(state, 15);
  assert.equal(elapsed.players[0].starShieldTicks, STAR_SHIELD_TICKS - 15);
  const pickup = pickupFor(elapsed.players[0], "star");
  const refreshed = step({ ...elapsed, pickups: [pickup, { ...pickup }] }, {});
  assert.equal(refreshed.pickups.length, 0);
  assert.equal(refreshed.players[0].level, MAX_TANK_LEVEL);
  assert.equal(refreshed.players[0].rapidTicks, MAX_RAPID_TICKS);
  assert.equal(refreshed.players[0].starShieldTicks, STAR_SHIELD_TICKS);
});

test("rapid fire and pickup feedback expire on their own tick boundaries", () => {
  const upgraded = grant(openDuel(), "rapid");
  const shot = fireOnce(upgraded, 1);
  assert.equal(shot.players[0].cooldown, 3);
  assert.equal(shot.players[0].rapidTicks, MAX_RAPID_TICKS - 1);
  const feedback = wait(shot, MAX_PICKUP_TICKS - 2);
  assert.equal(feedback.players[0].pickupTicks, 1);
  assert.equal(feedback.players[0].pickupKind, "rapid");
  const later = step(feedback, {});
  assert.equal(later.players[0].pickupTicks, 0);
  assert.equal(later.players[0].pickupKind, undefined);
  assert.equal(later.players[0].rapidTicks, MAX_RAPID_TICKS - MAX_PICKUP_TICKS);
  const last = wait(upgraded, MAX_RAPID_TICKS - 1);
  assert.equal(last.players[0].rapidTicks, 1);
  assert.equal(fireOnce(last, 2).players[0].cooldown, 9);
  assert.equal(upgraded.players[0].rapidTicks, MAX_RAPID_TICKS);
});

function impact(state, owner, input = {}) {
  return step({ ...state, bullets: [shotAt(state.players[0], owner)] }, input);
}

test("the star lasts exactly 60 ticks and firing drops only PvP spawn protection", () => {
  const state = grant(grant(openDuel(), "armor"), "star");
  state.players[0].shieldTicks = HZ;
  const fired = impact(state, "p2", { p1: intent(1, null, true) });
  const { cooldown, shieldTicks, starShieldTicks, armor } = fired.players[0];
  assert.ok(cooldown > 0);
  assert.deepEqual([shieldTicks, starShieldTicks, armor], [0, STAR_SHIELD_TICKS - 1, true]);
  const beforeEnd = wait(fired, STAR_SHIELD_TICKS - 3);
  const last = impact(beforeEnd, "p2");
  assert.equal(last.tick - state.tick, 59);
  assert.deepEqual([last.players[0].starShieldTicks, last.players[0].lives, last.players[0].armor], [1, 1, true]);
  const expired = impact(last, "p2");
  assert.equal(expired.tick - state.tick, 60);
  assert.deepEqual([expired.players[0].starShieldTicks, expired.players[0].lives, expired.players[0].armor], [0, 1, false]);
  const down = impact(expired, "p2");
  assert.deepEqual([down.players[0].starShieldTicks, down.players[0].lives], [0, 0]);
  const respawned = wait(down, HZ * 2);
  assert.deepEqual([respawned.players[0].starShieldTicks, respawned.players[0].shieldTicks], [0, HZ]);
});

test("legacy co-op collects before combat, consumes armor once, penalties stop at level one", () => {
  const state = legacyDefense("coop");
  state.tick = 2;
  const [tank] = state.players;
  state.pickups = [pickupFor(tank, "armor")];
  Object.assign(tank, { level: 2, rapidTicks: 90 });
  const blocked = impact(state, "e1");
  assert.deepEqual([blocked.players[0].level, blocked.players[0].lives, blocked.players[0].armor], [2, 3, false]);
  assert.equal(blocked.players[0].pickupKind, "armor");
  assert.equal(blocked.pickups.length, 0);
  const down = impact(blocked, "e1");
  const { level, lives, armor, rapidTicks, pickupTicks, pickupKind } = down.players[0];
  assert.deepEqual([level, lives, armor, rapidTicks, pickupTicks, pickupKind], [1, 2, false, 0, 0, undefined]);
  assert.equal(impact(down, "e1").players[0].level, 1);
  assert.equal(state.players[0].level, 2);
});

test("a redundant armor pickup stays available for another tank", () => {
  const state = grant(openDuel(), "armor");
  const spare = grant(state, "armor");
  assert.equal(spare.pickups.length, 1);
  const [first, second] = spare.players;
  const { x, y } = spare.pickups[0];
  Object.assign(first, { x: x - 10, y });
  Object.assign(second, { x: x + 11, y });
  const claimed = step(spare, {});
  assert.equal(claimed.pickups.length, 0);
  assert.deepEqual(claimed.players.map(tank => tank.armor), [true, true]);
});

test("PvP shield precedes armor unless firing breaks it and death resets temporary boosts", () => {
  const state = openDuel();
  const [tank] = state.players;
  Object.assign(tank, { level: 3, shieldTicks: 2, armor: true, rapidTicks: 30, pickupKind: "rapid", pickupTicks: 12 });
  const shield = impact(state, "p2");
  assert.deepEqual([shield.players[0].lives, shield.players[0].shieldTicks, shield.players[0].armor], [1, 1, true]);
  const armor = impact(shield, "p2");
  assert.deepEqual([armor.players[0].lives, armor.players[0].shieldTicks, armor.players[0].armor], [1, 0, false]);
  const fired = impact(state, "p2", { p1: intent(1, null, true) });
  assert.deepEqual([fired.players[0].lives, fired.players[0].shieldTicks, fired.players[0].armor], [1, 0, false]);
  const down = impact(armor, "p2");
  const { lives, level, armor: equipped, rapidTicks, pickupTicks, pickupKind, respawnTicks } = down.players[0];
  assert.deepEqual([lives, level, equipped, rapidTicks, pickupTicks, pickupKind], [0, 2, false, 0, 0, undefined]);
  assert.equal(respawnTicks, HZ * 2);
  const returned = wait(down, HZ * 2);
  assert.deepEqual([returned.players[0].lives, returned.players[0].level, returned.players[0].shieldTicks], [1, 2, HZ]);
});
