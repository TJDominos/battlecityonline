import assert from "node:assert/strict";
import test from "node:test";
import { ENEMY_COLUMNS, TANK_RADIUS, center } from "../.local/tests/arena.js";
import { fire } from "../.local/tests/combat.js";
import { COLS, ROWS } from "../.local/tests/model.js";
import { createState, step } from "../.local/tests/simulation.js";
import { intent } from "./fixtures.js";
import { FIRST_CARRIER_ROUTE, playThrough, soloFrames } from "./playthrough.js";

function openField(mode, classic = true) {
  const state = createState(mode);
  state.tick = 1;
  state.tiles = Array(ROWS).fill(".".repeat(COLS));
  state.enemies = [];
  state.players[0].dir = "up";
  if (classic) state.classic = { spawned: 4, freezeTicks: 0, shovelTicks: 0 };
  else delete state.classic;
  return state;
}

function firePlayer(state) {
  state.players[0].cooldown = 0;
  return step(state, { p1: intent(state.tick, null, true) });
}

test("classic player shells travel at their launch level", () => {
  for (const [level, speed] of [[1, 8], [2, 16], [3, 16], [4, 16]]) {
    const state = openField("solo");
    const [tank] = state.players;
    tank.level = level;
    const muzzleY = tank.y - TANK_RADIUS;
    const fired = firePlayer(state);
    const [shell] = fired.bullets;
    assert.equal(shell.level, level);
    assert.equal(shell.y, muzzleY - speed);

    fired.players[0].level = level === 1 ? 4 : 1;
    const advanced = step(fired, {});
    assert.equal(advanced.bullets[0].y, muzzleY - speed * 2);
    assert.equal(advanced.bullets[0].level, level);
  }
});

test("classic shell capacity follows tank level and frees a slot after impact", () => {
  for (const [level, capacity] of [[1, 1], [2, 1], [3, 2], [4, 2]]) {
    let state = openField("solo");
    state.players[0].level = level;
    for (let shot = 0; shot < capacity; shot++) state = firePlayer(state);
    assert.equal(state.bullets.length, capacity);
    state = firePlayer(state);
    assert.equal(state.bullets.length, capacity);

    state.bullets[0].y = 1;
    state = step(state, {});
    assert.equal(state.bullets.length, capacity - 1);
    assert.equal(firePlayer(state).bullets.length, capacity);
  }
});

test("classic shell capacity is per owner and enemy shells stay untagged at base speed", () => {
  const state = firePlayer(openField("coop"));
  const enemy = { ...state.players[1], id: "e4", level: 4, dir: "down", y: 100 };
  assert.equal(fire(state, enemy, 10), true);
  const enemyMuzzleY = enemy.y + TANK_RADIUS;
  const next = step(state, {
    p1: intent(state.tick, null, true),
    p2: intent(state.tick, null, true),
  });
  assert.deepEqual(next.bullets.map(bullet => bullet.owner).sort(), ["e4", "p1", "p2"]);
  const enemyShell = next.bullets.find(bullet => bullet.owner === "e4");
  assert.equal(Object.hasOwn(enemyShell, "level"), false);
  assert.equal(enemyShell.y, enemyMuzzleY + 8);
});

test("legacy defense and versus retain base travel and cooldown-only firing", () => {
  for (const mode of ["solo", "coop", "coop4", "duel", "teams"]) {
    const state = openField(mode, false);
    state.players[0].level = 3;
    const muzzleY = state.players[0].y - TANK_RADIUS;
    const first = firePlayer(state);
    assert.equal(first.bullets[0].y, muzzleY - 8, mode);
    const next = firePlayer(first);
    assert.deepEqual(next.bullets.map(bullet => bullet.y), [muzzleY - 16, muzzleY - 8], mode);
    assert.ok(next.bullets.every(bullet => !Object.hasOwn(bullet, "level")), mode);
  }
});

test("classic defense counters, tank flags and launch level survive JSON serialization", () => {
  const state = firePlayer(openField("solo"));
  state.classic.freezeTicks = 12;
  state.classic.shovelTicks = 24;
  state.players[0].helmetTicks = 36;
  state.enemies = [{ ...state.players[0], id: "e4", carrier: true }];
  state.pickups.push({ x: 16, y: 16, kind: "clock", ttl: 10 });
  const restored = JSON.parse(JSON.stringify(state));
  assert.deepEqual(restored, state);
  assert.deepEqual(step(restored, {}), step(state, {}));
});

test("fresh defense starts with its stage count and reserves, without timed pickups", () => {
  for (const [mode, active, total] of [["solo", 2, 20], ["coop", 3, 20], ["coop4", 3, 40]]) {
    const state = createState(mode, 55);
    assert.deepEqual(state.enemies.map(enemy => enemy.id), ["e1", "e2", "e3"].slice(0, active));
    assert.equal(state.remaining, total - active);
    assert.deepEqual(state.classic, { spawned: active, freezeTicks: 0, shovelTicks: 0 });
    const first = step(state, {});
    const waveBoundary = step({ ...first, tick: 200 }, {});
    assert.deepEqual(waveBoundary.pickups, []);
    assert.equal(waveBoundary.seed, state.seed);
  }
  for (const mode of ["duel", "teams"]) assert.equal(Object.hasOwn(createState(mode), "classic"), false);
});

test("reinforcements keep wave pacing, stage accounting and mode-specific carrier IDs", () => {
  for (const [mode, interval, total] of [["solo", 75, 20], ["coop", 75, 20], ["coop4", 40, 40]]) {
    let state = createState(mode);
    const seen = state.enemies.map(enemy => enemy.id);
    const carriers = [];
    while (state.remaining > 0) {
      const tick = (Math.floor(state.tick / interval) + 1) * interval;
      const waiting = step({ ...state, tick: tick - 2, enemies: [] }, {});
      assert.equal(waiting.classic.spawned, seen.length);
      const ready = step(waiting, {});
      const [enemy] = ready.enemies;
      assert.equal(ready.classic.spawned, seen.length + 1);
      assert.equal(ready.remaining + ready.classic.spawned, total);
      assert.equal(enemy.id, `e${ready.classic.spawned}`);
      seen.push(enemy.id);
      if (enemy.carrier) carriers.push(enemy.id);
      state = ready;
    }
    assert.equal(new Set(seen).size, total);
    const expected = mode === "coop4" ? ["e4", "e9", "e14", "e19", "e24", "e29", "e34", "e39"]
      : ["e4", "e11", "e18"];
    assert.deepEqual(carriers, expected, mode);
    assert.equal(step({ ...state, tick: state.tick + interval - 1 }, {}).classic.spawned, total);
  }
});

test("blocked and fully occupied enemy waves leave reserves and IDs in place", () => {
  for (const [mode, capacity, interval] of [["solo", 3, 75], ["coop", 3, 75], ["coop4", 5, 40]]) {
    const state = createState(mode);
    state.tick = interval - 1;
    const players = ENEMY_COLUMNS.map((column, index) => ({
      ...state.players[0], id: `p${index + 1}`, x: center(column), y: center(0),
    }));
    const blocked = step({ ...state, players }, {});
    assert.equal(blocked.classic.spawned, state.classic.spawned);
    assert.equal(blocked.remaining, state.remaining);
    const full = step({
      ...state,
      enemies: Array.from({ length: capacity }, (_, index) => ({ ...state.enemies[0], id: `e${index + 1}` })),
    }, {});
    assert.equal(full.enemies.length, capacity);
    assert.equal(full.classic.spawned, state.classic.spawned);
  }
});

test("only a classic player shell launched at level four breaks in-bounds steel", () => {
  for (const [mode, classic, owner, level, tankLevel, expected] of [
    ["solo", true, "p1", 4, 1, "."],
    ["solo", true, "p1", 3, 4, "X"],
    ["solo", true, "e1", 4, 4, "X"],
    ["solo", false, "p1", 4, 4, "X"],
    ["duel", false, "p1", 4, 4, "X"],
  ]) {
    const state = openField(mode, classic);
    state.players[0].level = tankLevel;
    state.tiles[1] = "X............";
    state.bullets = [{ owner, dir: "up", x: 16, y: 65, level }];
    const result = step(state, {});
    assert.equal(result.tiles[1][0], expected);
    assert.equal(result.bullets.length, 0);
    assert.equal(result.effects.length, 1);
    assert.equal(state.tiles[1][0], "X");
  }
  const boundary = openField("solo");
  boundary.bullets = [{ owner: "p1", dir: "up", x: 16, y: 1, level: 4 }];
  const ended = step(boundary, {});
  assert.deepEqual(ended.tiles, boundary.tiles);
  assert.deepEqual(ended.bullets, []);
  assert.deepEqual(ended.effects, []);
});

test("ordinary movement and fire defeat and collect the first carrier's star on the prototype arena", () => {
  const frames = [...soloFrames(248, FIRST_CARRIER_ROUTE)];
  const beforeDrop = frames[276];
  const dropped = frames[277];
  assert.ok(beforeDrop.enemies.some(enemy => enemy.id === "e4" && enemy.carrier));
  assert.ok(!dropped.enemies.some(enemy => enemy.id === "e4"));
  assert.equal(dropped.score - beforeDrop.score, 100);
  assert.deepEqual(dropped.pickups, [{ x: 176, y: 48, kind: "star", ttl: 200 }]);
  assert.equal(frames[299].players[0].level, 1);
  assert.deepEqual([frames[300].players[0].level, frames[300].players[0].pickupKind], [2, "star"]);
  assert.deepEqual(frames[300].pickups, []);
});

test("solo, 2P and 4P clear the untouched prototype arena using only player inputs", () => {
  const scenarios = [
    [[...soloFrames(1)].at(-1), 1352, 2000, [3]],
    [playThrough("coop", 29), 1515, 2000, [1, 0]],
    [playThrough("coop4", 0), 1549, 4000, [2, 1, 1, 1]],
  ];
  for (const [state, tick, score, lives] of scenarios) {
    assert.deepEqual([state.phase, state.tick, state.score, state.baseAlive], ["won", tick, score, true]);
    assert.deepEqual(state.players.map(player => player.lives), lives);
    assert.deepEqual([state.enemies.length, state.remaining, state.classic.spawned], [0, 0, score / 100]);
  }
});
