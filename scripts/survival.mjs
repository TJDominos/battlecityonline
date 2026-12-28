import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";
import { startLocalRoom } from "../server/local.mjs";
import {
  advanceBattle, collectClassicStar, pauseBattle, prepareClassicDriver, resumeBattle, saveSolo,
  savedSolo, soloSlot, startClassicSolo,
} from "./classicPlay.mjs";
import { colorCenter } from "./feedback.mjs";
import { hold, observe, openPlayer } from "./profile.mjs";

const localSave = "Solo progress saved on this browser.";
const lossTimeout = 90_000;
const star = [255, 224, 120];
const starDrop = { x: 167, y: 39, width: 18, height: 18 };
const startingEnemyCount = { coop: 20, coop4: 40 };

async function checkPersonalLives(page, lives, label) {
  await expect(page.locator("#p1-lives-label")).toHaveText(label);
  await expect(page.locator("#p1-lives")).toBeVisible();
  await expect(page.locator("#p1-lives")).toHaveText(lives > 3 ? String(lives) : `${lives}/3`);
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
    const count = startingEnemyCount[state.mode];
    assert.ok(state.classic.spawned >= 3);
    assert.deepEqual([state.classic.freezeTicks, state.classic.shovelTicks], [0, 0]);
    assert.equal(state.remaining + state.classic.spawned, count);
    assert.equal(state.enemies.length + state.remaining, count);
    assert.equal(state.pickups.length, 0);
    assert.ok(state.players.every(player => player.lives === 3 && player.level === 1));
    await expect(client.page.locator("#enemies")).toHaveText(String(count));
    await checkDefenseHud(client.page, state, `p${index + 1}`);
  }));
}

export function checkReconnectCounters(clients, before) {
  for (const client of clients) {
    const state = client.latest.state.battlefield;
    assert.ok(state.classic.spawned >= before);
    assert.equal(state.classic.spawned + state.remaining, startingEnemyCount[state.mode]);
    assert.ok(Number.isSafeInteger(state.classic.freezeTicks)
      && state.classic.freezeTicks >= 0 && state.classic.freezeTicks <= 212);
    assert.ok(Number.isSafeInteger(state.classic.shovelTicks)
      && state.classic.shovelTicks >= 0 && state.classic.shovelTicks <= 426);
  }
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

async function closeSettings(page) {
  await page.locator("#settings summary").click();
  await expect(page.locator("#settings")).not.toHaveAttribute("open", "");
  await expect(page.locator("#arena")).toBeFocused();
}

async function checkLiveSolo(client) {
  const { page } = client;
  await prepareClassicDriver(page);
  await page.reload();
  await startClassicSolo(page);
  const { data: { state: fresh } } = await saveSolo(page, localSave);
  assert.deepEqual([fresh.tick, fresh.seed, fresh.pickups.length], [0, 248, 0]);
  await closeSettings(page);
  await collectClassicStar(page, page, {
    onStart: () => page.screenshot({ path: ".local/ironwood-solo-lives-start.png" }),
    async onDrop() {
      assert.ok(await colorCenter(page, star, starDrop), "The dropped star is visible on the canvas");
      await page.screenshot({ path: ".local/ironwood-solo-carrier-star.png" });
    },
  });
  await expect(page.locator("#loadout")).toContainText("Fast shells");
  await page.screenshot({ path: ".local/ironwood-solo-classic-upgrade.png" });
  const { data: { state: upgraded } } = await saveSolo(page, localSave);
  assert.equal(upgraded.tick, 301);
  assert.equal(upgraded.players[0].pickupKind, "star");
  assert.deepEqual(upgraded.pickups, []);
  await closeSettings(page);
  await resumeBattle(page);
  await expect(page.locator("main")).toHaveAttribute("data-phase", "lost", { timeout: lossTimeout });
  await observe(async () => (await savedSolo(page))?.data.state.phase).toBe("lost");
  const state = (await savedSolo(page)).data.state;
  await checkDefenseResult(page, state);
  await page.screenshot({ path: ".local/ironwood-solo-live-loss.png" });
  await page.locator("#restart").click();
  await expect(page.locator("main")).toHaveAttribute("data-phase", "playing");
  await expect(page.locator("#p1-lives")).toHaveText("3/3");
  await expect(page.locator("#loadout")).toContainText("Amber Lv 1");
  assert.deepEqual(client.errors, []);
  console.log("Real carrier kill, visible star, upgrade, live defeat and restart passed", {
    dropTick: 278, pickupTick: 301, terminalTick: state.tick, lives: state.players[0].lives,
    score: state.score, enemies: state.enemies.length + state.remaining, baseAlive: state.baseAlive,
  });
}

async function loadPickupFixture(page, origin, kind, legacy) {
  await page.goto(origin);
  await page.evaluate(async ({ kind, legacy, slot }) => {
    const { createState } = await import("/src/simulation.ts");
    const { captureCheckpoint } = await import("/src/saveState.ts");
    const state = createState("solo", 248);
    if (legacy) {
      delete state.classic;
      state.remaining = 9;
    } else {
      Object.assign(state, { tick: 301, remaining: 16, score: 200 });
      state.classic.spawned = 4;
    }
    const { x, y } = state.players[0];
    state.pickups = [{ x, y: y - 32, kind, ttl: 200 }];
    const checkpoint = captureCheckpoint(state);
    if (!checkpoint) throw new Error("Pickup fixture must satisfy the real checkpoint contract.");
    localStorage.setItem(slot, JSON.stringify(checkpoint.input));
  }, { kind, legacy, slot: soloSlot });
  await page.reload();
  const canvas = page.locator("#arena canvas");
  const resume = page.locator("#continue-solo");
  await expect(resume).toBeVisible();
  await expect(canvas).toHaveAttribute("role", "img");
  await pauseBattle(page);
  await resume.click();
  await expect(canvas).toBeVisible();
  await hold(page, ["KeyW"], () => advanceBattle(page, 8));
}

async function captureFixture(page, kind) {
  const { data: { state } } = await saveSolo(page, localSave);
  assert.deepEqual(state.pickups, []);
  assert.equal(state.players[0].pickupKind, kind);
  await closeSettings(page);
  return state;
}

async function checkProtection(page, kind) {
  const legacy = kind === "star";
  const label = legacy ? "Star shield" : "Helmet";
  const loadout = page.locator("#loadout");
  const text = new RegExp(String.raw`${label} \d+\.\ds`);
  await expect(loadout).toContainText(text);
  const field = legacy ? "starShieldTicks" : "helmetTicks";
  const before = await captureFixture(page, kind);
  await hold(page, ["Space"], () => advanceBattle(page, 2));
  await expect(loadout).toContainText(text);
  const after = await captureFixture(page, kind);
  assert.ok(after.players[0][field] < before.players[0][field]);
  assert.ok(after.players[0].lastFireSeq > before.players[0].lastFireSeq);
  await page.screenshot({ path: `.local/ironwood-${legacy ? "legacy-shield" : kind}-active.png` });
  await advanceBattle(page, after.players[0][field]);
  await expect(loadout).not.toContainText(label);
}

function enemyPositions(state) {
  return state.enemies.map(({ id, x, y, dir }) => ({ id, x, y, dir }));
}

async function checkTeamPickup(page, kind) {
  const label = kind === "clock" ? "Clock" : "Shovel";
  const field = kind === "clock" ? "freezeTicks" : "shovelTicks";
  const timers = page.locator("#defense-timers");
  await expect(timers).toContainText(new RegExp(String.raw`${label} \d+\.\ds`));
  const before = await captureFixture(page, kind);
  await advanceBattle(page, 8);
  const after = await captureFixture(page, kind);
  assert.ok(after.classic[field] < before.classic[field]);
  if (kind === "clock") assert.deepEqual(enemyPositions(after), enemyPositions(before));
  else {
    assert.equal(after.tiles[11].slice(5, 8), "XXX");
    assert.equal(after.tiles[12].slice(5, 8), "XBX");
  }
  await page.screenshot({ path: `.local/ironwood-${kind}-active.png` });
  await advanceBattle(page, after.classic[field]);
  await expect(timers).not.toContainText(label);
  if (kind === "shovel") {
    const { data: { state } } = await saveSolo(page, localSave);
    assert.equal(state.tiles[11].slice(5, 8), "###");
    assert.equal(state.tiles[12].slice(5, 8), "#B#");
  }
}

async function checkInstantPickup(page, kind) {
  const state = await captureFixture(page, kind);
  if (kind === "life") {
    assert.equal(state.players[0].lives, 4);
    await checkPersonalLives(page, 4, "Lives");
  } else {
    assert.equal(state.enemies.length, 0);
    assert.equal(state.remaining, 16);
    await expect(page.locator("#score")).toHaveText("0400");
    await expect(page.locator("#enemies")).toHaveText("16");
  }
  await page.screenshot({ path: `.local/ironwood-${kind}-collected.png` });
}

async function verifyEffects(browser, origin) {
  const checks = {
    helmet: checkProtection, clock: checkTeamPickup, shovel: checkTeamPickup,
    grenade: checkInstantPickup, life: checkInstantPickup, star: checkProtection,
  };
  for (const [kind, check] of Object.entries(checks)) {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
      await prepareClassicDriver(page);
      await loadPickupFixture(page, origin, kind, kind === "star");
      await check(page, kind);
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
  console.log("Live pickups from opt-in checkpoints passed for Helmet, Clock, Shovel, Grenade, Extra life and legacy Star.");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await mkdir(".local", { recursive: true });
  const local = await startLocalRoom();
  let browser;
  try {
    browser = await chromium.launch();
    await checkLiveSolo(await openPlayer(browser, local.origin, "coop", 0));
    await verifyEffects(browser, local.origin);
  } finally {
    await browser?.close();
    await local.close();
  }
}
