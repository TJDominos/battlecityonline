import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium, expect } from "@playwright/test";
import {
  collectClassicStar, prepareClassicDriver, resumeBattle, saveSolo, savedSolo, soloSlot, startClassicSolo,
} from "./classicPlay.mjs";
import { AMBER, colorCenter } from "./feedback.mjs";
import { expectGain, observeAudio, startHarness, waveforms } from "./shell.mjs";

const desktop = { width: 1280, height: 720 };

async function openSettings(scope) {
  await scope.locator("#settings summary").click();
  await expect(scope.locator("#sound-effects")).toBeVisible();
}

async function reachUpgrade(page, scope) {
  await startClassicSolo(page, scope);
  await collectClassicStar(page, scope);
}

async function checkContinued(page, scope) {
  await expect(scope.locator("#lobby")).toBeVisible();
  await expect(scope.locator("#game-station")).toBeHidden();
  await scope.locator("#continue-solo").click();
  await expect(scope.locator("main")).toHaveAttribute("data-mode", "solo");
  await expect(scope.locator("#arena canvas")).toBeVisible();
  await expect(scope.locator("#loadout")).toContainText("Amber Lv 2");
  await page.keyboard.press("Space");
  await expect.poll(() => waveforms(scope)).toContain("square");
}

async function verifyLocalSave(page, harness) {
  await page.goto(new URL(harness.app.pathname, harness.app).href);
  await reachUpgrade(page, page);
  const before = await saveSolo(page, "Solo progress saved on this browser.");
  assert.equal(before.schemaVersion, 1);
  assert.equal(before.data.state.tick, 301);
  assert.equal(before.data.state.players[0].level, 2);
  assert.ok(before.data.state.classic);
  assert.equal(before.data.resumable, true);
  const savedPosition = await colorCenter(page, AMBER);
  assert.ok(savedPosition, "The saved tank sprite is visible");
  await page.reload();
  await checkContinued(page, page);
  await expect.poll(async () => {
    const restored = await colorCenter(page, AMBER);
    return restored ? Math.hypot(restored.x - savedPosition.x, restored.y - savedPosition.y) : Infinity;
  }).toBeLessThan(3);
  await page.locator("#menu").click();
  await expect(page.locator("#continue-solo")).toBeVisible();
  await expect.poll(async () => (await savedSolo(page)).data.state.tick).toBeGreaterThan(before.data.state.tick);
  await page.locator("#coop").click();
  await expect(page.locator("main")).toHaveAttribute("data-mode", "coop");
  const saved = await savedSolo(page);
  await page.locator("#menu").click();
  assert.deepEqual(await savedSolo(page), saved);
  await expect(page.locator("#continue-solo")).toBeVisible();
}

async function verifyFullscreen(page) {
  await openSettings(page);
  await page.evaluate(() => {
    document.documentElement.requestFullscreen = () => Promise.reject(new Error("Fullscreen denied"));
  });
  await page.locator("#fullscreen").click();
  await expect(page.locator("#settings-status")).toHaveText("Fullscreen is unavailable.");
  await page.evaluate(() => { delete document.documentElement.requestFullscreen; });
  await page.locator("#fullscreen").click();
  await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true);
  await expect(page.locator("#settings")).not.toHaveAttribute("open", "");
  await openSettings(page);
  await expect(page.locator("#fullscreen")).toHaveText("Exit fullscreen");
  await page.locator("#fullscreen").click();
  await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(false);
}

async function openHosted(page, harness, options) {
  await page.goto(harness.shell.href);
  await page.waitForFunction(() => globalThis.mountGame);
  await page.evaluate(({ url, options }) => mountGame(url, options), { url: harness.app.href, options });
  await sizeFrame(page);
  return page.frameLocator("iframe");
}

async function sizeFrame(page) {
  await page.locator("iframe").evaluate(frame => {
    frame.style.width = "1000px";
    frame.style.height = "680px";
  });
}

async function verifyHostedAudio(page, frame) {
  await expectGain(frame, 0);
  await openSettings(frame);
  await expect(frame.locator("#fullscreen")).toBeHidden();
  await frame.locator("#sound-effects").press("ArrowLeft");
  await expect(frame.locator("#sound-effects")).toHaveValue("99");
  await expectGain(frame, 0);
  await page.evaluate(() => shell.setMuted(false));
  await expectGain(frame, 0.99);
  await frame.locator("#settings summary").click();
  await expect(frame.locator("#arena")).toBeFocused();
  const previousShots = (await waveforms(frame)).filter(wave => wave === "square").length;
  await resumeBattle(frame);
  await page.keyboard.press("Space");
  await expect.poll(async () => (await waveforms(frame)).filter(wave => wave === "square").length)
    .toBeGreaterThan(previousShots);
  await page.evaluate(() => shell.setMuted(true));
  await expectGain(frame, 0);
}

async function verifyHosted(page, harness) {
  const frame = await openHosted(page, harness, { storage: true, display: true, muted: true });
  await expect.poll(() => page.evaluate(() => shell.viewport?.resizeMode)).toBe("responsive");
  await reachUpgrade(page, frame);
  await verifyHostedAudio(page, frame);
  assert.equal(await saveSolo(frame, "Solo progress synced to the cloud."), null);
  const calls = await page.evaluate(() => shell.calls);
  assert.ok(calls.includes("storage.getProgress"));
  assert.ok(calls.includes("storage.saveProgress"));
  assert.ok(calls.includes("storage.flush"));
  assert.ok(!calls.includes("display.requestFullscreen"));
  await page.evaluate(() => {
    shell.remount();
    shell.setMuted(false);
  });
  await sizeFrame(page);
  await checkContinued(page, frame);
  const width = (await frame.locator("#arena").boundingBox()).width;
  await page.locator("iframe").evaluate(element => {
    element.style.width = "390px";
    element.style.height = "844px";
  });
  await expect.poll(async () => (await frame.locator("#arena").boundingBox()).width).toBeLessThan(width);
  await expect(frame.locator("#loadout")).toBeVisible();
}

async function verifyUnavailable(page, harness) {
  const frame = await openHosted(page, harness, {});
  await expect(frame.locator("#progress-status")).toContainText("Solo saving is unavailable");
  await reachUpgrade(page, frame);
  await openSettings(frame);
  await expect(frame.locator("#save-solo")).toBeDisabled();
  assert.equal(await frame.locator("body").evaluate((_, key) => localStorage.getItem(key), soloSlot), null);
}

function observeRoomTraffic(page, traffic) {
  page.on("request", request => {
    const { pathname } = new URL(request.url());
    if (pathname.endsWith("/__local/session") || pathname.endsWith("/api/match")
      || pathname.includes("/api/room/")) traffic.push(pathname);
  });
  page.on("websocket", socket => {
    const { pathname } = new URL(socket.url());
    if (pathname.includes("/ws/room/")) traffic.push(pathname);
  });
}

test("standalone and hosted game save, resume, settings and sound", { timeout: 55_000 }, async t => {
  const harness = await startHarness(t);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: desktop });
  await page.addInitScript(observeAudio);
  await prepareClassicDriver(page);
  const errors = [];
  const traffic = [];
  observeRoomTraffic(page, traffic);
  page.on("pageerror", error => errors.push(error.message));
  await verifyLocalSave(page, harness);
  await verifyFullscreen(page);
  const hosted = await browser.newPage({ viewport: desktop });
  await hosted.addInitScript(observeAudio);
  await prepareClassicDriver(hosted);
  observeRoomTraffic(hosted, traffic);
  hosted.on("pageerror", error => errors.push(error.message));
  await verifyHosted(hosted, harness);
  await verifyUnavailable(hosted, harness);
  assert.deepEqual(errors, []);
  assert.deepEqual(traffic, []);
});
