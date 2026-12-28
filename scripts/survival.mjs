import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";
import { startLocalRoom } from "../server/local.mjs";
import { colorCenter } from "./feedback.mjs";
import { hold, observe, openPlayer } from "./profile.mjs";

const slot = "ironwood.progress.auto";
const lossTimeout = 90_000;
const shell = [255, 241, 212];
const laneAboveAmber = { x: 131, y: 270, width: 26, height: 60 };

async function checkPersonalLives(page, lives, label) {
  await expect(page.locator("#p1-lives-label")).toHaveText(label);
  await expect(page.locator("#p1-lives")).toBeVisible();
  await expect(page.locator("#p1-lives")).toHaveText(`${lives}/3`);
}

export async function checkDefenseHud(page, state, seat) {
  const own = state.players.find(player => player.id === (seat ?? "p1"));
  assert.ok(own);
  await checkPersonalLives(page, own.lives, seat ? "Your lives" : "Lives");
  if (seat) {
    const teamLives = state.players.reduce((sum, player) => sum + player.lives, 0);
    await expect(page.locator("#team-lives")).toBeVisible();
    await expect(page.locator("#team-lives")).toHaveText(String(teamLives));
  }
}

export async function checkRoomStartingLives(clients) {
  await Promise.all(clients.map(async (client, index) => {
    const state = client.latest.state.battlefield;
    assert.equal(state.players.length, clients.length);
    assert.ok(state.players.every(player => player.lives === 3));
    await checkDefenseHud(client.page, state, `p${index + 1}`);
  }));
}

export async function checkDefenseResult(page, state, seat) {
  const lost = state.phase === "lost";
  await checkDefenseHud(page, state, seat);
  await expect(page.locator("#mission-title")).toHaveText(lost ? "Mission lost" : "Depot defended");
  await expect(page.locator("#score")).toHaveText(String(state.score).padStart(4, "0"));
  await expect(page.locator("#enemies")).toHaveText(String(state.enemies.length + state.remaining).padStart(2, "0"));
  await expect(page.locator("#base-status")).toHaveText(state.baseAlive ? "Base secure" : "Base lost");
  if (lost) {
    const reasons = [];
    if (!state.baseAlive) reasons.push("Enemy fire destroyed your base.");
    if (state.players.every(player => player.lives === 0)) {
      reasons.push(seat ? "Your team ran out of lives." : "You ran out of lives.");
    }
    assert.ok(reasons.length > 0);
    await expect(page.locator("#mission-text")).toHaveText(reasons.join(" "));
  }
}

async function secondsRemaining(loadout) {
  const match = (await loadout.textContent()).match(/Star shield (\d\.\d)s/);
  return Number(match?.[1] ?? 0);
}

async function checkLiveStar(page) {
  const loadout = page.locator("#loadout");
  await hold(page, ["KeyW"], () => observe(() => secondsRemaining(loadout)).toBeGreaterThanOrEqual(2.8));
  await expect(loadout).toContainText("Amber Lv 2");
  assert.equal(await colorCenter(page, shell, laneAboveAmber), null);
  await page.keyboard.press("Space");
  await observe(() => colorCenter(page, shell, laneAboveAmber)).not.toBeNull();
  const afterFiring = await secondsRemaining(loadout);
  assert.ok(afterFiring > 0 && afterFiring <= 3, "A fired shot leaves the star shield active");
  await page.screenshot({ path: ".local/ironwood-solo-star-active.png" });
  await observe(async () => {
    const seconds = await secondsRemaining(loadout);
    return seconds > 0 && seconds < afterFiring;
  }).toBe(true);
  await expect(loadout).not.toContainText("Star shield");
  await expect(loadout).toContainText("Amber Lv 2");
  await expect(page.locator("#p1-lives")).toHaveText("3/3");
  await page.screenshot({ path: ".local/ironwood-solo-star-expired.png" });
}

async function savedSoloState(page) {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key))?.data.state, slot);
}

async function checkLiveSolo(client) {
  const { page } = client;
  await page.locator("#solo").click();
  await checkPersonalLives(page, 3, "Lives");
  await page.screenshot({ path: ".local/ironwood-solo-lives-start.png" });
  await checkLiveStar(page);
  await expect(page.locator("main")).toHaveAttribute("data-phase", "lost", { timeout: lossTimeout });
  await observe(async () => (await savedSoloState(page))?.phase).toBe("lost");
  const state = await savedSoloState(page);
  await checkDefenseResult(page, state);
  await page.screenshot({ path: ".local/ironwood-solo-live-loss.png" });
  await page.locator("#restart").click();
  await expect(page.locator("main")).toHaveAttribute("data-phase", "playing");
  await expect(page.locator("#p1-lives")).toHaveText("3/3");
  await expect(page.locator("#loadout")).not.toContainText("Star shield");
  assert.deepEqual(client.errors, []);
  console.log("Live solo shield, fire, expiry, defeat and restart passed", {
    tick: state.tick, lives: state.players[0].lives, score: state.score,
    enemies: state.enemies.length + state.remaining, baseAlive: state.baseAlive,
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const local = await startLocalRoom();
  let browser;
  try {
    browser = await chromium.launch();
    await checkLiveSolo(await openPlayer(browser, local.origin, "coop", 0));
  } finally {
    await browser?.close();
    await local.close();
  }
}
