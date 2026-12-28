import assert from "node:assert/strict";
import test from "node:test";
import { TANK_RADIUS, canSpawn, cellAt, center, overlapsCell, writeCell } from "../.local/tests/arena.js";
import { FREEZE_TICKS, HELMET_TICKS, SHOVEL_TICKS } from "../.local/tests/classic.js";
import { SHOVEL_PERIMETER, isShovelCell } from "../.local/tests/classicItems.js";
import { CLASSIC_KINDS, COLS, MAX_PICKUP_TICKS, ROWS, TILE } from "../.local/tests/model.js";
import { PICKUP_LIFETIME } from "../.local/tests/pickups.js";
import { createState, step } from "../.local/tests/simulation.js";
import { intent, shotAt, wait } from "./fixtures.js";

function quietDefense(mode = "solo", seed = 1) {
  const state = createState(mode, seed);
  state.enemies = [];
  state.classic.freezeTicks = 10_000;
  return state;
}

function grant(state, kind, input = {}, player = 0) {
  const { x, y } = state.players[player];
  return step({ ...state, pickups: [{ x, y, kind, ttl: PICKUP_LIFETIME }] }, input);
}

function carrier(state, x = center(4), y = center(9)) {
  const enemy = { ...state.players[0], id: "e4", lives: 1, x, y, carrier: true };
  state.enemies.push(enemy);
  state.classic.spawned = 4;
  state.remaining = 16;
  return enemy;
}

test("only a defeated carrier changes the seed and leaves a legal, reproducible pickup", () => {
  const kinds = new Set();
  for (let seed = 0; seed < 32; seed++) {
    const state = quietDefense("solo", seed);
    const enemy = carrier(state);
    state.bullets = [shotAt(enemy, "p1")];
    const copy = structuredClone(state);
    const dropped = step(state, {});
    assert.equal(dropped.score, 100);
    assert.deepEqual(dropped.enemies, []);
    assert.equal(dropped.pickups.length, 1);
    const [{ x, y, kind, ttl }] = dropped.pickups;
    assert.equal(ttl, PICKUP_LIFETIME);
    assert.equal(isShovelCell(Math.floor(x / TILE), Math.floor(y / TILE)), false);
    assert.equal(canSpawn(dropped, { id: "probe" }, x, y), true);
    assert.notEqual(dropped.seed, seed);
    assert.deepEqual(step(copy, {}), dropped);
    assert.deepEqual(state, copy);
    kinds.add(kind);
    const regular = step({ ...state, enemies: [{ ...enemy, carrier: undefined }] }, {});
    assert.deepEqual(regular.pickups, []);
    assert.equal(regular.seed, seed);
  }
  assert.deepEqual([...kinds].sort(), [...CLASSIC_KINDS].sort());
});

test("a drop avoids disconnected, occupied, bullet-blocked and shovel cells", () => {
  const state = quietDefense();
  state.tiles = Array(ROWS).fill("X".repeat(COLS));
  for (const [column, row] of [[2, 8], [4, 10], [4, 11], [4, 12], [5, 11], [5, 12]]) {
    writeCell(state.tiles, column, row, ".");
  }
  const enemy = carrier(state, center(2), center(8));
  const pending = { x: center(4), y: center(10), kind: "star", ttl: 17 };
  state.pickups = [pending];
  state.bullets = [shotAt(enemy, "p1")];
  const result = step(state, {});
  assert.equal(result.pickups.length, 1);
  assert.deepEqual([result.pickups[0].x, result.pickups[0].y, result.pickups[0].ttl],
    [center(4), center(11), PICKUP_LIFETIME]);
  assert.equal(wait(result, PICKUP_LIFETIME - 1).pickups[0].ttl, 1);
  assert.deepEqual(wait(result, PICKUP_LIFETIME).pickups, []);
  const shell = { owner: "p1", dir: "down", x: center(4), y: center(11) - 8 };
  const blocked = step({ ...state, bullets: [...state.bullets, shell] }, {});
  assert.deepEqual(blocked.pickups, [{ ...pending, ttl: 16 }]);
  assert.equal(blocked.seed, state.seed);
});

test("stars advance to level four without legacy bonuses and a hit resets progression", () => {
  let state = quietDefense();
  for (const level of [2, 3, 4, 4]) {
    state = grant(state, "star");
    const tank = state.players[0];
    assert.deepEqual([tank.level, tank.armor, tank.rapidTicks, tank.starShieldTicks], [level, false, 0, undefined]);
    assert.deepEqual([tank.pickupKind, tank.pickupTicks], ["star", MAX_PICKUP_TICKS]);
    const fired = step(state, { p1: intent(state.tick, null, true) });
    assert.equal(fired.players[0].cooldown, 9);
  }
  const down = step({ ...state, bullets: [shotAt(state.players[0], "e1")] }, {});
  const { level, lives, pickupKind, pickupTicks } = down.players[0];
  assert.deepEqual([level, lives, pickupKind, pickupTicks], [1, 2, undefined, 0]);
  assert.equal(state.players[0].level, 4);
  const feedback = wait(state, MAX_PICKUP_TICKS);
  assert.deepEqual([feedback.players[0].pickupKind, feedback.players[0].pickupTicks], [undefined, 0]);
});

test("helmet blocks repeated hits and survives firing, expires exactly, and refreshes", () => {
  const initial = quietDefense("coop");
  const [tank, teammate] = initial.players;
  const incoming = [shotAt(tank, "e1"), shotAt(tank, "e2"), shotAt(teammate, "e3")];
  const equipped = grant({ ...initial, bullets: incoming }, "helmet", { p1: intent(0, null, true) });
  assert.deepEqual(equipped.players.map(player => [player.lives, player.helmetTicks]),
    [[3, HELMET_TICKS], [2, undefined]]);
  assert.deepEqual(equipped.bullets.map(bullet => bullet.owner), ["p1"]);
  const refreshed = grant(wait(equipped, 20), "helmet");
  assert.equal(refreshed.players[0].helmetTicks, HELMET_TICKS);
  const nearEnd = wait(refreshed, HELMET_TICKS - 2);
  const impact = state => step({ ...state, bullets: [shotAt(state.players[0], "e1")] }, {});
  const protectedTick = impact(nearEnd);
  assert.deepEqual([protectedTick.players[0].lives, protectedTick.players[0].helmetTicks], [3, 1]);
  const unprotected = impact(protectedTick);
  assert.deepEqual([unprotected.players[0].lives, unprotected.players[0].helmetTicks], [2, 0]);
});

test("extra lives can exceed three, belong to the collector, and affect defeat", () => {
  const state = quietDefense("coop");
  const more = grant(grant(state, "life", {}, 1), "life", {}, 1);
  assert.deepEqual(more.players.map(tank => tank.lives), [3, 5]);
  assert.deepEqual(state.players.map(tank => tank.lives), [3, 3]);
  const hit = step({ ...more, bullets: [shotAt(more.players[1], "e1")] }, {});
  assert.deepEqual(hit.players.map(tank => tank.lives), [3, 4]);
  assert.equal(hit.phase, "playing");
});

test("clock freezes actions and scheduled spawns, preserves moving shots, and resumes precisely", () => {
  const state = createState("solo");
  state.tick = 74;
  const enemy = { ...state.enemies[0] };
  state.enemies = [enemy];
  state.bullets = [{ owner: "e1", x: center(0), y: center(0), dir: "down" }];
  const frozen = grant(state, "clock");
  assert.deepEqual(frozen.enemies, [enemy]);
  assert.equal(frozen.remaining, state.remaining);
  assert.equal(frozen.bullets[0].y, state.bullets[0].y + 8);
  const refreshed = grant(wait(frozen, 50), "clock");
  assert.equal(refreshed.classic.freezeTicks, FREEZE_TICKS);
  const last = wait(refreshed, FREEZE_TICKS - 1);
  assert.equal(last.classic.freezeTicks, 1);
  assert.deepEqual(last.enemies, [enemy]);
  assert.equal(last.remaining, state.remaining);
  const thawed = step(last, {});
  assert.equal(thawed.classic.freezeTicks, 0);
  assert.equal(thawed.enemies[0].cooldown, enemy.cooldown - 1);
  assert.notDeepEqual(thawed.enemies[0], enemy);
  assert.equal(frozen.classic.freezeTicks, FREEZE_TICKS);
});

test("grenade scores active enemies once, keeps reserves and rounds, and never drops another item", () => {
  const state = createState("solo", 87);
  state.tick = 74;
  carrier(state);
  state.bullets = [{ owner: "e1", x: center(0), y: center(0), dir: "down" }];
  const cleared = grant(state, "grenade");
  assert.deepEqual([cleared.score, cleared.remaining, cleared.classic.spawned], [300, 16, 4]);
  assert.deepEqual(cleared.enemies, []);
  assert.equal(cleared.effects.length, 3);
  assert.deepEqual(cleared.pickups, []);
  assert.equal(cleared.seed, state.seed);
  assert.equal(cleared.bullets[0].y, state.bullets[0].y + 8);
  assert.deepEqual([cleared.phase, state.enemies.length, state.score], ["playing", 3, 0]);
  const final = grant({ ...state, remaining: 0 }, "grenade");
  assert.equal(final.phase, "won");
  writeCell(state.tiles, 6, 11, ".");
  const round = { owner: "e1", x: center(6), y: 12 * TILE - 2, dir: "down" };
  const loss = grant({ ...state, remaining: 0, bullets: [round] }, "grenade");
  assert.deepEqual([loss.phase, loss.baseAlive, loss.score], ["lost", false, 300]);
});

function expectPerimeter(state, tile) {
  assert.ok(SHOVEL_PERIMETER.every(([column, row]) => state.tiles[row][column] === tile));
  assert.equal(cellAt(state.tiles, center(6), center(12)), "B");
}

test("shovel reinforces five cells and safely rebuilds them after exactly its refreshed duration", () => {
  const state = quietDefense("coop");
  writeCell(state.tiles, 5, 11, ".");
  writeCell(state.tiles, 7, 12, ".");
  Object.assign(state.players[1], { x: 5 * TILE - 1, y: center(11), dir: "down", cooldown: 3, level: 3 });
  const enemy = carrier(state, center(7), center(12));
  state.bullets = [{ owner: "e1", x: center(5), y: center(11), dir: "down" }];
  const hard = grant(state, "shovel");
  expectPerimeter(hard, "X");
  assert.equal(hard.classic.shovelTicks, SHOVEL_TICKS);
  assert.deepEqual(hard.bullets, []);
  const [ally, movedEnemy] = [hard.players[1], hard.enemies[0]];
  assert.deepEqual([ally.x, ally.y, ally.dir, ally.cooldown, ally.level], [center(4), center(11), "down", 2, 3]);
  assert.deepEqual([movedEnemy.x, movedEnemy.y, movedEnemy.carrier], [center(8), center(12), true]);
  assert.equal(enemy.x, center(7));

  const fresh = grant(wait(hard, 8), "shovel");
  const last = wait(fresh, SHOVEL_TICKS - 1);
  assert.equal(last.classic.shovelTicks, 1);
  expectPerimeter(last, "X");
  writeCell(last.tiles, 7, 12, ".");
  Object.assign(last.players[1], { x: center(7), y: center(12) });
  last.bullets = [{ owner: "p1", x: center(7), y: center(12) - TANK_RADIUS, dir: "up", level: 1 }];
  const soft = step(last, {});
  assert.equal(soft.classic.shovelTicks, 0);
  expectPerimeter(soft, "#");
  assert.equal(soft.bullets.length, 0);
  assert.equal(overlapsCell(soft.players[1], 7, 12), false);
  assert.equal(last.tiles[12][7], ".");
  assert.equal(last.classic.shovelTicks, 1);
});

test("a rebuilt wall leaves an occupied breach open if every relocation tile is blocked", () => {
  const state = quietDefense();
  state.tiles = Array(ROWS).fill("X".repeat(COLS));
  writeCell(state.tiles, 6, 12, "B");
  writeCell(state.tiles, 5, 11, ".");
  Object.assign(state.players[0], { x: center(5), y: center(11) });
  const hard = grant(state, "shovel");
  assert.deepEqual([hard.tiles[11][5], hard.tiles[11][6], hard.classic.shovelTicks], [".", "X", SHOVEL_TICKS]);
  const soft = wait(hard, SHOVEL_TICKS);
  assert.deepEqual([soft.tiles[11][5], soft.tiles[11][6], soft.classic.shovelTicks], [".", "#", 0]);
});

test("four-player claims use the closest pilot, keep ties waiting, and grant one item per pilot", () => {
  const state = quietDefense("coop4");
  const [first, second, third, fourth] = state.players;
  Object.assign(first, { x: center(2) + 7, y: center(3) });
  Object.assign(second, { x: first.x + 20, y: first.y });
  Object.assign(third, { x: center(8) - 11, y: center(3) });
  Object.assign(fourth, { x: center(8) + 11, y: third.y });
  state.pickups = [
    { x: first.x, y: first.y, kind: "star", ttl: 10 },
    { x: first.x + 8, y: first.y, kind: "life", ttl: 10 },
    { x: center(8), y: third.y, kind: "helmet", ttl: 10 },
  ];

  const result = step(state, {});
  assert.deepEqual(result.players.map(tank => tank.pickupKind), ["star", undefined, undefined, undefined]);
  assert.deepEqual(result.pickups, state.pickups.slice(1).map(pickup => ({ ...pickup, ttl: 9 })));

  const next = step(result, { p4: intent(result.tick, "right") });
  assert.deepEqual(next.players.map(tank => tank.pickupKind), ["life", undefined, "helmet", undefined]);
  assert.deepEqual(next.pickups, []);
});
