import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { startLocalRoom } from "../server/local.mjs";
import { LocalRoomGateway } from "../server/gateway.mjs";

async function join(page) {
  await page.evaluate(async () => {
    const { joinRoom } = await import("/src/room.ts");
    window.roomEvidence = { statuses: [], latest: undefined };
    const evidence = window.roomEvidence;
    evidence.client = joinRoom(
      (state, seat) => { evidence.latest = { state, seat }; },
      status => { evidence.statuses.push(status); },
    );
  });
}

function status(page) {
  return page.evaluate(() => window.roomEvidence.statuses.at(-1));
}

function state(page) {
  return page.evaluate(() => window.roomEvidence.latest);
}

async function addPlayer(browser, origin) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const matches = [];
  page.on("response", async response => {
    if (new URL(response.url()).pathname !== "/api/match" || !response.ok()) return;
    const result = await response.json();
    matches.push(result.data);
  });
  await page.goto(origin);
  await join(page);
  return { page, matches };
}

async function checkMovement(first, second) {
  const { state: initial, seat } = await state(first);
  const start = initial.players.find(tank => tank.id === seat);
  await first.evaluate(() => {
    const evidence = window.roomEvidence;
    const { seat, state } = evidence.latest;
    const tank = state.players.find(player => player.id === seat);
    const dir = tank.x < 208 ? "right" : "left";
    evidence.client.send({ dir, fire: false, seq: tank.lastSeq + 1, fireSeq: tank.lastFireSeq });
  });
  for (const page of [first, second]) {
    await expect.poll(async () => {
      const { state: current } = await state(page);
      return current.players.find(tank => tank.id === seat).x;
    }).not.toBe(start.x);
  }
  const firstState = (await state(first)).state.players.find(tank => tank.id === seat);
  const secondState = (await state(second)).state.players.find(tank => tank.id === seat);
  assert.equal(firstState.x, secondState.x);
  assert.equal(firstState.lastSeq, start.lastSeq + 1);
}

async function checkReconnect(local, first, second) {
  const allocation = first.matches.at(-1);
  local.disconnectPlayer(allocation.playerId);
  await expect.poll(async () => first.page.evaluate(() =>
    window.roomEvidence.statuses.includes("reconnecting"))).toBe(true);
  await expect.poll(() => status(first.page)).toBe("connected");
  await expect.poll(() => first.matches.at(-1)?.roomId).toBe(allocation.roomId);
  assert.equal(first.matches.at(-1).playerId, allocation.playerId);
  await checkMovement(first.page, second.page);
}

async function checkInvalidInput(first, second) {
  const from = await state(first);
  const start = from.state.players.find(tank => tank.id === from.seat);
  await first.evaluate(() => {
    window.roomEvidence.client.send({ dir: "northwest", fire: true, seq: 999, fireSeq: 999 });
  });
  await expect.poll(() => status(first)).toContain("INVALID_INPUT");
  const next = (await state(second)).state.players.find(tank => tank.id === from.seat);
  assert.equal(next.x, start.x);
  assert.equal(next.lastSeq, start.lastSeq);
}

async function verify(browser, local) {
  const first = await addPlayer(browser, local.origin);
  await expect.poll(() => status(first.page)).toBe("matching");
  const second = await addPlayer(browser, local.origin);
  for (const { page, matches } of [first, second]) {
    await expect.poll(() => status(page)).toBe("connected");
    await expect.poll(() => matches.at(-1)?.ready).toBe(true);
  }
  const allocations = [first, second].map(test => test.matches.at(-1));
  assert.equal(allocations[0].roomId, allocations[1].roomId);
  assert.notEqual(allocations[0].playerId, allocations[1].playerId);
  assert.deepEqual((await Promise.all([state(first.page), state(second.page)])).map(value => value.seat), ["p1", "p2"]);
  await checkMovement(first.page, second.page);
  await checkReconnect(local, first, second);
  await checkInvalidInput(first.page, second.page);
}

function checkRematch() {
  const gateway = new LocalRoomGateway({ gameId: "rematch-fixture", capacity: 2 });
  const respond = previous => {
    const headers = {};
    gateway.createSession({
      setHeader(name, value) { headers[name] = value; },
      writeHead(status) { assert.equal(status, 200); },
      end() {},
    }, previous);
    return headers["Set-Cookie"];
  };
  const firstCookie = respond(undefined);
  const secondCookie = respond(undefined);
  const oldMatch = gateway.matchId;
  const oldRoom = gateway.roomId;
  gateway.gameResult = { over: true };
  gateway.tick = 152;
  gateway.admitted = new Set(gateway.eligible);

  assert.equal(respond("local-player-1"), undefined);
  assert.notEqual(gateway.matchId, oldMatch);
  assert.notEqual(gateway.roomId, oldRoom);
  assert.deepEqual([...gateway.eligible], ["local-player-1"]);
  assert.equal(gateway.admitted.size, 0);
  assert.equal(gateway.tick, 0);
  const nextMatch = gateway.matchId;
  assert.equal(respond("local-player-2"), undefined);
  assert.equal(gateway.matchId, nextMatch);
  assert.equal(gateway.eligible.size, 2);
  assert.equal(gateway.identify({ headers: { cookie: firstCookie } }), "local-player-1");
  assert.equal(gateway.identify({ headers: { cookie: secondCookie } }), "local-player-2");
}

checkRematch();
const local = await startLocalRoom();
let browser;
try {
  browser = await chromium.launch({ headless: true });
  await verify(browser, local);
  console.log("Two isolated room seats shared authoritative movement, recovered the same room, and rejected malformed input. The terminal rematch fixture retained both sessions.");
} finally {
  await browser?.close();
  await local.close();
}
