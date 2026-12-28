import assert from "node:assert/strict";
import { expect } from "@playwright/test";

const timeout = 12_000;
const desktop = { width: 1366, height: 768 };
const laptop = { width: 1280, height: 720 };
const mobile = { width: 390, height: 844 };

export async function openPlayer(browser, origin, mode, index, viewport = [desktop, laptop, mobile, desktop][index]) {
  const touch = viewport === mobile || viewport.width === 844;
  const context = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch });
  const page = await context.newPage();
  const client = { mode, page, context, viewport, errors: [], allocation: undefined, latest: undefined };
  page.on("pageerror", error => client.errors.push(error.message));
  observeRoom(client, origin);
  await page.goto(origin);
  await expect(page.locator("#lobby")).toBeVisible();
  await expect(page.locator("#game-station")).toBeHidden();
  return client;
}

function observeRoom(client, origin) {
  const path = `/rooms/${client.mode}`;
  client.page.on("response", async response => {
    const url = new URL(response.url());
    const matchPath = url.pathname === path + "/api/match"
      || (client.mode === "coop" && url.pathname === "/api/match");
    if (url.origin !== origin || !matchPath || !response.ok()) return;
    client.allocation = (await response.json()).data;
  });
  client.page.on("websocket", socket => {
    const url = new URL(socket.url());
    const roomPath = url.pathname.startsWith(path + "/ws/room/")
      || (client.mode === "coop" && url.pathname.startsWith("/ws/room/"));
    if (url.host !== new URL(origin).host || !roomPath) return;
    socket.on("framereceived", ({ payload }) => {
      const frame = JSON.parse(payload.toString());
      if (frame.type === "snapshot") client.latest = frame;
    });
  });
}

export function status(client, value) {
  return expect(client.page.locator("#room-status")).toHaveAttribute("data-connection", value, { timeout });
}

export function tank(client, seat) {
  return client.latest?.state.battlefield.players.find(player => player.id === seat);
}

export async function selectMode(client) {
  await client.page.locator(client.mode === "coop" ? "#room" : "#" + client.mode).click();
  await expect(client.page.locator("main")).toHaveAttribute("data-room-mode", client.mode);
  await expect(client.page.locator("#arena canvas")).toBeVisible();
}

export async function checkWaiting(client) {
  await status(client, "matching");
  await expect.poll(() => client.allocation?.ready).toBe(false);
  assert.equal(client.latest, undefined);
}

export async function checkConnected(clients) {
  await Promise.all(clients.map(async (client, index) => {
    const seat = "p" + (index + 1);
    await status(client, "connected");
    await expect(client.page.locator("main")).toHaveAttribute("data-seat", seat);
    await expect.poll(() => client.allocation?.ready).toBe(true);
    assert.equal(client.latest.state.battlefield.mode, client.mode);
    assert.equal(client.latest.state.seats[seat], client.allocation.playerId);
  }));
  const first = clients[0];
  assert.equal(new Set(clients.map(client => client.allocation.playerId)).size, clients.length);
  assert.equal(new Set(clients.map(client => client.allocation.roomId)).size, 1);
  assert.equal(new Set(clients.map(client => client.latest.matchId)).size, 1);
  assert.equal(Object.keys(first.latest.state.seats).length, clients.length);
  return { matchId: first.latest.matchId, roomId: first.allocation.roomId };
}

export async function checkRecovery(local, clients, client = clients[0]) {
  const { roomId, playerId } = client.allocation;
  const { matchId, tick } = client.latest;
  const reconnecting = status(client, "reconnecting");
  local.disconnectPlayer(playerId, client.mode);
  await reconnecting;
  await status(client, "connected");
  assert.equal(client.allocation.playerId, playerId);
  assert.equal(client.allocation.roomId, roomId);
  assert.equal(client.latest.matchId, matchId);
  await expect.poll(() => client.latest.tick).toBeGreaterThan(tick);
  await Promise.all(clients.filter(other => other !== client).map(other => status(other, "connected")));
}

export async function checkLayout(client) {
  const { page, viewport } = client;
  const bounds = await page.locator(".hud").boundingBox();
  assert.ok(bounds && bounds.y + bounds.height <= viewport.height - 8, "HUD fits vertically");
  const widths = await page.evaluate(() => ({
    visible: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
  }));
  assert.ok(widths.content <= widths.visible, "No horizontal overflow while in a room");
  if (viewport !== mobile && viewport.width !== 844) return;
  const touch = await page.locator("#touch-controls").boundingBox();
  assert.ok(touch && touch.y + touch.height <= viewport.height - 8, "Touch controls fit vertically");
}

export async function hold(page, keys, verify) {
  await page.bringToFront();
  for (const key of keys) await page.keyboard.down(key);
  try {
    await verify();
  } finally {
    for (const key of keys) await page.keyboard.up(key);
  }
}

export function observe(read, options = {}) {
  return expect.poll(read, { intervals: [20, 35, 50], timeout, ...options });
}
