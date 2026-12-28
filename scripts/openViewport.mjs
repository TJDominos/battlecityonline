import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { checkThumbReach, controlPoint } from "./feedback.mjs";
import { observe } from "./profile.mjs";
import { tank } from "./openProfiles.mjs";

export const evidence = ".local/campaign";

export function capture(profile, name) {
  const { width, height } = profile.viewport;
  return profile.page.screenshot({ path: `${evidence}/open-${name}-${width}x${height}.png` });
}

async function checkWidth(page) {
  const { visible, content } = await page.evaluate(() => ({
    visible: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
  }));
  assert.ok(content <= visible, "No horizontal overflow");
}

export async function captureTitle(profile) {
  await checkWidth(profile.page);
  await expect(profile.page.locator("#open-lobby")).toBeInViewport();
  await capture(profile, "title");
}

export async function captureLobby(profile) {
  const { page } = profile;
  await checkWidth(page);
  await expect(page.locator("#settings")).toBeVisible();
  await expect(page.locator("#lobby-back")).toBeInViewport();
  for (const mode of ["coop", "coop4", "duel", "teams"]) {
    const button = page.locator(`[data-queue-mode="${mode}"]`);
    await expect(button).toBeVisible();
    assert.ok(await button.evaluate(node => node.scrollWidth <= node.clientWidth), "Mode fits its tile");
  }
  await capture(profile, "lobby");
}

function overlaps(first, second) {
  return first.x < second.x + second.width && first.x + first.width > second.x
    && first.y < second.y + second.height && first.y + first.height > second.y;
}

export async function checkMatchLayout(profile) {
  const { page, viewport, touch } = profile;
  await checkWidth(page);
  const selectors = ["#arena canvas", ".hud", "#settings"];
  if (touch) selectors.push("#touch-controls");
  const [board, hud, settings, controls] = await Promise.all(
    selectors.map(selector => page.locator(selector).boundingBox()),
  );
  for (const box of [board, hud, settings]) {
    assert.ok(box && box.x >= 0 && box.x + box.width <= viewport.width, "Board, HUD and settings fit horizontally");
  }
  assert.ok(hud.y >= 0 && hud.y + hud.height <= viewport.height, "HUD fits vertically");
  if (touch) {
    assert.ok(controls && controls.y + controls.height <= viewport.height, "Touch controls fit vertically");
    const buttons = await page.locator("#touch-controls button:visible").all();
    for (const button of buttons) {
      const box = await button.boundingBox();
      assert.ok(box && !overlaps(box, hud) && !overlaps(box, settings), "HUD and settings leave touch targets clear");
    }
  }
}

export async function checkTouchBattle(profile, observer, seat) {
  const { page, viewport, context } = profile;
  await checkThumbReach(page, viewport);
  const { y, lastFireSeq } = tank(profile, seat);
  const up = page.getByRole("button", { name: "Move up" });
  const fire = page.getByRole("button", { name: "Fire", exact: true });
  const touchPoints = [await controlPoint(up, 1), await controlPoint(fire, 2)];
  const session = await context.newCDPSession(page);
  try {
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints });
    await Promise.all([
      observe(() => tank(observer, seat)?.y).toBeLessThan(y),
      observe(() => tank(observer, seat)?.lastFireSeq).toBeGreaterThan(lastFireSeq),
    ]);
    await capture(profile, "touch");
  } finally {
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await session.detach();
  }
  await expect(page.locator("#touch-controls [data-held]")).toHaveCount(0);
}

export async function checkSafeArea(profile) {
  const { context, page, viewport } = profile;
  const session = await context.newCDPSession(page);
  const insets = { top: 8, left: 28, right: 24, bottom: 12 };
  const override = values => session.send("Emulation.setSafeAreaInsetsOverride", { insets: values });
  try {
    await override(insets);
    await checkMatchLayout(profile);
    await checkThumbReach(page, viewport);
    const cabinet = await page.locator("main").evaluate(main => ({
      left: main.getBoundingClientRect().left,
      bottom: Number.parseFloat(getComputedStyle(main).paddingBottom),
    }));
    assert.ok(cabinet.left >= insets.left && cabinet.bottom >= insets.bottom, "Room HUD respects safe-area insets");
    await capture(profile, "safe-landscape");
  } finally {
    await override({ top: 0, left: 0, right: 0, bottom: 0 });
    await session.detach();
  }
}
