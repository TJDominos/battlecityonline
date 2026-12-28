import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { createServer, preview } from "vite";
import {
  AMBER, CYAN, checkNativeSlider, checkPickupArt, checkRoomTransitions, checkShortTap, checkThumbReach, checkTouchInput,
  colorCenter as tankPosition,
} from "./feedback.mjs";

const desktop = { width: 1366, height: 768 };
const laptop = { width: 1280, height: 720 };
const mobile = { width: 390, height: 844 };
const landscape = { width: 844, height: 390 };
const tablets = [{ width: 768, height: 1024 }, { width: 1024, height: 768 }];

async function checkLayout(page, viewport) {
  const bounds = await page.locator("#arena").boundingBox();
  const minimumWidth = viewport.height < 450 ? 190 : 320;
  assert.ok(bounds && bounds.width >= minimumWidth && Math.abs(bounds.width - bounds.height) < 2,
    "Battlefield is square and usable at " + JSON.stringify({ viewport, bounds }));
  for (const element of await page.locator(".hud, #loadout, .touch button").all()) {
    const box = await element.boundingBox();
    if (box) assert.ok(box.x >= 0 && box.x + box.width <= viewport.width
      && box.y >= 0 && box.y + box.height <= viewport.height - 5, "HUD or control cutoff: " + JSON.stringify({ box, viewport }));
  }
  const dimensions = await page.locator("main").evaluate(() => ({
    width: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
    height: document.body.scrollHeight,
  }));
  assert.ok(dimensions.content <= dimensions.width, "No horizontal overflow");
  assert.ok(dimensions.height <= viewport.height, "In-play screen fits vertically: " + JSON.stringify(dimensions));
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
  await expect(page.locator("#settings summary")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator("#solo")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("main")).toHaveAttribute("data-mode", "solo");
  await expect(page.locator("#loadout")).toContainText("Amber Lv 1");
  await checkShortTap(page);
  await checkNativeSlider(page);
  await moveUp(page, "KeyW", AMBER);
  assert.equal(await tankPosition(page, CYAN), null);
  await page.locator("#menu").click();
  await page.locator("#coop").click();
  await expect(page.locator("main")).toHaveAttribute("data-mode", "coop");
  await expect(page.locator("#loadout")).toContainText("Cyan Lv 1");
  await checkLayout(page, desktop);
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

async function checkMobile(page, viewport) {
  await checkLayout(page, viewport);
  await page.locator("#solo").tap();
  await expect(page.getByRole("button", { name: "Move up" })).toBeVisible();
  await checkLayout(page, viewport);
  const wide = viewport.width > viewport.height;
  if (wide) {
    await checkThumbReach(page, viewport);
    await checkTouchInput(page);
    await page.screenshot({ path: ".local/ironwood-solo-landscape-" + viewport.width + ".png" });
  }
  if (viewport === mobile) {
    await checkTouchInput(page);
    await page.screenshot({ path: ".local/ironwood-mobile.png" });
  }
  await page.locator("#menu").tap();
  await page.locator("#coop").tap();
  await expect(page.locator("#touch-controls .touch-pad:visible")).toHaveCount(2);
  await expect(page.locator("#touch-help")).toHaveText(/Amber above, Cyan below./);
  if (wide) await checkThumbReach(page, viewport);
  await checkLayout(page, viewport);
  await page.screenshot({ path: ".local/ironwood-touch-" + viewport.width + "x" + viewport.height + ".png" });
  if (viewport === mobile) await checkCanvasResize(page);
}

async function checkCanvasResize(page) {
  const client = await page.context().newCDPSession(page);
  try {
    await page.setViewportSize(landscape);
    await client.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 8, left: 28, right: 24, bottom: 12 } });
    await checkLayout(page, landscape);
    await checkThumbReach(page, landscape);
    const layout = await page.locator("main").evaluate(main => ({
      left: main.getBoundingClientRect().left, bottom: Number.parseFloat(getComputedStyle(main).paddingBottom),
    }));
    assert.ok(layout.left >= 28 && layout.bottom >= 12, "Landscape safe-area insets are applied");
    await page.screenshot({ path: ".local/ironwood-resize-landscape.png" });
  } finally {
    await client.detach();
  }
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
  tiles[6] = "....*.*.*....";
  tiles[0] = pvp ? "......C......" : row;
  tiles[12] = "......B......";
  const players = ["p1", "p2", "p3", "p4"].slice(0, mode === "duel" ? 2 : 4)
    .map((id, index) => ({
      id, x: 48 + index * 48, y: index % 2 && pvp ? 48 : 368, dir: "up",
      lives: pvp ? 1 : 3, cooldown: 0, lastSeq: 0, lastFireSeq: 0,
      level: id === seat ? 2 : 1, armor: id === seat, shieldTicks: id === seat ? 20 : 0,
      rapidTicks: id === seat ? 120 : 0, pickupKind: "star", pickupTicks: id === seat ? 18 : 0,
    }));
  const state = {
    mode, tick: 0, seed: 1, phase: "playing", tiles, players, enemies: [], bullets: [], effects: [],
    pickups: ["star", "armor", "rapid"].map((kind, index) => ({ x: 144 + 64 * index, y: 208, kind, ttl: 120 })),
    baseAlive: true, enemyBaseAlive: pvp, score: 0, remaining: pvp ? 0 : 18,
  };
  window.testRoomInputs = [];
  window.publishTestRoom = (patch = {}, down = false, own = {}) => {
    const roster = players.map(tank => tank.id === seat
      ? { ...tank, ...own, ...(down ? { lives: 0, respawnTicks: 20 } : {}) } : tank);
    onState({ ...state, tick: state.tick++, players: roster, ...patch }, seat);
  };
  window.connectTestRoom = () => { window.publishTestRoom(); onStatus("connected"); };
  window.ackTestRoomInput = () => window.publishTestRoom({}, false, {
    lastSeq: window.testRoomInputs.at(-1).seq,
  });
  onStatus("matching");
  return {
    send(input, immediate) { window.testRoomInputs.push({ ...input, immediate }); },
    close() {},
  };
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
  await checkPickupArt(page);
  await page.locator("#arena").focus();
  await checkRoomTransitions(page);
  await page.screenshot({ path: ".local/ironwood-upgrades.png" });
  await checkLayout(page, mobile);
  await checkRespawnInput(page);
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
async function checkRespawnInput(page) {
  await page.keyboard.down("KeyD");
  await page.keyboard.down("Space");
  await page.evaluate(() => window.publishTestRoom({}, true));
  const fire = page.getByRole("button", { name: "Fire" });
  await expect(fire).toBeDisabled();
  await expect(page.locator("#tank-status")).toHaveText("Respawn 1.0s");
  await page.evaluate(() => window.publishTestRoom());
  await expect(fire).toBeEnabled();
  await expect.poll(() => page.evaluate(() => {
    const { dir, fire, fireSeq } = window.testRoomInputs.at(-1);
    return { dir, fire, fireSeq };
  })).toEqual({ dir: null, fire: false, fireSeq: 0 });
  await page.keyboard.up("Space");
  await page.keyboard.up("KeyD");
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
    await checkPage(browser, origin, laptop, false, async page => {
      await checkLayout(page, laptop);
      await page.locator("#coop").click();
      await checkLayout(page, laptop);
    });
    for (const viewport of [mobile, landscape, ...tablets]) {
      await checkPage(browser, origin, viewport, true, page => checkMobile(page, viewport));
    }
    console.log("Desktop keyboard, four touch viewports, resized safe areas and room presentation passed.");
  } finally {
    await server.close();
  }
} finally {
  await browser.close();
}
