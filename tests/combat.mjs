import assert from "node:assert/strict";
import test from "node:test";
import { HZ, ROWS, COLS, STAR_SHIELD_TICKS, TILE } from "../.local/tests/model.js";
import { playThrough } from "./playthrough.js";
import { createState, step } from "../.local/tests/simulation.js";
import { legacyDefense, shotAt } from "./fixtures.js";

const center = cell => cell * TILE + TILE / 2;
const intent = (seq, dir = null, fire = false, fireSeq = 0) => ({ dir, fire, seq, fireSeq });

function clearedArena(mode = "solo") {
  const state = legacyDefense(mode);
  state.tiles = Array(ROWS).fill(".".repeat(COLS));
  state.tiles[ROWS - 1] = "......B......";
  state.enemies = [];
  state.remaining = 1;
  return state;
}

function putTile(state, column, row, tile) {
  const current = state.tiles[row];
  state.tiles[row] = current.slice(0, column) + tile + current.slice(column + 1);
}

function advance(state, count, readInputs = () => ({})) {
  for (let index = 0; index < count; index++) state = step(state, readInputs(index));
  return state;
}

test("fresh intents move players and release or replayed inputs stop them", () => {
  const original = clearedArena();
  const right = step(original, { p1: intent(1, "right") });
  assert.equal(right.players[0].x, original.players[0].x + 3);
  const stale = step(right, { p1: intent(1, "up", true, 20) });
  assert.deepEqual(stale.players, right.players);
  assert.equal(stale.bullets.length, 0);
  const turned = step(stale, { p1: intent(2, "up") });
  assert.deepEqual([turned.players[0].x, turned.players[0].y], [original.players[0].x, original.players[0].y - 3]);
  assert.deepEqual(step(turned, {}).players, turned.players);
});

test("simultaneous movement cannot make live tanks overlap", () => {
  const state = clearedArena("coop");
  Object.assign(state.players[0], { x: 100, y: center(10), dir: "right" });
  Object.assign(state.players[1], { x: 122, y: center(10), dir: "left" });
  const moved = step(state, { p1: intent(1, "right"), p2: intent(1, "left") });
  assert.ok(moved.players[1].x - moved.players[0].x >= 20);
});

test("short taps apply once and pending taps can be seen after cooldown", () => {
  const original = clearedArena();
  const first = step(original, { p1: intent(1, null, false, 1) });
  assert.equal(first.bullets.length, 1);
  assert.equal(first.players[0].lastFireSeq, 1);
  const cooling = step(first, { p1: intent(2, null, false, 2) });
  assert.equal(cooling.bullets.length, 1);
  assert.equal(cooling.players[0].lastFireSeq, 1);
  const ready = advance(cooling, 8, index => ({ p1: intent(index + 3, null, false, 2) }));
  assert.equal(ready.players[0].lastFireSeq, 2);
  assert.equal(advance(ready, 12, index => ({ p1: intent(index + 11, null, false, 2) })).bullets.length, 2);
});

test("bricks shatter under fire, steel stays, and water lets shots through", () => {
  for (const tile of ["#", "X", "~"]) {
    const state = clearedArena();
    putTile(state, 4, 11, tile);
    const blocked = advance(state, 14, index => ({ p1: intent(index, "up") }));
    assert.equal(blocked.players[0].y, 12 * TILE + 10);
    const fired = step(blocked, { p1: intent(14, "up", true, 1) });
    assert.equal(fired.tiles[11][4], tile === "#" ? "." : tile);
    assert.equal(fired.effects.length, tile === "~" ? 0 : 1);
    assert.equal(fired.bullets.length, tile === "~" ? 1 : 0);
    assert.equal(state.tiles[11][4], tile);
  }
});

test("friendly shots pass through allies and a hit causes a clear respawn", () => {
  const state = clearedArena("coop");
  const target = state.players[1];
  const bullet = { x: target.x, y: target.y - 14, dir: "down", owner: "p1" };
  const friendly = step({ ...state, bullets: [bullet] }, {});
  assert.equal(friendly.players[1].lives, 3);
  const hostile = step({ ...state, bullets: [{ ...bullet, owner: "e1" }] }, {});
  assert.equal(hostile.players[1].lives, 2);
  assert.ok(Math.abs(hostile.players[1].x - target.x) >= TILE);
  assert.equal(hostile.effects.length, 1);
});

test("a star collected while firing absorbs every incoming shot on that tick", () => {
  const state = clearedArena();
  const [tank] = state.players;
  state.pickups = [{ x: tank.x, y: tank.y, kind: "star", ttl: 200 }];
  state.bullets = [shotAt(tank, "e1"), shotAt(tank, "e2")];
  const initial = structuredClone(state);
  const hit = step(state, { p1: intent(1, null, true) });
  assert.deepEqual(hit.bullets.map(bullet => bullet.owner), ["p1"]);
  assert.equal(hit.effects.length, 2);
  assert.equal(hit.pickups.length, 0);
  assert.equal(hit.players[0].lives, tank.lives);
  assert.equal(hit.players[0].starShieldTicks, STAR_SHIELD_TICKS);
  assert.deepEqual(state, initial);
});

function finalFight() {
  const state = clearedArena();
  state.remaining = 0;
  state.enemies = [{
    ...state.players[0], id: "e1", lives: 1, cooldown: 100, x: center(0), y: center(0), dir: "right",
  }];
  state.bullets = [{ owner: "p1", x: center(0) + 2, y: center(0) + 18, dir: "up" }];
  return state;
}

test("the last enemy completes a victory, and simultaneous base loss takes priority", () => {
  const state = finalFight();
  const win = step(state, {});
  assert.equal(win.phase, "won");
  assert.deepEqual([win.score, win.enemies.length], [100, 0]);
  assert.equal(step(win, { p1: intent(100, "down", true, 10) }), win);
  state.bullets.push({ owner: "e1", x: center(6), y: 12 * TILE - 2, dir: "down" });
  const loss = step(state, {});
  assert.equal(loss.phase, "lost");
  assert.ok(!loss.baseAlive);
  assert.equal(loss.tiles[12][6], "B");
  assert.equal(loss.enemies.length, 0);
});

test("losing the final life ends the match with the base standing", () => {
  const state = clearedArena();
  const tank = state.players[0];
  tank.lives = 1;
  state.bullets = [{ owner: "e1", x: tank.x, y: tank.y - 16, dir: "down" }];
  const loss = step(state, {});
  assert.equal(loss.players[0].lives, 0);
  assert.equal(loss.phase, "lost");
  assert.equal(loss.baseAlive, true);
  assert.equal(step(loss, { p1: intent(100, "up", true, 99) }), loss);
});

test("waiting on the original map results in natural defeat in a two-player match", () => {
  const initial = createState("coop");
  assert.deepEqual([...new Set(initial.tiles.join(""))].sort(), [...".#X~*B"].sort());
  assert.deepEqual(initial.players.map(tank => tank.y), [center(12), center(12)]);
  const final = advance(initial, HZ * 60);
  assert.equal(final.phase, "lost");
  assert.ok(final.tick > HZ * 20 && final.tick < HZ * 60);
});

test("the same intents yield identical solo and coop replays without mutating their starting state", () => {
  for (const mode of ["solo", "coop"]) {
    const state = createState(mode);
    const source = JSON.stringify(state);
    const intentions = tick => ({
      p1: intent(tick, tick % 40 < 20 ? "up" : "left", tick % 3 !== 0, Math.floor(tick / 30)),
      p2: intent(tick, tick % 40 < 20 ? "up" : "right", tick % 3 !== 0, Math.floor(tick / 25)),
    });
    const count = HZ * 24;
    const first = advance(state, count, intentions);
    const second = advance(JSON.parse(source), count, intentions);
    assert.equal(JSON.stringify(first), JSON.stringify(second));
    assert.equal(JSON.stringify(state), source);
    assert.notEqual(JSON.stringify(first.enemies), JSON.stringify(state.enemies));
  }
});

test("two players clear the untouched arena through ordinary movement and fire inputs", () => {
  const state = playThrough("coop", 17, legacyDefense("coop"));
  assert.equal(state.phase, "won");
  assert.deepEqual([state.tick, state.score], [1157, 1600]);
  assert.deepEqual(state.players.map(tank => tank.lives), [3, 1]);
});
