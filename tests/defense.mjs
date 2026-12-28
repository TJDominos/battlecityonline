import assert from "node:assert/strict";
import test from "node:test";
import { center } from "../.local/tests/arena.js";
import { STARTING_LIVES, defenseLives, defenseLoss } from "../.local/tests/defense.js";
import { HZ, ROWS, STAR_SHIELD_TICKS, TILE } from "../.local/tests/model.js";
import { createState, step } from "../.local/tests/simulation.js";
import { intent, legacyDefense, shotAt, wait } from "./fixtures.js";
import { playThrough } from "./playthrough.js";

function depotShot(owner = "e1") {
  return { owner, x: center(6), y: ROWS * TILE - 2, dir: "down" };
}

test("a destroyed depot ends each defense mode with lives still available", () => {
  for (const mode of ["solo", "coop", "coop4"]) {
    const state = createState(mode);
    state.players[0].starShieldTicks = STAR_SHIELD_TICKS;
    assert.equal(defenseLoss(state), null, mode);
    assert.equal(defenseLives(state), state.players.length * STARTING_LIVES, mode);
    const loss = step({ ...state, bullets: [depotShot()] }, {});
    assert.deepEqual([loss.phase, loss.baseAlive, defenseLoss(loss)], ["lost", false, "base"], mode);
    assert.equal(defenseLives(loss), defenseLives(state), mode);
    assert.equal(loss.players[0].starShieldTicks, STAR_SHIELD_TICKS - 1, mode);
  }
});

test("solo can lose at 0600 with five foes left and the depot secure", () => {
  const state = createState("solo");
  state.score = 600;
  state.remaining = 3;
  const [amber] = state.players;
  amber.lives = 1;
  const loss = step({ ...state, bullets: [shotAt(amber, "e1")] }, {});
  assert.deepEqual([loss.phase, loss.baseAlive, defenseLoss(loss)], ["lost", true, "lives"]);
  assert.deepEqual([loss.score, loss.enemies.length + loss.remaining, amber.lives, defenseLives(loss)], [600, 5, 1, 0]);
  assert.equal(step(loss, { p1: intent(1, "up", true) }), loss);
});

test("co-op keeps playing with one teammate's last life available", () => {
  for (const mode of ["coop", "coop4"]) {
    const state = createState(mode);
    const [amber, cyan, ...otherPlayers] = state.players;
    amber.lives = 1;
    cyan.lives = 1;
    for (const player of otherPlayers) player.lives = 0;
    const surviving = step({ ...state, bullets: [shotAt(amber, "e1")] }, {});
    assert.equal(surviving.players[0].lives, 0, mode);
    assert.deepEqual([surviving.phase, defenseLives(surviving), defenseLoss(surviving)], ["playing", 1, null], mode);
    const loss = step({ ...surviving, bullets: [shotAt(cyan, "e1")] }, {});
    assert.deepEqual([loss.phase, loss.baseAlive, defenseLives(loss), defenseLoss(loss)],
      ["lost", true, 0, "lives"], mode);
  }
});

test("losing the depot and the last life together takes precedence over the final kill", () => {
  const state = createState("solo");
  const [amber] = state.players;
  const [enemy] = state.enemies;
  amber.lives = 1;
  state.enemies = [enemy];
  state.remaining = 0;
  const finalShot = shotAt(enemy, "p1");
  const win = step({ ...state, bullets: [finalShot] }, {});
  assert.deepEqual([win.phase, win.score, defenseLoss(win)], ["won", 100, null]);
  const loss = step({ ...state, bullets: [finalShot, depotShot(), shotAt(amber, "e1")] }, {});
  assert.deepEqual([loss.phase, loss.score, loss.enemies.length, defenseLoss(loss)], ["lost", 100, 0, "both"]);
  assert.equal(step(loss, {}), loss);
});

test("a destroyed versus base still yields a team victory", () => {
  for (const mode of ["duel", "teams"]) {
    const state = createState(mode);
    state.players[0].starShieldTicks = STAR_SHIELD_TICKS;
    const result = step({ ...state, bullets: [depotShot("p2")] }, {});
    assert.deepEqual([result.phase, result.winner, result.baseAlive, defenseLoss(result)],
      ["won", "cyan", false, null], mode);
    assert.equal(result.players[0].starShieldTicks, STAR_SHIELD_TICKS - 1, mode);
  }
});

test("four-player defense retains a shared depot and separate players", () => {
  const state = createState("coop4");
  assert.deepEqual(state.players.map(tank => tank.id), ["p1", "p2", "p3", "p4"]);
  assert.equal(new Set(state.players.map(tank => tank.x)).size, 4);
  assert.equal(state.tiles.flatMap(line => [...line]).filter(tile => tile === "B").length, 1);
  assert.equal(state.enemyBaseAlive, undefined);
  assert.equal(state.enemies.length + state.remaining, 40);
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
  assert.ok(loss.tick > HZ * 20 && loss.tick < HZ * 60);
});

test("four players clear a full defense through deterministic controls", () => {
  const win = playThrough("coop4", 0, legacyDefense("coop4"));
  assert.deepEqual([win.phase, win.tick, win.score, win.baseAlive], ["won", 1074, 2400, true]);
  assert.deepEqual(win.players.map(tank => tank.lives), [3, 3, 1, 2]);
  assert.deepEqual(win.players.map(tank => tank.level), [2, 3, 1, 1]);
  assert.deepEqual(playThrough("coop4", 0, legacyDefense("coop4")), win);
});
