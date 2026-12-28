import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { chromium, expect } from "@playwright/test";
import { startHarness } from "./shell.mjs";

function observeAudio() {
  const NativeAudioContext = window.AudioContext;
  const probe = { waves: [] };
  window.soundProbe = probe;
  window.AudioContext = class extends NativeAudioContext {
    constructor() {
      super();
      probe.context = this;
    }

    createGain() {
      const node = super.createGain();
      if (!probe.output) probe.output = node;
      return node;
    }

    createOscillator() {
      const oscillator = super.createOscillator();
      const start = oscillator.start.bind(oscillator);
      oscillator.start = time => {
        probe.waves.push({ waveform: oscillator.type, time });
        start(time);
      };
      return oscillator;
    }
  };
}

async function openHosted(page, harness, options, flags = []) {
  await page.goto(harness.shell.href);
  await page.waitForFunction(() => globalThis.mountGame);
  const game = new URL(harness.game);
  for (const flag of flags) game.searchParams.set(flag, "");
  await page.evaluate(({ url, options }) => mountGame(url, options), { url: game.href, options });
  return page.frameLocator("iframe");
}

async function status(frame) {
  const body = frame.locator("body");
  await expect(body).toHaveAttribute("data-fixture-ready", "true", { timeout: 10_000 });
  return body.evaluate(() => game.status());
}

async function expectGain(frame, value) {
  await expect.poll(() => frame.locator("body").evaluate(() => soundProbe.output?.gain.value))
    .toBeCloseTo(value);
}

async function waveforms(frame) {
  return frame.locator("body").evaluate(() => soundProbe.waves.map(wave => wave.waveform));
}

async function playCues(frame) {
  await frame.locator("body").evaluate(() => game.cue("fire"));
  assert.deepEqual(await waveforms(frame), []);
  await frame.locator("#unlock").click();
  await expect.poll(() => frame.locator("body").evaluate(() => soundProbe.context?.state)).toBe("running");
  await expectGain(frame, 0);
  await frame.locator("body").evaluate(() => game.cue("fire"));
  assert.deepEqual(await waveforms(frame), []);
}

async function verifyAudio(page, frame) {
  await playCues(frame);
  await frame.locator("body").evaluate(() => game.platform.setVolume(0.35));
  await expectGain(frame, 0);
  await page.evaluate(() => shell.setMuted(false));
  await expectGain(frame, 0.35);
  await frame.locator("body").evaluate(() => {
    game.cue("respawn");
    game.cue("fire", 3);
    game.cue("fire");
    game.replay();
    game.cue("fire");
    game.cue("hit");
    game.cue("pickup");
  });
  assert.deepEqual(await waveforms(frame), ["square", "triangle", "sine"]);
  const elapsed = () => frame.locator("body").evaluate(() => soundProbe.context.currentTime - soundProbe.waves.at(-1).time);
  await expect.poll(elapsed).toBeGreaterThan(0.15);
  await frame.locator("body").evaluate(() => game.replay());
  assert.deepEqual(await waveforms(frame), ["square", "triangle", "sine"]);
  await frame.locator("body").evaluate(() => {
    game.cue("respawn");
    game.platform.setVolume(0);
  });
  assert.deepEqual(await waveforms(frame), ["square", "triangle", "sine"]);
  await expectGain(frame, 0);
  await frame.locator("body").evaluate(() => {
    game.cue("fire");
    game.platform.setVolume(2);
  });
  await expectGain(frame, 1);
  await page.evaluate(() => shell.setMuted(true));
  await expectGain(frame, 0);
  await frame.locator("body").evaluate(() => game.cue("hit"));
  assert.deepEqual(await waveforms(frame), ["square", "triangle", "sine"]);
}

async function requestFullscreen(frame, expected) {
  const body = frame.locator("body");
  await body.evaluate(element => { delete element.dataset.fullscreen; });
  await frame.locator("#fullscreen").click();
  await expect(body).toHaveAttribute("data-fullscreen", String(expected));
}

async function verifyStorage(frame) {
  const result = await frame.locator("body").evaluate(async () => {
    const { storage } = await game.platform.ready;
    const before = await storage.getProgress();
    const summary = { level: 1, score: 100, playTimeSec: 10, milestones: [], leaderboards: [] };
    const saved = await storage.saveProgress({ slotId: "auto", schemaVersion: 1, data: { checkpoint: 3 }, summary });
    const after = await storage.getProgress({ slotId: "auto" });
    const sync = new Promise(resolve => storage.onSyncStatusChanged(resolve));
    const flushed = await storage.flush();
    return { before, saved, after, flushed, sync: await sync };
  });
  assert.equal(result.before, null);
  assert.deepEqual(result.saved, { status: "queued" });
  assert.deepEqual(result.after.data, { checkpoint: 3 });
  assert.equal(result.after.slotId, "auto");
  assert.equal(result.after.schemaVersion, 1);
  assert.equal(result.after.revision, 1);
  assert.ok(result.after.checksum);
  assert.deepEqual(result.flushed, { flushed: 1, pending: 0 });
  assert.deepEqual(result.sync, { slotId: "auto", status: "synced" });
}

async function verifyHosted(page, harness) {
  const frame = await openHosted(page, harness, { storage: true, display: true, muted: true });
  assert.deepEqual(await status(frame), { hosted: true, storage: true });
  await expect.poll(() => page.evaluate(() => shell.viewport))
    .toEqual({ designWidth: 1280, designHeight: 720, resizeMode: "responsive" });
  await verifyAudio(page, frame);
  await requestFullscreen(frame, false);
  await page.evaluate(() => { shell.fullscreen = true; });
  await requestFullscreen(frame, true);
  await verifyStorage(frame);
  assert.deepEqual(await page.evaluate(() => shell.calls), [
    "display.requestFullscreen", "display.requestFullscreen",
    "storage.getProgress", "storage.saveProgress", "storage.getProgress", "storage.flush",
  ]);
  await page.evaluate(() => shell.remount());
  assert.deepEqual(await status(frame), { hosted: true, storage: true });
  const saved = await frame.locator("body").evaluate(async () => (await game.platform.ready).storage.getProgress());
  assert.deepEqual(saved.data, { checkpoint: 3 });
}

async function verifyUnavailable(page, harness) {
  const frame = await openHosted(page, harness, {});
  assert.deepEqual(await status(frame), { hosted: true, storage: false });
  await expect.poll(() => page.evaluate(() => shell.viewport?.resizeMode)).toBe("responsive");
  await requestFullscreen(frame, false);
  assert.deepEqual(await page.evaluate(() => shell.calls), []);
  const local = await openHosted(page, harness, { storage: true }, ["local"]);
  assert.deepEqual(await status(local), { hosted: false, storage: false });
  await requestFullscreen(local, false);
  assert.equal(await page.evaluate(() => shell.viewport), null);
  const missingId = await openHosted(page, harness, { storage: true }, ["no-id"]);
  assert.deepEqual(await status(missingId), { hosted: true, storage: false });
  assert.equal(await page.evaluate(() => shell.viewport), null);
  await page.goto(harness.shell.href);
  await page.evaluate(url => {
    const iframe = document.createElement("iframe");
    iframe.src = url;
    document.body.append(iframe);
  }, harness.game.href);
  const disconnected = page.frameLocator("iframe");
  assert.deepEqual(await status(disconnected), { hosted: true, storage: false });
  await requestFullscreen(disconnected, false);
}

async function verifyAppFrame(page, harness) {
  const frame = await openHosted(page, { ...harness, game: harness.app }, { storage: true });
  await expect(frame.locator('meta[name="randseed-game-id"]')).toHaveAttribute("content", "ironwood-platform-fixture");
  await expect(frame.locator('meta[name="randseed-host-origin"]')).toHaveAttribute("content", harness.shell.origin);
  await expect(frame.locator("#arena canvas")).toBeVisible({ timeout: 10_000 });
  await frame.getByRole("button", { name: "Solo", exact: true }).click();
  await expect(frame.locator("main")).toHaveAttribute("data-mode", "solo");
}

async function verifyStandalone(page, harness) {
  await page.goto(harness.game.href);
  await page.waitForFunction(() => globalThis.game);
  assert.deepEqual(await page.evaluate(() => game.status()), { hosted: false, storage: false });
  await page.evaluate(() => {
    document.documentElement.requestFullscreen = () => Promise.reject(new Error("Fullscreen denied"));
  });
  await requestFullscreen(page, false);
  await page.evaluate(() => { delete document.documentElement.requestFullscreen; });
  await requestFullscreen(page, true);
  assert.equal(await page.evaluate(() => document.fullscreenElement === document.documentElement), true);
  await page.evaluate(() => document.exitFullscreen());
}

test("control metadata meets the Shell profile limits", () => {
  const controls = JSON.parse(readFileSync(new URL("../docs/controls.json", import.meta.url), "utf8"));
  assert.ok(Array.isArray(controls) && controls.length > 0 && controls.length <= 20);
  for (const control of controls) {
    assert.deepEqual(Object.keys(control).sort(), ["action", "key"]);
    for (const [field, limit] of [["key", 60], ["action", 100]]) {
      assert.equal(typeof control[field], "string");
      assert.equal(control[field], control[field].trim());
      assert.ok([...control[field]].length > 0 && [...control[field]].length <= limit);
    }
  }
});

test("platform adapter in actual SDK document channel and standalone browser", { timeout: 35_000 }, async t => {
  const harness = await startHarness(t);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.addInitScript(observeAudio);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  try {
    await verifyHosted(page, harness);
    await verifyUnavailable(page, harness);
    await verifyAppFrame(page, harness);
    await verifyStandalone(page, harness);
  } finally {
    assert.deepEqual(errors, []);
  }
});
