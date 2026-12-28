import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { preview } from "vite";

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

await mkdir(".local", { recursive: true });
const server = await preview({ configFile: false, preview: { host: "127.0.0.1", port: 0 } });
try {
  const address = server.httpServer.address();
  assert.ok(address && typeof address === "object");
  const origin = "http://127.0.0.1:" + address.port;
  const browser = await chromium.launch();
  try {
    await checkPage(browser, origin, desktop, false, checkDesktop);
    await checkPage(browser, origin, laptop, false, page => checkLayout(page, laptop));
    await checkPage(browser, origin, mobile, true, checkMobile);
    console.log("Desktop keyboard and mobile touch scenarios passed.");
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
