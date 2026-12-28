import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { preview } from "vite";
import { stageTiles, STAGE_COUNT } from "../.local/tests/stages.js";
import { startOpenRoom } from "../server/local.mjs";

const evidence = ".local/home";
const desktop = { width: 1366, height: 768 };
const phone = { width: 390, height: 844 };
const roomPath = /^\/(?:__local\/session|api\/match|api\/room\/|ws\/room\/)/;

async function openPage(browser, origin, viewport = desktop, touch = false) {
  const page = await browser.newPage({ viewport, hasTouch: touch, isMobile: touch });
  const sockets = [];
  const requests = [];
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => {
    if (["fetch", "xhr"].includes(request.resourceType()) || roomPath.test(new URL(request.url()).pathname)) requests.push(request.url());
  });
  page.on("websocket", socket => {
    if (roomPath.test(new URL(socket.url()).pathname)) sockets.push(socket);
  });
  await page.goto(origin);
  await expect(page.locator("#lobby")).toBeVisible();
  await expect(page.locator("#game-station")).toBeHidden();
  return { page, sockets, requests, errors };
}

function mode(page, value) {
  return page.locator(`[data-queue-mode="${value}"]`);
}

async function assertModeLabels(page) {
  const metrics = await page.locator(".lobby-mode").evaluateAll(tiles => tiles.map(tile => {
    const title = tile.querySelector("b");
    const detail = tile.querySelector("small");
    const mark = tile.querySelector(".lobby-formation");
    const text = detail.getBoundingClientRect();
    const icon = mark.getBoundingClientRect();
    const overlaps = text.x < icon.right && text.right > icon.x && text.y < icon.bottom && text.bottom > icon.y;
    return { overlaps, titleFits: title.scrollWidth <= title.clientWidth };
  }));
  assert.ok(metrics.every(({ overlaps, titleFits }) => !overlaps && titleFits), "Online mode labels fit beside their formations");
}

async function assertLayout(page, screenshot) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  assert.equal(overflow, false, "Home fits the viewport without horizontal scrolling");
  const controls = ["#show-rules", "#settings summary", "#solo", "#coop", "#show-maps", "[data-queue-mode=coop]"];
  for (const selector of controls) {
    const box = await page.locator(selector).boundingBox();
    assert.ok(box && box.height >= 44 && box.width >= 44, `Usable control size for ${selector}`);
  }
  const title = await page.locator("#wordmark").boundingBox();
  const rules = await page.locator("#show-rules").boundingBox();
  assert.ok(title && rules && title.x + title.width <= rules.x, "Wordmark and Rules do not overlap");
  await expect(page.locator("#map-preview")).toBeVisible();
  await assertModeLabels(page);
  await page.screenshot({ path: `${evidence}/${screenshot}.png`, fullPage: true });
}

async function stage(page, number) {
  await expect(page.locator("#campaign-stage")).toHaveText(`Stage ${String(number).padStart(2, "0")} / ${STAGE_COUNT}`);
}

async function pickStage(page, number) {
  await page.locator("#show-maps").click();
  await expect(page.locator("#maps-dialog [data-stage]")).toHaveCount(STAGE_COUNT);
  await page.locator(`#maps-dialog [data-stage="${number}"]`).click();
  await expect(page.locator("#show-maps")).toHaveAttribute("data-stage", String(number));
}

async function checkDialogs(page) {
  await page.locator("#show-rules").click();
  await expect(page.locator("#rules-dialog")).toBeVisible();
  await expect(page.locator("#rules-dialog section")).toHaveCount(4);
  await expect(page.locator("#rules-pickups li")).toHaveCount(6);
  await page.screenshot({ path: `${evidence}/rules.png` });
  await page.keyboard.press("Escape");
  await expect(page.locator("#show-rules")).toBeFocused();
  await page.locator("#show-maps").click();
  await expect(page.locator("#maps-dialog [data-stage]")).toHaveCount(STAGE_COUNT);
  await expect(page.locator('#maps-dialog [aria-current="true"]')).toBeFocused();
  await page.screenshot({ path: `${evidence}/maps.png` });
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(page.locator("#maps-dialog")).toBeHidden();
  await expect(page.locator("#show-maps")).toHaveAttribute("data-stage", "2");
  await page.locator("#stage-prev").click();
  await expect(page.locator("#show-maps")).toHaveAttribute("data-stage", "1");
}

async function connect(page) {
  await page.locator("#open-lobby").click();
  await expect(page.locator("#lobby-connection")).toHaveText("Connected");
  await expect(page.locator("#game-station")).toBeHidden();
  await expect(page.locator("#lobby-empty-rooms")).toHaveText("No rooms waiting.");
}

async function checkLocal(profile, observer) {
  const { page, sockets, requests } = profile;
  await pickStage(page, 7);
  const active = sockets.at(-1);
  assert.ok(active && !active.isClosed());
  await page.locator("#solo").click();
  await stage(page, 7);
  await expect(page.locator("#lobby")).toBeHidden();
  await expect(page.locator("#game-station")).toBeVisible();
  await expect.poll(() => active.isClosed()).toBe(true);
  await expect(observer.locator("#lobby-online")).toHaveText("1");
  const traffic = [sockets.length, requests.length];
  await page.keyboard.press("Space");
  await expect(page.locator("#p1-lives")).toHaveText("3/3");
  assert.deepEqual([sockets.length, requests.length], traffic);
  await page.locator("#menu").click();
  await expect(page.locator("#lobby-connection")).toHaveText("Disconnected");
  assert.deepEqual([sockets.length, requests.length], traffic);
  await expectDemo(page);
  await expect(page.locator("#show-maps")).toHaveAttribute("data-stage", "7");
  await expect(page.locator("#continue-solo")).toBeVisible();
  await page.locator("#continue-solo").click();
  await stage(page, 7);
  await page.locator("#menu").click();
}

function localPack() {
  const stages = Array.from({ length: STAGE_COUNT }, (_, index) => ({
    id: `Authored Stage ${index + 1}`, header: " ".repeat(20), tiles: stageTiles(index + 1),
  }));
  return { name: "authored-pack.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ version: 1, stages })) };
}

async function checkPack(page) {
  await page.locator("#settings summary").click();
  await page.locator("#stage-pack-file").setInputFiles(localPack());
  await expect(page.locator("#map-name")).toHaveText("Authored Stage 7");
  await expect(page.locator("#show-maps")).toHaveAttribute("data-pack", /^local-/);
  await expect(page.locator("#online-stage-description")).toContainText("Online co-op uses built-in maps");
  await expect(page.locator("#online-stage")).toBeDisabled();
  await expect(page.locator("#online-stage-random")).toBeChecked();
  await page.locator("#settings summary").click();
  await page.locator("#coop").click();
  await stage(page, 7);
  await expect(page.locator("#field-name")).toHaveText("Authored Stage 7");
  await page.locator("#menu").click();
  await page.locator("#settings summary").click();
  await page.locator("#stage-pack-select").selectOption("built-in");
  await page.locator("#settings summary").click();
  await expect(page.locator("#show-maps")).toHaveAttribute("data-stage", "7");
}

async function leaveAndReturn(first, second) {
  await first.locator("#menu").click();
  for (const page of [first, second]) {
    await expect(page.locator("#mission-text")).toHaveText("A pilot left the match.");
    await page.locator("#menu").click();
    await expect(page.locator("#lobby")).toBeVisible();
  }
}

async function checkOnline(first, second) {
  await mode(first, "teams").click();
  await expect(second.locator("#lobby-waiting")).toContainText("2v2");
  await expect(first.locator("#solo")).toBeDisabled();
  await first.locator("#lobby-cancel").click();
  await expect(first.locator("#lobby-feedback")).toHaveText("Queue canceled.");
  await expect(first.locator("#solo")).toBeEnabled();
  await first.locator("#lobby-back").click();
  await expectDemo(first);
  await mode(first, "duel").click();
  await expect(second.locator("#lobby-waiting")).toContainText("1v1");
  await expect(second.locator("#lobby-waiting [data-join-table]")).toHaveCount(0);
  await mode(second, "duel").click();
  for (const page of [first, second]) {
    await expect(page.locator("main")).toHaveAttribute("data-room-mode", "duel");
    await expect(page.locator("#campaign-stage")).toBeHidden();
    await expect(page.locator("#field-name")).toHaveText("Base battle");
  }
  await leaveAndReturn(first, second);
}

async function checkReconnect(profile, origin) {
  const { page } = profile;
  await page.route(`${origin}/__local/session`, route => route.abort());
  await page.reload();
  await expect(page.locator("#lobby-connection")).toHaveText("Disconnected");
  await mode(page, "coop").click();
  await expect(page.locator("#lobby-connection")).toHaveAttribute("data-connection", "error");
  await expect(page.locator("#lobby-roster")).toBeEmpty();
  await expect(page.locator("#lobby-empty-pilots")).toHaveText("Open Room presence unavailable.");
  await expect(page.locator("#lobby-retry")).toBeVisible();
  await page.locator("#solo").click();
  await expect(page.locator("main")).toHaveAttribute("data-mode", "solo");
  await page.locator("#menu").click();
  await expect(page.locator("#lobby-connection")).toHaveText("Disconnected");
  await page.locator("#open-lobby").click();
  await expect(page.locator("#lobby-retry")).toBeVisible();
  await page.unroute(`${origin}/__local/session`);
  await page.locator("#lobby-retry").click();
  await expect(page.locator("#lobby-connection")).toHaveText("Connected");
  await expect(page.locator("#lobby-empty-rooms")).toHaveText("No rooms waiting.");
  await expect(page.locator("#lobby-cancel")).toBeHidden();
}

async function expectDemo(page) {
  await expect(page.locator("#lobby-pilots-title")).toHaveText("Online players");
  await expect(page.locator("#lobby-online")).toHaveText("3");
  await expect(page.locator("#lobby-empty-pilots")).toHaveText("Demo · Fictional roster");
  await expect(page.locator("#lobby-roster li")).toHaveCount(3);
  await expect(page.locator("#lobby-roster")).toContainText("Copper Comet");
}

async function checkStatic(browser, origin) {
  const { page, sockets, requests, errors } = await openPage(browser, origin, phone, true);
  await expect(page.locator("#lobby-connection")).toHaveText("Offline");
  await expectDemo(page);
  await expect(page.locator("#lobby-feedback")).toContainText("Open Room host");
  for (const name of ["coop", "coop4", "duel", "teams"]) await expect(mode(page, name)).toBeDisabled();
  await page.context().setOffline(true);
  await pickStage(page, 35);
  await page.locator("#coop").tap();
  await stage(page, 35);
  await expect(page.locator("#p2-lives")).toHaveText("3/3");
  await page.locator("#menu").tap();
  await expect(page.locator("#lobby")).toBeVisible();
  await expectDemo(page);
  await expect(page.locator("#stage-next")).toBeDisabled();
  assert.deepEqual({ sockets, requests, errors }, { sockets: [], requests: [], errors: [] });
  await page.close();
}

async function checkOfflineHome({ page, requests, sockets }) {
  await checkDialogs(page);
  await page.locator("#settings summary").click();
  await expect(page.locator("#stage-pack-select")).toBeVisible();
  await page.locator("#settings summary").click();
  assert.deepEqual({ requests, sockets }, { requests: [], sockets: [] });
  await assertLayout(page, "demo-desktop");
}

async function checkOpen(browser, origin) {
  const first = await openPage(browser, origin);
  const second = await openPage(browser, origin, phone, true);
  try {
    for (const { page, requests, sockets } of [first, second]) {
      await expect(page.locator("#lobby-connection")).toHaveText("Disconnected");
      await expectDemo(page);
      await expect(mode(page, "coop")).toBeEnabled();
      await expect(page.locator("#online-stage-random")).toBeChecked();
      assert.deepEqual({ requests, sockets }, { requests: [], sockets: [] });
    }
    await checkOfflineHome(first);
    await connect(first.page);
    await connect(second.page);
    for (const { page } of [first, second]) {
      await expect(page.locator("#lobby-pilots-title")).toHaveText("Room players");
      await expect(page.locator("#lobby-roster")).not.toContainText("Copper Comet");
      await expect(page.locator("#lobby-online")).toHaveText("2");
      await expect(page.locator("#lobby-roster")).toContainText("· You");
    }
    await assertLayout(first.page, "desktop");
    await assertLayout(second.page, "phone");
    await checkLocal(first, second.page);
    await checkPack(first.page);
    await connect(first.page);
    await checkOnline(first.page, second.page);
    await checkReconnect(first, origin);
    await first.page.locator("#lobby-back").click();
    await expect(first.page.locator("#lobby-connection")).toHaveText("Disconnected");
    await expectDemo(first.page);
    await expect(second.page.locator("#lobby-online")).toHaveText("1");
    for (const viewport of [{ width: 360, height: 800 }, { width: 844, height: 390 }, { width: 768, height: 1024 }, { width: 1024, height: 768 }]) {
      await second.page.setViewportSize(viewport);
      await assertLayout(second.page, `touch-${viewport.width}`);
    }
    assert.deepEqual([...first.errors, ...second.errors], []);
  } finally {
    await first.page.close();
    await second.page.close();
  }
}

await mkdir(evidence, { recursive: true });
const open = await startOpenRoom();
try {
  const standalone = await preview({ configFile: false, preview: { host: "127.0.0.1", port: 0 } });
  try {
    const browser = await chromium.launch();
    try {
      await checkOpen(browser, open.origin);
      await checkStatic(browser, `http://127.0.0.1:${standalone.httpServer.address().port}`);
      console.log("Home verified with Open Room and standalone profiles, map selection, co-op, PvP, retries, and touch layouts.");
    } finally {
      await browser.close();
    }
  } finally {
    await new Promise(resolve => standalone.httpServer.close(resolve));
  }
} finally {
  await open.close();
}
