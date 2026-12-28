import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { chromium, expect } from "@playwright/test";
import { startLocalRoom } from "../server/local.mjs";

import { checkThumbReach, controlPoint } from "./feedback.mjs";
import { checkConnected, checkRecovery, checkWaiting, hold, observe, openPlayer, selectMode, tank } from "./profile.mjs";
import { checkDefenseHud, checkDefenseResult, checkReconnectCounters, checkRoomStartingLives } from "./survival.mjs";
import { checkLocalCoop, retreatToFlanks } from "./upgrade.mjs";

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
    const initialTick = client.latest.tick;
    try {
      await expect(client.page.locator("main")).toHaveAttribute("data-phase", terminal, { timeout: 125_000 });
    } catch (error) {
      const { tick, baseAlive, players, enemies } = client.latest.state.battlefield;
      const tanks = [...players, ...enemies].map(({ id, x, y, lives }) => ({ id, x, y, lives }));
      console.error("Defense room terminal timeout", { initialTick, tick, baseAlive, tanks });
      throw error;
    }
  }
  const left = first.latest.state.battlefield;
  const right = second.latest.state.battlefield;
  assert.deepEqual(left, right);
  assert.ok(first.latest.gameResult?.over);
  assert.ok(second.latest.gameResult?.over);
  await Promise.all([first, second].map(async (client, index) => {
    await checkDefenseResult(client.page, left, `p${index + 1}`);
    await client.page.screenshot({ path: `.local/ironwood-coop-result-p${index + 1}.png` });
  }));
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
  assert.ok(first.latest.state.battlefield.players.every(player => player.level === 1 && !player.starShieldTicks));
  await expect(first.page.locator("main")).toHaveAttribute("data-phase", "playing");
  await expect(second.page.locator("main")).toHaveAttribute("data-phase", "playing");
  await checkRoomStartingLives([first, second]);
  assert.deepEqual([...first.errors, ...second.errors], []);
}

async function run(browser, local) {
  const first = await openPlayer(browser, local.origin, "coop", 0);
  const second = await openPlayer(browser, local.origin, "coop", 1, { width: 844, height: 390 });
  const started = performance.now();
  try {
    await checkLocalCoop(first.page);
    const { matchId } = await enterRoom(first, second);
    await checkRoomStartingLives([first, second]);
    await checkAction(first, second, "p1", "KeyW", "Space");
    await checkAction(second, first, "p2", "ArrowUp", "Enter");
    await checkLandscapeRoom(second, first);
    await Promise.all([
      first.page.screenshot({ path: ".local/ironwood-room-amber.png" }),
      second.page.screenshot({ path: ".local/ironwood-room-cyan.png" }),
    ]);
    console.log("Two room screenshots saved.");
    const spawned = first.latest.state.battlefield.classic.spawned;
    await checkRecovery(local, [first, second]);
    checkReconnectCounters([first, second], spawned);
    assert.ok(tank(first, "p1").lastFireSeq > 0, "Reconnect preserves the seat’s fired input");
    await checkDefenseHud(first.page, first.latest.state.battlefield, "p1");
    await retreatToFlanks([first, second]);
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
