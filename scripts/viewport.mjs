import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { createServer, preview } from "vite";
const AMBER = [249, 216, 119];
const CYAN = [162, 228, 222];
const desktop = { width: 1366, height: 768 };
const laptop = { width: 1280, height: 720 };
const mobile = { width: 390, height: 844 };

async function tankPosition(page, color) {
  return page.locator("#arena canvas").evaluate((canvas, palette) => {
    const context = canvas.getContext("2d");
    const width = canvas.width;
    const { data } = context.getImageData(0, 0, width, canvas.height);
    let sumX = 0;
    let sumY = 0;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] !== palette[0] || data[i + 1] !== palette[1] || data[i + 2] !== palette[2]) continue;
      sumX += (i / 4) % width;
      sumY += Math.floor(i / 4 / width);
      count++;
    }
    return count ? { x: sumX / count, y: sumY / count } : null;
  }, color);
}

async function checkLayout(page, viewport) {
  const bounds = await page.locator("#arena").boundingBox();
  assert.ok(bounds && bounds.width >= 320 && Math.abs(bounds.width - bounds.height) < 2);
  const hud = await page.locator(".hud").boundingBox();
  assert.ok(hud && hud.y + hud.height <= viewport.height - 8, "Battlefield and HUD fit vertically");
  const dimensions = await page.locator("main").evaluate(() => ({
    width: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
    height: document.body.scrollHeight,
  }));
  assert.ok(dimensions.content <= dimensions.width, "No horizontal overflow");
  assert.ok(dimensions.height <= viewport.height, "In-play screen fits vertically");
}

async function moveUp(page, key, color) {
  const before = await tankPosition(page, color);
  assert.ok(before, "Tank sprite is present");
  await page.keyboard.down(key);
  try {
    await expect.poll(async () => (await tankPosition(page, color))?.y ?? Infinity).toBeLessThan(before.y - 4);
  } finally {
    await page.keyboard.up(key);
  }
}

async function checkDesktop(page) {
  await checkLayout(page, desktop);
  for (const id of ["coop4", "duel", "teams"]) await expect(page.locator("#" + id)).toBeHidden();
  await page.screenshot({ path: ".local/ironwood-desktop.png" });
  await page.keyboard.press("Tab");
  await expect(page.locator("#solo")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("main")).toHaveAttribute("data-mode", "solo");
  await moveUp(page, "KeyW", AMBER);
  assert.equal(await tankPosition(page, CYAN), null);
  await page.locator("#menu").click();
  await page.locator("#coop").click();
  await expect(page.locator("main")).toHaveAttribute("data-mode", "coop");
  const amberBefore = await tankPosition(page, AMBER);
  await moveUp(page, "ArrowUp", CYAN);
  const amberAfter = await tankPosition(page, AMBER);
  assert.ok(amberBefore && amberAfter
    && Math.hypot(amberAfter.x - amberBefore.x, amberAfter.y - amberBefore.y) < 3);
  await moveUp(page, "KeyW", AMBER);
  await page.screenshot({ path: ".local/ironwood-coop.png" });
  await page.locator("#menu").click();
  await expect(page.locator("#solo")).toBeFocused();
  await page.locator("#room").click();
  await expect(page.getByRole("status")).toHaveAttribute("data-connection", "error");
  await page.locator("#menu").click();
  await expect(page.locator("#room")).toBeVisible();
}

async function holdTouch(page, button, verify) {
  const bounds = await button.boundingBox();
  assert.ok(bounds, "Touch control is rendered");
  const client = await page.context().newCDPSession(page);
  const point = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
  try {
    await verify();
  } finally {
    await client.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    await client.detach();
  }
}

async function checkMobile(page) {
  await checkLayout(page, mobile);
  await page.locator("#solo").tap();
  const up = page.getByRole("button", { name: "Move up" });
  await expect(up).toBeVisible();
  const before = await tankPosition(page, AMBER);
  assert.ok(before, "Tank sprite is present");
  await holdTouch(page, up, async () => {
    await expect.poll(async () => (await tankPosition(page, AMBER))?.y ?? Infinity).toBeLessThan(before.y - 4);
  });
  await expect(up).not.toHaveAttribute("data-held", "true");
  await checkLayout(page, mobile);
  const touch = await page.locator("#touch-controls").boundingBox();
  assert.ok(touch && touch.y + touch.height <= mobile.height - 8);
  await page.screenshot({ path: ".local/ironwood-mobile.png", fullPage: true });
}

async function checkPage(browser, origin, viewport, hasTouch, verify) {
  const context = await browser.newContext({ viewport, hasTouch, isMobile: hasTouch });
  try {
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(origin);
    await expect.poll(() => tankPosition(page, AMBER)).not.toBeNull();
    await verify(page);
    assert.deepEqual(errors, [], "Browser reported no JavaScript errors");
  } finally {
    await context.close();
  }
}

function joinFixture(onState, onStatus, mode) {
  const pvp = mode === "duel" || mode === "teams";
  const seat = mode === "duel" ? "p2" : "p4";
  const row = ".".repeat(13);
  const tiles = Array(13).fill(row);
  tiles[0] = pvp ? "......C......" : row;
  tiles[12] = "......B......";
  const players = ["p1", "p2", "p3", "p4"].slice(0, mode === "duel" ? 2 : 4)
    .map((id, index) => ({
      id, x: 48 + index * 48, y: index % 2 && pvp ? 48 : 368, dir: "up",
      lives: pvp ? 1 : 3, lastSeq: 0, lastFireSeq: 0,
    }));
  const state = {
    mode, tick: 0, phase: "playing", tiles, players, enemies: [], bullets: [], effects: [],
    baseAlive: true, enemyBaseAlive: pvp, score: 0, remaining: pvp ? 0 : 18,
  };
  window.publishTestRoom = (patch = {}, down = false) => {
    const roster = down ? players.map(tank =>
      tank.id === seat ? { ...tank, lives: 0, respawnTicks: 20 } : tank) : players;
    onState({ ...state, players: roster, ...patch }, seat);
  };
  window.connectTestRoom = () => { window.publishTestRoom(); onStatus("connected"); };
  onStatus("matching");
  return { send() {}, close() {} };
}
async function checkRoomMenu(page) {
  await checkLayout(page, mobile);
  await page.getByRole("button", { name: "4-player co-op" }).tap();
  await expect(page.getByRole("status")).toHaveText("Waiting for 4 players…");
  await page.evaluate(() => window.connectTestRoom());
  await expect(page.locator("main")).toHaveAttribute("data-seat", "p4");
  await expect(page.getByRole("status")).toHaveText("Room connected. You are Violet.");
  await expect(page.locator("#team-lives")).toHaveText("12");
  await expect(page.locator("#enemies")).toHaveText("18");
  await page.locator("#menu").tap();
  await page.getByRole("button", { name: "1v1" }).tap();
  await expect(page.getByRole("status")).toHaveText("Waiting for an opponent…");
  await page.locator("#menu").tap();
  await page.getByRole("button", { name: "2v2" }).tap();
  await expect(page.locator("main")).toHaveAttribute("data-room-mode", "teams");
  await page.evaluate(() => window.connectTestRoom());
  await expect(page.getByRole("status")).toContainText("Cyan 2");
  await expect(page.locator("#cyan-base-label")).toHaveText("Your base · Cyan");
  await checkLayout(page, mobile);
  await page.evaluate(() => window.publishTestRoom({}, true));
  await expect(page.getByRole("button", { name: "Fire" })).toBeDisabled();
  await expect(page.locator("#tank-status")).toHaveText("Respawn 1.0s");
  for (const [patch, title] of [
    [{ phase: "won", winner: "cyan", baseAlive: false }, "Victory"],
    [{ phase: "won", winner: "amber", enemyBaseAlive: false }, "Defeat"],
    [{ phase: "draw", winner: null, baseAlive: false, enemyBaseAlive: false }, "Draw"],
  ]) {
    await page.evaluate(value => { window.publishTestRoom(); window.publishTestRoom(value); }, patch);
    await expect(page.locator("#mission-title")).toHaveText(title);
    await expect(page.locator("#mission-title")).toBeInViewport();
  }
}
async function roomPreview(browser) {
  const server = await createServer({
    cacheDir: ".local/vite-viewport",
    plugins: [{
      name: "test-room-presentation",
      transform: (_, id) => id.endsWith("/src/room.ts")
        ? "export " + joinFixture.toString().replace("joinFixture", "joinRoom") : undefined,
      transformIndexHtml: html => html.replace("<head>", '<head><meta name="ironwood-local-room" content="enabled">'),
    }],
    server: { host: "127.0.0.1", port: 0 },
  });
  await server.listen();
  try {
    const origin = "http://127.0.0.1:" + server.httpServer.address().port;
    await checkPage(browser, origin, mobile, true, checkRoomMenu);
  } finally {
    await server.close();
  }
}
await mkdir(".local", { recursive: true });
const browser = await chromium.launch();
try {
  await roomPreview(browser);
  const server = await preview({ configFile: false, preview: { host: "127.0.0.1", port: 0 } });
  try {
    const origin = "http://127.0.0.1:" + server.httpServer.address().port;
    await checkPage(browser, origin, desktop, false, checkDesktop);
    await checkPage(browser, origin, laptop, false, page => checkLayout(page, laptop));
    await checkPage(browser, origin, mobile, true, checkMobile);
    console.log("Desktop keyboard, mobile touch and room presentation scenarios passed.");
  } finally {
    await server.close();
  }
} finally {
  await browser.close();
}
