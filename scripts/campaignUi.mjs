import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { reinforcementInterval } from "../.local/tests/ai.js";
import { defenseCount } from "../.local/tests/classic.js";
import { POINTS_PER_ENEMY } from "../.local/tests/defense.js";
import { createCampaign, step } from "../.local/tests/simulation.js";
import { STAGE_BREAK_TICKS, STAGE_COUNT, stageName, stageTiles } from "../.local/tests/stages.js";
import { soloFrames } from "../tests/playthrough.js";
import { startOpenRoom } from "../server/local.mjs";
import { advanceBattle, pauseBattle, prepareClassicDriver, savedSolo, soloSlot } from "./classicPlay.mjs";
import {
  checkWaitingStage, checkWidth, expectConnected, expectDemo, joinButton, modeButton,
  reachControl, roomLabel, selectOnlineStage, stageLabel, waitingRow,
} from "./openLanding.mjs";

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
  await expect(page.locator("#campaign-stage")).toHaveText(`${stageLabel(stage)} / ${STAGE_COUNT}`);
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
  await expect(page.locator("#lobby")).toBeVisible();
  await expect(page.locator("#arena canvas")).toHaveAttribute("role", "img");
  await expect(page.locator("#arena canvas")).toBeHidden();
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
    await expect(page.locator("#mode-buttons button:visible")).toHaveText(["Solo", "Local co-op", "Map editor ›"]);
    await expect(page.locator("#open-lobby")).toBeVisible();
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
  await expectDemo(page);
  await page.locator("#open-lobby").click();
  await expect(page.locator("#lobby")).toBeVisible();
  await expectConnected(page);
  await expect(page.locator("#arena")).toBeHidden();
}

async function captureLayout(page, viewport, label = "lobby") {
  await page.setViewportSize(viewport);
  await checkWidth(page);
  await reachControl(page.locator("#lobby-back"), label !== "queued");
  await reachControl(page.locator("[data-queue-mode]").last(), label !== "queued");
  await page.screenshot({ path: `.local/campaign-${label}-${viewport.width}x${viewport.height}.png`, fullPage: true });
}

async function createFixedRoom(host, observer, stage, pilot) {
  await selectOnlineStage(host, stage);
  await modeButton(host, "coop").click();
  const own = host.locator("#lobby-waiting li").filter({ hasText: "Your room" });
  await expect(own).toHaveCount(1);
  const id = await own.getAttribute("data-table");
  assert.match(id, /^table-\d+$/);
  await expect(own.locator("[data-join-table]")).toHaveCount(0);
  await checkWaitingStage(observer, id, stage);
  const other = waitingRow(observer, id);
  await expect(other.locator("b")).toHaveText("Room co-op · " + roomLabel(id));
  await expect(other).toContainText("1/2 · Waiting");
  await expect(other.locator("small")).toHaveText(pilot);
  await expect(host.locator("#lobby-queue")).toContainText(/\d+s remaining/);
  return id;
}

async function checkFixedRooms(first, second) {
  const firstRoom = await createFixedRoom(first, second, 7, "Pilot 01");
  await captureLayout(first, desktop, "queued");
  for (const viewport of [mobile, landscape, ...tablets]) await captureLayout(second, viewport);
  await first.locator("#lobby-cancel").click();
  await expect(first.locator("#lobby-feedback")).toHaveText("Queue canceled.");
  await expect(waitingRow(second, firstRoom)).toHaveCount(0);
  await captureLayout(first, desktop);

  const selected = await createFixedRoom(second, first, 7, "Pilot 02");
  const mismatch = await createFixedRoom(first, second, 15, "Pilot 01");
  assert.notEqual(mismatch, selected, "A different chosen stage gets its own waiting room");
  await expect(second.locator("#lobby-waiting li")).toHaveCount(2);
  await expect(second.locator("#lobby-roster")).toContainText("Waiting · Room co-op");
  await expect(joinButton(first, selected)).toBeDisabled();
  await expect(joinButton(second, mismatch)).toBeDisabled();
  await captureLayout(second, landscape, "queued");
  await reachControl(second.locator("#lobby-cancel"));

  await first.locator("#lobby-cancel").click();
  await expect(waitingRow(second, mismatch)).toHaveCount(0);
  await expect(joinButton(first, selected)).toBeEnabled();
  await joinButton(first, selected).click();
  for (const page of [first, second]) {
    await expect(page.locator("main")).toHaveAttribute("data-table", selected);
    await atStage(page, 7);
    await expect(page.locator("#open-match-title")).toHaveText(`${roomLabel(selected)} · In match · 2/2`);
  }
}

async function checkTables(first, second, origin) {
  await connect(first, origin);
  await connect(second, origin);
  await expect(first.locator("#lobby-online")).toHaveText("2");
  await expect(first.locator("#lobby-roster")).toContainText("Pilot 01 · You");
  await expect(first.locator("#lobby-roster")).toContainText("Pilot 02");
  await expect(second.locator("#lobby-roster")).toContainText("Pilot 02 · You");
  await checkFixedRooms(first, second);
  await first.locator("#open-match-title").click();
  await expect(first.locator("#open-match-pilots")).toContainText("Amber · Online");
  await expect(first.locator("#open-match-pilots")).toContainText("Cyan · Online");
  await checkMatchTouch(second, 7);
}

async function checkMatchTouch(page, stage) {
  const details = page.locator("#open-match-title");
  const menu = page.locator("#menu");
  const fire = page.getByRole("button", { name: "Fire", exact: true });
  await expect(menu).toBeInViewport({ ratio: 1 });
  const field = page.locator("#field-name");
  await expect(field).toHaveText(stageName(stage));
  assert.ok(await field.evaluate(name => name.scrollWidth <= name.clientWidth), "The stage name fits in landscape");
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

async function checkReconnect(first, second, origin, logs) {
  const context = second.context();
  await second.close();
  await expect(first.locator("#room-status")).toContainText(/reconnect · \d+s/);
  await expect(first.locator("#open-match-title")).toContainText("Paused · 1/2");
  const resumed = await context.newPage();
  logs.push(track(resumed));
  await resumed.goto(origin);
  await resumed.locator("#open-lobby").click();
  await expect(resumed.locator("#open-match-title")).toContainText("In match · 2/2");
  await expect(first.locator("#room-status")).toContainText("Room connected.");
  await first.locator("#menu").click();
  await expect(resumed.locator("#mission-title")).toHaveText("Match ended");
  await expect(resumed.locator("#mission-text")).toHaveText("A pilot left the match.");
  await expect(resumed.locator("#open-rematch")).toBeEnabled();
  await resumed.locator("#open-rematch").click();
  await expect(resumed.locator("#lobby-queue")).toContainText("Room co-op · Stage 07");
  await resumed.locator("#lobby-cancel").click();
  await first.locator("#menu").click();
  await expect(first.locator("#lobby")).toBeVisible();
  await expect(first.locator("#solo")).toBeFocused();
  await first.locator("#lobby-back").click();
  await expectDemo(first);
  return resumed;
}

async function checkRandomRoom(host, guest) {
  await host.locator("#online-stage-random").check();
  await modeButton(host, "coop").click();
  const row = guest.locator("#lobby-waiting li");
  await expect(row).toHaveCount(1);
  const id = await row.getAttribute("data-table");
  assert.match(id, /^table-\d+$/);
  const stage = Number((await row.innerText()).match(/Stage (\d+)/)?.[1]);
  assert.ok(stage >= 1 && stage <= STAGE_COUNT, "Server picked a built-in stage");
  await checkWaitingStage(guest, id, stage);
  await expect(row.locator("small")).toHaveText("Pilot 01");
  await joinButton(guest, id).tap();
  for (const page of [host, guest]) {
    await expect(page.locator("main")).toHaveAttribute("data-table", id);
    await atStage(page, stage);
    await expect(page.locator("#field-name")).toHaveText(stageName(stage));
  }
}

async function checkLobby(browser, origin) {
  const first = await browser.newPage({ viewport: desktop });
  const touch = await browser.newContext({ viewport: mobile, hasTouch: true, isMobile: true });
  const second = await touch.newPage();
  const logs = [track(first), track(second)];
  try {
    await checkTables(first, second, origin);
    const resumed = await checkReconnect(first, second, origin, logs);
    await checkRandomRoom(first, resumed);
    for (const log of logs) assert.deepEqual(log.errors, []);
  } finally {
    await first.close();
    await touch.close();
  }
}

await mkdir(".local", { recursive: true });
const host = await startOpenRoom();
let browser;
try {
  browser = await chromium.launch();
  await checkLobby(browser, host.origin);
  await checkCampaign(browser, host.origin);
  await checkLocalPack(browser, host.origin);
  console.log("Campaign saves and pack activation, fixed and random Open Room stages, reconnect and five viewports passed.");
} finally {
  try {
    await browser?.close();
  } finally {
    await host.close();
  }
}
