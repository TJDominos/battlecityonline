import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { gunzipSync } from "node:zlib";
import WebSocket from "ws";
import { startOpenRoom } from "../server/local.mjs";
import { recordsPath } from "../server/replayHttp.mjs";
import { ReplayStore } from "../server/replayStore.mjs";
import * as entry from "../.local/host/server/entry.js";
import { ReplayEncoder } from "../.local/host/server/replayEncoder.js";
import { center } from "../.local/host/src/arena.js";
import { defenseCount } from "../.local/host/src/classic.js";
import { RECONNECT_GRACE_TICKS } from "../.local/host/src/lobbyContract.js";
import { HZ } from "../.local/host/src/model.js";
import { openReplayChunk, verifyReplayRecord } from "../.local/host/src/replay.js";
import { REPLAY_CHUNK_TICKS } from "../.local/host/src/replayTypes.js";
import { isReplayInput } from "../.local/host/src/replayValidation.js";
import { createCampaign, step } from "../.local/host/src/simulation.js";

const battleInput = (dir, seq, fire = true, fireSeq = 0) => ({ dir, seq, fire, fireSeq });
const identity = value => value.toString(16).padStart(64, "0");
const recordId = (match, table) => createHash("sha256").update(JSON.stringify([match, table])).digest("hex");
const chunkPath = (id, index) => `${recordsPath}/${id}/chunks/${index}`;
const emptyCatalog = { records: [], nextCursor: null };
const pilotIds = ["captain", "wing", "pilot", "gunner"];

async function temporary(testContext) {
  const path = await mkdtemp(join(tmpdir(), "replay-store-test-"));
  testContext.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

function duelInput({ players: [{ x, y }], tick }) {
  if (x > center(2)) return battleInput(y > center(10) ? "up" : "left", tick, false);
  return battleInput(y > center(0) ? "up" : "right", tick);
}

function finishedFixture() {
  let state = createCampaign("duel");
  const encoder = new ReplayEncoder(state);
  encoder.recordPause(REPLAY_CHUNK_TICKS);
  for (let count = 0; count < 200 && state.phase === "playing"; count++) {
    const inputs = { p1: duelInput(state) };
    state = step(state, inputs);
    encoder.recordTick(inputs, state);
  }
  assert.equal(state.phase, "won");
  return encoder.finish(identity(1), 123456);
}

function publish(store, record, summary = record.summary) {
  const spool = store.begin(summary.id);
  for (const chunk of record.chunks) spool.append(chunk);
  spool.complete(summary);
}

test("room and replay input guards accept the same JSON boundary values", () => {
  assert.equal(entry.isBattleInput, isReplayInput);
  assert(entry.isBattleInput(battleInput(null, 0, false, -1)));
  assert(entry.isBattleInput(battleInput("left", Number.MAX_SAFE_INTEGER)));
  for (const input of [
    null, [], battleInput("diagonal", 0), battleInput(null, -1), battleInput(null, 0, false, -2),
    battleInput(null, Number.MAX_SAFE_INTEGER + 1), { ...battleInput(null, 0), playerId: "extra" },
  ]) assert(!entry.isBattleInput(input));
});

test("partial publication, cancellation and duplicate commits remain invisible or immutable", async t => {
  const directory = await temporary(t);
  const store = new ReplayStore(directory, entry);
  const replay = finishedFixture();
  const { id } = replay.summary;
  const incomplete = store.begin(id);
  incomplete.append(replay.chunks[0]);
  assert.equal(await store.chunk(id, 0), null);
  assert.deepEqual(await store.page(undefined, 10), []);
  incomplete.discard();
  publish(store, replay);
  await store.close();
  publish(store, replay, { ...replay.summary, endedAt: 999999 });
  const incompleteAtClose = store.begin(identity(2));
  incompleteAtClose.append(replay.chunks[0]);
  await store.close();
  assert.deepEqual(await readdir(directory), [id]);
  assert.deepEqual(await store.summary(id), replay.summary);
  assert.equal(await store.chunk(id, replay.summary.chunkCount), null);
});

function domainRoom(store) {
  const game = entry.openGame();
  const observer = new entry.ReplayObserver(store);
  let players = [...pilotIds];
  const matchId = "outer-private-id";
  let current = game.init({
    gameId: "replay-test", matchId, players, matchSeq: 1, tickRateHz: HZ,
    options: { randomSeed: "ab".repeat(32) },
  });
  return {
    get state() { return current.state; },
    intent(playerId, type, fields) {
      return { playerId, data: { type, revision: current.playerViews[playerId].self.revision, ...fields } };
    },
    async tick(...inputs) {
      const previous = current.state;
      const tick = previous.tick + 1;
      current = await game.tick({ tick, elapsedSeconds: tick / HZ, inputs }, previous, players);
      observer.observe(previous, current.state, inputs, tick);
      observer.observe(previous, current.state, inputs, tick);
    },
    async leave(id) {
      players = players.filter(player => player !== id);
      current = await game.onPlayerLeave(id, current.state, players);
    },
    reset: () => observer.reset(),
  };
}

test("a recording reuses accepted input, deduplicates ticks and discards timed-out tables", async t => {
  const directory = await temporary(t);
  const store = new ReplayStore(directory, entry);
  const room = domainRoom(store);
  await room.tick(room.intent("captain", "queue", { mode: "duel" }), room.intent("wing", "queue", { mode: "duel" }),
    room.intent("pilot", "create", { mode: "coop", stage: 7 }));
  const [duel, coop] = room.state.tables.map(table => table.id);
  await room.tick(room.intent("gunner", "join", { tableId: coop }));
  await room.leave("gunner");
  for (let index = 0; index <= RECONNECT_GRACE_TICKS; index++) {
    const table = room.state.tables.find(table => table.id === duel);
    if (table.status === "result") {
      await room.tick();
      continue;
    }
    const input = duelInput(table.round.battlefield);
    const valid = room.intent("captain", "battle", { tableId: duel, mode: "duel", input });
    const stale = { ...valid, data: { ...valid.data, revision: valid.data.revision + 1, input: battleInput("down", 999) } };
    await room.tick(stale, valid);
  }
  assert.equal(room.state.tables.find(table => table.id === coop).result.reason, "timeout");
  const { battlefield } = room.state.tables.find(table => table.id === duel).round;
  assert.equal(battlefield.phase, "won");
  assert.equal(battlefield.players[0].lastSeq, battlefield.tick - 1);
  room.reset();
  await store.close();
  const [summary, unexpected] = await store.page(undefined, 10);
  assert.equal(unexpected, undefined);
  assert.equal(summary.id, recordId(room.state.room.matchId, duel));
  assert.equal(summary.ticks, battlefield.tick);
  assert.deepEqual(await readdir(directory), [summary.id]);
});

async function playCoopRoom(room, mode, stage) {
  const actors = mode === "coop" ? pilotIds.slice(0, 2) : pilotIds;
  const [host, ...guests] = actors;
  await room.tick(room.intent(host, "create", { mode, stage }));
  const [{ id: tableId }] = room.state.tables;
  await room.tick(...guests.map(guest => room.intent(guest, "join", { tableId })));
  const { remaining, enemies } = room.state.tables[0].round.battlefield;
  assert.equal(remaining + enemies.length, defenseCount(mode, stage));
  for (let count = 0; count < 5 * 60 * HZ && room.state.tables[0].status === "playing"; count++) {
    const input = battleInput(count < 4 * HZ ? "up" : null, count);
    await room.tick(...actors.map(actor => room.intent(actor, "battle", { tableId, mode, input })));
    if (count % REPLAY_CHUNK_TICKS === 0) await delay(10);
  }
  const [table] = room.state.tables;
  assert.equal(table.result.reason, "completed");
  return table.round.battlefield;
}

function assertPublicReplay(raw) {
  for (const privateValue of [...pilotIds, "outer-private-id", "ab".repeat(32)]) assert(!raw.includes(privateValue));
}

for (const [mode, stage] of [["coop", 7], ["coop4", 1], ["coop4", 18], ["coop4", 35]]) {
  test(`${mode} stage ${stage} archives authoritative contributions without private identities`, async t => {
    const directory = await temporary(t);
    const store = new ReplayStore(directory, entry);
    const battlefield = await playCoopRoom(domainRoom(store), mode, stage);
    await store.close();
    const [summary, duplicate] = await store.page(undefined, 10);
    assert.equal(duplicate, undefined);
    assert.deepEqual(await readdir(directory), [summary.id]);
    assert.equal(summary.initialStage, stage);
    assert.equal(summary.outcome, "lost");
    assert.ok(summary.score > 0);
    assert.deepEqual(summary.coopScores, battlefield.coopScores);
    assertPublicReplay(JSON.stringify(summary));
    const chunks = [];
    for (let index = 0; index < summary.chunkCount; index++) {
      const raw = gunzipSync(await store.chunk(summary.id, index)).toString("utf8");
      assertPublicReplay(raw);
      chunks.push(JSON.parse(raw));
    }
    verifyReplayRecord(summary, chunks);
    const playback = openReplayChunk(summary, chunks.at(-1));
    assert.deepEqual(playback.frameAt(playback.endTick).state, battlefield);
  });
}

async function getCatalog(origin, suffix = "") {
  const response = await fetch(origin + recordsPath + suffix);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("set-cookie"), null);
  return response.json();
}

async function waitFor(test, description) {
  for (let count = 0; count < 500; count++) {
    const result = await test();
    if (result) return result;
    await delay(10);
  }
  assert.fail(`Timed out waiting for ${description}.`);
}

class Peer {
  constructor(origin, cookie, match) {
    Object.assign(this, { origin, cookie, match });
    this.socket = new WebSocket(origin.replace(/^http/, "ws") + match.serverEndpoint, {
      origin, headers: { Cookie: cookie },
    });
    this.socket.on("message", value => {
      const frame = JSON.parse(value);
      if (frame.type === "snapshot") this.frame = frame;
    });
  }

  static async open(origin, cookie) {
    if (!cookie) {
      const session = await fetch(origin + "/__local/session", { method: "POST", headers: { Origin: origin } });
      assert.equal(session.status, 200);
      cookie = session.headers.get("set-cookie").split(";")[0];
    }
    const response = await fetch(origin + "/api/match", {
      method: "POST", headers: { Origin: origin, Cookie: cookie }, body: "{}",
    });
    assert.equal(response.status, 200);
    const peer = new Peer(origin, cookie, (await response.json()).data);
    await waitFor(() => peer.frame, "the first Open Room snapshot");
    return peer;
  }

  send(type, fields) {
    const { matchId, tick, state } = this.frame;
    this.socket.send(JSON.stringify({
      type: "input", matchId, expectedTick: tick, ack: false,
      data: { type, revision: state.self.revision, ...fields },
    }));
  }

  async close() {
    const closed = once(this.socket, "close");
    this.socket.close();
    await closed;
  }
}

async function pairDuel(first, second) {
  first.send("queue", { mode: "duel" });
  await waitFor(() => first.frame.state.self.status === "queued", "the waiting duel");
  second.send("queue", { mode: "duel" });
  return waitFor(() => first.frame.state.table, "the paired duel");
}

async function finishDuel(peer) {
  for (let count = 0; count < 225; count++) {
    const { id, mode, battlefield, result } = peer.frame.state.table;
    if (result) return peer.frame.state.table;
    peer.send("battle", { tableId: id, mode, input: duelInput(battlefield) });
    await waitFor(() => peer.frame.state.table.battlefield.tick > battlefield.tick, "the next authoritative battle tick");
  }
  assert.fail("The live duel did not finish.");
}

async function fetchReplay(origin, summary) {
  const chunks = [];
  for (let index = 0; index < summary.chunkCount; index++) {
    const response = await fetch(origin + chunkPath(summary.id, index));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "application/json");
    assert.equal(response.headers.get("content-encoding"), "gzip");
    assert.equal(response.headers.get("set-cookie"), null);
    chunks.push(await response.json());
  }
  verifyReplayRecord(summary, chunks);
  const playback = openReplayChunk(summary, chunks.at(-1));
  return playback.frameAt(playback.endTick).state;
}

async function firstRecord(origin) {
  const { records } = await getCatalog(origin);
  return records[0];
}

async function checkRoutes(origin, summary, directory) {
  for (const path of ["?cursor=", "?cursor=broken", "?extra=1", "?cursor=one&cursor=two"]) {
    assert.equal((await fetch(origin + recordsPath + path)).status, 400);
  }
  const stale = Buffer.from(`${summary.endedAt}:${identity(999)}`).toString("base64url");
  assert.equal((await fetch(origin + recordsPath + "?cursor=" + stale)).status, 404);
  assert.equal((await fetch(origin + chunkPath(summary.id, summary.chunkCount))).status, 404);
  assert.equal((await fetch(origin + chunkPath(summary.id, "01"))).status, 400);
  assert.equal((await fetch(origin + chunkPath("invalid", 0))).status, 400);
  for (const method of ["HEAD", "OPTIONS", "POST"]) {
    const response = await fetch(origin + recordsPath, { method, headers: { Origin: origin } });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get("allow"), "GET");
  }
  const direct = await fetch(origin + "/@fs" + join(directory, summary.id, "summary.json"));
  assert.equal(direct.status, 403);
}

async function checkPaging(origin, directory) {
  const record = finishedFixture();
  const store = new ReplayStore(directory, entry);
  const endedAt = Date.now() + 10_000;
  for (let index = 1; index <= 11; index++) publish(store, record, { ...record.summary, id: identity(index), endedAt });
  await store.close();
  for (const [version, id] of [[1, identity(1000)], [999, identity(1001)]]) {
    const unsupported = join(directory, id);
    await mkdir(unsupported);
    await writeFile(join(unsupported, "summary.json"), JSON.stringify({ ...record.summary, id, endedAt, version }));
  }
  const first = await getCatalog(origin);
  assert.deepEqual(first.records.map(summary => summary.id), Array.from({ length: 10 }, (_, index) => identity(11 - index)));
  const cursor = "?cursor=" + first.nextCursor;
  publish(store, record, { ...record.summary, id: identity(12), endedAt: endedAt + 1 });
  await store.close();
  const second = await getCatalog(origin, cursor);
  assert.equal(second.records.length, 2);
  assert.equal(second.records[0].id, identity(1));
  assert.equal(second.nextCursor, null);
}

test("the isolated Open Room publishes the exact result through public GETs and survives restart", async t => {
  const replayDirectory = await temporary(t);
  const local = await startOpenRoom({ replayDirectory });
  let summary;
  try {
    const { origin } = local;
    assert.deepEqual(await getCatalog(origin), emptyCatalog);
    const [first, second, third, fourth] = await Promise.all(Array.from({ length: 4 }, () => Peer.open(origin)));
    const active = await pairDuel(first, second);
    const abandoned = await pairDuel(third, fourth);
    assert.notEqual(active.id, abandoned.id);
    assert.deepEqual(await getCatalog(origin), emptyCatalog);
    assert.equal((await fetch(origin + chunkPath(recordId(first.frame.matchId, active.id), 0))).status, 404);
    third.send("leave-match", { tableId: abandoned.id });
    await waitFor(() => fourth.frame.state.table.result?.reason === "left", "the abandoned duel");
    await second.close();
    await waitFor(() => first.frame.state.table.paused, "the reconnect pause");
    await delay(200);
    const resumed = await Peer.open(origin, second.cookie);
    await waitFor(() => resumed.frame.state.table?.id === active.id && !first.frame.state.table.paused, "the resumed duel");
    const { battlefield, result } = await finishDuel(first);
    summary = await waitFor(() => firstRecord(origin), "the completed archive");
    assert.equal(result.reason, "completed");
    assert.equal(summary.id, recordId(first.frame.matchId, active.id));
    assert.equal(summary.ticks, battlefield.tick);
    assert(summary.pausedTicks > 0);
    const final = await fetchReplay(origin, summary);
    assert.deepEqual({ ...final, seed: 0 }, battlefield);
    await checkRoutes(origin, summary, replayDirectory);
    assert.deepEqual((await getCatalog(origin)).records, [summary]);
  } finally {
    await local.close();
  }
  const restarted = await startOpenRoom({ replayDirectory });
  try {
    assert.deepEqual((await getCatalog(restarted.origin)).records, [summary]);
    await fetchReplay(restarted.origin, summary);
    await checkPaging(restarted.origin, replayDirectory);
  } finally {
    await restarted.close();
  }
});

test("a write failure leaves the live SDK match and subsequent frames usable", async t => {
  const replayDirectory = join(await temporary(t), "blocked");
  await writeFile(replayDirectory, "not a directory");
  const local = await startOpenRoom({ replayDirectory });
  try {
    const [first, second] = await Promise.all([Peer.open(local.origin), Peer.open(local.origin)]);
    await pairDuel(first, second);
    const { result } = await finishDuel(first);
    assert.equal(result.reason, "completed");
    const tick = first.frame.tick;
    assert.equal((await fetch(local.origin + recordsPath)).status, 503);
    await waitFor(() => first.frame.tick > tick, "new frames after the storage failure");
  } finally {
    await local.close();
  }
});
