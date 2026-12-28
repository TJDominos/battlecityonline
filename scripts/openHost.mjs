import assert from "node:assert/strict";
import { once } from "node:events";
import { chromium, expect } from "@playwright/test";
import WebSocket from "ws";
import { startOpenRoom } from "../server/local.mjs";

const sessionPath = "/__local/session";
const wrongOrigin = "http://127.0.0.1:1";

function request(origin, path, { cookie, body, method = "GET", source = origin } = {}) {
  const headers = { Origin: source };
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return fetch(origin + path, { method, headers, body: JSON.stringify(body) });
}

async function session(origin) {
  const response = await request(origin, sessionPath, { method: "POST" });
  assert.equal(response.status, 200);
  const cookie = response.headers.get("Set-Cookie");
  assert.match(cookie, /; HttpOnly; SameSite=Strict$/);
  return cookie.split(";")[0];
}

function allocate(origin, cookie, body = {}) {
  return request(origin, "/api/match", { method: "POST", body, cookie });
}

async function allocation(origin, cookie) {
  const response = await allocate(origin, cookie);
  assert.equal(response.status, 200);
  const { data } = await response.json();
  assert.equal(data.ready, true);
  return data;
}

function roomState(origin, roomId, options) {
  return request(origin, `/api/room/${roomId}/state`, options);
}

async function snapshot(origin, match, cookie) {
  const response = await roomState(origin, match.roomId, { cookie });
  assert.equal(response.status, 200);
  return (await response.json()).data;
}

class Peer {
  constructor(origin, cookie, match) {
    this.cookie = cookie;
    this.match = match;
    this.socket = new WebSocket(origin.replace(/^http/, "ws") + match.serverEndpoint, {
      origin, headers: { Cookie: cookie },
    });
    this.first = once(this.socket, "message");
    this.socket.on("message", value => {
      const frame = JSON.parse(value);
      if (frame.type === "snapshot") this.frame = frame;
      if (frame.type === "error") this.error = frame.code;
    });
  }

  async ready() {
    await this.first;
    assert.equal(this.frame.state.self.playerId, this.match.playerId);
  }

  send(type, fields, binding = this.frame) {
    this.socket.send(JSON.stringify({
      type: "input", matchId: binding.matchId, expectedTick: binding.tick, ack: false,
      data: { type, revision: this.frame.state.self.revision, ...fields },
    }));
  }

  async close() {
    if (this.socket.readyState === WebSocket.CLOSED) return;
    const closed = once(this.socket, "close");
    this.socket.close();
    await closed;
  }
}

async function forbiddenSocket(origin, match, cookie, source = origin) {
  const socket = new WebSocket(origin.replace(/^http/, "ws") + match.serverEndpoint, {
    origin: source, headers: cookie ? { Cookie: cookie } : {},
  });
  await assert.rejects(once(socket, "open"), /Unexpected server response: 403/);
}

async function checkGuards(origin, { cookie, match }) {
  const outsider = await session(origin);
  assert.equal((await request(origin, sessionPath, { method: "POST", source: wrongOrigin })).status, 403);
  assert.equal((await fetch(origin + sessionPath, { method: "POST" })).status, 403);
  assert.equal((await allocate(origin, cookie, { playerId: "browser-choice" })).status, 400);
  assert.equal((await roomState(origin, match.roomId)).status, 401);
  assert.equal((await roomState(origin, match.roomId, { cookie: outsider })).status, 404);
  assert.equal((await roomState(origin, match.roomId, { cookie, source: wrongOrigin })).status, 403);
  await Promise.all([
    forbiddenSocket(origin, match, cookie, wrongOrigin), forbiddenSocket(origin, match),
    forbiddenSocket(origin, match, outsider),
  ]);
  const stable = await request(origin, sessionPath, { method: "POST", cookie });
  assert.equal(stable.status, 200);
  assert.equal(stable.headers.get("Set-Cookie"), null);
}

async function openPeers(origin) {
  const cookies = await Promise.all(Array.from({ length: 5 }, () => session(origin)));
  const matches = await Promise.all(cookies.map(cookie => allocation(origin, cookie)));
  assert.equal(new Set(matches.map(match => match.roomId)).size, 1);
  assert.equal(new Set(matches.map(match => match.playerId)).size, 5);
  assert.equal((await roomState(origin, matches[0].roomId, { cookie: cookies[0] })).status, 404);
  const first = new Peer(origin, cookies[0], matches[0]);
  await first.ready();
  assert.equal(first.frame.state.onlineCount, 1);
  await expect.poll(() => first.frame.tick).toBeGreaterThan(0);
  const others = cookies.slice(1).map((cookie, index) => new Peer(origin, cookie, matches[index + 1]));
  await Promise.all(others.map(peer => peer.ready()));
  await expect.poll(() => first.frame.state.onlineCount).toBe(5);
  const { players, state } = first.frame;
  assert.equal(players.length, 5);
  assert.equal(new Set(players.map(player => player.playerId)).size, 5);
  assert.deepEqual(players.map(player => player.displayName), state.roster.map(player => player.alias));
  assert(players.every(player => Number.isSafeInteger(player.joinedAt)));
  return [first, ...others];
}

async function startDuel(first, second) {
  first.send("queue", { mode: "duel" });
  await expect.poll(() => first.frame.state.self.status).toBe("queued");
  const waiting = first.frame.state.self.waitingTableId;
  second.send("queue", { mode: "duel" });
  for (const peer of [first, second]) await expect.poll(() => peer.frame.state.table?.id).toBe(waiting);
  return waiting;
}

function battleFields(peer, seq) {
  const { id: tableId, mode } = peer.frame.state.table;
  return { tableId, mode, input: { dir: "left", fire: true, seq, fireSeq: 1 } };
}

async function checkPrivateTables(origin, [a, b, c, d, observer]) {
  const first = await startDuel(a, b);
  const second = await startDuel(c, d);
  assert.notEqual(first, second);
  const peers = [a, b, c, d, observer];
  const all = await Promise.all(peers.map(peer => snapshot(origin, peer.match, peer.cookie)));
  assert.deepEqual(all.map(frame => frame.state.table?.id), [first, first, second, second, undefined]);
  assert.deepEqual(all.map(frame => frame.state.self.playerId), peers.map(peer => peer.match.playerId));
  assert(!JSON.stringify(a.frame.state).includes(second));
  assert(!JSON.stringify(c.frame.state).includes(first));
  assert(!all.some(frame => "members" in frame.state || "tables" in frame.state || "playerViews" in frame));
  assert.equal(a.frame.state.table.battlefield.seed, 0);
  const seat = a.frame.state.table.seat;
  const before = c.frame.state.table.battlefield.players.find(tank => tank.id === seat).lastSeq;
  a.send("battle", battleFields(a, 19));
  await expect.poll(() => b.frame.state.table.battlefield.players.find(tank => tank.id === seat).lastSeq).toBe(19);
  assert.equal(c.frame.state.table.battlefield.players.find(tank => tank.id === seat).lastSeq, before);
  a.send("battle", { ...battleFields(a, 20), input: { dir: "invalid" } });
  await expect.poll(() => a.error).toBe("INVALID_INPUT");
  a.send("battle", battleFields(a, 21), { ...a.frame, matchId: "wrong-match" });
  await expect.poll(() => a.error).toBe("ROOM_CONFLICT");
}

async function checkPresence(local, [a, b, c, , observer]) {
  const duplicate = new Peer(local.origin, a.cookie, a.match);
  await duplicate.ready();
  const table = a.frame.state.table.id;
  const joinedAt = a.frame.players.find(player => player.playerId === a.match.playerId).joinedAt;
  assert.equal(duplicate.frame.state.onlineCount, 5);
  await a.close();
  await expect.poll(() => duplicate.frame.tick).toBeGreaterThan(a.frame.tick + 1);
  assert.equal(duplicate.frame.state.onlineCount, 5);
  assert.equal(duplicate.frame.players.find(player => player.playerId === a.match.playerId).joinedAt, joinedAt);
  assert.equal(duplicate.frame.state.table.paused, false);
  const closed = once(b.socket, "close");
  local.disconnectPlayer(b.match.playerId);
  await closed;
  await expect.poll(() => duplicate.frame.state.table.paused).toBe(true);
  assert.equal(c.frame.state.table.paused, false);
  assert.equal((await roomState(local.origin, b.match.roomId, { cookie: b.cookie })).status, 404);
  const match = await allocation(local.origin, b.cookie);
  assert.deepEqual(match, b.match);
  const resumed = new Peer(local.origin, b.cookie, match);
  await resumed.ready();
  assert.equal(resumed.frame.state.table.id, table);
  assert.equal(resumed.frame.state.table.paused, false);
  observer.send("create", { mode: "coop4", stage: 7 });
  await expect.poll(() => duplicate.frame.state.queueCounts.coop4).toBe(1);
  await observer.close();
  await expect.poll(() => duplicate.frame.state.queueCounts.coop4).toBe(0);
  duplicate.send("battle", battleFields(duplicate, 999));
  duplicate.send("leave-match", { tableId: table });
  await expect.poll(() => resumed.frame.state.table?.result?.reason).toBe("left");
  assert.equal(c.frame.state.table.result, undefined);
  return [duplicate, resumed];
}

async function checkIdleCleanup(origin, peers) {
  const { cookie, match } = peers[0];
  const extras = await Promise.all(Array.from({ length: 12 }, () => session(origin)));
  const responses = await Promise.all(extras.map(token => allocate(origin, token)));
  assert.equal(responses.filter(response => response.status === 200).length, 11);
  const refused = responses.filter(response => response.status === 409);
  assert.equal(refused.length, 1);
  const limit = await refused[0].json();
  assert.equal(limit.code, "LOCAL_CAPACITY");
  assert.match(limit.error, /16 seats are reserved.*20 seconds after everyone leaves/);
  await Promise.all(peers.map(peer => peer.close()));
  const withinGrace = new Peer(origin, cookie, await allocation(origin, cookie));
  await withinGrace.ready();
  assert.equal(withinGrace.match.roomId, match.roomId);
  assert.equal(withinGrace.frame.state.onlineCount, 1);
  await withinGrace.close();
  await expect.poll(async () => (await allocation(origin, cookie)).roomId, {
    timeout: 25_000, intervals: [250, 500, 1000],
  }).not.toBe(match.roomId);
  await forbiddenSocket(origin, match, cookie);
  const next = await allocation(origin, cookie);
  assert.equal(next.playerId, match.playerId);
  assert.equal((await roomState(origin, match.roomId, { cookie })).status, 404);
}

async function connectBrowser(page, origin) {
  await page.goto(origin);
  await expect(page.locator('meta[name="ironwood-open-room"]')).toHaveAttribute("content", "enabled");
  await expect(page.locator('meta[name="ironwood-local-room"]')).toHaveAttribute("content", "enabled");
  return page.evaluate(async () => {
    const { RoomClient } = await import("/.local/sdk/browser/dist/index.js");
    const session = await fetch("/__local/session", { method: "POST" });
    if (!session.ok) throw new Error("Open Room session failed.");
    const room = new RoomClient({ baseUrl: "/" });
    try {
      const snapshot = await room.connect();
      const players = room.getPlayers();
      const roundTripMs = await room.measureRoundTripTime();
      window.openHostTestRoom = room;
      return { players, roundTripMs, self: snapshot.state.self };
    } catch (error) {
      room.disconnect();
      throw error;
    }
  });
}

function browserCommand(page, command) {
  return page.evaluate(command => {
    const room = window.openHostTestRoom;
    room.sendLatestSocketInput({ ...command, revision: room.snapshot.state.self.revision });
  }, command);
}

function browserState(page) {
  return page.evaluate(() => window.openHostTestRoom.snapshot.state);
}

async function checkBrowser(origin) {
  const browser = await chromium.launch({ headless: true });
  try {
    const captain = await browser.newPage();
    const result = await connectBrowser(captain, origin);
    assert.equal(result.players.length, 1);
    assert.deepEqual(result.players.map(player => player.playerId), [result.self.playerId]);
    assert.equal(result.players[0].displayName, result.self.alias);
    assert(result.roundTripMs >= 0);
    await browserCommand(captain, { type: "create", mode: "coop", stage: 11 });
    await expect.poll(async () => (await browserState(captain)).self.queuedMode).toBe("coop");
    const { waitingTableId, queuedStage } = (await browserState(captain)).self;
    assert.equal(queuedStage, 11);
    const wingman = await browser.newPage();
    const joined = await connectBrowser(wingman, origin);
    assert.notEqual(result.self.playerId, joined.self.playerId);
    const waiting = (await browserState(wingman)).waitingRooms.find(table => table.id === waitingTableId);
    assert.equal(waiting.stage, 11);
    assert.equal((await browserState(wingman)).table, undefined);
    await browserCommand(wingman, { type: "join", tableId: waitingTableId });
    await expect.poll(async () => (await browserState(wingman)).table?.id).toBe(waitingTableId);
    const { table } = await browserState(wingman);
    assert.equal(table.stage, 11);
    assert.equal(table.battlefield.campaign.stage, 11);
    assert.equal(table.seat, "p2");
    await Promise.all([captain, wingman].map(page => page.evaluate(() => window.openHostTestRoom.disconnect())));
  } finally {
    await browser.close();
  }
}

const local = await startOpenRoom();
try {
  const peers = await openPeers(local.origin);
  await checkGuards(local.origin, peers[0]);
  await checkPrivateTables(local.origin, peers);
  const [a, b] = await checkPresence(local, peers);
  await checkIdleCleanup(local.origin, [a, b, ...peers.slice(2, 4)]);
  await checkBrowser(local.origin);
  console.log("Open Room passed origin guards, parallel admissions, private views, actions, reconnect, idle reset, and explicit co-op over browser SDK protocol 1.");
} finally {
  await local.close();
}
