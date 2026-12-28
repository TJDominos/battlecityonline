import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { checkShortTap, checkThumbReach, colorCenter, controlPoint } from "./feedback.mjs";

const ITEMS = [
  ["star", [255, 224, 120]], ["helmet", [180, 220, 157]], ["shovel", [233, 214, 177]],
  ["grenade", [255, 188, 135]], ["clock", [182, 235, 237]], ["life", [255, 177, 187]],
];
const CLASSIC = { spawned: 4, freezeTicks: 57, shovelTicks: 426 };
const ENEMIES = [
  { id: "e4", x: 96, y: 104, dir: "down", lives: 1, cooldown: 0, carrier: true },
  { id: "e3", x: 160, y: 104, dir: "down", lives: 1, cooldown: 0 },
];

async function setFixture(page, fixture) {
  await page.evaluate(value => { window.viewportFixture = value; }, fixture);
}

async function expectTimers(page) {
  await expect(page.locator("#defense-timers")).toHaveText("Clock 2.9s · Shovel 21.3s");
  await expect(page.locator("#loadout > span:visible").filter({ hasText: "Clock" })).toHaveCount(1);
}

async function checkGuide(page, touch = false) {
  const button = page.locator("#classic-help");
  const guide = page.locator("#classic-guide");
  await expect(button).toBeVisible();
  await expect(page.locator("#upgrade-help")).toBeHidden();
  if (touch) await button.tap();
  else {
    await button.focus();
    await page.keyboard.press("Enter");
  }
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await expect(guide).toBeVisible();
  const close = guide.getByRole("button", { name: "Close guide" });
  await expect(close).toBeFocused();
  await expect(close).toBeInViewport({ ratio: 1 });
  await expect(guide.locator("li").last()).toBeInViewport({ ratio: 1 });
  await expect(guide.locator("p")).toHaveText("Destroy a flashing red tank to reveal a power-up.");
  await expect(guide.locator("li b")).toHaveText(["Star.", "Helmet.", "Shovel.", "Grenade.", "Clock.", "Extra life."]);
  const pixels = await guide.locator("canvas").evaluateAll(canvases => canvases.map(canvas => {
    const ink = canvas.getContext("2d");
    const { data } = ink.getImageData(0, 0, canvas.width, canvas.height);
    return [...new Set(Array.from({ length: data.length / 4 }, (_, index) =>
      data.slice(index * 4, index * 4 + 4)).filter(pixel => pixel[3]).map(pixel => pixel.slice(0, 3).join(",")))];
  }));
  ITEMS.forEach(([, color], index) => assert.ok(pixels[index].includes(color.join(","))));
  const tank = guide.locator('[data-pickup="life"]');
  const silhouette = await tank.evaluate(canvas => {
    const ink = canvas.getContext("2d");
    return [[4, 0], [1, 0], [1, 7], [4, 7], [7, 7]].map(([x, y]) => ink.getImageData(x, y, 1, 1).data[3]);
  });
  assert.deepEqual(silhouette, [255, 0, 255, 0, 255], "Extra-life sprite has a barrel and separated tracks");
}

async function checkBattlefield(page) {
  for (const [index, [, color]] of ITEMS.entries()) {
    await expect.poll(() => colorCenter(page, color, { x: 34 + index * 64, y: 195, width: 29, height: 29 })).not.toBeNull();
  }
  const carrier = { x: 84, y: 91, width: 24, height: 25 };
  const ordinary = { ...carrier, x: 148 };
  const flashSampling = { intervals: [60], timeout: 2500 };
  await expect.poll(() => colorCenter(page, [255, 230, 187], carrier), flashSampling).not.toBeNull();
  await expect.poll(() => colorCenter(page, [255, 149, 144], carrier), flashSampling).not.toBeNull();
  await expect.poll(() => colorCenter(page, [242, 155, 119], ordinary)).not.toBeNull();
  await expect.poll(() => colorCenter(page, [255, 180, 170], { x: 91, y: 83, width: 10, height: 7 })).not.toBeNull();
  await expect.poll(() => colorCenter(page, [182, 235, 237], { x: 149, y: 114, width: 22, height: 8 })).not.toBeNull();
  await expect.poll(() => colorCenter(page, [180, 220, 157], { x: 161, y: 395, width: 5, height: 10 })).not.toBeNull();
  await expect.poll(() => colorCenter(page, [255, 220, 117], { x: 127, y: 405, width: 4, height: 4 })).not.toBeNull();
  await expect.poll(() => colorCenter(page, [182, 235, 237], { x: 142, y: 288, width: 5, height: 5 })).not.toBeNull();
}

export async function checkClassicSolo(page, checkLayout) {
  await page.locator("#solo").click();
  await setFixture(page, {
    classic: CLASSIC, enemies: ENEMIES, remaining: 16,
    players: [{ level: 4, lives: 4, helmetTicks: 212, starShieldTicks: 57, armor: true, rapidTicks: 120 }],
    pickups: ITEMS.map(([kind], index) => ({ kind, x: 48 + index * 64, y: 208, ttl: 120 })),
    bullets: [{ x: 144, y: 290, dir: "up", owner: "p1", level: 4 }],
  });
  await expect(page.locator("#p1-lives")).toHaveText("4");
  await expect(page.locator("#loadout-primary")).toHaveText("Amber Lv 4 · Breaks steel · Helmet 10.6s");
  await expectTimers(page);
  await checkLayout();
  await checkBattlefield(page);
  await page.screenshot({ path: ".local/ironwood-classic-solo.png" });
  await checkGuide(page);
  await page.screenshot({ path: ".local/ironwood-classic-guide.png", fullPage: true });
  await page.keyboard.press("Space");
  await expectGuideClosed(page);
  await expect(page.locator("#arena")).toBeFocused();
  await setFixture(page, { classic: { ...CLASSIC, freezeTicks: 0, shovelTicks: 1 }, enemies: ENEMIES,
    players: [{ level: 2, lives: 2, helmetTicks: 1 }], pickups: [], bullets: [] });
  await expect(page.locator("#p1-lives")).toHaveText("2/3");
  await expect(page.locator("#loadout-primary")).toHaveText("Amber Lv 2 · Fast shells · Helmet 0.1s");
  await expect(page.locator("#defense-timers")).toHaveText("Shovel 0.1s");
  await expect.poll(() => colorCenter(page, [182, 235, 237], { x: 149, y: 114, width: 22, height: 8 })).toBeNull();
  await setFixture(page, { classic: { ...CLASSIC, freezeTicks: 0, shovelTicks: 0 }, enemies: [],
    players: [{ level: 1, helmetTicks: 0 }] });
  await expect(page.locator("#loadout-primary")).toHaveText("Amber Lv 1");
  await expect(page.locator("#defense-timers")).toBeHidden();
  await expect.poll(() => colorCenter(page, [180, 220, 157], { x: 161, y: 395, width: 5, height: 10 })).toBeNull();
  await setFixture(page, undefined);
  await checkShortTap(page);
  await page.locator("#classic-help").click();
  await expect(page.locator("#classic-help")).toHaveAttribute("aria-expanded", "true");
  await page.locator("#menu").click();
  await expect(page.locator("#classic-help")).toBeHidden();
  await expectGuideClosed(page);
}

export async function checkClassicCoop(page, viewport, checkLayout) {
  await page.locator("#coop").tap();
  await setFixture(page, {
    classic: CLASSIC, enemies: ENEMIES, remaining: 16,
    players: [{ lives: 4, level: 4, helmetTicks: 212 }, { lives: 3, level: 3, helmetTicks: 140 }],
    score: 69_900, coopScores: { bySeat: { p1: 68_000, p2: 1_900 }, unassigned: 0 },
  });
  await expect(page.locator("#score")).toHaveText("69900");
  await expect(page.locator("#coop-scores dd")).toHaveText(["68,000", "1,900"]);
  await expect(page.locator("#loadout-primary")).toHaveText("Amber Lv 4 · Breaks steel · Helmet 10.6s");
  await expect(page.locator("#loadout-secondary")).toHaveText("Cyan Lv 3 · Double shot · Helmet 7.0s");
  await expectTimers(page);
  await expect(page.locator("#touch-controls .touch-pad:visible")).toHaveCount(2);
  await checkLayout();
  if (viewport.width > viewport.height) {
    await checkThumbReach(page, viewport);
    await checkBuffedTouch(page);
  }
  await page.screenshot({ path: `.local/ironwood-classic-${viewport.width}x${viewport.height}.png` });
  const up = page.getByRole("button", { name: "Move up", exact: true }).first();
  const before = await up.boundingBox();
  await checkGuide(page, true);
  await page.getByRole("button", { name: "Close guide" }).tap();
  await expectGuideClosed(page);
  await expect(page.locator("#arena")).toBeFocused();
  assert.deepEqual(await up.boundingBox(), before, "Closing the guide returns touch controls to their prior position");
  await assertTouchTarget(up);
}

async function expectGuideClosed(page) {
  await expect(page.locator("#classic-help")).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("#classic-guide")).toBeHidden();
}

async function checkBuffedTouch(page) {
  const pad = page.locator(".touch-pad").first();
  const up = pad.getByRole("button", { name: "Move up", exact: true });
  const fire = pad.getByRole("button", { name: "Fire", exact: true });
  const touchPoints = [await controlPoint(up, 1), await controlPoint(fire, 2)];
  const client = await page.context().newCDPSession(page);
  try {
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints });
    await expect(up).toHaveAttribute("data-held", "true");
    await expect(fire).toHaveAttribute("data-held", "true");
  } finally {
    await client.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    await client.detach();
  }
}

async function assertTouchTarget(button) {
  assert.ok(await button.evaluate(node => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return document.elementFromPoint(x + width / 2, y + height / 2) === node;
  }), "Open guide does not cover the D-pad");
}

export async function checkClassicRoom(page, checkLayout) {
  await page.locator("#coop4").tap();
  await page.evaluate(() => window.connectTestRoom());
  await page.evaluate(classic => window.publishTestRoom({
    classic: { ...classic, pendingDrops: 1 }, remaining: 22, pickups: [{ kind: "life", x: 208, y: 176, ttl: 120 }],
  }, false, { lives: 4, level: 3, helmetTicks: 90, armor: false, starShieldTicks: 0, rapidTicks: 0, pickupTicks: 0 }),
  CLASSIC);
  await expect(page.locator("#p1-lives")).toHaveText("4");
  await expect(page.locator("#team-lives")).toHaveText("13");
  await expect(page.locator("#enemies")).toHaveText("22");
  await expect(page.locator("#loadout-primary")).toHaveText("Violet Lv 3 · Double shot · Helmet 4.5s");
  await expect(page.locator("#defense-timers")).toHaveText("Clock 2.9s · Shovel 21.3s · Drops queued 1");
  await expect(page.locator("#loadout-secondary")).toBeHidden();
  await expect(page.locator("#classic-help")).toBeVisible();
  await checkLayout();
  await page.screenshot({ path: ".local/ironwood-classic-room.png" });
  await page.evaluate(() => window.publishTestRoom());
  await expect(page.locator("#p1-lives")).toHaveText("3/3");
  await expect(page.locator("#defense-timers")).toBeHidden();
  await expect(page.locator("#classic-help")).toBeHidden();
  await expect(page.locator("#upgrade-help")).toBeVisible();
}
