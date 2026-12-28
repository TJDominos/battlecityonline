import assert from "node:assert/strict";
import { expect } from "@playwright/test";

export const AMBER = [249, 216, 119];
export const CYAN = [162, 228, 222];
const SHELL = [255, 241, 212];
const STAR = [255, 224, 120];

export async function colorCenter(page, color, region = {}) {
  return page.locator("#arena canvas").evaluate((canvas, { palette, region }) => {
    const { x = 0, y = 0, width = canvas.width, height = canvas.height } = region;
    const context = canvas.getContext("2d");
    const { data } = context.getImageData(x, y, width, height);
    let sumX = 0;
    let sumY = 0;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] !== palette[0] || data[i + 1] !== palette[1] || data[i + 2] !== palette[2]) continue;
      sumX += (i / 4) % width;
      sumY += Math.floor(i / 4 / width);
      count++;
    }
    return count ? { x: x + sumX / count, y: y + sumY / count } : null;
  }, { palette: color, region });
}

export async function checkShortTap(page) {
  await expect.poll(() => colorCenter(page, AMBER)).not.toBeNull();
  const before = await colorCenter(page, AMBER);
  assert.ok(before);
  await page.keyboard.press("KeyW");
  await expect.poll(async () => (await colorCenter(page, AMBER))?.y ?? Infinity).toBeLessThan(before.y - 1);
  await page.keyboard.press("Space");
  await expect.poll(() => colorCenter(page, SHELL, { x: 131, y: 270, width: 26, height: 117 })).not.toBeNull();
}

export async function checkNativeSlider(page) {
  await page.evaluate(() => {
    const slider = document.createElement("input");
    slider.id = "test-slider";
    slider.type = "range";
    slider.value = "40";
    document.querySelector("#match-buttons").append(slider);
  });
  const slider = page.locator("#test-slider");
  await slider.focus();
  await page.keyboard.press("ArrowRight");
  await expect(slider).toHaveValue("41");
  await slider.evaluate(input => input.remove());
  await page.locator("#arena").focus();
}

export async function controlPoint(button, id) {
  const bounds = await button.boundingBox();
  assert.ok(bounds, "Touch control is rendered");
  return { id, x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
}

export async function checkTouchInput(page) {
  const up = page.getByRole("button", { name: "Move up" });
  const left = page.getByRole("button", { name: "Move left" });
  const fire = page.getByRole("button", { name: "Fire", exact: true });
  await expect.poll(() => colorCenter(page, AMBER)).not.toBeNull();
  const start = await colorCenter(page, AMBER);
  assert.ok(start);
  const client = await page.context().newCDPSession(page);
  const moveFinger = await controlPoint(up, 1);
  const fireFinger = await controlPoint(fire, 2);
  try {
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [moveFinger, fireFinger] });
    await expect(up).toHaveAttribute("data-held", "true");
    await expect(fire).toHaveAttribute("data-held", "true");
    await expect.poll(async () => (await colorCenter(page, AMBER))?.y ?? Infinity).toBeLessThan(start.y - 4);
    await expect.poll(() => colorCenter(page, SHELL, { x: 131, y: 260, width: 26, height: 105 })).not.toBeNull();
    await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [await controlPoint(left, 1), fireFinger] });
    await expect(up).not.toHaveAttribute("data-held", "true");
    await expect(left).toHaveAttribute("data-held", "true");
    await expect(fire).toHaveAttribute("data-held", "true");
    await expect.poll(async () => (await colorCenter(page, AMBER))?.x ?? Infinity).toBeLessThan(start.x - 4);
    await client.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    await expect(page.locator(".touch [data-held]")).toHaveCount(0);
    await checkBlur(page, client, moveFinger);
  } finally {
    await client.detach();
  }
}

async function checkBlur(page, client, moveFinger) {
  await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [moveFinger] });
  await expect(page.locator(".touch [data-held]")).toHaveCount(1);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(page.locator(".touch [data-held]")).toHaveCount(0);
  await client.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
  // Let sprite interpolation finish and confirm subsequent simulation ticks are neutral.
  await page.waitForTimeout(100);
  const settled = await colorCenter(page, AMBER);
  await page.waitForTimeout(120);
  assert.deepEqual(await colorCenter(page, AMBER), settled);
}

export async function checkPickupArt(page) {
  for (const [x, color] of [[144, STAR], [208, [189, 239, 245]], [272, [240, 223, 170]]]) {
    await expect.poll(() => colorCenter(page, color, { x: x - 8, y: 193, width: 16, height: 21 })).not.toBeNull();
  }
  await expect(page.locator("#loadout")).toContainText("Cyan 2 Lv 2");
  await expect(page.locator("#loadout")).toContainText("Armor ready · Star shield 2.9s · Spawn shield 1.0s · Rapid 6.0s");
  await expect.poll(() => starOutline(page, 192, 48)).not.toBeNull();
}

function starOutline(page, x, y) {
  return colorCenter(page, STAR, { x: x - 18, y: y - 7, width: 3, height: 14 });
}

export async function checkDefenseOutcome(page, reason, base, lives) {
  await expect(page.locator("#mission-title")).toHaveText("Mission lost");
  await expect(page.locator("#mission-text")).toHaveText(reason);
  await expect(page.locator("#mission-text")).toBeInViewport();
  await expect(page.locator("#p1-lives")).toHaveText(lives);
  await expect(page.locator("#base-status")).toHaveText(base);
  await expect(page.locator("#score")).toHaveText("0600");
  await expect(page.locator("#enemies")).toHaveText("05");
}

export async function checkSoloFeedback(page) {
  await page.locator("#solo").click();
  const loadout = page.locator("#loadout");
  await page.evaluate(() => {
    window.viewportFixture = { classic: undefined, enemies: [], players: [{ level: 2, lives: 1, starShieldTicks: 57 }] };
  });
  await expect(loadout).toContainText("Amber Lv 2 · Armor off · Star shield 2.9s");
  await expect(page.locator("#p1-lives")).toHaveText("1/3");
  await expect.poll(() => starOutline(page, 144, 400)).not.toBeNull();
  await page.screenshot({ path: ".local/ironwood-solo-star-shield.png" });
  await page.evaluate(() => { window.viewportFixture.players[0].starShieldTicks = 1; });
  await expect(loadout).toContainText("Star shield 0.1s");
  await page.evaluate(() => { window.viewportFixture.players[0].starShieldTicks = undefined; });
  await expect(loadout).not.toContainText("Star shield");
  await expect.poll(() => starOutline(page, 144, 400)).toBeNull();
  await page.evaluate(() => {
    window.viewportFixture = { classic: undefined, phase: "lost", score: 600, remaining: 5, players: [{ lives: 0 }] };
  });
  await checkDefenseOutcome(page, "You ran out of lives.", "Base secure", "0/3");
  await page.screenshot({ path: ".local/ironwood-solo-no-lives.png" });
  await page.evaluate(() => {
    window.viewportFixture = {
      classic: undefined, phase: "lost", baseAlive: false, score: 600, enemies: [], remaining: 5, players: [{ lives: 0 }],
    };
  });
  await page.locator("#restart").click();
  await checkDefenseOutcome(page, "Enemy fire destroyed your base. You ran out of lives.", "Base lost", "0/3");
}

export async function checkLocalBuffs(page) {
  await page.locator("#coop").tap();
  await page.evaluate(() => {
    window.viewportFixture = { classic: undefined, enemies: [], players: [
      { level: 3, armor: true, starShieldTicks: 60, rapidTicks: 120 },
      { level: 2, armor: true, starShieldTicks: 34, rapidTicks: 70 },
    ] };
  });
  await expect(page.locator("#loadout-primary")).toHaveText("Amber Lv 3 · Armor ready · Star shield 3.0s · Rapid 6.0s");
  await expect(page.locator("#loadout-secondary")).toHaveText("Cyan Lv 2 · Armor ready · Star shield 1.7s · Rapid 3.5s");
  await expect(page.locator("#touch-controls .touch-pad:visible")).toHaveCount(2);
}

async function immediateInputs(page) {
  return page.evaluate(() => window.testRoomInputs.filter(input => input.immediate));
}

export async function checkRoomTransitions(page) {
  await page.keyboard.down("KeyW");
  await expect.poll(async () => (await immediateInputs(page)).at(-1)?.dir).toBe("up");
  await page.keyboard.down("KeyD");
  await expect.poll(async () => (await immediateInputs(page)).at(-1)?.dir).toBe("right");
  await page.evaluate(() => window.ackTestRoomInput());
  await page.keyboard.up("KeyD");
  await expect.poll(async () => (await immediateInputs(page)).at(-1)?.dir).toBe("up");
  await page.keyboard.press("Space");
  await expect.poll(async () => (await immediateInputs(page)).slice(-2).map(input => [input.fire, input.fireSeq]))
    .toEqual([[true, 1], [false, 1]]);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect.poll(async () => (await immediateInputs(page)).at(-1)?.dir).toBeNull();
  await page.keyboard.up("KeyW");
}

export async function checkThumbReach(page, viewport) {
  const bounds = await page.locator("#arena").boundingBox();
  assert.ok(bounds, "Landscape battlefield is visible");
  assert.ok(Math.abs(bounds.x + bounds.width / 2 - viewport.width / 2) <= 12, "Battlefield is centered");
  for (const element of await page.locator(".hud, #loadout").all()) {
    const box = await element.boundingBox();
    assert.ok(box && box.y + box.height <= viewport.height - 5,
      "Landscape HUD and loadout fit: " + JSON.stringify({ box, viewport }));
  }
  const height = await page.evaluate(() => document.body.scrollHeight);
  assert.ok(height <= viewport.height, "Landscape match fits without scrolling");
  const pads = await page.locator(".touch-pad:visible").all();
  assert.ok(pads.length);
  for (const pad of pads) {
    const directions = await pad.locator(".dpad button").all();
    const fire = await controlPoint(pad.getByRole("button", { name: "Fire" }), 2);
    assert.ok(fire.x > bounds.x + bounds.width && viewport.width - fire.x <= 90, "Fire is in the right grip");
    for (const direction of directions) {
      const point = await controlPoint(direction, 1);
      assert.ok(point.x < bounds.x && point.x <= 190, "Every direction is within the left grip");
      assert.ok(Math.abs(point.y - fire.y) <= 50, "Both grips rest at the same height");
    }
  }
  const reachable = await page.locator(".touch-pad:visible button").evaluateAll(buttons =>
    buttons.every(button => {
      const { x, y, width, height } = button.getBoundingClientRect();
      return width >= 44 && height >= 44 && document.elementFromPoint(x + width / 2, y + height / 2) === button;
    }));
  assert.ok(reachable, "All thumb targets are at least 44px and unobstructed");
}
