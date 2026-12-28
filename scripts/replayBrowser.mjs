import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { preview } from "vite";
import { startOpenRoom } from "../server/local.mjs";
import { recordsPath } from "../server/replayHttp.mjs";
import { ReplayStore } from "../server/replayStore.mjs";
import { createProfile, viewports } from "./openProfiles.mjs";
import { observe } from "./profile.mjs";
import { playOpenMatches } from "./replayProfiles.mjs";

const evidence = ".local/replay-browser";
const modes = {
  duel: "1v1",
  teams: "2v2",
  coop: "Room co-op",
  coop4: "4-player co-op",
};
const playbackSizes = [viewports[0], { width: 360, height: 740 }, viewports[2], viewports[1]];
const chunkPath = (id, index) => `${recordsPath}/${id}/chunks/${index}`;
const totalTicks = ({ ticks, pausedTicks }) => ticks + pausedTicks;

async function catalog(origin, cursor) {
  const query = cursor ? "?" + new URLSearchParams({ cursor }) : "";
  const response = await fetch(origin + recordsPath + query);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("set-cookie"), null);
  return response.json();
}

async function assertUnpublished(origin, ids) {
  const { records } = await catalog(origin);
  for (const id of ids) {
    assert.ok(records.every(record => record.id !== id));
    assert.equal((await fetch(origin + chunkPath(id, 0))).status, 404);
  }
  return records;
}

async function readRecord(origin, summary, replay) {
  const chunks = [];
  let gzipBytes = 0;
  for (let index = 0; index < summary.chunkCount; index++) {
    const response = await fetch(origin + chunkPath(summary.id, index));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-encoding"), "gzip");
    assert.equal(response.headers.get("set-cookie"), null);
    gzipBytes += Number(response.headers.get("content-length"));
    chunks.push(await response.json());
  }
  replay.verifyReplayRecord(summary, chunks);
  const last = replay.openReplayChunk(summary, chunks.at(-1));
  return { summary, chunks, gzipBytes, state: last.frameAt(last.endTick).state };
}

function compareWitness(record, match, replay) {
  const { summary, state } = record;
  const { battlefield, result, mode, stage } = match;
  assert.deepEqual(
    [summary.mode, summary.initialStage, summary.outcome, summary.winner, summary.score, summary.ticks],
    [mode, stage ?? null, result.outcome, result.winner, result.score, battlefield.tick],
  );
  assert.equal(summary.finalStage, battlefield.campaign?.stage ?? null);
  assert.deepEqual(summary.coopScores, battlefield.coopScores ?? null);
  const publicState = { ...state, seed: 0 };
  assert.equal(replay.replayChecksum(publicState), replay.replayChecksum(battlefield));
  assert.deepEqual(publicState, battlefield);
  if (mode === "duel") assert.ok(summary.pausedTicks > 0);
  else assert.equal(summary.pausedTicks, 0);
}

async function capacity(directory, { summary, chunks, gzipBytes }, replay) {
  const root = join(directory, summary.id);
  const chunkNames = chunks.map(chunk => `${chunk.index}.json.gz`);
  const fileNames = ["summary.json", ...chunkNames];
  assert.deepEqual((await readdir(root)).sort(), fileNames.sort());
  const [manifest, ...files] = await Promise.all(["summary.json", ...chunkNames]
    .map(name => stat(join(root, name))));
  assert.equal(files.reduce((bytes, file) => bytes + file.size, 0), gzipBytes);
  const rawChunkBytes = chunks.reduce((bytes, chunk) => bytes + Buffer.byteLength(JSON.stringify(chunk)), 0);
  const { mode, outcome, winner, initialStage, finalStage, ticks, pausedTicks, chunkCount, endedAt } = summary;
  return {
    mode, outcome, winner, initialStage, finalStage, ticks, pausedTicks, chunkCount,
    endedAt: new Date(endedAt).toISOString(),
    elapsedSeconds: totalTicks(summary) / replay.HZ,
    gzipChunkBytes: gzipBytes,
    summaryBytes: manifest.size,
    normalizedBytes: manifest.size + rawChunkBytes,
    diskBytes: manifest.size + gzipBytes,
    allocatedFileBytes: [manifest, ...files].reduce((bytes, file) => bytes + file.blocks * 512, 0),
  };
}

async function validateArchive(origin, directory, { records: matches, witnesses }, replay) {
  const ids = matches.map(match => match.id).sort();
  await observe(async () => (await catalog(origin)).records.map(record => record.id).sort()).toEqual(ids);
  assert.deepEqual((await readdir(directory)).sort(), ids);
  const { records, nextCursor } = await catalog(origin);
  assert.equal(nextCursor, null);
  const resolved = [];
  const measured = [];
  for (const summary of records) {
    const record = await readRecord(origin, summary, replay);
    compareWitness(record, matches.find(match => match.id === summary.id), replay);
    const raw = JSON.stringify({ summary, chunks: record.chunks });
    for (const privateValue of witnesses) assert.ok(!raw.includes(privateValue), "Participant or room identity leaked");
    const direct = await fetch(origin + "/@fs" + join(directory, summary.id, "summary.json"));
    assert.equal(direct.status, 403);
    measured.push(await capacity(directory, record, replay));
    resolved.push(record);
  }
  await writeFile(join(evidence, "capacity.json"), JSON.stringify(measured, null, 2) + "\n");
  console.table(measured);
  return resolved;
}

async function seedPagination(directory, records, replay) {
  const store = new ReplayStore(directory, replay);
  const copies = [];
  const record = records.reduce((shortest, candidate) =>
    candidate.chunks.length < shortest.chunks.length ? candidate : shortest);
  // Only the disposable archive receives extra rows. All chunks come from a verified real match.
  for (let index = 1; index <= 7; index++) {
    const id = String(index).padStart(64, "0");
    const summary = { ...record.summary, id, endedAt: records.at(-1).summary.endedAt - index };
    const spool = store.begin(id);
    for (const chunk of record.chunks) spool.append(chunk);
    spool.complete(summary);
    await spool.close();
    assert.deepEqual(await store.summary(id), summary);
    copies.push(id);
  }
  await store.close();
  return copies;
}

function watchPublicTraffic(page) {
  const traffic = { requests: [], sockets: [], errors: [] };
  page.on("request", request => traffic.requests.push(request));
  page.on("websocket", socket => traffic.sockets.push(new URL(socket.url()).pathname));
  page.on("pageerror", error => traffic.errors.push(error.message));
  return traffic;
}

async function assertPublicBrowser(profile, origin, traffic, storage) {
  assert.deepEqual(profile.requests, []);
  assert.deepEqual(profile.errors, []);
  assert.deepEqual(traffic.sockets, []);
  assert.deepEqual(traffic.errors, []);
  assert.deepEqual(await profile.context.storageState({ indexedDB: true }), storage);
  for (const request of traffic.requests) {
    const url = new URL(request.url());
    assert.equal(url.origin, origin);
    assert.ok(url.pathname === recordsPath || url.pathname.startsWith(recordsPath + "/"));
    assert.equal(request.method(), "GET");
    assert.equal(await request.headerValue("cookie"), null);
    assert.equal(await request.headerValue("authorization"), null);
  }
}

const watch = (page, id) => page.locator(`[data-watch="${id}"]`);
const slider = page => page.getByRole("slider", { name: "Replay position" });

async function openCatalog(profile) {
  const { page, touch } = profile;
  const opener = page.getByRole("button", { name: "Records", exact: true });
  if (touch) await opener.tap();
  else await opener.click();
  await expect(page.getByRole("dialog", { name: "Records" })).toBeVisible();
  await expect(page.locator("#records-status")).toHaveText("Page 1");
}

async function openPlayback(profile, { summary }) {
  const { page, touch } = profile;
  const button = watch(page, summary.id);
  const outcome = summary.winner
    ? (summary.winner === "amber" ? "Amber wins" : "Cyan wins")
    : (summary.outcome === "won" ? "Campaign won" : "Defense lost");
  await expect(button).toHaveAccessibleName(new RegExp(`Watch ${modes[summary.mode]} · ${outcome}`));
  if (touch) await button.tap();
  else await button.click();
  await expect(page.getByRole("dialog", { name: `${modes[summary.mode]} replay` })).toBeVisible();
  await expect(page.locator("#replay-arena canvas")).toBeVisible();
  await expect(slider(page)).toHaveAttribute("max", String(totalTicks(summary)));
}

async function seek(page, tick) {
  await slider(page).evaluate((input, value) => {
    input.valueAsNumber = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, tick);
  await expect(slider(page)).toHaveValue(String(tick));
}

async function verifyEnd(page, state) {
  await slider(page).press("End");
  await expect(page.locator("#replay-status")).toHaveText("Replay finished.");
  const base = state.baseAlive ? "secure" : "lost";
  const field = page.locator("#replay-field-status");
  if (state.campaign) {
    await expect(field).toContainText(`Stage ${state.campaign.stage} · Base ${base} ·`);
    await expect(field).toContainText(`${state.score.toLocaleString()} pts`);
  } else {
    await expect(field).toHaveText(`Amber base ${base} · Cyan base ${state.enemyBaseAlive ? "secure" : "lost"}`);
  }
}

async function verifyPause(page, record) {
  const [first] = record.chunks;
  const pauseIndex = first.timing.findIndex(run => run < 0);
  assert.notEqual(pauseIndex, -1);
  const paused = first.timing.slice(0, pauseIndex).reduce((sum, run) => sum + run, 0);
  await seek(page, paused);
  await expect(page.locator("#replay-status")).toHaveAttribute("data-state", "reconnect");
  await page.screenshot({ path: join(evidence, "reconnect.png") });
}

async function exercisePlayback(profile, record, segmentTicks) {
  const { page, touch } = profile;
  const toggle = page.locator("#replay-toggle");
  const speed = page.locator("#replay-speed");
  await verifyEnd(page, record.state);
  await speed.selectOption("0.5");
  await toggle.click();
  await expect(toggle).toHaveText("Pause");
  await observe(async () => Number(await slider(page).inputValue())).toBeGreaterThan(2);
  await toggle.click();
  await expect(toggle).toHaveText("Play");
  await slider(page).press("Home");
  await expect(slider(page)).toHaveValue("0");
  if (record.summary.pausedTicks) await verifyPause(page, record);
  if (record.summary.chunkCount > 1) {
    await seek(page, segmentTicks - 1);
    await slider(page).press("ArrowRight");
    await expect(slider(page)).toHaveValue(String(segmentTicks));
    await expect(page.locator("#replay-status")).toHaveAttribute("data-state", "paused");
  }
  if (touch) {
    const box = await slider(page).boundingBox();
    assert.ok(box && box.height >= 44);
    const before = await slider(page).inputValue();
    await slider(page).tap({ position: { x: box.width * 0.8, y: box.height / 2 } });
    await expect(slider(page)).not.toHaveValue(before);
  }
  await speed.selectOption("4");
  await seek(page, 0);
  await toggle.click();
  await observe(async () => Number(await slider(page).inputValue())).toBeGreaterThan(20);
  await verifyEnd(page, record.state);
}

async function catalogPages(page, originalIds, copies) {
  const ids = () => page.locator("#records-list [data-watch]").evaluateAll(nodes => nodes.map(node => node.dataset.watch));
  const first = await ids();
  assert.deepEqual(first, [...originalIds, ...copies.slice(0, 6)]);
  await page.locator("#records-next").click();
  await expect(page.locator("#records-status")).toHaveText("Page 2");
  assert.deepEqual(await ids(), copies.slice(6));
  await expect(page.locator("#records-next")).toBeDisabled();
  await page.locator("#records-prev").click();
  await expect(page.locator("#records-status")).toHaveText("Page 1");
  assert.deepEqual(await ids(), first);
}

async function spectator(browser, origin, viewport, record, records, copies, segmentTicks) {
  const profile = await createProfile(browser, origin, viewport);
  const { page, context } = profile;
  const traffic = watchPublicTraffic(page);
  const storage = await context.storageState({ indexedDB: true });
  const size = `${viewport.width}x${viewport.height}`;
  try {
    assert.deepEqual(storage.cookies, []);
    await openCatalog(profile);
    if (!profile.touch) await catalogPages(page, records.map(item => item.summary.id), copies);
    await page.screenshot({ path: join(evidence, `catalog-${size}.png`) });
    await openPlayback(profile, record);
    await exercisePlayback(profile, record, segmentTicks);
    const fits = await page.locator("#records-dialog").evaluate(dialog =>
      dialog.scrollWidth <= dialog.clientWidth && document.documentElement.scrollWidth <= innerWidth);
    assert.ok(fits, `Replay dialog fits ${size}`);
    await page.screenshot({ path: join(evidence, `player-${size}.png`) });
    await page.keyboard.press("Escape");
    await expect(watch(page, record.summary.id)).toBeFocused();
    await expect(page.locator("#replay-arena canvas")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.locator("#show-records")).toBeFocused();
    await expect(page.locator("#game-station")).toBeHidden();
    await expect(page.locator("#lobby-connection")).toHaveText("Disconnected");
    assert.ok(traffic.requests.some(request => new URL(request.url()).pathname === recordsPath));
    await assertPublicBrowser(profile, origin, traffic, storage);
  } finally {
    await context.close();
  }
}

async function staticRecords(browser) {
  const standalone = await preview({ configFile: false, preview: { host: "127.0.0.1", port: 0 } });
  try {
    const origin = `http://127.0.0.1:${standalone.httpServer.address().port}`;
    const profile = await createProfile(browser, origin, viewports[0]);
    const traffic = watchPublicTraffic(profile.page);
    const storage = await profile.context.storageState({ indexedDB: true });
    await profile.context.setOffline(true);
    await profile.page.locator("#show-records").click();
    await expect(profile.page.locator("#records-status")).toContainText("Open Room host with replay support");
    await profile.page.keyboard.press("Escape");
    await expect(profile.page.locator("#show-records")).toBeFocused();
    assert.deepEqual(traffic.requests, []);
    await assertPublicBrowser(profile, origin, traffic, storage);
    await profile.context.close();
  } finally {
    await new Promise(resolve => standalone.httpServer.close(resolve));
  }
}

async function repeatAfterRestart(browser, directory, records, replay) {
  const local = await startOpenRoom({ replayDirectory: directory });
  try {
    const { origin } = local;
    const summaries = records.map(record => record.summary);
    assert.deepEqual(await catalog(origin), { records: summaries, nextCursor: null });
    for (const record of records) assert.deepEqual(await readRecord(origin, record.summary, replay), record);
    const copies = await seedPagination(directory, records, replay);
    const byMode = Object.keys(modes).map(mode => records.find(record => record.summary.mode === mode));
    for (const [index, record] of byMode.entries()) {
      await spectator(browser, origin, playbackSizes[index], record, records, copies, replay.REPLAY_CHUNK_TICKS);
    }
  } finally {
    await local.close();
  }
}

async function run(browser, directory) {
  const local = await startOpenRoom({ replayDirectory: directory });
  let replay;
  let records;
  try {
    const load = path => import(`../.local/host/src/${path}.js`);
    replay = { ...await load("replay"), ...await load("replayTypes"), ...await load("model") };
    const matches = await playOpenMatches(browser, local, assertUnpublished);
    records = await validateArchive(local.origin, directory, matches, replay);
  } finally {
    await local.close();
  }
  await repeatAfterRestart(browser, directory, records, replay);
  await staticRecords(browser);
}

await mkdir(evidence, { recursive: true });
const directory = await mkdtemp(join(tmpdir(), "tank-battle-live-replays-"));
const browser = await chromium.launch();
try {
  await run(browser, directory);
  console.log("Verified four real match replays, private archive, restart, pagination, and offline isolation.");
} finally {
  await browser.close();
  await rm(directory, { recursive: true, force: true });
}
