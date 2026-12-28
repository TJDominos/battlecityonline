import assert from "node:assert/strict";
import test from "node:test";
import { center } from "../.local/tests/arena.js";
import { ROOM_MODES } from "../.local/tests/modes.js";
import { createState, step } from "../.local/tests/simulation.js";
import { intent } from "./fixtures.js";

const modes = ["solo", ...ROOM_MODES];

test("each mode starts with an unsigned seed and default player progression", () => {
  for (const mode of modes) {
    const state = createState(mode, -1);
    assert.equal(state.seed, 0xffff_ffff);
    assert.equal(createState(mode).seed, 1);
    assert.equal(createState(mode, 0).seed, 0);
    assert.equal(createState(mode, 2 ** 32 + 7).seed, 7);
    assert.deepEqual(state.pickups, []);
    for (const { level, armor, rapidTicks, pickupKind, pickupTicks } of state.players) {
      assert.deepEqual([level, armor, rapidTicks, pickupKind, pickupTicks], [1, false, 0, undefined, 0]);
    }
    for (const enemy of state.enemies) {
      for (const field of ["level", "armor", "rapidTicks", "pickupKind", "pickupTicks"]) {
        assert.equal(Object.hasOwn(enemy, field), false);
      }
    }
  }
});

test("a playing tick deep-copies pickups and preserves them through JSON", () => {
  const initial = createState("coop", 72);
  const pickup = Object.freeze({ x: center(6), y: center(6), kind: "star", ttl: 80 });
  initial.pickups = Object.freeze([pickup]);
  const next = step(initial, { p1: intent(1, "up", true) });
  assert.equal(next.tick, 1);
  assert.equal(next.seed, 72);
  assert.deepEqual(next.pickups, initial.pickups);
  assert.notEqual(next.pickups, initial.pickups);
  assert.notEqual(next.pickups[0], pickup);
  assert.deepEqual(JSON.parse(JSON.stringify(next)), next);
});

function replay(state) {
  for (let seq = 0; seq < 120; seq++) {
    const dir = ["up", "right", "down", "left"][Math.floor(seq / 30)];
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
    assert.ok(next.tick > 1);
    assert.equal(next.seed, 23);
    assert.deepEqual(replay(roundTripped), next);
    assert.deepEqual(initial, createState(mode, 23));
  }
});
