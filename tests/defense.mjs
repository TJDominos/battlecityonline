import assert from "node:assert/strict";
import test from "node:test";
import { center } from "../.local/tests/arena.js";
import { HZ } from "../.local/tests/model.js";
import { createState, step } from "../.local/tests/simulation.js";
import { intent, shotAt, wait } from "./fixtures.js";
import { playThrough } from "./playthrough.js";

test("four-player defense retains a shared depot and separate players", () => {
  const state = createState("coop4");
  assert.deepEqual(state.players.map(tank => tank.id), ["p1", "p2", "p3", "p4"]);
  assert.equal(new Set(state.players.map(tank => tank.x)).size, 4);
  assert.equal(state.tiles.flatMap(line => [...line]).filter(tile => tile === "B").length, 1);
  assert.equal(state.enemyBaseAlive, undefined);
  assert.equal(state.enemies.length + state.remaining, 24);
  const inputs = {
    p1: intent(0, "up"), p2: intent(0, "up"), p3: intent(0, "up"), p4: intent(0, "up"),
  };
  const twin = structuredClone(state);
  const moved = step(state, inputs);
  assert.deepEqual(step(twin, inputs), moved);
  assert.deepEqual(state, twin);
  assert.ok(moved.players.every((tank, index) => tank.y < state.players[index].y));
  const hit = step({ ...state, bullets: [shotAt(state.players[3], "e1")] }, {});
  assert.equal(hit.players[3].lives, 2);
  assert.ok(hit.players[3].x > center(6));
  const loss = wait(state, HZ * 60);
  assert.equal(loss.phase, "lost");
  assert.equal(loss.tick, 960);
});

test("four players clear a full defense through deterministic controls", () => {
  const win = playThrough("coop4", 0);
  assert.deepEqual([win.phase, win.tick, win.score, win.baseAlive], ["won", 1074, 2400, true]);
  assert.deepEqual(win.players.map(tank => tank.lives), [3, 3, 1, 2]);
  assert.deepEqual(win.players.map(tank => tank.level), [2, 3, 1, 1]);
  assert.deepEqual(playThrough("coop4", 0), win);
});
