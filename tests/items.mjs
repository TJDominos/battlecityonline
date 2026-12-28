import assert from "node:assert/strict";
import test from "node:test";
import { center } from "../.local/tests/arena.js";
import { COLS, PICKUP_KINDS, ROWS, STAR_SHIELD_TICKS } from "../.local/tests/model.js";
import { teamFor } from "../.local/tests/modes.js";
import { createState, step } from "../.local/tests/simulation.js";
import { intent, legacyDefense, wait } from "./fixtures.js";

const mid = center(6);
const centerDrop = { x: mid, y: mid, kind: "star", ttl: 200 };

function placeTile(state, column, row, tile) {
  const before = state.tiles[row];
  state.tiles[row] = before.slice(0, column) + tile + before.slice(column + 1);
}

function openMiddle(state) {
  state.tiles[6] = ".".repeat(COLS);
  return state;
}

test("legacy defenders can collect their opening stars with ordinary controls", () => {
  for (const [mode, columns] of [["solo", [4]], ["coop", [4, 8]], ["coop4", [4, 8, 2, 10]]]) {
    let state = step(legacyDefense(mode), {});
    assert.deepEqual(state.pickups, columns.map(column => ({
      x: center(column), y: center(10), kind: "star", ttl: 200,
    })));
    for (let seq = 1; seq <= 20; seq++) {
      const actions = Object.fromEntries(state.players.map(tank => [tank.id, intent(seq, "up")]));
      state = step(state, actions);
    }
    assert.equal(state.pickups.length, 0);
    assert.ok(state.players.every(tank => tank.level === 2 && tank.pickupKind === "star"));
    assert.ok(state.players.every(tank => tank.starShieldTicks === STAR_SHIELD_TICKS - 3));
  }
});

test("co-op wave limits placement to reachable open tiles clear of tanks and rounds", () => {
  const state = legacyDefense("coop");
  state.tick = 200;
  state.enemies = [];
  state.tiles = Array(ROWS).fill("X".repeat(COLS));
  placeTile(state, 2, 8, ".");
  placeTile(state, 4, 10, ".");
  placeTile(state, 4, 11, ".");
  placeTile(state, 5, 11, "*");
  placeTile(state, 6, 11, ".");
  placeTile(state, 4, 12, ".");
  placeTile(state, 6, 12, "B");
  state.players[1].lives = 0;
  state.bullets = [{ owner: "p1", dir: "right", x: center(4), y: center(10) }];
  const wave = step(state, {});
  assert.equal(wave.pickups.length, 2);
  assert.equal(new Set(wave.pickups.map(({ x }) => x)).size, 2);
  assert.ok(wave.pickups.every(({ x, y, ttl }) => [4, 5, 6].map(center).includes(x) && y === center(11) && ttl === 200));
});

test("each competitive seed generates exactly one random kind at the center from tick one", () => {
  for (const mode of ["duel", "teams"]) {
    const kinds = new Set();
    for (let seed = 0; seed < 32; seed++) {
      const initial = createState(mode, seed);
      const frame = step(initial, {});
      assert.equal(frame.pickups.length, 1);
      const [item] = frame.pickups;
      assert.deepEqual([item.x, item.y, item.ttl], [mid, mid, 200]);
      assert.deepEqual(frame, step(JSON.parse(JSON.stringify(initial)), {}));
      kinds.add(item.kind);
    }
    assert.deepEqual([...kinds].sort(), [...PICKUP_KINDS].sort());
  }
});

test("a center drop expires and its replacement appears on the next wave", () => {
  const first = step(createState("duel"), {});
  const last = wait(first, 199);
  assert.equal(last.pickups[0].ttl, 1);
  assert.equal(last.seed, first.seed);
  const replacement = step(last, {});
  assert.equal(replacement.tick, 201);
  assert.equal(replacement.pickups.length, 1);
  assert.deepEqual(replacement.pickups[0], { ...centerDrop, kind: replacement.pickups[0].kind });
  assert.notEqual(replacement.seed, last.seed);
});

for (const blocker of ["tank", "wall", "shot"]) {
  test(`a center ${blocker} blocks the drop until a later wave`, () => {
    const initial = createState("duel", 15);
    if (blocker === "tank") Object.assign(initial.players[0], { x: mid, y: mid });
    if (blocker === "wall") placeTile(initial, 6, 6, "X");
    if (blocker === "shot") initial.bullets = [{ x: mid - 17, y: mid, dir: "right", owner: "p2" }];
    const blocked = step(initial, {});
    assert.deepEqual(blocked.pickups, []);
    assert.equal(blocked.seed, 15);
    assert.ok(blocked.players.every(tank => tank.level === 1 && !tank.armor && !tank.rapidTicks));
    const reset = createState("duel", 15);
    const clear = { ...blocked, players: reset.players, tiles: reset.tiles, bullets: [] };
    const beforeWave = wait(clear, 199);
    assert.deepEqual(beforeWave.pickups, []);
    const recovered = step(beforeWave, {});
    assert.deepEqual(recovered.pickups, step(reset, {}).pickups);
  });
}

test("equal-distance convergence at the contested center is independent of seat order", () => {
  for (const reverse of [false, true]) {
    const state = openMiddle(createState("duel"));
    state.tick = 1;
    state.pickups = [centerDrop];
    Object.assign(state.players[0], { x: mid - 16, y: mid, dir: "right" });
    Object.assign(state.players[1], { x: mid + 16, y: mid, dir: "left" });
    if (reverse) state.players.reverse();
    const tie = step(state, { p1: intent(1, "right"), p2: intent(1, "left") });
    assert.equal(tie.pickups.length, 1);
    assert.ok(tie.players.every(tank => Math.abs(tank.x - mid) === 13 && tank.level === 1));
    const contact = step(tie, { p1: intent(2, "right"), p2: intent(2, "left") });
    assert.equal(contact.pickups.length, 1);
    assert.ok(contact.players.every(tank => Math.abs(tank.x - mid) === 10 && tank.level === 1));
    const winner = step(contact, { p1: intent(3, "left") });
    assert.equal(winner.pickups.length, 0);
    assert.equal(winner.players.find(tank => tank.id === "p2").level, 2);
    assert.equal(winner.players.find(tank => tank.id === "p1").level, 1);
  }
});

test("contact collision does not break a tie in favor of the first player", () => {
  for (const reverse of [false, true]) {
    const state = openMiddle(createState("duel"));
    state.tick = 1;
    state.pickups = [centerDrop];
    Object.assign(state.players[0], { x: mid - 12, y: mid, dir: "right" });
    Object.assign(state.players[1], { x: mid + 12, y: mid, dir: "left" });
    if (reverse) state.players.reverse();
    const contact = step(state, { p1: intent(1, "right"), p2: intent(1, "left") });
    assert.equal(contact.pickups.length, 1);
    assert.ok(contact.players.every(tank => Math.abs(tank.x - mid) === 12 && tank.level === 1));
  }
});

function checkCenterApproach(mode, id) {
  let state = openMiddle(createState(mode));
  const fromLeft = teamFor(mode, id) === "amber";
  const dir = fromLeft ? "right" : "left";
  const tank = state.players.find(player => player.id === id);
  Object.assign(tank, { x: center(fromLeft ? 4 : 8), y: mid });
  const initialDrop = step(state, {}).pickups[0];
  for (let seq = 1; seq <= 20; seq++) state = step(state, { [id]: intent(seq, dir) });
  const winner = state.players.find(player => player.id === id);
  assert.equal(state.pickups.length, 0);
  assert.equal(winner.pickupKind, initialDrop.kind);
  assert.equal(initialDrop.kind, "star");
  assert.equal(winner.starShieldTicks, STAR_SHIELD_TICKS - 3);
  assert.ok(state.players.filter(player => player.id !== id).every(player => player.pickupKind === undefined));
}

test("every PvP seat can reach and claim the center in an open horizontal lane", () => {
  for (const mode of ["duel", "teams"]) {
    for (const { id } of createState(mode).players) checkCenterApproach(mode, id);
  }
});

test("a destroyed tank cannot claim a pickup before returning", () => {
  const state = createState("duel");
  state.tick = 1;
  state.pickups = [centerDrop];
  Object.assign(state.players[0], { x: mid, y: mid, lives: 0, respawnTicks: 20 });
  const next = step(state, { p1: intent(1, "right") });
  assert.equal(next.pickups.length, 1);
  assert.equal(next.players[0].level, 1);
  assert.equal(next.players[0].lastSeq, -1);
});
