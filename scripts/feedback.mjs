import assert from "node:assert/strict";
import { expect } from "@playwright/test";

export const AMBER = [249, 216, 119];
export const CYAN = [162, 228, 222];
const SHELL = [255, 241, 212];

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

async function controlPoint(button, id) {
  const bounds = await button.boundingBox();
  assert.ok(bounds, "Touch control is rendered");
  return { id, x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
}

export async function checkTouchInput(page) {
  const up = page.getByRole("button", { name: "Move up" });
  const left = page.getByRole("button", { name: "Move left" });
  const fire = page.getByRole("button", { name: "Fire", exact: true });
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
  for (const [x, color] of [[144, [255, 224, 120]], [208, [189, 239, 245]], [272, [240, 223, 170]]]) {
    await expect.poll(() => colorCenter(page, color, { x: x - 8, y: 193, width: 16, height: 21 })).not.toBeNull();
  }
  await expect(page.locator("#loadout")).toContainText("Cyan 2 Lv 2");
  await expect(page.locator("#loadout")).toContainText("Armor ready · Shielded · Rapid 6.0s");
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
