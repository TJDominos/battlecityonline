import assert from "node:assert/strict";
import { center, writeCell } from "../.local/progress/src/arena.js";
import { FREEZE_TICKS, HELMET_TICKS, SHOVEL_TICKS } from "../.local/progress/src/classic.js";
import { SHOVEL_PERIMETER } from "../.local/progress/src/classicItems.js";
import { CLASSIC_KINDS, TILE } from "../.local/progress/src/model.js";
import { PICKUP_LIFETIME } from "../.local/progress/src/pickups.js";
import { ownBattlefield } from "../.local/progress/src/roomSnapshot.js";
import { captureCheckpoint, readCheckpoint } from "../.local/progress/src/saveState.js";
import { createState, step } from "../.local/progress/src/simulation.js";
import { intent, shotAt, wait } from "../tests/fixtures.js";
import { FIRST_CARRIER_ROUTE, playThrough, soloFrames } from "../tests/playthrough.js";

function roundTrip(state) {
  const saved = captureCheckpoint(state);
  assert.ok(saved, `checkpoint at tick ${state.tick} (${state.phase})`);
  const input = JSON.parse(JSON.stringify(saved.input));
  assert.equal(input.schemaVersion, 1);
  assert.deepEqual(readCheckpoint(input), state);
  return input;
}

function replay(state) {
  let resumed = readCheckpoint(roundTrip(state));
  let uninterrupted = state;
  for (let tick = 0; tick < 20; tick++) {
    const input = { p1: intent(state.tick + tick, tick < 10 ? "up" : "right", true) };
    resumed = step(resumed, input);
    uninterrupted = step(uninterrupted, input);
  }
  assert.deepEqual(resumed, uninterrupted);
}

function checkLegalRoute() {
  const frames = [...soloFrames(248, FIRST_CARRIER_ROUTE)];
  const field = frames[277];
  const collected = frames[300];
  assert.equal(field.pickups[0].kind, "star");
  assert.equal(collected.players[0].level, 2);
  for (const state of [createState("solo"), frames[99], frames[276], field, collected]) replay(state);
  let final;
  for (const state of soloFrames(1)) {
    roundTrip(state);
    final = state;
  }
  assert.deepEqual([final.tick, final.phase, final.score], [1352, "won", 2000]);
  const result = roundTrip(final);
  assert.equal(result.data.resumable, false);
  assert.deepEqual(result.summary.milestones, ["solo_cleared"]);
  assert.deepEqual(result.summary.leaderboards, []);
}

function collect(kind) {
  const state = createState("solo");
  Object.assign(state, { tick: 301, remaining: 16, score: 200 });
  state.classic.spawned = 4;
  const { x, y } = state.players[0];
  state.pickups = [{ x, y, kind, ttl: PICKUP_LIFETIME }];
  roundTrip(state);
  return step(state, { p1: intent(state.tick, null, true) });
}

function checkShovel(state) {
  assert.equal(state.classic.shovelTicks, SHOVEL_TICKS);
  for (const [column, row] of SHOVEL_PERIMETER) assert.equal(state.tiles[row][column], "X");
  const breached = structuredClone(state);
  writeCell(breached.tiles, 5, 11, ".");
  roundTrip(breached);
  breached.classic.shovelTicks = 1;
  const restored = step(breached, {});
  roundTrip(restored);
  assert.equal(restored.classic.shovelTicks, 0);
  for (const [column, row] of SHOVEL_PERIMETER) assert.equal(restored.tiles[row][column], "#");
}

function checkEffects() {
  const states = Object.fromEntries(CLASSIC_KINDS.map(kind => [kind, collect(kind)]));
  for (const [kind, state] of Object.entries(states)) {
    replay(state);
    assert.equal(state.players[0].pickupKind, kind);
  }
  assert.equal(states.star.players[0].level, 2);
  assert.equal(states.helmet.players[0].helmetTicks, HELMET_TICKS);
  roundTrip(wait(states.helmet, HELMET_TICKS));
  assert.equal(states.life.players[0].lives, 4);
  assert.equal(states.clock.classic.freezeTicks, FREEZE_TICKS);
  roundTrip(wait(states.clock, FREEZE_TICKS));
  assert.deepEqual([states.grenade.enemies.length, states.grenade.score], [0, 400]);
  assert.ok(states.grenade.effects.length > 0);
  checkShovel(states.shovel);
}

function checkLaunchLevel() {
  const state = collect("star");
  Object.assign(state, { tick: 1276, score: 1600, remaining: 2 });
  state.classic.spawned = 18;
  state.players[0].level = 4;
  const shell = { x: center(1), y: 3 * TILE + 16, dir: "up", owner: "p1", level: 4 };
  state.bullets = [shell, shotAt(state.players[0], "e1")];
  roundTrip(state);
  const respawned = step(state, {});
  assert.equal(respawned.players[0].level, 1);
  assert.equal(respawned.bullets.find(bullet => bullet.owner === "p1")?.level, 4);
  const resumed = readCheckpoint(roundTrip(respawned));
  const impact = step(resumed, {});
  assert.equal(impact.tiles[2][1], ".");
  roundTrip(impact);
}

function checkCorruption() {
  const input = roundTrip(collect("helmet"));
  const corrupt = [
    s => { s.classic = null; },
    s => { delete s.classic; },
    s => { delete s.classic.freezeTicks; },
    s => { s.classic.spawned++; },
    s => { s.classic.freezeTicks = FREEZE_TICKS + 1; },
    s => { s.classic.shovelTicks = SHOVEL_TICKS + 1; },
    s => { s.score += 100; },
    s => { s.enemyBaseAlive = true; },
    s => { s.players[0].id = "p2"; },
    s => { s.players[0].carrier = true; },
    s => { s.players[0].level = 5; },
    s => { s.players[0].armor = true; },
    s => { s.players[0].rapidTicks = 1; },
    s => { s.players[0].shieldTicks = 1; },
    s => { s.players[0].starShieldTicks = 1; },
    s => { s.players[0].helmetTicks = HELMET_TICKS + 1; },
    s => { s.players[0].lives = 5; },
    s => { s.enemies[0].carrier = true; },
    s => { s.enemies[0].id = "e01"; },
    s => { s.enemies[0].id = "e5"; },
    s => { s.enemies.push(s.enemies[0]); },
    s => { s.bullets[0].owner = "e1"; },
    s => { s.bullets[0].owner = "p2"; },
    s => { delete s.bullets[0].level; },
    s => { s.bullets[0].level = 5; },
    s => { s.bullets.push(s.bullets[0], s.bullets[0]); },
    s => { s.effects = new Array(257); },
    s => { s.pickups = [{ kind: "armor", x: 16, y: 16, ttl: 1 }]; },
    s => { s.pickups = [{ kind: "helmet", x: 16, y: 16, ttl: PICKUP_LIFETIME + 1 }]; },
    s => { writeCell(s.tiles, 6, 12, "."); },
    s => { writeCell(s.tiles, 0, 0, "#"); },
    s => { writeCell(s.tiles, 5, 11, "X"); },
  ];
  for (const mutate of corrupt) {
    const damaged = structuredClone(input);
    mutate(damaged.data.state);
    assert.equal(readCheckpoint(damaged), undefined, mutate.toString());
    assert.equal(captureCheckpoint(damaged.data.state), undefined, mutate.toString());
  }
}

function roomState(battlefield) {
  const seats = Object.fromEntries(battlefield.players.map(({ id }) => [id, `player-${id}`]));
  const gameResult = { over: battlefield.phase !== "playing" };
  const snapshot = JSON.parse(JSON.stringify({ tick: battlefield.tick, state: { battlefield, seats }, gameResult }));
  return ownBattlefield(snapshot, seats.p1, battlefield.mode);
}

function checkLoss(initial, observe) {
  let state = initial;
  while (state.phase === "playing" && state.tick < 2400) {
    state = step(state, {});
    observe(state);
  }
  assert.equal(state.phase, "lost", `${state.mode} idle defeat`);
  if (state.mode === "solo") assert.equal(roundTrip(state).data.resumable, false);
}

function checkRooms() {
  for (const [mode, seed] of [["coop", 29], ["coop4", 0]]) {
    const battle = createState(mode);
    const observe = state => assert.deepEqual(roomState(state), { state, seat: "p1" }, `${mode} tick ${state.tick}`);
    observe(battle);
    assert.equal(playThrough(mode, seed, battle, observe).phase, "won");
    checkLoss(battle, observe);
    battle.enemies[0].carrier = true;
    assert.equal(roomState(battle), undefined);
  }
  for (const mode of ["duel", "teams"]) {
    const battle = createState(mode);
    assert.deepEqual(roomState(battle), { state: battle, seat: "p1" });
    assert.equal(roomState({ ...battle, classic: { spawned: 2, freezeTicks: 0, shovelTicks: 0 } }), undefined);
    battle.players[0].helmetTicks = 1;
    assert.equal(roomState(battle), undefined);
  }
}

export function checkClassicProgress() {
  checkLegalRoute();
  checkLoss(createState("solo"), roundTrip);
  checkEffects();
  checkLaunchLevel();
  checkCorruption();
  checkRooms();
}
