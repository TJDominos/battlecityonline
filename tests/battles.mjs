import assert from "node:assert/strict";
import test from "node:test";
import { center } from "../.local/tests/arena.js";
import { COLS, HZ, ROWS, TILE } from "../.local/tests/model.js";
import { teamFor } from "../.local/tests/modes.js";
import { createState, step } from "../.local/tests/simulation.js";
import { playThrough } from "./playthrough.js";

function intent(seq, dir = null, fire = false) {
  return { dir, fire, seq, fireSeq: fire ? 1 : 0 };
}

function wait(state, ticks) {
  for (let index = 0; index < ticks; index++) state = step(state, {});
  return state;
}

function shotAt(tank, owner) {
  return { x: tank.x, y: tank.y - 14, dir: "down", owner };
}

function baseShot(tile, owner) {
  return tile === "B"
    ? { x: center(6), y: ROWS * TILE - 2, dir: "down", owner }
    : { x: center(6), y: 2, dir: "up", owner };
}

function attackBase(mode, seat) {
  const amber = seat === "p1";
  const forward = amber ? "up" : "down";
  const towardMiddle = amber ? "right" : "left";
  let state = createState(mode);
  for (let tick = 0; tick < 140 && state.phase === "playing"; tick++) {
    const dir = tick < 22 || tick >= 44 ? forward : towardMiddle;
    state = step(state, { [seat]: intent(tick, dir, tick >= 44) });
  }
  return state;
}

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
  assert.deepEqual([win.phase, win.tick, win.score, win.baseAlive], ["won", 1201, 2400, true]);
  assert.deepEqual(win.players.map(tank => tank.lives), [2, 3, 0, 1]);
  assert.deepEqual(playThrough("coop4", 0), win);
});

test("versus arenas are rotationally symmetric and never spawn AI", () => {
  for (const mode of ["duel", "teams"]) {
    const state = createState(mode);
    const rotated = state.tiles.slice().reverse().map(row => [...row].reverse().join("")
      .replace(/[BC]/g, tile => tile === "B" ? "C" : "B"));
    assert.deepEqual(state.tiles, rotated);
    assert.ok(state.tiles.every(row => row.length === COLS));
    assert.equal(state.baseAlive, true);
    assert.equal(state.enemyBaseAlive, true);
    assert.equal(state.winner, null);
    assert.equal(state.players.length, mode === "duel" ? 2 : 4);
    const later = wait(state, HZ * 30);
    assert.deepEqual([later.phase, later.enemies.length, later.remaining], ["playing", 0, 0]);
  }
});

test("each team can win through normal tank controls in both versus modes", () => {
  for (const mode of ["duel", "teams"]) {
    for (const seat of ["p1", "p2"]) {
      const state = attackBase(mode, seat);
      assert.equal(state.phase, "won");
      assert.equal(state.winner, teamFor(mode, seat));
      assert.equal(state.tick, 98);
      assert.equal(state.baseAlive, seat === "p1");
      assert.equal(state.enemyBaseAlive, seat === "p2");
      assert.equal(step(state, { [seat]: intent(200, "right", true) }), state);
    }
  }
});

test("friendly shots leave teammates and their bases intact", () => {
  const state = createState("teams");
  const bullets = [shotAt(state.players[2], "p1"), baseShot("B", "p3"), baseShot("C", "p2")];
  const frame = step({ ...state, bullets }, {});
  assert.ok(frame.players.every(tank => tank.lives === 1));
  assert.deepEqual([frame.baseAlive, frame.enemyBaseAlive, frame.phase], [true, true, "playing"]);
});

test("destroying both bases in the same tick draws regardless of shot order", () => {
  const state = createState("teams");
  const bullets = [baseShot("B", "p4"), baseShot("C", "p3")];
  for (const order of [bullets, [...bullets].reverse()]) {
    const draw = step({ ...state, bullets: order }, {});
    assert.deepEqual([draw.phase, draw.winner, draw.baseAlive, draw.enemyBaseAlive], ["draw", null, false, false]);
    assert.equal(step(draw, {}), draw);
    assert.equal(draw.tiles[0][6], "C");
    assert.equal(draw.tiles[ROWS - 1][6], "B");
  }
});

test("destroying a tank returns it to its base after two seconds with a temporary shield", () => {
  const state = createState("duel");
  const [amber] = state.players;
  const home = { x: amber.x, y: amber.y };
  Object.assign(amber, { x: center(6), y: center(8) });
  let frame = step({ ...state, bullets: [shotAt(amber, "p2")] }, {});
  const [down] = frame.players;
  assert.deepEqual([down.lives, down.respawnTicks], [0, HZ * 2]);
  frame = step(frame, { p1: intent(1, "right", true) });
  assert.deepEqual([frame.players[0].lastSeq, frame.bullets.length, frame.phase], [-1, 0, "playing"]);
  frame = wait(frame, HZ * 2 - 2);
  assert.equal(frame.players[0].lives, 0);
  frame = step(frame, {});
  const [returned] = frame.players;
  assert.deepEqual([returned.x, returned.y, returned.lives, returned.shieldTicks], [home.x, home.y, 1, HZ]);
  const impact = shotAt(returned, "p2");
  const shielded = step({ ...frame, bullets: [impact] }, {});
  assert.equal(shielded.players[0].lives, 1);
  const expired = wait(frame, HZ);
  assert.equal(expired.players[0].shieldTicks, 0);
  const fired = step(frame, { p1: intent(2, null, true) });
  assert.equal(fired.players[0].shieldTicks, 0);
  assert.equal(fired.bullets.length, 1);
});

test("occupied spawn falls back within its own half and total blockage delays return", () => {
  const state = createState("teams");
  const [amber, , teammate] = state.players;
  const home = { x: amber.x, y: amber.y };
  Object.assign(amber, { lives: 0, respawnTicks: 1 });
  Object.assign(teammate, home);
  const nearby = step(state, {}).players[0];
  assert.equal(nearby.lives, 1);
  assert.equal(Math.abs(nearby.x - home.x) + Math.abs(nearby.y - home.y), TILE);
  for (let row = 7; row < ROWS; row++) state.tiles[row] = "X".repeat(COLS);
  const blocked = step(state, {});
  assert.equal(blocked.players[0].lives, 0);
  assert.equal(blocked.phase, "playing");
  blocked.tiles[ROWS - 1] = "X".repeat(3) + "." + "X".repeat(COLS - 4);
  const open = step(blocked, {});
  assert.equal(open.players[0].lives, 1);
  assert.deepEqual([open.players[0].x, open.players[0].y], [center(3), home.y]);
});
