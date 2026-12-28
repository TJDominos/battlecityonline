import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { createServer, preview } from "vite";
import { ReplayEncoder } from "../.local/host/server/replayEncoder.js";
import { center } from "../.local/host/src/arena.js";
import { HZ } from "../.local/host/src/model.js";
import { REPLAY_CHUNK_TICKS } from "../.local/host/src/replayTypes.js";
import { createCampaign, step } from "../.local/host/src/simulation.js";

const ROOT = "/__local/records";
const CURSOR = "page+2=token";
const EVIDENCE = ".local/records";
const FIRST = "a".repeat(64);
const SECOND = "b".repeat(64);
const CHUNK = REPLAY_CHUNK_TICKS;
const PAUSE = CHUNK * 2 + 7;
const ENDED_AT = 1_800_000_000_000;
const desktop = { width: 1366, height: 768 };
const touchSizes = [
  { width: 360, height: 740 }, { width: 390, height: 844 }, { width: 844, height: 390 },
];

function duel() {
  let state = createCampaign("duel", 1);
  const encoder = new ReplayEncoder(state);
  function tick(dir = null, fire = false) {
    const inputs = { p1: { dir, fire, seq: state.tick, fireSeq: 0 } };
    state = step(state, inputs);
    encoder.recordTick(inputs, state);
  }
  function drive(dir, max, done, fire = false) {
    for (let i = 0; i < max && !done(); i++) tick(dir, fire);
    assert.ok(done(), "Duel input sequence reached its target");
  }
  tick();
  encoder.recordPause(PAUSE);
  drive("up", 24, () => state.players[0].y <= center(10));
  drive("left", 24, () => state.players[0].x <= center(2));
  drive("up", 135, () => state.players[0].y <= center(0), true);
  drive("right", 50, () => state.phase !== "playing", true);
  assert.equal(state.winner, "amber");
  return encoder.finish(FIRST, ENDED_AT);
}

function defense() {
  let state = createCampaign("coop4", 1, undefined, 15);
  const encoder = new ReplayEncoder(state);
  for (let i = 0; i < 300 * HZ && state.phase === "playing"; i++) {
    const inputs = Object.fromEntries(state.players.map(({ id }) => [id, {
      dir: i < 24 ? "up" : null, fire: true, seq: state.tick, fireSeq: 0,
    }]));
    state = step(state, inputs);
    encoder.recordTick(inputs, state);
  }
  assert.equal(state.phase, "lost");
  assert.ok(Object.values(state.coopScores.bySeat).every(points => points > 0));
  return encoder.finish(SECOND, ENDED_AT - 60_000);
}

const first = duel();
const second = defense();
const TOTAL = first.summary.ticks + first.summary.pausedTicks;

async function fixture(route) {
  const url = new URL(route.request().url());
  const path = url.pathname;
  if (path === ROOT && url.searchParams.get("cursor") === CURSOR) {
    return route.fulfill({ json: { records: [second.summary], nextCursor: null } });
  }
  if (path === ROOT) return route.fulfill({ json: { records: [first.summary], nextCursor: CURSOR } });
  const [, , , id, , index] = path.split("/");
  return route.fulfill({ json: (id === FIRST ? first : second).chunks[Number(index)] });
}

function monitor(page) {
  const log = { http: [], sockets: [], errors: [], failed: [] };
  page.on("request", request => {
    const url = new URL(request.url());
    if (["fetch", "xhr"].includes(request.resourceType()) || url.pathname.startsWith("/api/")) log.http.push(request);
  });
  page.on("requestfailed", request => log.failed.push(new URL(request.url()).pathname));
  page.on("websocket", socket => {
    const url = new URL(socket.url());
    // Vite HMR uses a token on the root URL.
    if (url.pathname !== "/" || !url.searchParams.has("token")) log.sockets.push(socket.url());
  });
  page.on("pageerror", error => log.errors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error") log.errors.push(message.text());
  });
  return log;
}

async function openPage(browser, origin, viewport = desktop, serve = fixture) {
  const touch = viewport !== desktop;
  const page = await browser.newPage({ viewport, hasTouch: touch, isMobile: touch, reducedMotion: "reduce" });
  page.setDefaultTimeout(9000);
  const log = monitor(page);
  await page.route(`**${ROOT}**`, serve);
  await page.goto(origin);
  await expect(page.locator("#show-records")).toBeVisible();
  assert.equal(log.http.length, 0);
  return { page, log };
}

async function assertReaderOnly(log) {
  assert.deepEqual({ sockets: log.sockets, errors: log.errors }, { sockets: [], errors: [] });
  for (const request of log.http) {
    assert.ok(new URL(request.url()).pathname.startsWith(ROOT), request.url());
    assert.equal(request.method(), "GET");
    assert.equal(await request.headerValue("cookie"), null);
    assert.equal(await request.headerValue("authorization"), null);
  }
}

async function seek(page, tick) {
  await page.locator("#replay-position").evaluate((input, value) => {
    input.valueAsNumber = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, tick);
  await expect(page.locator("#replay-position")).toHaveValue(String(tick));
}

async function playback(page) {
  await page.locator(`[data-watch="${FIRST}"]`).click();
  await expect(page.locator("#replay-arena canvas")).toBeVisible();
  await expect(page.locator("#replay-scores")).toBeHidden();
  await page.locator("#replay-toggle").click();
  await seek(page, CHUNK - 1);
  await expect(page.locator("#replay-status")).toHaveAttribute("data-state", "reconnect");
  await expect(page.locator("#replay-time")).toContainText("0:19.95 /");
  await page.screenshot({ path: `${EVIDENCE}/reconnect-desktop.png` });
  await page.locator("#replay-position").press("ArrowRight");
  await expect(page.locator("#replay-position")).toHaveValue(String(CHUNK));
  await expect(page.locator("#replay-status")).toHaveAttribute("data-state", "reconnect");
  await seek(page, CHUNK * 2 + 9);
  await expect(page.locator("#replay-status")).toHaveAttribute("data-state", "paused");
  await page.locator("#replay-speed").selectOption("4");
  await page.locator("#replay-toggle").click();
  await expect.poll(async () => Number(await page.locator("#replay-position").inputValue()))
    .toBeGreaterThan(CHUNK * 2 + 29);
  await page.locator("#replay-position").press("End");
  await expect(page.locator("#replay-status")).toHaveText("Replay finished.");
  const seconds = (TOTAL / HZ % 60).toFixed(2).padStart(5, "0");
  const end = `${Math.floor(TOTAL / (60 * HZ))}:${seconds}`;
  await expect(page.locator("#replay-time")).toHaveText(`${end} / ${end}`);
  await expect(page.locator("#replay-field-status")).toHaveText("Amber base secure · Cyan base lost");
  await page.screenshot({ path: `${EVIDENCE}/finished-desktop.png` });
  await page.locator("#replay-speed").selectOption("0.5");
  await page.locator("#replay-toggle").click();
  await expect(page.locator("#replay-field-status")).toHaveText("Amber base secure · Cyan base secure");
  await expect(page.locator("#replay-toggle")).toHaveText("Pause");
  await page.keyboard.press("Escape");
  await expect(page.locator(`[data-watch="${FIRST}"]`)).toBeFocused();
  await expect(page.locator("#replay-arena canvas")).toHaveCount(0);
}

async function defensePlayback(page) {
  const scores = page.locator("#replay-scores");
  const names = ["Amber", "Cyan", "Jade", "Violet"];
  const final = Object.values(second.summary.coopScores.bySeat).map(points => points.toLocaleString());
  await expect(page.locator("#records-list .pilot-scores dt")).toHaveText(names);
  await expect(page.locator("#records-list .pilot-scores dd")).toHaveText(final);
  await page.locator(`[data-watch="${SECOND}"]`).click();
  await expect(scores.locator("dt")).toHaveText(names);
  await page.locator("#replay-toggle").click();
  await seek(page, second.summary.ticks);
  await expect(page.locator("#replay-status")).toHaveAttribute("data-state", "finished");
  await expect(scores.locator("dd")).toHaveText(final);
  await expect(page.locator("#replay-field-status")).toContainText(`Team score ${second.summary.score.toLocaleString()} pts`);
  await page.screenshot({ path: `${EVIDENCE}/coop-contributions.png` });
  await seek(page, 0);
  await expect(scores.locator("dd")).toHaveText(["0", "0", "0", "0"]);
  await expect(page.locator("#replay-field-status")).toContainText("Team score 0 pts");
  await page.keyboard.press("Escape");
  await expect(scores).toBeHidden();
}

async function catalogAndPlayback(browser, origin) {
  const { page, log } = await openPage(browser, origin);
  try {
    await page.context().addCookies([{ name: "fixture-only", value: "must-not-be-sent", url: origin }]);
    const storage = await page.context().storageState({ indexedDB: true });
    await page.locator("#show-records").click();
    await expect(page.locator("#records-list")).toContainText("1v1 · Amber wins");
    await expect(page.locator("#records-list")).toContainText("Amber · Cyan");
    assert.deepEqual(log.http.map(request => new URL(request.url()).pathname), [ROOT]);
    await page.screenshot({ path: `${EVIDENCE}/catalog-desktop.png` });
    await page.locator("#records-next").click();
    await expect(page.locator("#records-status")).toHaveText("Page 2");
    await expect(page.locator("#records-list")).toContainText("4-player co-op · Defense lost");
    await expect(page.locator("#records-list")).toContainText("Stage");
    await expect(page.locator("#records-next")).toBeDisabled();
    assert.equal(new URL(log.http.at(-1).url()).searchParams.get("cursor"), CURSOR);
    await defensePlayback(page);
    await page.locator("#records-prev").click();
    await expect(page.locator("#records-status")).toHaveText("Page 1");
    await playback(page);
    await page.keyboard.press("Escape");
    await expect(page.locator("#show-records")).toBeFocused();
    await expect(page.locator("#lobby-connection")).toHaveText("Disconnected");
    await expect(page.locator("#game-station")).toBeHidden();
    assert.deepEqual(await page.context().storageState({ indexedDB: true }), storage);
    await assertReaderOnly(log);
  } finally {
    await page.close();
  }
}

async function errorsAndRetry(browser, origin) {
  let phase = "empty";
  const { page, log } = await openPage(browser, origin, desktop, route => {
    if (phase === "empty") return route.fulfill({ json: { records: [], nextCursor: null } });
    if (phase === "version") return route.fulfill({ json: { records: [{ ...first.summary, version: 99 }], nextCursor: null } });
    if (phase === "corrupt" && new URL(route.request().url()).pathname.includes("/chunks/")) {
      return route.fulfill({ json: { ...first.chunks[0], checksum: "00000000" } });
    }
    return fixture(route);
  });
  try {
    await page.locator("#show-records").click();
    await expect(page.locator("#records-status")).toHaveText("No completed battles yet.");
    await page.locator("#records-close").click();
    phase = "version";
    await page.locator("#show-records").click();
    await expect(page.locator("#records-status")).toContainText("different version");
    phase = "corrupt";
    await page.locator("#records-retry").click();
    await page.locator(`[data-watch="${FIRST}"]`).click();
    await expect(page.locator("#replay-status")).toHaveText("The record could not be verified.");
    await expect(page.locator("#replay-arena")).toBeHidden();
    phase = "valid";
    await page.locator("#replay-retry").click();
    await expect(page.locator("#replay-arena canvas")).toBeVisible();
    await assertReaderOnly(log);
  } finally {
    await page.close();
  }
}

async function staleRequests(browser, origin) {
  let holdCatalog = true;
  let holdSegment = true;
  const oldCatalog = Promise.withResolvers();
  const oldSegment = Promise.withResolvers();
  const { page, log } = await openPage(browser, origin, desktop, route => {
    const path = new URL(route.request().url()).pathname;
    if (path === ROOT && holdCatalog) {
      holdCatalog = false;
      return oldCatalog.promise.then(() => route.fulfill({ json: { records: [], nextCursor: null } })).catch(() => {});
    }
    if (path.endsWith("/chunks/1") && holdSegment) {
      holdSegment = false;
      return oldSegment.promise.then(() => fixture(route)).catch(() => {});
    }
    return fixture(route);
  });
  try {
    await page.locator("#show-records").click();
    await expect.poll(() => holdCatalog).toBe(false);
    await page.keyboard.press("Escape");
    await expect.poll(() => log.failed).toContain(ROOT);
    await page.locator("#show-records").click();
    oldCatalog.resolve();
    await page.locator(`[data-watch="${FIRST}"]`).click();
    await expect(page.locator("#replay-arena canvas")).toBeVisible();
    await page.locator("#replay-toggle").click();
    await seek(page, CHUNK);
    await expect.poll(() => holdSegment).toBe(false);
    await expect(page.locator("#replay-status")).toHaveText("Loading replay segment…");
    await seek(page, CHUNK * 2 + 9);
    await expect(page.locator("#replay-status")).toHaveAttribute("data-state", "paused");
    oldSegment.resolve();
    await expect.poll(() => log.failed).toContain(`${ROOT}/${FIRST}/chunks/1`);
    await expect(page.locator("#replay-position")).toHaveValue(String(CHUNK * 2 + 9));
    await assertReaderOnly(log);
  } finally {
    oldCatalog.resolve();
    oldSegment.resolve();
    await page.close();
  }
}

async function verifyTouchLayout(browser, origin, viewport) {
  const { page, log } = await openPage(browser, origin, viewport);
  try {
    await page.locator("#show-records").tap();
    await expect(page.locator("#records-list")).toContainText("Amber wins");
    await page.screenshot({ path: `${EVIDENCE}/catalog-${viewport.width}.png` });
    await page.locator(`[data-watch="${FIRST}"]`).tap();
    await expect(page.locator("#replay-arena canvas")).toBeVisible();
    await page.locator("#replay-toggle").tap();
    const slider = page.locator("#replay-position");
    const box = await slider.boundingBox();
    assert.ok(box && box.height >= 44);
    const before = await slider.inputValue();
    await slider.tap({ position: { x: box.width * .75, y: box.height * .5 } });
    await expect(slider).not.toHaveValue(before);
    const dialog = await page.locator("#records-dialog").evaluate(node => ({
      fits: node.scrollWidth <= node.clientWidth,
      pageFits: document.documentElement.scrollWidth <= innerWidth,
    }));
    assert.deepEqual(dialog, { fits: true, pageFits: true });
    await page.screenshot({ path: `${EVIDENCE}/player-${viewport.width}.png` });
    await assertReaderOnly(log);
  } finally {
    await page.close();
  }
}

async function verifyConnectingLock(browser, origin) {
  const { page } = await openPage(browser, origin);
  const hold = Promise.withResolvers();
  await page.route("**/__local/session", route => hold.promise.then(() => route.abort()).catch(() => {}));
  try {
    const request = page.waitForRequest("**/__local/session");
    await page.locator("#open-lobby").click();
    await request;
    await expect(page.locator("#show-records")).toBeDisabled();
    await page.locator("#lobby-back").click();
    await expect(page.locator("#show-records")).toBeEnabled();
  } finally {
    hold.resolve();
    await page.close();
  }
}

async function verifyStatic(browser, origin) {
  const { page, log } = await openPage(browser, origin);
  try {
    await page.context().setOffline(true);
    await page.locator("#show-records").click();
    await expect(page.locator("#records-status")).toContainText("Open Room host with replay support");
    await page.keyboard.press("Escape");
    await expect(page.locator("#show-records")).toBeFocused();
    assert.deepEqual({ http: log.http, failed: log.failed }, { http: [], failed: [] });
    await assertReaderOnly(log);
  } finally {
    await page.close();
  }
}

await mkdir(EVIDENCE, { recursive: true });
const dev = await createServer({
  cacheDir: ".local/records/vite",
  plugins: [{
    name: "fixture-local-records",
    transformIndexHtml: html => html.replace("<head>", '<head><meta name="ironwood-open-room" content="enabled" />'),
  }],
  server: { host: "127.0.0.1", port: 0 },
});
const listening = once(dev.httpServer, "listening");
dev.httpServer.listen(0, "127.0.0.1");
await listening;
const origin = `http://127.0.0.1:${dev.httpServer.address().port}`;
const browser = await chromium.launch();
const standalone = await preview({ configFile: false, preview: { host: "127.0.0.1", port: 0 } });
try {
  await catalogAndPlayback(browser, origin);
  await errorsAndRetry(browser, origin);
  await staleRequests(browser, origin);
  await verifyConnectingLock(browser, origin);
  for (const viewport of touchSizes) await verifyTouchLayout(browser, origin, viewport);
  await verifyStatic(browser, `http://127.0.0.1:${standalone.httpServer.address().port}`);
  console.log("Verified Records catalog, playback, errors, aborts, touch and standalone isolation.");
} finally {
  await Promise.all([browser.close(), dev.close(), new Promise(resolve => standalone.httpServer.close(resolve))]);
}
