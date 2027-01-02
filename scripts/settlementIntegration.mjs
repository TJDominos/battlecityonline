import assert from "node:assert/strict";
import { test } from "node:test";
import { PlatformClient } from "#server-sdk";
import { createHostedOpenGame, openGame } from "../.local/room-package/room.mjs";
import { isSettlement, settlementSubject, summarizeSettlements } from "../.local/host/server/settlement.js";
import { SettlementStore } from "../.local/host/server/settlementStore.js";
import { RECONNECT_GRACE_TICKS } from "../.local/host/src/lobbyContract.js";
import { createDataFixture } from "./dataFixture.mjs";
import { createSqlFixture } from "./sqlFixture.mjs";
import { BattleRoom, gameId, playDefense, randomSeed, winVersus } from "./settlementBattle.mjs";

const [a, b, c, d, e, f, spectator] = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "spectator"]
  .map(name => `private-pilot-${name}`);
const admission = { gameId, environment: "dev:preview", roomId: "original-private-room" };
const slots = [1, 2, 3, 4];
const deadlineMs = 12_000;

function withFetch(fetch, run) {
  const previous = globalThis.fetch;
  globalThis.fetch = fetch;
  try {
    return run();
  } finally {
    globalThis.fetch = previous;
  }
}

function fixture(t, intercept) {
  const data = createDataFixture();
  const sql = createSqlFixture();
  const dataFetch = data.connect(admission);
  t.after(() => sql.database.close());

  const fetch = (address, init) => {
    const url = new URL(address);
    if (url.href === "http://platform.db/sql") return sql.fetch(address, init);
    assert.equal(url.origin, "http://platform.data", "Expected a synthetic SDK virtual host");
    return intercept ? intercept(url, init, () => dataFetch(address, init)) : dataFetch(address, init);
  };
  return { data, sql, hosted: () => withFetch(fetch, createHostedOpenGame) };
}

function reader(data, scope = {}) {
  const fetch = data.connect({ ...admission, roomId: "separate-reader-room", ...scope });
  return new SettlementStore(new PlatformClient({ fetch }).data, isSettlement);
}

function mutationCalls(data) {
  return data.calls.filter(call => call.path === "/mutate");
}

function pending(sql) {
  return sql.database.prepare("SELECT id, status, attempts, due_at FROM tank_settlement_pending ORDER BY entry").all()
    .map(row => ({ ...row }));
}

function checkpointRound(room) {
  const round = room.current.state.recentSettlements.at(-1);
  assert.ok(isSettlement(round));
  return round;
}

function checkDocument(round, players, { mode, winner, outcome, points }, privateValues) {
  assert.ok(isSettlement(round));
  assert.deepEqual([round.value.mode, round.value.winner, round.value.outcome], [mode, winner, outcome]);
  assert.deepEqual(slots.map(slot => round.value[`points${slot}`]), points);
  assert.deepEqual(slots.map(slot => round.value[`subject${slot}`]),
    slots.map((slot, index) => players[index] ? settlementSubject(round.id, players[index]) : ""));
  const serialized = JSON.stringify(round);
  for (const value of [...players, ...privateValues, randomSeed, admission.roomId, admission.environment, gameId]) {
    assert.ok(!serialized.includes(value), "Settlement included private metadata");
  }
}

function checkViews(room, round, observer, privateTableId) {
  for (const view of Object.values(room.current.playerViews)) {
    const serialized = JSON.stringify(view);
    assert.ok(!Object.hasOwn(view, "recentSettlements"));
    assert.ok(!serialized.includes(round.id));
    assert.ok(!serialized.includes(round.value.subject1));
    assert.ok(!serialized.includes(randomSeed));
  }
  const view = room.view(observer);
  assert.equal(view.table, undefined);
  assert.ok(!JSON.stringify(view).includes(privateTableId));
}

function withDeadline(promise, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} exceeded the test deadline`)), deadlineMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function returnPlayers(room, players, tableId, type = "return") {
  await room.step(...players.map(player => room.intent(player, type, { tableId })));
  assert.ok(!room.current.state.tables.some(table => table.id === tableId));
}

function nearEndDuel(room, tableId, { amber = true, cyan = false } = {}) {
  const base = room.current.state.tables.find(table => table.id === tableId).round.battlefield;
  base.baseAlive = amber;
  base.enemyBaseAlive = cyan;
}

test("bundled Open settles actual 1v1 and 2v2 wins, preserving concurrent play and immediate rematches", { timeout: deadlineMs }, async t => {
  const { data, sql, hosted } = fixture(t);
  const { game, idle } = hosted();
  const matchId = "private-versus-match";
  const room = await BattleRoom.start(game, [a, b, c, d, e, f, spectator], matchId);
  assert.deepEqual(await game.isGameOver(room.current.state), { over: false });
  assert.equal(data.calls.length, 0);
  assert.equal(sql.requests.length, 0);
  const firstTable = await room.startTable("duel", [a, b]);
  const parallelTable = await room.startTable("duel", [c, d]);
  const parallelTick = room.view(d).table.battlefield.tick;
  await winVersus(room, a, "amber");
  await idle();
  assert.equal(mutationCalls(data).length, 0, "A new result must wait for a callback with its checkpoint");
  assert.deepEqual(pending(sql), []);
  const first = checkpointRound(room);
  assert.equal(room.current.persist, true);
  assert.ok(room.view(d).table.battlefield.tick > parallelTick);
  assert.equal(room.view(d).table.result, undefined);
  assert.deepEqual(room.view(spectator).activeTables, [{ mode: "duel", participants: 2 }]);
  checkViews(room, first, spectator, firstTable);

  await returnPlayers(room, [a, b], firstTable, "rematch");
  const secondTable = room.view(a).table.id;
  assert.notEqual(secondTable, firstTable);
  assert.deepEqual(room.current.state.recentSettlements, [first]);
  await idle();
  assert.deepEqual(await reader(data).read(first.id), first);
  await winVersus(room, b, "cyan");
  const second = checkpointRound(room);
  assert.notEqual(second.id, first.id);
  assert.notEqual(second.value.subject1, first.value.subject1);
  assert.equal(mutationCalls(data).length, 1);
  await returnPlayers(room, [a, b], secondTable);
  const teamsTable = await room.startTable("teams", [a, b, e, f]);
  await winVersus(room, b, "cyan");
  assert.equal(room.view(c).table.id, parallelTable);
  assert.equal(room.view(c).table.result, undefined);
  const team = checkpointRound(room);
  await idle();
  assert.equal(mutationCalls(data).length, 2);
  await room.step();
  await idle();
  const reloaded = hosted();
  const resumed = new BattleRoom(reloaded.game, room.active, structuredClone(room.current));
  await resumed.step();
  await reloaded.idle();
  const writes = mutationCalls(data).map(call => call.body);
  assert.deepEqual(writes.slice(3), writes.slice(0, 3));
  const rounds = (await reader(data).page()).items;
  assert.deepEqual(rounds, [first, second, team].sort((left, right) => left.id.localeCompare(right.id)));
  checkDocument(first, [a, b], { mode: "duel", winner: "amber", outcome: "won", points: [10, 0, 0, 0] }, [matchId, firstTable]);
  checkDocument(second, [a, b], { mode: "duel", winner: "cyan", outcome: "won", points: [0, 10, 0, 0] }, [matchId, secondTable]);
  checkDocument(team, [a, b, e, f], { mode: "teams", winner: "cyan", outcome: "won", points: [0, 10, 0, 10] }, [matchId, teamsTable]);
  assert.deepEqual(pending(sql), []);
  for (const [player, expected] of [[a, [10, 0]], [b, [10, 10]], [c, [0, 0]], [d, [0, 0]], [e, [0, 0]], [f, [0, 10]]]) {
    const [duel, teams] = expected;
    assert.deepEqual(summarizeSettlements([...rounds, first], player), { duel, teams, overall: duel + teams });
  }
});

for (const [mode, players, expectedScores] of [
  ["coop", [a, b], [100, 100, 0, 0]], ["coop4", [a, b, c, d], [100, 0, 0, 200]],
]) {
  test(`bundled Open settles a real ${mode} defense with attributed score and zero competitive points`, { timeout: deadlineMs }, async t => {
    const { data, hosted } = fixture(t);
    const { game, idle } = hosted();
    const matchId = `private-defense-${mode}`;
    const room = await BattleRoom.start(game, [...players, spectator], matchId);
    const tableId = await room.startTable(mode, players, 7);
    await playDefense(room, players);
    await idle();
    assert.equal(mutationCalls(data).length, 0);
    const round = checkpointRound(room);
    const { battlefield } = room.view(players[0]).table;
    await room.step();
    await idle();
    assert.equal(mutationCalls(data).length, 1);
    assert.deepEqual(await reader(data).read(round.id), round);
    checkDocument(round, players, { mode, winner: "none", outcome: "lost", points: [0, 0, 0, 0] }, [matchId, tableId]);
    const { firstStage, finalStage, teamScore, unassigned, ticks } = round.value;
    assert.deepEqual([firstStage, finalStage, ticks], [7, 7, battlefield.tick]);
    assert.deepEqual(slots.map(slot => round.value[`score${slot}`]), expectedScores);
    assert.equal(teamScore, battlefield.score);
    assert.equal(unassigned, battlefield.coopScores.unassigned);
    assert.equal(teamScore, expectedScores.reduce((sum, score) => sum + score, unassigned));
    assert.deepEqual(summarizeSettlements([round], a), { duel: 0, teams: 0, overall: 0 });
    checkViews(room, round, spectator, tableId);
  });
}

test("bundled Open excludes waiting, abandoned and timed-out games while accepting a replayed draw once", { timeout: deadlineMs }, async t => {
  const { data, hosted } = fixture(t);
  const { game, idle } = hosted();
  const matchId = "private-interrupted-match";
  const room = await BattleRoom.start(game, [a, b, c, d, e, spectator], matchId);
  await room.step(room.intent(e, "queue", { mode: "teams" }));
  const left = await room.startTable("duel", [a, b]);
  const expired = await room.startTable("duel", [c, d]);
  await room.step(room.intent(a, "leave-match", { tableId: left }));
  assert.equal(room.view(b).table.result.reason, "left");
  await room.leave(d);
  await room.elapse(RECONNECT_GRACE_TICKS);
  assert.equal(room.view(c).table.result.reason, "timeout");
  assert.equal(room.view(c).table.id, expired);
  assert.equal(room.view(e).self.status, "queued");
  await returnPlayers(room, [a, b], left);
  await idle();
  assert.equal(data.calls.length, 0);
  assert.deepEqual(room.current.state.recentSettlements ?? [], []);

  const draw = await room.startTable("duel", [a, b]);
  nearEndDuel(room, draw, { amber: false, cyan: false });
  const previous = structuredClone(room.current.state);
  const discarded = await room.projectTick(previous, []);
  await idle();
  assert.equal(data.calls.length, 0, "Discarded computations cannot publish a settlement");
  await room.step();
  assert.deepEqual(room.current, discarded);
  const round = checkpointRound(room);
  assert.equal((await game.isGameOver(room.current.state)).over, false);
  assert.equal(data.calls.length, 0);
  await returnPlayers(room, [a, b], draw);
  await idle();
  await room.step();
  await idle();
  checkDocument(round, [a, b], { mode: "duel", winner: "none", outcome: "draw", points: [0, 0, 0, 0] }, [matchId, draw]);
  assert.equal(mutationCalls(data).length, 1);
  assert.deepEqual(await reader(data).read(round.id), round);
});

test("two duels finish on the same tick and consecutive leaves deliver both after checkpoint restore", { timeout: deadlineMs }, async t => {
  const { data, sql, hosted } = fixture(t);
  const original = hosted();
  const players = [a, b, c, d];
  const room = await BattleRoom.start(original.game, players, "private-simultaneous-match");
  const firstTable = await room.startTable("duel", [a, b]);
  const secondTable = await room.startTable("duel", [c, d]);
  nearEndDuel(room, firstTable);
  nearEndDuel(room, secondTable, { amber: false, cyan: true });
  await room.step();
  await original.idle();
  assert.equal(data.calls.length, 0);
  assert.deepEqual(pending(sql), []);
  const checkpoint = JSON.parse(JSON.stringify(room.current));
  const { tick, recentSettlements } = checkpoint.state;
  assert.equal(recentSettlements.length, 2);
  assert.equal(new Set(recentSettlements.map(round => round.id)).size, 2);
  assert.deepEqual(recentSettlements.map(round => round.value.winner), ["amber", "cyan"]);
  assert.equal(checkpoint.persist, true);

  const restored = hosted();
  const resumed = new BattleRoom(restored.game, players, checkpoint);
  await restored.idle();
  assert.equal(data.calls.length, 0);
  for (const player of players) await resumed.leave(player);
  assert.equal(resumed.current.state.tick, tick);
  assert.deepEqual(resumed.current.playerViews, {});
  await restored.idle();
  assert.deepEqual(mutationCalls(data).map(call => call.request.mutations[0].id), recentSettlements.map(round => round.id));
  assert.deepEqual(pending(sql), []);
  for (const round of recentSettlements) assert.deepEqual(await reader(data).read(round.id), round);
});

function loseAcknowledgement() {
  const entered = Promise.withResolvers();
  const aborted = Promise.withResolvers();
  let stalled = false;
  return {
    entered: entered.promise,
    aborted: aborted.promise,
    async intercept(url, init, send) {
      const response = await send();
      if (stalled || url.pathname !== "/mutate") return response;
      stalled = true;
      entered.resolve();
      return new Promise((_, reject) => {
        init.signal.addEventListener("abort", () => {
          aborted.resolve();
          reject(init.signal.reason);
        }, { once: true });
      });
    },
  };
}

async function playWhileStalled(room) {
  await room.join(c);
  await room.join(d);
  await room.startTable("duel", [c, d]);
  await room.step(room.battle(c, "up", true));
  assert.equal(room.view(c).table.battlefield.tick, 1);
  assert.equal(room.view(c).table.battlefield.players[0].lastSeq, 0);
}

test("last-player disconnect delivers a committed result; timeout and restart recover it once from SQL", { timeout: deadlineMs }, async t => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const warnings = t.mock.method(console, "warn", () => {});
  const lost = loseAcknowledgement();
  const { data, sql, hosted } = fixture(t, lost.intercept);
  const matchId = "private-recovering-match";
  const initial = hosted();
  const room = await BattleRoom.start(initial.game, [a, b], matchId);
  const tableId = await room.startTable("duel", [a, b]);
  nearEndDuel(room, tableId);
  await room.step();
  const round = checkpointRound(room);
  assert.equal(mutationCalls(data).length, 0);
  // A checkpoint can restore with just the last connected player before a leave callback.
  const lastPlayer = new BattleRoom(initial.game, [a], structuredClone(room.current));
  await lastPlayer.leave(a);
  assert.deepEqual(lastPlayer.current.playerViews, {});
  await withDeadline(lost.entered, "Stalled write to start");
  await withDeadline(playWhileStalled(lastPlayer), "Battle progression while settlement I/O is pending");
  assert.deepEqual(warnings.mock.calls, []);
  await withDeadline(Promise.all([initial.idle(), lost.aborted]), "SDK transport to time out");
  assert.deepEqual(warnings.mock.calls.map(call => call.arguments), [["settlement_uncertain"]]);
  const [waiting] = pending(sql);
  assert.deepEqual([waiting.id, waiting.status, waiting.attempts], [round.id, "uncertain", 1]);
  assert.ok(waiting.due_at > now);

  const restarted = hosted();
  const fresh = await BattleRoom.start(restarted.game, [spectator], "new-private-match");
  await fresh.step();
  await restarted.idle();
  assert.deepEqual(pending(sql), [waiting]);
  assert.equal(mutationCalls(data).length, 1);
  now = waiting.due_at;
  await fresh.step();
  await restarted.idle();
  assert.deepEqual(pending(sql), []);
  const [first, retry] = mutationCalls(data);
  assert.equal(mutationCalls(data).length, 2);
  assert.equal(retry.body, first.body);
  assert.deepEqual((await reader(data).page()).items, [round]);
  assert.deepEqual(await reader(data).read(round.id), round);
  assert.equal(await reader(data, { environment: "dev:public" }).read(round.id), null);
  assert.equal(await reader(data, { gameId: "separate-game" }).read(round.id), null);
  checkDocument(round, [a, b], { mode: "duel", winner: "amber", outcome: "won", points: [10, 0, 0, 0] }, [matchId, tableId]);
});

test("bundled pure Open keeps settlement SQL and Data out of the loopback path", { timeout: deadlineMs }, async t => {
  const intercepted = t.mock.method(globalThis, "fetch", () => assert.fail("Pure Open must not use platform transports"));
  const room = await BattleRoom.start(openGame(), [a, b], "loopback-match");
  const tableId = await room.startTable("duel", [a, b]);
  nearEndDuel(room, tableId);
  await room.step();
  assert.equal(room.view(a).table.result.reason, "completed");
  await returnPlayers(room, [a, b], tableId);
  await room.leave(a);
  await room.leave(b);
  assert.deepEqual(room.current.state.recentSettlements ?? [], []);
  assert.equal(intercepted.mock.callCount(), 0);
});
