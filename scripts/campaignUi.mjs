import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { reinforcementInterval } from "../.local/tests/ai.js";
import { defenseCount } from "../.local/tests/classic.js";
import { POINTS_PER_ENEMY } from "../.local/tests/defense.js";
import { createCampaign, step } from "../.local/tests/simulation.js";
import { STAGE_BREAK_TICKS, STAGE_COUNT, stageTiles } from "../.local/tests/stages.js";
import { soloFrames } from "../tests/playthrough.js";
import { startOpenRoom } from "../server/local.mjs";
import { advanceBattle, pauseBattle, prepareClassicDriver, savedSolo, soloSlot } from "./classicPlay.mjs";

const desktop = { width: 1366, height: 768 };
const mobile = { width: 390, height: 844 };
const landscape = { width: 844, height: 390 };
const tablets = [{ width: 768, height: 1024 }, { width: 1024, height: 768 }];

function track(page) {
  const errors = [];
  const traffic = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (/^\/(?:__local\/session|api\/match|api\/room\/)/.test(path)) traffic.push(path);
  });
  page.on("websocket", socket => {
    const path = new URL(socket.url()).pathname;
    if (path.startsWith("/ws/room/")) traffic.push(path);
  });
  return { errors, traffic };
}

async function atStage(page, stage) {
  await expect(page.locator("#campaign-stage")).toHaveText(`Stage ${String(stage).padStart(2, "0")} / 35`);
}

async function preparedPage(browser, origin, state) {
  const page = await browser.newPage({ viewport: desktop });
  await prepareClassicDriver(page);
  if (state) {
    const save = { slotId: "auto", schemaVersion: 1, data: { state, resumable: true } };
    await page.addInitScript(({ key, save }) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(save));
    }, { key: soloSlot, save });
  }
  await page.goto(origin);
  await expect(page.locator("#arena canvas")).toBeVisible();
  await pauseBattle(page);
  return page;
}

function stageOneClear() {
  for (const state of soloFrames(1, undefined, createCampaign("solo"))) {
    if (state.campaign.advanceTicks === STAGE_BREAK_TICKS) return state;
  }
  assert.fail("The legal stage-one fixture route must clear the stage");
}

function finalRound(lost) {
  const initial = createCampaign("solo");
  const total = defenseCount(initial.mode);
  const minimum = (total - initial.classic.spawned) * reinforcementInterval(initial.mode);
  const startTick = (STAGE_COUNT - 1) * (minimum + STAGE_BREAK_TICKS);
  const startScore = (STAGE_COUNT - 1) * total * POINTS_PER_ENEMY;
  const x = lost ? 208 : initial.enemies[0].x;
  // A shell is already in flight at this validated final-stage checkpoint.
  const state = {
    ...initial, tiles: stageTiles(STAGE_COUNT), tick: startTick + minimum,
    campaign: { ...initial.campaign, stage: STAGE_COUNT, startTick, startScore },
    remaining: 0, score: startScore + (total - 1) * POINTS_PER_ENEMY,
    enemies: [{ ...initial.enemies[0], id: "e20" }],
    classic: { ...initial.classic, spawned: total, freezeTicks: 10 },
    bullets: lost ? [{ x, y: 383, dir: "down", owner: "e20" }]
      : [{ x, y: 27, dir: "up", owner: "p1", level: 1 }],
  };
  assert.equal(step(state, {}).phase, lost ? "lost" : "won");
  return state;
}

async function checkCampaign(browser, origin) {
  const first = await preparedPage(browser, origin, stageOneClear());
  try {
    await expect(first.locator("#continue-stage")).toHaveText("Stage 01");
    await first.locator("#continue-solo").click();
    await atStage(first, 1);
    await expect(first.locator("#campaign-countdown")).toContainText("Next in 3s");
    await first.screenshot({ path: ".local/campaign-stage-clear.png" });
    await advanceBattle(first, STAGE_BREAK_TICKS);
    await atStage(first, 2);
    await expect(first.locator("#campaign-countdown")).toHaveText("New stage");
    await expect(first.locator("#score")).toHaveText("2000");
    assert.equal((await savedSolo(first)).data.state.campaign.stage, 2);
    await first.screenshot({ path: ".local/campaign-stage-02.png" });
    await first.reload();
    await expect(first.locator("#continue-stage")).toHaveText("Stage 02");
    await first.locator("#continue-solo").click();
    await atStage(first, 2);
  } finally {
    await first.close();
  }
  for (const lost of [false, true]) {
    const page = await preparedPage(browser, origin, finalRound(lost));
    try {
      await page.locator("#continue-solo").click();
      await atStage(page, 35);
      await advanceBattle(page, 2);
      await expect(page.locator("#mission-title")).toHaveText(lost ? "Mission lost" : "Campaign won");
      await expect(page.locator("#mission-text")).toHaveText(lost
        ? "Enemy fire destroyed your base." : "All 35 stages cleared.");
      await expect(page.locator("#restart")).toBeVisible();
      assert.equal((await savedSolo(page)).data.resumable, false);
      await page.screenshot({ path: `.local/campaign-${lost ? "loss" : "win"}.png` });
      await page.locator("#restart").click();
      await atStage(page, 1);
    } finally {
      await page.close();
    }
  }
}

function authoredPack(prefix) {
  return JSON.stringify({ version: 1, stages: Array.from({ length: STAGE_COUNT }, (_, index) => ({
    id: `${prefix} ${index + 1}`, header: " ".repeat(20), tiles: stageTiles(index + 1),
  })) });
}

async function upload(page, bytes) {
  await page.locator("#stage-pack-file").setInputFiles({
    name: "authored-pack.json", mimeType: "application/json", buffer: Buffer.from(bytes),
  });
}

async function checkLocalPack(browser, origin) {
  const page = await preparedPage(browser, origin);
  const log = track(page);
  try {
    await expect(page.locator("#mode-buttons button:visible")).toHaveText(["Solo", "Local co-op", "Online lobby ›"]);
    await page.locator("#settings summary").click();
    await upload(page, "{");
    await expect(page.locator("#stage-pack-status")).toHaveText("Choose a valid JSON stage pack.");
    await upload(page, authoredPack("Authored"));
    await expect(page.locator("#stage-pack-select")).toHaveValue("local");
    await page.locator("#solo").click();
    await atStage(page, 1);
    await expect(page.locator("#field-name")).toHaveText("Authored 1");
    assert.equal(await savedSolo(page), null, "Starting Stage 1 does not write progress immediately");
    await page.screenshot({ path: ".local/campaign-local-pack.png" });
    await page.locator("#menu").click();
    const before = await savedSolo(page);
    assert.match(before.data.state.campaign.pack, /^local-/);
    await page.locator("#settings summary").click();
    await upload(page, authoredPack("Alternate"));
    await expect(page.locator("#stage-pack-status")).toContainText("saved solo run uses a different imported pack");
    await page.locator("#stage-pack-select").selectOption("built-in");
    await page.reload();
    await page.locator("#continue-solo").click();
    await expect(page.locator("#field-name")).toHaveText("Authored 1");
    await page.locator("#menu").click();
    await page.locator("#coop").click();
    await expect(page.locator("#field-name")).toHaveText("Ironwood Depot");
    assert.deepEqual(log.traffic, [], "Local play issued room requests");
    assert.deepEqual(log.errors, []);
  } finally {
    await page.close();
  }
}

async function connect(page, origin) {
  await page.goto(origin);
  await page.locator("#open-lobby").click();
  await expect(page.locator("#lobby")).toBeVisible();
  await expect(page.locator("#lobby-connection")).toHaveAttribute("data-connection", "connected");
  await expect(page.locator("#arena")).toBeHidden();
}

async function captureLayout(page, viewport, label = "lobby") {
  await page.setViewportSize(viewport);
  const dims = await page.locator("main").evaluate(() => ({
    width: document.documentElement.clientWidth, content: document.documentElement.scrollWidth,
    height: document.body.scrollHeight,
  }));
  assert.ok(dims.width >= dims.content && dims.height <= viewport.height, JSON.stringify({ viewport, dims }));
  await expect(page.locator("#lobby-back")).toBeInViewport({ ratio: 1 });
  await expect(page.locator("[data-queue-mode]").last()).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: `.local/campaign-${label}-${viewport.width}x${viewport.height}.png` });
}

async function checkTables(first, second, origin) {
  await connect(first, origin);
  await connect(second, origin);
  await expect(first.locator("#lobby-online")).toHaveText("2");
  await expect(first.locator("#lobby-roster")).toContainText("Pilot 01 · You");
  await expect(first.locator("#lobby-roster")).toContainText("Pilot 02");
  await first.locator('[data-queue-mode="coop"]').click();
  await expect(second.locator("#lobby-waiting")).toContainText("1/2 · Waiting");
  await expect(first.locator("#lobby-queue")).toContainText(/\d+s remaining/);
  await captureLayout(first, desktop);
  for (const viewport of [mobile, landscape, ...tablets]) await captureLayout(second, viewport);
  await second.setViewportSize(mobile);
  await first.locator("#lobby-cancel").click();
  await expect(first.locator("#lobby-feedback")).toHaveText("Queue canceled.");
  await expect(second.locator("#lobby-waiting li")).toHaveCount(0);
  await second.locator('[data-queue-mode="coop"]').click();
  await expect(first.locator("#lobby-waiting")).toContainText("1/2 · Waiting");
  const table = await first.locator("#lobby-waiting li").getAttribute("data-table");
  assert.match(table, /^table-\d+$/);
  const room = "Room " + table.slice(6).padStart(2, "0");
  await expect(first.locator("#lobby-waiting b")).toHaveText("Room co-op · " + room);
  await captureLayout(second, landscape, "queued");
  await expect(second.locator("#lobby-cancel")).toBeInViewport({ ratio: 1 });
  await first.locator('[data-queue-mode="coop"]').click();
  for (const page of [first, second]) {
    await expect(page.locator("main")).toHaveAttribute("data-table", table);
    await atStage(page, 1);
    await expect(page.locator("#open-match-title")).toHaveText(`${room} · In match · 2/2`);
  }
  await first.locator("#open-match-title").click();
  await expect(first.locator("#open-match-pilots")).toContainText("Amber · Online");
  await expect(first.locator("#open-match-pilots")).toContainText("Cyan · Online");
  await checkMatchTouch(second);
}

async function checkMatchTouch(page) {
  const details = page.locator("#open-match-title");
  const menu = page.locator("#menu");
  const fire = page.getByRole("button", { name: "Fire", exact: true });
  await expect(menu).toBeInViewport({ ratio: 1 });
  const stageName = page.locator("#field-name");
  await expect(stageName).toHaveText("Ironwood Depot");
  assert.ok(await stageName.evaluate(name => name.scrollWidth <= name.clientWidth), "The stage name fits in landscape");
  await details.tap();
  await expect(page.locator("#open-match-pilots")).toBeVisible();
  await expect(fire).toBeInViewport({ ratio: 1 });
  assert.ok(await fire.evaluate(node => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return document.elementFromPoint(x + width / 2, y + height / 2) === node;
  }), "The participant list leaves the Fire button tappable");
  await page.screenshot({ path: ".local/campaign-match-landscape.png" });
  await details.tap();
  await page.setViewportSize(mobile);
}

async function checkReconnect(first, second, origin) {
  const context = second.context();
  await second.close();
  await expect(first.locator("#room-status")).toContainText(/reconnect · \d+s/);
  await expect(first.locator("#open-match-title")).toContainText("Paused · 1/2");
  const resumed = await context.newPage();
  await resumed.goto(origin);
  await resumed.locator("#open-lobby").click();
  await expect(resumed.locator("#open-match-title")).toContainText("In match · 2/2");
  await expect(first.locator("#room-status")).toContainText("Room connected.");
  await first.locator("#menu").click();
  await expect(resumed.locator("#mission-title")).toHaveText("Match ended");
  await expect(resumed.locator("#mission-text")).toHaveText("A pilot left the match.");
  await expect(resumed.locator("#open-rematch")).toBeEnabled();
  await resumed.locator("#open-rematch").click();
  await expect(resumed.locator("#lobby-queue")).toContainText("Room co-op");
  await resumed.locator("#lobby-cancel").click();
  await first.locator("#menu").click();
  await expect(first.locator("#lobby")).toBeVisible();
  await first.locator("#lobby-back").click();
  await expect(first.locator("#solo")).toBeFocused();
}

async function checkLobby(browser, origin) {
  const first = await browser.newPage({ viewport: desktop });
  const touch = await browser.newContext({ viewport: mobile, hasTouch: true, isMobile: true });
  const second = await touch.newPage();
  const logs = [track(first), track(second)];
  try {
    await checkTables(first, second, origin);
    await checkReconnect(first, second, origin);
    for (const log of logs) assert.deepEqual(log.errors, []);
  } finally {
    await first.close();
    await touch.close();
  }
}

await mkdir(".local", { recursive: true });
const host = await startOpenRoom();
const browser = await chromium.launch();
try {
  await checkLobby(browser, host.origin);
  await checkCampaign(browser, host.origin);
  await checkLocalPack(browser, host.origin);
  console.log("Campaign stage, save/restore, pack activation, Open Room lifecycle and five viewport sizes passed.");
} finally {
  await browser.close();
  await host.close();
}
