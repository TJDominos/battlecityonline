import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { LocalRoomGateway } from "../server/gateway.mjs";
import { startLocalRoom } from "../server/local.mjs";

const capacities = { coop: 2, coop4: 4, duel: 2, teams: 4 };

function prefix(mode) {
  return mode === "coop" ? "" : `/rooms/${mode}`;
}

function request(local, mode, path, options = {}) {
  const { cookie, body, origin = local.origin } = options;
  return fetch(local.origin + prefix(mode) + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { Origin: origin, ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function newSession(local, mode) {
  const response = await request(local, mode, "/__local/session", { body: {} });
  assert.equal(response.status, 200);
  const session = response.headers.get("set-cookie");
  const path = prefix(mode) + "/";
  assert.ok(session.includes(`; Path=${path}; HttpOnly; SameSite=Strict`));
  return session.split(";")[0];
}

async function match(local, mode, cookie, status, body = {}) {
  const response = await request(local, mode, "/api/match", { cookie, body });
  assert.equal(response.status, status);
  return (await response.json()).data;
}

async function capacity(local, mode) {
  const cookies = await Promise.all(Array.from({ length: capacities[mode] }, () => newSession(local, mode)));
  const extra = await request(local, mode, "/__local/session", { body: {} });
  assert.equal(extra.status, 409);

  const matches = [];
  for (const [index, cookie] of cookies.entries()) {
    const admitted = await match(local, mode, cookie, index + 1 === cookies.length ? 200 : 202);
    matches.push(admitted);
  }
  const { roomId, scope } = matches.at(-1);
  assert.ok(matches.every(result => result.roomId === roomId));
  assert.equal(new Set(matches.map(result => result.playerId)).size, cookies.length);
  const response = await request(local, mode, `/api/room/${roomId}/state`, { cookie: cookies[0] });
  assert.equal(response.status, 200);
  const { data: frame } = await response.json();
  assert.equal(frame.state.battlefield.mode, mode);
  assert.deepEqual(Object.values(frame.state.seats), matches.map(result => result.playerId));
  return {
    roomId, scope, cookies, matchId: frame.matchId,
    firstPlayer: matches[0].playerId,
    socketPath: matches[0].serverEndpoint,
  };
}

async function isolation(local, modes) {
  assert.equal(new Set(modes.map(([, room]) => room.roomId)).size, modes.length);
  assert.equal(new Set(modes.map(([, room]) => room.matchId)).size, modes.length);
  assert.equal(new Set(modes.map(([, room]) => room.scope.versionId)).size, modes.length);

  const [duel, teams] = modes.filter(([mode]) => mode === "duel" || mode === "teams")
    .map(([, room]) => room);
  await match(local, "teams", duel.cookies[0], 401);
  await match(local, "duel", duel.cookies[0], 400, { options: { mode: "teams" } });
  const other = await request(local, "duel", `/api/room/${teams.roomId}/state`, { cookie: duel.cookies[0] });
  assert.equal(other.status, 404);
  const crossOrigin = await request(local, "teams", "/__local/session", { body: {}, origin: "http://example.test" });
  assert.equal(crossOrigin.status, 403);
}

async function connectWithBrowserSdk(browser, local, mode, room) {
  const context = await browser.newContext();
  try {
    const [name, value] = room.cookies[0].split("=");
    const domain = new URL(local.origin).hostname;
    await context.addCookies([{ name, value, domain, path: prefix(mode) + "/", httpOnly: true }]);
    const page = await context.newPage();
    const socket = page.waitForEvent("websocket", socket =>
      new URL(socket.url()).pathname === room.socketPath);
    await page.goto(local.origin);
    const evidence = await page.evaluate(async baseUrl => {
      const { RoomClient } = await import("/.local/sdk/browser/dist/index.js");
      const room = new RoomClient({ baseUrl });
      try {
        const snapshot = await room.connect();
        return {
          mode: snapshot.state.battlefield.mode,
          matchId: snapshot.matchId,
          playerId: room.allocation.playerId,
          roomId: room.allocation.roomId,
        };
      } finally {
        room.disconnect();
      }
    }, prefix(mode) + "/");
    await socket;
    assert.deepEqual(evidence, {
      mode, matchId: room.matchId, playerId: room.firstPlayer, roomId: room.roomId,
    });
  } finally {
    await context.close();
  }
}

function releaseExpiredReservation() {
  const gateway = new LocalRoomGateway({ gameId: "expiry", mode: "duel", capacity: 2 });
  gateway.eligible = new Set(["first", "other"]);
  gateway.admitted = new Set(["first"]);
  const now = Date.now();
  gateway.reservations.set("first", now - 1);
  gateway.reservations.set("other", now + 5_000);
  gateway.expire(now);
  assert.deepEqual([...gateway.eligible], ["other"]);
  assert.equal(gateway.admitted.size, 0);

  const previousRoom = gateway.roomId;
  gateway.activated = true;
  gateway.lastActivity = now - 120_001;
  gateway.expire(now);
  assert.notEqual(gateway.roomId, previousRoom);
  assert.equal(gateway.eligible.size, 0);
}

releaseExpiredReservation();
const local = await startLocalRoom();
let browser;
try {
  const modes = await Promise.all(Object.keys(capacities).map(async mode => [mode, await capacity(local, mode)]));
  await isolation(local, modes);
  browser = await chromium.launch();
  for (const [mode, room] of modes) await connectWithBrowserSdk(browser, local, mode, room);
  console.log("Four SDK-backed mode scopes admitted their own rosters, rejected mismatched sessions and reclaimed stale reservations.");
} finally {
  await browser?.close();
  await local.close();
}
