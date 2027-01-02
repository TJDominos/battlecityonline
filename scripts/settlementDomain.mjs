import assert from "node:assert/strict";
import { test } from "node:test";
import { openGame } from "../.local/host/server/openRoom.js";
import {
  completedSettlement, isSettlement, settlementSubject, summarizeSettlements,
} from "../.local/host/server/settlement.js";
import { SETTLEMENT_SCHEMA } from "../.local/host/server/settlementContract.js";
import { defenseCount } from "../.local/host/src/classic.js";
import { reinforcementInterval } from "../.local/host/src/coopWaves.js";
import { POINTS_PER_ENEMY } from "../.local/host/src/defense.js";
import { HZ } from "../.local/host/src/model.js";
import { isVersus, seatsFor } from "../.local/host/src/modes.js";
import { STAGE_BREAK_TICKS, STAGE_COUNT } from "../.local/host/src/stages.js";

const pilots = ["host-pilot-a", "host-pilot-b", "host-pilot-c", "host-pilot-d", "host-observer"];
const game = openGame();
const config = {
  gameId: "synthetic-game", matchId: "synthetic-open-room:hand:7", matchSeq: 7,
  options: { randomSeed: "1a".repeat(32) }, players: pilots,
};
const fields = (value, prefix) => [1, 2, 3, 4].map(index => value[`${prefix}${index}`]);

async function tick(previous, ...commands) {
  const { state, playerViews } = previous;
  const inputs = commands.map(([playerId, data]) => ({
    playerId, data: { ...data, revision: playerViews[playerId].self.revision },
  }));
  const next = state.tick + 1;
  return game.tick({ tick: next, elapsedSeconds: next / HZ, inputs }, state, pilots);
}

function seating(mode) {
  return pilots.slice(0, seatsFor(mode).length);
}

async function startTable(mode, room = {}, stage = STAGE_COUNT - 1) {
  const initial = await game.init({ ...config, ...room });
  if (isVersus(mode)) return tick(initial, ...seating(mode).map(id => [id, { type: "queue", mode }]));
  const [first, ...others] = seating(mode);
  const waiting = await tick(initial, [first, { type: "create", mode, stage }]);
  const tableId = waiting.state.tables[0].id;
  return tick(waiting, ...others.map(id => [id, { type: "join", tableId }]));
}

function extract({ state }) {
  const result = completedSettlement(state, state.tables[0]);
  assert.ok(isSettlement(result));
  return result;
}

async function finishVersus(started, winner) {
  const { battlefield } = started.state.tables[0].round;
  battlefield.baseAlive = winner === "amber";
  battlefield.enemyBaseAlive = winner === "cyan";
  return tick(started);
}

async function versus(mode, winner, room) {
  return finishVersus(await startTable(mode, room), winner);
}

function clearCoopStage({ state }, scores) {
  const { battlefield } = state.tables[0].round;
  const { campaign, mode, classic, coopScores } = battlefield;
  const deployed = defenseCount(mode, campaign.stage);
  battlefield.tick = campaign.startTick + (deployed - classic.spawned) * reinforcementInterval(mode, campaign.stage);
  classic.spawned = deployed;
  battlefield.remaining = 0;
  battlefield.enemies = [];
  const earned = deployed * POINTS_PER_ENEMY;
  battlefield.score += earned;
  coopScores.unassigned += earned - scores.reduce((sum, score) => sum + score, 0);
  for (const [index, seat] of seatsFor(mode).entries()) coopScores.bySeat[seat] += scores[index];
}

async function coopWin(room = {}) {
  const round = await startTable("coop4", room, STAGE_COUNT);
  clearCoopStage(round, [100, 200, 0, 100]);
  return tick(round);
}

test("duel and both team winners award only the winning seats, with zero points for draws", async () => {
  const scenarios = [
    ["duel", "amber", [10, 0, 0, 0]], ["duel", "cyan", [0, 10, 0, 0]],
    ["teams", "amber", [10, 0, 10, 0]], ["teams", "cyan", [0, 10, 0, 10]],
    ["duel", "none", [0, 0, 0, 0]], ["teams", "none", [0, 0, 0, 0]],
  ];
  for (const [mode, winner, points] of scenarios) {
    const { id, value } = extract(await versus(mode, winner));
    assert.equal(value.mode, mode);
    assert.equal(value.outcome, winner === "none" ? "draw" : "won");
    assert.equal(value.winner, winner);
    assert.equal(value.ticks, 1);
    assert.deepEqual([value.firstStage, value.finalStage, value.teamScore, value.unassigned], [0, 0, 0, 0]);
    assert.deepEqual(fields(value, "score"), [0, 0, 0, 0]);
    assert.deepEqual(fields(value, "points"), points);
    assert.deepEqual(fields(value, "subject"), pilots.slice(0, 4).map((pilot, index) =>
      index < seatsFor(mode).length ? settlementSubject(id, pilot) : ""));
  }
});

test("two-player co-op preserves cumulative seat and unassigned values after advancing a stage", async () => {
  const stage = STAGE_COUNT - 1;
  let round = await startTable("coop", {}, stage);
  clearCoopStage(round, [300, 100]);
  round = await tick(round);
  for (let ticks = 0; ticks < STAGE_BREAK_TICKS; ticks++) round = await tick(round);
  round.state.tables[0].round.battlefield.baseAlive = false;
  const { value } = extract(await tick(round));
  const total = defenseCount("coop", stage) * POINTS_PER_ENEMY;
  assert.deepEqual([value.outcome, value.winner, value.firstStage, value.finalStage], ["lost", "none", stage, STAGE_COUNT]);
  assert.deepEqual(fields(value, "score"), [300, 100, 0, 0]);
  assert.deepEqual(fields(value, "points"), [0, 0, 0, 0]);
  assert.deepEqual([value.teamScore, value.unassigned], [total, total - 400]);
});

test("four-player co-op records a final-stage win and preserves zero contributions", async () => {
  const { value } = extract(await coopWin());
  const total = defenseCount("coop4", STAGE_COUNT) * POINTS_PER_ENEMY;
  assert.deepEqual([value.outcome, value.winner, value.firstStage, value.finalStage], ["won", "none", STAGE_COUNT, STAGE_COUNT]);
  assert.deepEqual(fields(value, "score"), [100, 200, 0, 100]);
  assert.deepEqual(fields(value, "points"), [0, 0, 0, 0]);
  assert.deepEqual([value.teamScore, value.unassigned], [total, total - 400]);
});

test("waiting, playing, departure and timeout results never settle", async () => {
  const initial = await game.init(config);
  const waiting = await tick(initial, [pilots[0], { type: "queue", mode: "duel" }]);
  const playing = await tick(waiting, [pilots[1], { type: "queue", mode: "duel" }]);
  const tableId = playing.state.tables[0].id;
  const left = await tick(playing, [pilots[0], { type: "leave-match", tableId }]);
  const timeout = structuredClone(left);
  timeout.state.tables[0].result.reason = "timeout";
  for (const { state } of [waiting, playing, left, timeout]) {
    assert.equal(completedSettlement(state, state.tables[0]), undefined);
  }
});

test("derivation rejects invalid terminal state with a sanitized error", async () => {
  const completion = await versus("duel", "amber");
  const corruptions = [
    (_state, table) => { table.round.seats.p2 = pilots[0]; },
    (_state, table) => { table.round.seats.p2 = "unadmitted"; },
    (_state, table) => { table.round.seats.p2 = ""; },
    (_state, table) => { delete table.round.seats.p2; },
    (_state, table) => { table.round.seats.p3 = pilots[2]; },
    (_state, table) => { table.mode = "teams"; },
    (_state, table) => { table.round.battlefield.phase = "playing"; },
    (_state, table) => { table.result.outcome = "draw"; },
    (_state, table) => { table.result.winner = "cyan"; },
    (_state, table) => { table.result.score = 1; },
    (_state, table) => { table.result.score = table.round.battlefield.score = 1; },
    (_state, table) => { table.round.battlefield.tick = 0; },
    (state) => { state.room.gameId = ""; },
    (state) => { state.tables = []; },
  ];
  for (const corrupt of corruptions) {
    const { state } = structuredClone(completion);
    const table = state.tables[0];
    corrupt(state, table);
    assert.throws(() => completedSettlement(state, table), { message: "Invalid completed table settlement." });
  }
});

test("closed-value validation rejects malformed records and seat, stage, outcome and score mismatches", async () => {
  const duel = extract(await versus("duel", "amber"));
  const coop = extract(await coopWin());
  const badDuel = [
    { version: 2 }, { mode: "solo" }, { outcome: "playing" }, { winner: "none" }, { winner: "cyan" },
    { firstStage: 1 }, { finalStage: 1 }, { ticks: NaN }, { ticks: 0 }, { ticks: 1.5 }, { ticks: "1" },
    { teamScore: 100 }, { unassigned: 100 }, { score1: 100 }, { score3: 100 }, { points3: 10 },
    { subject1: "host-opaque" }, { subject1: duel.value.subject2 }, { subject3: duel.value.subject1 },
    { points1: 0 }, { points2: 10 }, { seed: 11 },
  ];
  const badCoop = [
    { outcome: "draw" }, { winner: "amber" }, { firstStage: 0 }, { firstStage: STAGE_COUNT + 1 },
    { finalStage: STAGE_COUNT - 1 }, { finalStage: STAGE_COUNT + 1 }, { unassigned: -100 },
    { unassigned: coop.value.unassigned + 100 }, { score3: 100 }, { points3: 10 },
    { score1: 1, unassigned: coop.value.unassigned + 99 }, { ticks: Number.MAX_SAFE_INTEGER + 1 },
  ];
  for (const [round, variants] of [[duel, badDuel], [coop, badCoop]]) {
    for (const patch of variants) assert.equal(isSettlement({ ...round, value: { ...round.value, ...patch } }), false);
  }
  const { subject1: _removed, ...missingField } = duel.value;
  for (const bad of [null, {}, [duel], { ...duel, id: "raw-table-id" }, { ...duel, value: missingField },
    { ...duel, value: { ...duel.value, [Symbol("extra")]: 0 } }, { ...duel, raw: "room" }]) {
    assert.equal(isSettlement(bad), false);
  }
  const { state } = await coopWin();
  delete state.tables[0].round.battlefield.coopScores.bySeat.p3;
  assert.throws(() => extract({ state }), { message: "Invalid completed table settlement." });
});

test("retry keeps the same value while games, rooms and rematches use separate round-scoped subjects", async () => {
  const completion = await versus("duel", "amber");
  const original = extract(completion);
  const { state } = JSON.parse(JSON.stringify(completion));
  for (const member of state.members) {
    member.activity = { status: "idle" };
    member.online = false;
  }
  assert.deepEqual(extract({ state }), original);
  const tableId = completion.state.tables[0].id;
  const rematch = await tick(completion, ...seating("duel").map(id => [id, { type: "rematch", tableId }]));
  const otherRounds = [
    extract(await finishVersus(rematch, "amber")),
    extract(await versus("duel", "amber", { matchId: "synthetic-open-room:hand:8" })),
    extract(await versus("duel", "amber", { gameId: "another-game" })),
  ];
  const all = [original, ...otherRounds];
  assert.equal(new Set(all.map(round => round.id)).size, all.length);
  assert.equal(new Set(all.map(round => round.value.subject1)).size, all.length);
  assert.deepEqual(Object.keys(original.value).sort(), Object.keys(SETTLEMENT_SCHEMA.fields).sort());
  const serialized = JSON.stringify(original);
  for (const privateValue of [...pilots, config.gameId, config.matchId, config.options.randomSeed, "Pilot 01", tableId]) {
    assert.ok(!serialized.includes(privateValue));
  }
});

test("candidate totals count mixed modes once and reject inconsistent duplicates", async () => {
  const duel = extract(await versus("duel", "amber"));
  const teams = extract(await versus("teams", "amber", { matchId: "different-outer-room" }));
  const draw = extract(await versus("teams", "none", { matchId: "draw-outer-room" }));
  const coop = extract(await coopWin({ matchId: "coop-outer-room" }));
  const reordered = { id: duel.id, value: Object.fromEntries(Object.entries(duel.value).reverse()) };
  const rounds = [duel, teams, reordered, draw, coop];
  assert.deepEqual(summarizeSettlements(rounds, pilots[0]), { duel: 10, teams: 10, overall: 20 });
  assert.deepEqual(summarizeSettlements(rounds, pilots[2]), { duel: 0, teams: 10, overall: 10 });
  assert.deepEqual(summarizeSettlements(rounds, pilots[4]), { duel: 0, teams: 0, overall: 0 });
  const changed = { ...duel, value: { ...duel.value, ticks: duel.value.ticks + 1 } };
  assert.throws(() => summarizeSettlements([duel, changed], pilots[0]), { message: "Conflicting round settlements." });
});
