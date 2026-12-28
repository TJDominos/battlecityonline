import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { hold } from "./profile.mjs";

export const soloSlot = "ironwood.progress.auto";

const carrierSeed = 248;
const directions = { L: "KeyA", U: "KeyW", R: "KeyD", D: "KeyS" };
const ticksPerDirection = 8;
const framesPerTick = 5;
const frameMs = 10;

function installClassicDriver({ seed, frameDuration }) {
  const nativeFrame = window.requestAnimationFrame.bind(window);
  const random = window.crypto.getRandomValues.bind(window.crypto);
  window.crypto.getRandomValues = array => {
    // Local game start uses one Uint32. Runtime IDs keep their native entropy.
    if (!(array instanceof Uint32Array) || array.length !== 1) return random(array);
    window.crypto.getRandomValues = random;
    array[0] = seed;
    return array;
  };

  let timestamp = Math.round(performance.now());
  let previousTime;
  let paused = false;
  let id = 0;
  const queued = new Map();
  window.requestAnimationFrame = callback => {
    queued.set(++id, callback);
    return id;
  };
  window.cancelAnimationFrame = id => queued.delete(id);

  function draw(delta) {
    timestamp += delta;
    for (const [id, callback] of [...queued]) {
      if (queued.delete(id)) callback(timestamp);
    }
  }

  function nativeLoop(time) {
    if (!paused) draw(Math.round(Math.min(time - (previousTime ?? time), 25)));
    previousTime = time;
    nativeFrame(nativeLoop);
  }

  window.classicFrames = {
    pause() {
      paused = true;
      // First settle Phaser's interpolation while still on the menu.
      for (let frame = 0; frame < 20; frame++) draw(frameDuration);
    },
    advance(frames) {
      for (let frame = 0; frame < frames; frame++) draw(frameDuration);
    },
    resume() { paused = false; },
  };
  nativeFrame(nativeLoop);
}

export async function prepareClassicDriver(page) {
  await page.addInitScript(installClassicDriver, { seed: carrierSeed, frameDuration: frameMs });
}

export async function pauseBattle(scope) {
  await scope.locator("body").evaluate(() => classicFrames.pause());
}

export async function resumeBattle(scope) {
  await scope.locator("body").evaluate(() => classicFrames.resume());
}

export async function advanceBattle(scope, ticks) {
  await scope.locator("body").evaluate((_, frames) => classicFrames.advance(frames), ticks * framesPerTick);
}

export async function startClassicSolo(page, scope = page) {
  const solo = scope.locator("#solo");
  const canvas = scope.locator("#arena canvas");
  await expect(scope.locator("#lobby")).toBeVisible();
  await expect(canvas).toHaveAttribute("role", "img");
  await page.bringToFront();
  // The iframe's initial focus resets Phaser's delta history.
  await solo.focus();
  await expect(solo).toBeFocused();
  await pauseBattle(scope);
  await solo.click();
  await expect(canvas).toBeVisible();
  await expect(scope.locator("#arena")).toBeFocused();
  await expect(scope.locator("#p1-lives")).toHaveText("3/3");
  await expect(scope.locator("#enemies")).toHaveText("20");
  await expect(scope.locator("#loadout")).toContainText("Amber Lv 1");
}

async function runRoute(page, scope, route, start, end) {
  for (let tick = start; tick < end;) {
    const leg = Math.floor(tick / ticksPerDirection);
    const next = Math.min(end, (leg + 1) * ticksPerDirection);
    const key = directions[route[leg]];
    await hold(page, key ? [key] : [], () => advanceBattle(scope, next - tick));
    tick = next;
  }
}

export async function collectClassicStar(page, scope = page, { onStart, onDrop } = {}) {
  const { FIRST_CARRIER_ROUTE: route } = await import("../tests/playthrough.js");
  const score = scope.locator("#score");
  const loadout = scope.locator("#loadout");
  const dropTick = 278;
  const pickupTick = 301;
  await page.keyboard.down("Space");
  try {
    await runRoute(page, scope, route, 0, 1);
    await onStart?.();
    await runRoute(page, scope, route, 1, dropTick - 1);
    const before = Number(await score.textContent());
    await runRoute(page, scope, route, dropTick - 1, dropTick);
    assert.equal(Number(await score.textContent()), before + 100);
    await expect(loadout).toContainText("Amber Lv 1");
    await onDrop?.();
    await runRoute(page, scope, route, dropTick, pickupTick - 1);
    await expect(loadout).toContainText("Amber Lv 1");
    await runRoute(page, scope, route, pickupTick - 1, pickupTick);
    await expect(loadout).toContainText("Amber Lv 2");
    await expect(loadout).not.toContainText("Star shield");
  } finally {
    await page.keyboard.up("Space");
  }
}

export async function savedSolo(scope) {
  return scope.locator("body").evaluate((_, key) => JSON.parse(localStorage.getItem(key)), soloSlot);
}

export async function saveSolo(scope, status) {
  const settings = scope.locator("#settings");
  if (await settings.getAttribute("open") === null) await settings.locator("summary").click();
  await scope.locator("#save-solo").click();
  await expect(scope.locator("#save-status")).toHaveText(status);
  return savedSolo(scope);
}
