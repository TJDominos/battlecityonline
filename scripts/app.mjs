import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium, expect } from "@playwright/test";
import { AMBER, colorCenter } from "./feedback.mjs";
import { expectGain, observeAudio, startHarness, waveforms } from "./shell.mjs";

const slot = "ironwood.progress.auto";
const desktop = { width: 1280, height: 720 };

async function openSettings(scope) {
  await scope.locator("#settings summary").click();
  await expect(scope.locator("#sound-effects")).toBeVisible();
}

async function reachUpgrade(page, scope) {
  await scope.locator("#solo").click();
  await expect(scope.locator("#p1-lives")).toHaveText("3/3");
  await page.keyboard.down("KeyW");
  try {
    await expect(scope.locator("#loadout")).toContainText("Amber Lv 2");
    await expect(scope.locator("#loadout")).toContainText(/Star shield \d\.\ds/);
  } finally {
    await page.keyboard.up("KeyW");
  }
}

async function checkContinued(page, scope) {
  await scope.locator("#continue-solo").click();
  await expect(scope.locator("main")).toHaveAttribute("data-mode", "solo");
  await expect(scope.locator("#loadout")).toContainText("Amber Lv 2");
  await page.keyboard.press("Space");
  await expect.poll(() => waveforms(scope)).toContain("square");
}

async function readLocal(page) {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key)), slot);
}

async function verifyLocalSave(page, harness) {
  await page.goto(harness.app.href);
  await reachUpgrade(page, page);
  await openSettings(page);
  await page.locator("#save-solo").click();
  await expect(page.locator("#save-status")).toHaveText("Solo progress saved on this browser.");
  const before = await readLocal(page);
  assert.equal(before.schemaVersion, 1);
  assert.equal(before.data.state.players[0].level, 2);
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
  await expect.poll(async () => (await readLocal(page)).data.state.tick).toBeGreaterThan(before.data.state.tick);
  await page.locator("#coop").click();
  const saved = await readLocal(page);
  await page.locator("#menu").click();
  assert.deepEqual(await readLocal(page), saved);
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
  await page.keyboard.press("Space");
  await expect.poll(() => waveforms(frame)).toContain("square");
  await page.evaluate(() => shell.setMuted(true));
  await expectGain(frame, 0);
}

async function verifyHosted(page, harness) {
  const frame = await openHosted(page, harness, { storage: true, display: true, muted: true });
  await expect.poll(() => page.evaluate(() => shell.viewport?.resizeMode)).toBe("responsive");
  await reachUpgrade(page, frame);
  await verifyHostedAudio(page, frame);
  await openSettings(frame);
  await frame.locator("#save-solo").click();
  await expect(frame.locator("#save-status")).toHaveText("Solo progress synced to the cloud.");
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
  assert.equal(await frame.locator("body").evaluate(key => localStorage.getItem(key), slot), null);
}

test("standalone and hosted game save, resume, settings and sound", { timeout: 55_000 }, async t => {
  const harness = await startHarness(t);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: desktop });
  await page.addInitScript(observeAudio);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await verifyLocalSave(page, harness);
  await verifyFullscreen(page);
  const hosted = await browser.newPage({ viewport: desktop });
  await hosted.addInitScript(observeAudio);
  hosted.on("pageerror", error => errors.push(error.message));
  await verifyHosted(hosted, harness);
  await verifyUnavailable(hosted, harness);
  assert.deepEqual(errors, []);
});
