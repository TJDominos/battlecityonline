import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { startOpenRoom } from "../server/local.mjs";
import { stageName, STAGE_COUNT } from "../.local/tests/stages.js";

const evidence = ".local/home";
const roomSocket = /\/ws\/room\//;
const roomRequest = /^\/(?:__local\/session|api\/match|api\/room\/)/;

const mode = (page, value) => page.locator(`[data-queue-mode="${value}"]`);
const rooms = page => page.locator("#lobby-waiting");
const room = (page, id) => rooms(page).locator(`[data-table="${id}"]`);
const join = (page, id) => rooms(page).locator(`[data-join-table="${id}"]`);

async function visitor(browser, origin, viewport = { width: 1366, height: 768 }) {
  const page = await browser.newPage({ viewport });
  const requests = [];
  const errors = [];
  const sent = [];
  let pauseSnapshots = false;
  let sockets = 0;
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => {
    if (roomRequest.test(new URL(request.url()).pathname)) requests.push(request.url());
  });
  await page.routeWebSocket(roomSocket, socket => {
    sockets++;
    const server = socket.connectToServer();
    server.onMessage(message => {
      if (!pauseSnapshots || JSON.parse(message).type !== "snapshot") socket.send(message);
    });
    socket.onMessage(message => {
      const input = JSON.parse(message).data;
      if (input?.type && input.type !== "battle") sent.push(input);
      server.send(message);
    });
  });
  await page.goto(origin);
  await expectDemo(page);
  assert.deepEqual(requests, []);
  assert.equal(sockets, 0);
  return { page, sent, requests, errors, sockets: () => sockets, pause: value => { pauseSnapshots = value; } };
}

async function expectDemo(page) {
  await expect(page.locator("#lobby-pilots-title")).toHaveText("Online players");
  await expect(page.locator("#lobby-empty-pilots")).toHaveText("Demo · Fictional roster");
  await expect(page.locator("#lobby-roster")).toContainText("Copper Comet");
}

async function browse(page) {
  await page.locator("#open-lobby").click();
  await expect(page.locator("#lobby-connection")).toHaveText("Connected");
  await expect(page.locator("#lobby-pilots-title")).toHaveText("Room players");
  await expect(page.locator("#lobby-roster")).not.toContainText("Copper Comet");
  await expect(page.locator("#lobby-roster")).toContainText("· You");
}

async function selectMap(page, stage) {
  await page.locator("#show-maps").click();
  await page.locator(`#maps-dialog [data-stage="${stage}"]`).click();
  await page.locator("#online-stage").check();
  await expect(page.locator("#online-stage-name")).toContainText(stageName(stage));
}

async function roomId(page) {
  const id = await rooms(page).locator("li").filter({ hasText: "Your room" }).getAttribute("data-table");
  assert.match(id, /^table-\d+$/);
  await expect(join(page, id)).toHaveCount(0);
  return id;
}

function commands(visit) {
  return visit.sent.map(({ revision, ...input }) => input);
}

async function roomPreview(page, id, stage, label = "Room co-op") {
  const row = room(page, id);
  await expect(row).toContainText(label);
  await expect(row).toContainText(`Stage ${String(stage).padStart(2, "0")} · ${stageName(stage)}`);
  await expect(row).toContainText(/1\/[24] · Waiting/);
  await expect(row).toContainText(/Pilot \d+/);
  const mini = row.locator("canvas");
  await expect(mini).toBeVisible();
  const map = await page.locator("#map-preview").evaluate(canvas => canvas.toDataURL());
  await expect.poll(() => mini.evaluate(canvas => canvas.toDataURL())).toEqual(map);
}

async function delaySession(page, origin) {
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  const url = origin + "/__local/session";
  await page.route(url, async route => {
    started.resolve();
    const proceed = await release.promise;
    if (proceed) await route.continue();
    else await route.abort();
  }, { times: 1 });
  return { started: started.promise, release: release.resolve };
}

async function createSpecific(first, stage, origin) {
  const { page } = first;
  await selectMap(page, stage);
  const delayed = await delaySession(page, origin);
  try {
    await mode(page, "coop").click();
    await delayed.started;
    await page.locator("#stage-next").click();
    await expect(page.locator("#online-stage-name")).toContainText(stageName(stage + 1));
  } finally {
    delayed.release(true);
  }
  await expect(page.locator("#lobby-queue")).toContainText(`Stage ${String(stage).padStart(2, "0")}`);
  assert.deepEqual(commands(first), [{ type: "create", mode: "coop", stage }]);
  return roomId(page);
}

async function launchCancelsIntent(visit, origin) {
  const { page } = visit;
  const delayed = await delaySession(page, origin);
  try {
    await mode(page, "coop4").click();
    await delayed.started;
    await page.locator("#solo").click();
    await expect(page.locator("main")).toHaveAttribute("data-mode", "solo");
  } finally {
    delayed.release(false);
  }
  await page.locator("#menu").click();
  await expectDemo(page);
  assert.equal(visit.sockets(), 0);
  await browse(page);
  await expect(page.locator("#lobby-cancel")).toBeHidden();
  assert.deepEqual(commands(visit), []);
}

async function battleAt(page, id, stage) {
  await expect(page.locator("main")).toHaveAttribute("data-table", id);
  await expect(page.locator("#campaign-stage")).toHaveText(`Stage ${String(stage).padStart(2, "0")} / ${STAGE_COUNT}`);
  await expect(page.locator("#field-name")).toHaveText(stageName(stage));
}

async function raceJoin(watcher, late, host, chosen, other) {
  const target = join(late.page, chosen);
  await expect(target).toBeEnabled();
  late.pause(true);
  try {
    await join(watcher.page, chosen).click();
    await battleAt(watcher.page, chosen, 15);
    await battleAt(host.page, chosen, 15);
    await target.click();
    await expect.poll(() => commands(late)).toEqual([{ type: "join", tableId: chosen }]);
  } finally {
    late.pause(false);
  }
  await expect(late.page.locator("#lobby-feedback")).toContainText("That room is no longer available.");
  await expect(room(late.page, chosen)).toHaveCount(0);
  await expect(late.page.locator("main")).toHaveAttribute("data-mode", "menu");
  await join(late.page, other).click();
  await battleAt(late.page, other, 7);
  assert.deepEqual(commands(late), [{ type: "join", tableId: chosen }, { type: "join", tableId: other }]);
}

async function returnPair(leader, guest) {
  await leader.locator("#menu").click();
  for (const page of [leader, guest]) {
    await expect(page.locator("#mission-text")).toHaveText("A pilot left the match.");
    await page.locator("#menu").click();
    await expect(page.locator("#lobby")).toBeVisible();
  }
}

async function randomRoom(leader, guest) {
  const { page } = leader;
  await page.locator("#lobby-back").click();
  await expectDemo(page);
  await page.locator("#online-stage-random").check();
  await mode(page, "coop4").click();
  const id = await roomId(page);
  const row = room(guest.page, id);
  const stage = Number((await row.innerText()).match(/Stage (\d+)/)?.[1]);
  assert.ok(stage >= 1 && stage <= STAGE_COUNT);
  await selectMap(guest.page, stage);
  await roomPreview(guest.page, id, stage, "4-player co-op");
  assert.deepEqual(commands(leader).at(-1), { type: "create", mode: "coop4", stage: "random" });
  await join(guest.page, id).click();
  await expect(row).toContainText("2/4 · Waiting · Your room");
  await expect(page.locator("#lobby-queue")).toContainText(`Stage ${String(stage).padStart(2, "0")}`);
}

async function proveChooser(browser, origin) {
  const first = await visitor(browser, origin);
  const second = await visitor(browser, origin);
  const watcher = await visitor(browser, origin, { width: 390, height: 844 });
  const late = await visitor(browser, origin);
  const visits = [first, second, watcher, late];
  try {
    const firstId = await createSpecific(first, 7, origin);
    const secondId = await createSpecific(second, 15, origin);
    assert.notEqual(firstId, secondId);
    await expectDemo(watcher.page);
    assert.deepEqual(watcher.requests, []);
    assert.equal(watcher.sockets(), 0);
    await browse(watcher.page);
    await selectMap(watcher.page, 7);
    await roomPreview(watcher.page, firstId, 7);
    await selectMap(watcher.page, 15);
    await roomPreview(watcher.page, secondId, 15);
    const button = join(watcher.page, firstId);
    await button.focus();
    await launchCancelsIntent(late, origin);
    await expect(button).toBeFocused();
    await watcher.page.screenshot({ path: `${evidence}/waiting-maps.png`, fullPage: true });
    await raceJoin(watcher, late, second, secondId, firstId);
    await battleAt(first.page, firstId, 7);
    assert.deepEqual(commands(watcher), [{ type: "join", tableId: secondId }]);
    await returnPair(second.page, watcher.page);
    await returnPair(first.page, late.page);
    await randomRoom(watcher, late);
    assert.deepEqual(visits.flatMap(visit => visit.errors), []);
  } finally {
    await Promise.all(visits.map(({ page }) => page.close()));
  }
}

await mkdir(evidence, { recursive: true });
const host = await startOpenRoom();
try {
  const browser = await chromium.launch();
  try {
    await proveChooser(browser, host.origin);
    console.log("Verified fixed and random map creation, exact joins, stale targets, focus, and offline intent cancellation.");
  } finally {
    await browser.close();
  }
} finally {
  await host.close();
}
