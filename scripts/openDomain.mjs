import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { createGameServer } from "#server-sdk";
import { openGame, isLobbyInput } from "../.local/host/server/openRoom.js";
import {
  OPEN_CAPACITY, QUEUE_TIMEOUT_TICKS, RECONNECT_GRACE_TICKS,
} from "../.local/host/src/lobbyContract.js";
import { reinforcementInterval } from "../.local/host/src/ai.js";
import { defenseCount } from "../.local/host/src/classic.js";
import { POINTS_PER_ENEMY } from "../.local/host/src/defense.js";
import { HZ } from "../.local/host/src/model.js";
import { isRoomBattlefield } from "../.local/host/src/roomSnapshot.js";
import { step } from "../.local/host/src/simulation.js";
import { DEFAULT_PACK, STAGE_BREAK_TICKS, STAGE_COUNT, stageTiles } from "../.local/host/src/stages.js";

const [a, b, c, d, e, f] = ["actor-a", "actor-b", "actor-c", "actor-d", "actor-e", "actor-f"];
const roomId = "internal-room-match";
const secretSeed = "ab".repeat(32);
const config = players => ({
  gameId: "ironwood-test", matchId: roomId, matchSeq: 1, players, options: { randomSeed: secretSeed },
});
const context = (tick, inputs = []) => ({ tick, inputs, elapsedSeconds: tick / HZ });

class Domain {
  constructor(players) {
    this.game = openGame();
    this.active = players;
    this.current = this.game.init(config(players));
  }

  view(id = a) {
    return this.current.playerViews[id];
  }

  intent(id, type, fields = {}) {
    return { playerId: id, data: { type, revision: this.view(id).self.revision, ...fields } };
  }

  battle(id, seq = 0, fields = {}) {
    const { id: tableId, mode } = this.view(id).table;
    return this.intent(id, "battle", { tableId, mode, input: { dir: "up", fire: true, seq, fireSeq: 0 }, ...fields });
  }

  queue(id, mode = "duel") {
    return this.intent(id, "queue", { mode });
  }

  create(id, stage, mode = "coop") {
    return this.intent(id, "create", { mode, stage });
  }

  enter(id, tableId) {
    return this.intent(id, "join", { tableId });
  }

  async step(...inputs) {
    const state = this.current.state;
    this.current = await this.game.tick(context(state.tick + 1, inputs), state, this.active);
  }

  async elapse(ticks) {
    for (let tick = 0; tick < ticks; tick += 1) await this.step();
  }

  leave(id) {
    this.active = this.active.filter(player => player !== id);
    this.current = this.game.onPlayerLeave(id, this.current.state, this.active);
  }

  join(id) {
    if (!this.active.includes(id)) this.active = [...this.active, id];
    this.current = this.game.onPlayerJoin(id, this.current.state, this.active);
  }
}

test("waiting rooms use FIFO seats, preserve identity at launch, and support parallel same-mode matches", async () => {
  const room = new Domain([a, b, c, d, e]);
  await room.step(room.queue(c));
  const first = room.view(e).waitingRooms[0];
  assert.deepEqual(first, {
    id: "table-1", mode: "duel", participants: [{ alias: "Pilot 03", online: true }], capacity: 2,
  });
  const queued = room.view(c).self;
  assert.equal(queued.waitingTableId, first.id);
  assert.equal(queued.queueTicks, QUEUE_TIMEOUT_TICKS);
  assert.equal(room.view(e).queueCounts.duel, 1);
  const before = room.current.state;
  await room.step(room.queue(a), room.queue(b), room.queue(d));
  const firstTable = room.view(c).table;
  const secondTable = room.view(b).table;
  assert.equal(firstTable.id, first.id);
  assert.notEqual(secondTable.id, firstTable.id);
  assert.equal(room.view(a).table.seat, "p2");
  assert.equal(secondTable.seat, "p1");
  assert.equal(room.view(d).table.seat, "p2");
  assert.deepEqual(firstTable.participants, [
    { alias: "Pilot 03", online: true, seat: "p1" },
    { alias: "Pilot 01", online: true, seat: "p2" },
  ]);
  assert.equal(room.view(e).waitingRooms.length, 0);
  assert.equal(room.view(e).table, undefined);
  assert.equal(room.view(c).table.battlefield.tick, 0);
  assert(!JSON.stringify(room.view(c)).includes(secondTable.id));
  assert(!JSON.stringify(room.current.playerViews).includes(secretSeed));
  assert(!JSON.stringify(room.current.playerViews).includes(roomId));
  assert.equal(room.view(c).table.battlefield.seed, 0);
  assert.deepEqual(room.view(e).roster.map(member => member.playerId), [a, b, c, d, e]);
  assert.deepEqual(before.tables[0].players, [c]);
});

test("co-op creation always opens a fresh room, and joins target exact identities", async () => {
  const room = new Domain([a, b, c, d, e, f]);
  await room.step(room.create(a, 7), room.create(b, 7), room.create(c, STAGE_COUNT));
  const waiting = room.view(f).waitingRooms;
  assert.deepEqual(waiting.map(table => [table.id, table.stage, table.capacity]), [
    ["table-1", 7, 2], ["table-2", 7, 2], ["table-3", STAGE_COUNT, 2],
  ]);
  assert.equal(room.view(a).self.queuedStage, 7);
  assert.equal(room.view(c).self.queuedStage, STAGE_COUNT);
  assert.equal(room.view(f).self.queuedStage, undefined);
  const lastSeat = room.enter(e, waiting[1].id);
  await room.step(room.enter(a, waiting[1].id), room.enter(d, waiting[1].id), lastSeat, lastSeat);
  assert.equal(room.view(a).self.waitingTableId, waiting[0].id);
  assert.equal(room.view(d).table.id, waiting[1].id);
  assert.equal(room.view(d).table.stage, 7);
  assert.equal(room.view(d).table.seat, "p2");
  assert.equal(room.view(d).self.queuedStage, undefined);
  assert.equal(room.view(e).self.status, "idle");
  assert.equal(room.view(e).self.revision, lastSeat.data.revision);
  await room.step(lastSeat, room.enter(f, "table-999"));
  assert.deepEqual(room.view(f).waitingRooms, [waiting[0], waiting[2]]);
  assert.equal(room.view(f).self.status, "idle");
  assert.equal(room.view(f).table, undefined);
  await room.step(room.enter(e, waiting[2].id), room.enter(f, waiting[0].id));
  assert.equal(room.view(e).table.stage, STAGE_COUNT);
  assert.equal(room.view(f).table.id, waiting[0].id);
  assert(!JSON.stringify(room.view(f)).includes(waiting[1].id));
});

test("four-player rooms keep stage and FIFO seating when the creator disconnects", async () => {
  const room = new Domain([a, b, c, d, e, f]);
  await room.step(room.create(a, 7, "coop4"), room.create(b, STAGE_COUNT, "coop4"));
  const id = room.view(a).self.waitingTableId;
  await room.step(room.enter(c, id));
  room.leave(a);
  const waiting = room.view(f).waitingRooms.find(table => table.id === id);
  assert.equal(waiting.stage, 7);
  assert.deepEqual(waiting.participants, [{ alias: "Pilot 03", online: true }]);
  room.join(a);
  await room.step(room.enter(d, id), room.enter(e, id), room.enter(a, id));
  const table = room.view(a).table;
  assert.equal(table.id, id);
  assert.equal(table.stage, 7);
  assert.equal(room.view(c).table.seat, "p1");
  assert.equal(table.seat, "p4");
  assert.deepEqual(table.battlefield.tiles, stageTiles(7));
  assert.equal(table.battlefield.campaign.pack, DEFAULT_PACK);
  assert.equal(table.battlefield.tick, 0);
  assert.equal(table.battlefield.score, 0);
  assert(table.battlefield.players.every(tank => tank.lives === 3 && tank.level === 1));
  assert.equal(room.view(b).self.waitingTableId, "table-2");
  assert.equal(room.view(b).self.queuedStage, STAGE_COUNT);
  assert.equal(room.view(f).table, undefined);
});

test("creation, joining and PvP queue reject malformed and unexpected fields", async () => {
  const room = new Domain([a, b, c]);
  const invalid = [
    ...[undefined, null, "7", 0, -1, 7.5, NaN, Infinity, STAGE_COUNT + 1].map(stage => room.create(a, stage)),
    ...["duel", "teams", "solo"].map(mode => room.create(a, 1, mode)),
    room.intent(a, "create", { mode: "coop4", stage: 7, pack: "local-custom" }),
    room.intent(a, "create", { mode: "coop", stage: 7, seed: 9 }),
    room.intent(a, "create", { mode: "coop", stage: 7, score: 1000 }),
    room.queue(a, "coop"), room.intent(a, "queue", { mode: "coop4", stage: 1 }),
    room.intent(a, "queue", { mode: "duel", stage: 1 }), room.intent(a, "queue", { mode: "teams", stage: 1 }),
    ...[null, 1, "table-0", "table-01", "foreign-1"].map(id => room.enter(a, id)),
    room.intent(a, "join", { tableId: "table-1", stage: 7 }),
    room.intent(a, "join", { tableId: "table-1", mode: "coop" }),
  ];
  assert(invalid.every(({ data }) => !isLobbyInput(data)));
  await room.step(...invalid);
  assert.deepEqual(room.view(b).waitingRooms, []);
  assert.equal(room.view(a).self.status, "idle");
  await room.step(room.queue(a, "teams"));
  assert(!Object.hasOwn(room.view(a).self, "queuedStage"));
  assert(!Object.hasOwn(room.view(c).waitingRooms[0], "stage"));
  await room.step(room.enter(b, room.view(a).self.waitingTableId));
  assert.equal(room.view(b).self.status, "idle");
  assert.equal(room.view(c).waitingRooms[0].participants.length, 1);
});

function arrangeClearedStage(room) {
  const battlefield = room.current.state.tables[0].round.battlefield;
  const deployed = defenseCount(battlefield.mode);
  battlefield.tick = (deployed - battlefield.enemies.length) * reinforcementInterval(battlefield.mode);
  battlefield.classic.spawned = deployed;
  battlefield.coopScores.unassigned += deployed * POINTS_PER_ENEMY - battlefield.score;
  battlefield.score = deployed * POINTS_PER_ENEMY;
  battlefield.remaining = 0;
  battlefield.enemies = [];
}

test("selected co-op keeps the initial stage through intermission, reconnect and a fresh private rematch", async () => {
  const room = new Domain([a, b, c, d]);
  await room.step(room.create(a, 7));
  const first = room.view(a).self.waitingTableId;
  await room.step(room.enter(b, first));
  const stale = room.battle(a, 99);
  arrangeClearedStage(room);
  await room.step();
  assert.equal(room.view(a).table.battlefield.campaign.advanceTicks, STAGE_BREAK_TICKS);
  await room.elapse(STAGE_BREAK_TICKS);
  const advanced = room.view(a).table;
  assert.equal(advanced.stage, 7);
  assert.equal(advanced.battlefield.campaign.stage, 8);
  assert(isRoomBattlefield(JSON.parse(JSON.stringify(advanced.battlefield)), "coop"));

  room.leave(b);
  assert.equal(room.view(a).table.paused, true);
  assert.equal(room.view(c).table, undefined);
  room.join(b);
  assert.equal(room.view(b).table.id, first);
  assert.equal(room.view(b).table.stage, 7);
  assert.equal(room.view(b).table.battlefield.campaign.stage, 8);
  await room.step(stale);
  assert.equal(room.view(a).table.battlefield.players[0].lastSeq, -1);
  await room.step(room.intent(a, "leave-match", { tableId: first }));
  assert.equal(room.view(b).table.result.reason, "left");
  await room.step(room.create(c, 7), room.intent(a, "rematch", { tableId: first }));
  assert.equal(room.view(a).self.queuedStage, 7);
  assert.notEqual(room.view(a).self.waitingTableId, room.view(c).self.waitingTableId);
  await room.step(room.intent(b, "rematch", { tableId: first }));
  const rematch = room.view(b).table;
  assert.notEqual(rematch.id, first);
  assert.equal(rematch.stage, 7);
  assert.equal(rematch.battlefield.campaign.stage, 7);
  assert.equal(rematch.battlefield.score, 0);
  assert.equal(rematch.battlefield.tick, 0);
  assert(rematch.battlefield.players.every(tank => tank.lives === 3 && tank.level === 1));
  const wrongTable = room.battle(a, 100, { tableId: first });
  await room.step(wrongTable, stale, room.intent(a, "leave-match", { tableId: first }));
  assert.equal(room.view(b).table.battlefield.players[0].lastSeq, -1);
  assert.equal(room.view(b).table.result, undefined);
  assert.equal(room.view(d).table, undefined);
});

test("four distinct players start a private table and duplicate or malformed commands cannot fill one", async () => {
  const room = new Domain([a, b, c, d, e, f]);
  const duplicate = room.create(a, "random", "coop4");
  await room.step(duplicate, duplicate);
  const id = room.view(a).self.waitingTableId;
  const join = room.enter(b, id);
  await room.step(join, join, room.enter(c, id));
  assert.equal(room.view(f).queueCounts.coop4, 3);
  assert.equal(room.view(f).waitingRooms[0].capacity, 4);
  const badMode = room.create(d, 1, "solo");
  const spoof = room.intent(e, "join", { tableId: id, playerId: d });
  const untrusted = { playerId: "unknown-actor", data: room.enter(f, id).data };
  const guarded = { ...room.enter(d, id), actionId: "unexpected-action" };
  assert(!isLobbyInput(spoof.data));
  assert(!isLobbyInput(badMode.data));
  await room.step(duplicate, badMode, spoof, untrusted, guarded);
  assert.equal(room.view(f).queueCounts.coop4, 3);
  assert.equal(room.view(f).table, undefined);
  await room.step(room.enter(d, id));
  assert.equal(room.view(d).table.seat, "p4");
  assert.equal(room.view(d).table.participants.length, 4);
  assert.equal(room.view(f).table, undefined);
});

test("rejoining a four-player Stage 35 table resumes its next reinforcement at the same battle tick", async () => {
  const room = new Domain([a, b, c, d]);
  await room.step(room.create(a, 35, "coop4"));
  const id = room.view(a).self.waitingTableId;
  await room.step(room.enter(b, id), room.enter(c, id));
  assert.equal(room.view(a).table, undefined);
  await room.step(room.enter(d, id));
  const view = () => room.view(a).table;
  assert.equal(view().battlefield.campaign.stage, 35);
  assert.equal(view().battlefield.remaining, 117);
  let scheduled = view().battlefield;
  while (scheduled.classic.spawned === 3 && scheduled.tick < 200) scheduled = step(scheduled, {});
  assert.equal(scheduled.classic.spawned, 4);
  assert.equal(scheduled.tick % 20, 0);
  await room.elapse(scheduled.tick - 1);
  const before = view().battlefield;
  assert.equal(before.tick, scheduled.tick - 1);
  assert.equal(before.classic.spawned, 3);
  room.leave(d);
  assert.equal(view().paused, true);
  await room.elapse(24);
  assert.deepEqual(view().battlefield, before);
  room.join(d);
  assert.equal(view().paused, false);
  assert.deepEqual(room.view(d).table.battlefield, before);
  await room.step();
  assert.deepEqual(view().battlefield, scheduled);
  assert.equal(view().battlefield.enemies.at(-1).carrier, true);
  assert(isRoomBattlefield(JSON.parse(JSON.stringify(view().battlefield)), "coop4"));
});

test("queue cancellation, departure and timeout remove abandoned waiting rooms", async () => {
  const room = new Domain([a, b, c]);
  await room.step(room.queue(a, "teams"), room.queue(b, "teams"));
  const old = room.view(a).self.waitingTableId;
  const replay = room.intent(a, "cancel");
  await room.step(replay);
  assert.equal(room.view(a).self.status, "idle");
  assert.equal(room.view(b).self.waitingTableId, old);
  room.leave(b);
  assert.deepEqual(room.view(c).waitingRooms, []);
  assert(!Object.hasOwn(room.current.playerViews, b));
  room.join(b);
  assert.equal(room.view(b).self.alias, "Pilot 02");
  assert.equal(room.view(b).self.status, "idle");
  await room.step(room.queue(a, "teams"), replay);
  assert.notEqual(room.view(a).self.waitingTableId, old);
  await room.elapse(QUEUE_TIMEOUT_TICKS - 1);
  assert.equal(room.view(a).self.queueTicks, 1);
  await room.step();
  assert.equal(room.view(a).self.status, "idle");
  assert.equal(room.view(a).self.queueTicks, undefined);
  assert.equal(room.current.state.tables.length, 0);
});

test("table inputs require the authenticated sender, current table, mode, revision and battle sequences", async () => {
  const room = new Domain([a, b, c, d, e]);
  await room.step(room.queue(a), room.queue(b), room.queue(c), room.queue(d));
  const own = room.view(a).table.id;
  const other = room.view(c).table.id;
  const spoofed = { playerId: e, data: room.battle(a).data };
  const malformed = room.battle(a, 15, { input: { dir: "diagonal", fire: 1, seq: 15, fireSeq: 1 } });
  await room.step(spoofed, malformed, room.battle(a, 10, { tableId: other }),
    room.battle(a, 11, { mode: "coop" }), room.battle(a, 12, { revision: 0 }),
    room.battle(a, 1, { input: { dir: "up", fire: true, seq: 1, fireSeq: 1 } }));
  const [first, second] = room.view(b).table.battlefield.players;
  assert.equal(first.lastSeq, 1);
  assert.equal(first.lastFireSeq, 1);
  assert.equal(second.lastSeq, -1);
  const targetedByWrongPlayer = room.intent(e, "leave-match", { tableId: own });
  await room.step(room.battle(a, 1), room.battle(a, 2), targetedByWrongPlayer);
  assert.equal(room.view(a).table.battlefield.players[0].lastSeq, 1);
  assert.equal(room.view(a).table.result, undefined);
  assert.equal(room.view(c).table.battlefield.players[0].lastSeq, -1);
  assert.equal(room.view(c).table.battlefield.tick, 2);
});

test("reconnect preserves the seat, rejects stale controls and times out only the paused match", async () => {
  const room = new Domain([a, b, c, d]);
  await room.step(room.queue(a), room.queue(b), room.queue(c), room.queue(d));
  const stale = room.battle(a, 12);
  const first = room.view(a).table.id;
  room.leave(b);
  assert.equal(room.view(a).table.reconnectTicks, RECONNECT_GRACE_TICKS);
  assert.equal(room.view(a).table.participants[1].online, false);
  assert.equal(room.view(a).onlineCount, 3);
  assert(!room.view(a).roster.some(member => member.playerId === b));
  await room.step(stale, room.battle(c));
  assert.equal(room.view(a).table.battlefield.tick, 0);
  assert.equal(room.view(c).table.battlefield.tick, 1);
  room.join(b);
  assert.equal(room.view(b).table.id, first);
  assert.equal(room.view(b).table.seat, "p2");
  assert.equal(room.view(b).table.paused, false);
  await room.step(stale, room.battle(b));
  assert.equal(room.view(a).table.battlefield.players[0].lastSeq, -1);
  assert.equal(room.view(a).table.battlefield.players[1].lastSeq, 0);
  room.leave(b);
  await room.elapse(RECONNECT_GRACE_TICKS - 1);
  assert.equal(room.view(a).table.reconnectTicks, 1);
  await room.step();
  assert.equal(room.view(a).table.result.reason, "timeout");
  assert.equal(room.view(c).table.result, undefined);
  room.join(b);
  assert.equal(room.view(b).table.result.reason, "timeout");
});

test("results stay private, return releases them and rematch gets a fresh ID", async () => {
  const room = new Domain([a, b, c]);
  await room.step(room.queue(a), room.queue(b));
  const first = room.view(a).table.id;
  room.current.state.tables[0].round.battlefield.enemyBaseAlive = false;
  await room.step();
  assert.deepEqual(room.view(b).table.result, { reason: "completed", outcome: "won", winner: "amber", score: 0 });
  assert.equal(room.view(c).table, undefined);
  assert.deepEqual(room.game.isGameOver(room.current.state), { over: false });
  const pending = room.intent(a, "rematch", { tableId: first });
  await room.step(pending);
  assert(!JSON.stringify(room.view(b).table).includes(room.view(a).self.waitingTableId));
  await room.step(room.intent(b, "return", { tableId: first }));
  assert.equal(room.view(b).self.status, "idle");
  await room.step(room.queue(b), pending);
  const second = room.view(a).table.id;
  assert.notEqual(first, second);
  assert.equal(room.current.state.tables.length, 1);
  await room.step(room.battle(a, 40, { tableId: first }), room.intent(a, "leave-match", { tableId: first }));
  assert.equal(room.view(a).table.battlefield.players[0].lastSeq, -1);
  assert.equal(room.view(a).table.result, undefined);
  await room.step(room.intent(b, "leave-match", { tableId: second }));
  assert.equal(room.view(a).table.result.reason, "left");
  assert.equal(room.view(c).table, undefined);
  await room.step(room.intent(a, "return", { tableId: second }), room.intent(b, "return", { tableId: second }));
  assert.deepEqual(room.current.state.tables, []);
});

async function sdkRequest(origin, path, data, status = 200) {
  const response = await fetch(origin + path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
  });
  assert.equal(response.status, status, path);
  return response.json();
}

test("the pinned Server SDK validates projected HTTP membership, including empty rosters", async () => {
  const server = createGameServer(openGame(), { port: 0, host: "127.0.0.1" }, { gameId: "ironwood-test" });
  await once(server, "listening");
  try {
    const origin = "http://127.0.0.1:" + server.address().port;
    const post = sdkRequest.bind(null, origin);
    const manifest = await (await fetch(origin + "/manifest")).json();
    assert.equal(manifest.maxPlayers, OPEN_CAPACITY);
    assert.equal(manifest.minPlayers, 1);
    assert.equal(manifest.activeRosterVersion, 1);
    assert.equal(manifest.playerViewMode, "private");
    assert.equal(manifest.persistentTable, false);
    const init = await post("/init", config([a]));
    assert.deepEqual(Object.keys(init.playerViews), [a]);
    assert.equal(init.joinable, true);
    await post("/init", config([]), 400);
    await post("/init", config(Array.from({ length: OPEN_CAPACITY + 1 }, (_, index) => `actor-${index}`)), 400);
    await post("/onPlayerJoin", { playerId: b, state: init.state }, 400);
    const joined = await post("/onPlayerJoin", { playerId: b, state: init.state, players: [a, b] });
    assert.deepEqual(Object.keys(joined.playerViews), [a, b]);
    const tick = { ctx: context(1), state: joined.state };
    await post("/tick", tick, 400);
    await post("/tick", { ...tick, ctx: context(1, [{ playerId: b, data: {} }]), players: [a] }, 400);
    const inputs = [a, b].map(playerId => ({ playerId, data: { type: "queue", mode: "duel", revision: 0 } }));
    const stepped = await post("/tick", { ...tick, ctx: context(1, inputs), players: [a, b] });
    assert.equal(stepped.playerViews[a].table.id, "table-1");
    assert.equal(stepped.playerViews[b].table.seat, "p2");
    await post("/onPlayerLeave", { playerId: b, state: stepped.state }, 400);
    const left = await post("/onPlayerLeave", { playerId: b, state: stepped.state, players: [a] });
    assert.deepEqual(Object.keys(left.playerViews), [a]);
    const empty = await post("/onPlayerLeave", { playerId: a, state: left.state, players: [] });
    assert.deepEqual(empty.playerViews, {});
    const idle = await post("/tick", { ctx: context(2), state: empty.state, players: [] });
    assert.deepEqual(idle.playerViews, {});
    assert.deepEqual(await post("/isGameOver", { state: idle.state }), { over: false });
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
