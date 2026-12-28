import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { chromium, expect } from "@playwright/test";
import { startLocalRoom } from "../server/local.mjs";

import { checkThumbReach, controlPoint } from "./feedback.mjs";
import { checkConnected, checkRecovery, checkWaiting, hold, observe, openPlayer, selectMode, tank } from "./profile.mjs";
import { checkLocalUpgrades, checkUpgrade, collectDefenseStars } from "./upgrade.mjs";

async function enterRoom(first, second) {
  await selectMode(first);
  await checkWaiting(first);
  await selectMode(second);
  return checkConnected([first, second]);
}

async function checkAction(player, observer, seat, moveKey, fireKey) {
  const { y, lastFireSeq } = tank(player, seat);
  await player.page.bringToFront();
  await hold(player.page, [moveKey], async () => {
    await expect.poll(() => tank(observer, seat)?.y).toBeLessThan(y);
  });
  await expect.poll(() => tank(player, seat)?.dir).toBe("up");
  await hold(player.page, [fireKey], async () => {
    await expect.poll(() => tank(observer, seat)?.lastFireSeq).toBeGreaterThan(lastFireSeq);
  });
  await expect.poll(() => tank(player, seat)?.lastFireSeq).toBeGreaterThan(lastFireSeq);
}

async function checkLandscapeRoom(player, observer) {
  const { page, viewport } = player;
  await checkThumbReach(page, viewport);
  const { y, lastFireSeq } = tank(player, "p2");
  const up = page.getByRole("button", { name: "Move up" });
  const fire = page.getByRole("button", { name: "Fire" });
  const touchPoints = [await controlPoint(up, 1), await controlPoint(fire, 2)];
  const session = await page.context().newCDPSession(page);
  try {
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints });
    await Promise.all([
      observe(() => tank(observer, "p2")?.y).toBeLessThan(y),
      observe(() => tank(observer, "p2")?.lastFireSeq).toBeGreaterThan(lastFireSeq),
    ]);
    await page.screenshot({ path: ".local/ironwood-room-landscape-844.png" });
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(page.locator(".touch [data-held]")).toHaveCount(0);
  } finally {
    await session.detach();
  }
}

async function checkTerminal(first, second, started) {
  const terminal = /^(won|lost)$/;
  for (const client of [first, second]) {
    await expect(client.page.locator("main")).toHaveAttribute("data-phase", terminal, { timeout: 125_000 });
  }
  const left = first.latest.state.battlefield;
  const right = second.latest.state.battlefield;
  assert.deepEqual(left, right);
  assert.ok(first.latest.gameResult?.over);
  assert.ok(second.latest.gameResult?.over);
  const score = String(left.score).padStart(4, "0");
  for (const client of [first, second]) {
    const title = left.phase === "won" ? "Depot defended" : "Mission lost";
    await expect(client.page.locator("#mission-title")).toHaveText(title);
    await expect(client.page.locator("#score")).toHaveText(score);
  }
  console.log("First room result", {
    phase: left.phase, score: left.score, tick: left.tick, elapsedSeconds: Math.round((performance.now() - started) / 1000),
  });
}

async function checkRematch(first, second, originalMatch) {
  await Promise.all([first.page.locator("#menu").click(), second.page.locator("#menu").click()]);
  for (const client of [first, second]) {
    client.latest = undefined;
    client.allocation = undefined;
  }
  const rematch = await enterRoom(first, second);
  assert.notEqual(rematch.matchId, originalMatch);
  assert.ok(first.latest.state.battlefield.players.every(player => player.level === 1));
  await expect(first.page.locator("main")).toHaveAttribute("data-phase", "playing");
  await expect(second.page.locator("main")).toHaveAttribute("data-phase", "playing");
  assert.deepEqual([...first.errors, ...second.errors], []);
}

async function run(browser, local) {
  const first = await openPlayer(browser, local.origin, "coop", 0);
  const second = await openPlayer(browser, local.origin, "coop", 1, { width: 844, height: 390 });
  const started = performance.now();
  try {
    await checkLocalUpgrades(first.page);
    const { matchId } = await enterRoom(first, second);
    await checkAction(first, second, "p1", "KeyW", "Space");
    await checkAction(second, first, "p2", "ArrowUp", "Enter");
    await checkLandscapeRoom(second, first);
    await collectDefenseStars([first, second]);
    await Promise.all([
      first.page.screenshot({ path: ".local/ironwood-room-amber.png" }),
      second.page.screenshot({ path: ".local/ironwood-room-cyan.png" }),
    ]);
    console.log("Two room screenshots saved.");
    await checkRecovery(local, [first, second]);
    await checkUpgrade([first, second], first, "p1", "star");
    await checkTerminal(first, second, started);
    await checkRematch(first, second, matchId);
  } finally {
    await Promise.all([first.context.close(), second.context.close()]);
  }
}

await mkdir(".local", { recursive: true });
const local = await startLocalRoom();
let browser;
try {
  browser = await chromium.launch();
  await run(browser, local);
  console.log("Room keyboard movement and fire, same-seat reconnect, shared result and new match passed.");
} finally {
  await browser?.close();
  await local.close();
}
