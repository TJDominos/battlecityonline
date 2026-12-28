import assert from "node:assert/strict";
import test from "node:test";
import { COLS, ROWS } from "../.local/tests/model.js";
import { createState, step } from "../.local/tests/simulation.js";

test("the practice map dimensions and multiplayer seats match the shared contract", () => {
  const state = createState("coop");
  assert.equal(state.tiles.length, ROWS);
  assert.ok(state.tiles.every(row => row.length === COLS));
  assert.deepEqual(state.players.map(player => player.id), ["p1", "p2"]);
});

test("one accepted input turns and moves the tank without mutating the source", () => {
  const state = createState("solo");
  const original = structuredClone(state);
  const inputs = { p1: { dir: "right", fire: false, seq: 0, fireSeq: 0 } };
  const next = step(state, inputs);
  assert.equal(next.tick, 1);
  assert.ok(next.players[0].x > state.players[0].x);
  assert.equal(next.players[0].dir, "right");
  assert.deepEqual(state, original);
  assert.deepEqual(step(state, inputs), next);
  assert.deepEqual(step(next, inputs).players, next.players);
});
