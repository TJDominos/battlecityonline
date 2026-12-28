import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { chromium, expect } from "@playwright/test";
import { startLocalRoom } from "../server/local.mjs";

const timeout = 15_000;
const viewport = { width: 1366, height: 768 };

async function openPlayer(browser, origin) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const client = { page, context, errors: [], allocation: undefined, latest: undefined };
  page.on("pageerror", error => client.errors.push(error.message));
  page.on("response", async response => {
    const url = new URL(response.url());
    if (url.origin !== origin || url.pathname !== "/api/match" || !response.ok()) return;
    client.allocation = (await response.json()).data;
  });
  page.on("websocket", socket => {
    const url = new URL(socket.url());
    if (url.host !== new URL(origin).host || !url.pathname.startsWith("/ws/room/")) return;
    socket.on("framereceived", ({ payload }) => {
      const frame = JSON.parse(payload.toString());
      if (frame.type === "snapshot") client.latest = frame;
    });
  });
  await page.goto(origin);
  await expect(page.locator("#arena canvas")).toBeVisible();
  return client;
}

function status(client, value) {
  return expect(client.page.locator("#room-status")).toHaveAttribute("data-connection", value, { timeout });
}

async function enterRoom(first, second) {
  await first.page.locator("#room").click();
  await status(first, "matching");
  await second.page.locator("#room").click();
  await Promise.all([status(first, "connected"), status(second, "connected")]);
  assert.equal(first.allocation.roomId, second.allocation.roomId);
  assert.notEqual(first.allocation.playerId, second.allocation.playerId);
  assert.equal(first.latest.matchId, second.latest.matchId);
  await expect(first.page.locator("main")).toHaveAttribute("data-seat", "p1");
  await expect(second.page.locator("main")).toHaveAttribute("data-seat", "p2");
  return first.latest.matchId;
}

function tank(client, seat) {
  return client.latest?.state.battlefield.players.find(player => player.id === seat);
}

async function hold(page, key, verify) {
  await page.keyboard.down(key);
  try {
    await verify();
  } finally {
    await page.keyboard.up(key);
  }
}

async function checkAction(player, observer, seat, moveKey, fireKey) {
  const { y, lastFireSeq } = tank(player, seat);
  await player.page.bringToFront();
  await hold(player.page, moveKey, async () => {
    await expect.poll(() => tank(observer, seat)?.y).toBeLessThan(y);
  });
  await expect.poll(() => tank(player, seat)?.dir).toBe("up");
  await hold(player.page, fireKey, async () => {
    await expect.poll(() => tank(observer, seat)?.lastFireSeq).toBeGreaterThan(lastFireSeq);
  });
  await expect.poll(() => tank(player, seat)?.lastFireSeq).toBeGreaterThan(lastFireSeq);
}

async function checkReconnect(local, first, second, matchId) {
  const { playerId, roomId } = first.allocation;
  const firstStatus = first.page.locator("#room-status");
  const reconnecting = expect(firstStatus).toHaveAttribute("data-connection", "reconnecting");
  local.disconnectPlayer(playerId);
  await reconnecting;
  await status(first, "connected");
  await status(second, "connected");
  assert.equal(first.allocation.roomId, roomId);
  assert.equal(first.allocation.playerId, playerId);
  assert.equal(first.latest.matchId, matchId);
  await expect(first.page.locator("main")).toHaveAttribute("data-seat", "p1");
}

async function checkTerminal(first, second, started) {
  const terminal = /^(won|lost)$/;
  for (const client of [first, second]) {
    await expect(client.page.locator("main")).toHaveAttribute("data-phase", terminal, { timeout: 125_000 });
  }
  const left = first.latest.state.battlefield;
  const right = second.latest.state.battlefield;
  assert.deepEqual(left, right);
  assert.ok(first.latest.gameResult?.over);
  assert.ok(second.latest.gameResult?.over);
  const score = String(left.score).padStart(4, "0");
  for (const client of [first, second]) {
    const title = left.phase === "won" ? "Depot defended" : "Mission lost";
    await expect(client.page.locator("#mission-title")).toHaveText(title);
    await expect(client.page.locator("#score")).toHaveText(score);
  }
  console.log("First room result", {
    phase: left.phase, score: left.score, tick: left.tick, elapsedSeconds: Math.round((performance.now() - started) / 1000),
  });
}

async function checkRematch(first, second, originalMatch) {
  await Promise.all([first.page.locator("#menu").click(), second.page.locator("#menu").click()]);
  const rematch = await enterRoom(first, second);
  assert.notEqual(rematch, originalMatch);
  await expect(first.page.locator("main")).toHaveAttribute("data-phase", "playing");
  await expect(second.page.locator("main")).toHaveAttribute("data-phase", "playing");
  assert.deepEqual([...first.errors, ...second.errors], []);
}

async function run(browser, local) {
  const first = await openPlayer(browser, local.origin);
  const second = await openPlayer(browser, local.origin);
  const started = performance.now();
  try {
    const originalMatch = await enterRoom(first, second);
    await checkAction(first, second, "p1", "KeyW", "Space");
    await checkAction(second, first, "p2", "ArrowUp", "Enter");
    await Promise.all([
      first.page.screenshot({ path: ".local/ironwood-room-amber.png" }),
      second.page.screenshot({ path: ".local/ironwood-room-cyan.png" }),
    ]);
    console.log("Two room screenshots saved.");
    await checkReconnect(local, first, second, originalMatch);
    await checkTerminal(first, second, started);
    await checkRematch(first, second, originalMatch);
  } finally {
    await Promise.all([first.context.close(), second.context.close()]);
  }
}

await mkdir(".local", { recursive: true });
const local = await startLocalRoom();
let browser;
try {
  browser = await chromium.launch();
  await run(browser, local);
  console.log("Room keyboard movement and fire, same-seat reconnect, shared result and new match passed.");
} finally {
  await browser?.close();
  await local.close();
}
