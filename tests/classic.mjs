import assert from "node:assert/strict";
import test from "node:test";
import { TANK_RADIUS } from "../.local/tests/arena.js";
import { fire } from "../.local/tests/combat.js";
import { COLS, ROWS } from "../.local/tests/model.js";
import { createState, step } from "../.local/tests/simulation.js";
import { intent } from "./fixtures.js";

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
