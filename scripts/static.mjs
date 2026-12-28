import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { preview } from "vite";
import {
  advanceBattle, collectClassicStar, pauseBattle, prepareClassicDriver, saveSolo, startClassicSolo,
} from "./classicPlay.mjs";
import { AMBER, CYAN, colorCenter } from "./feedback.mjs";
import { checkStageGallery, expectDemo, modeButton } from "./openLanding.mjs";
import { hold } from "./profile.mjs";

const desktop = { width: 1280, height: 720 };
const localSave = "Solo progress saved on this browser.";

async function openProbe(browser, origin) {
  const context = await browser.newContext({ viewport: desktop, serviceWorkers: "block" });
  const requests = [], sockets = [], errors = [];
  await context.route("**/*", route => {
    const request = route.request();
    const url = new URL(request.url());
    const type = request.resourceType();
    const allowed = request.method() === "GET" && url.origin === origin && (type === "document"
      ? url.pathname === "/" : !["fetch", "xhr"].includes(type) && url.pathname.startsWith("/assets/"));
    requests.push({ path: url.pathname, type, allowed });
    return allowed ? route.continue() : route.abort();
  });
  await context.routeWebSocket("**/*", socket => {
    sockets.push(new URL(socket.url()).pathname);
    socket.close();
  });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  await prepareClassicDriver(page);
  return { context, page, requests, sockets, errors };
}

async function ready(probe, origin, resumed = false) {
  await probe.page.goto(origin);
  await expect(probe.page.locator("#lobby")).toBeVisible();
  await expect(probe.page.locator("#arena canvas")).toBeHidden();
  await expectDemo(probe.page);
  await expect(probe.page.locator("#room-status")).toBeHidden();
  await expect(probe.page.locator("main")).toHaveAttribute("data-seat", "");
  const continueButton = probe.page.locator("#continue-solo");
  if (resumed) await expect(continueButton).toBeVisible();
  else await expect(continueButton).toBeHidden();
  await expect(probe.page.locator("#mode-buttons button:visible:not(#continue-solo)"))
    .toHaveText(["Solo", "Local co-op", "Map editor ›"]);
  const loaded = probe.requests.splice(0);
  assert.equal(loaded.filter(request => request.type === "document" && request.path === "/").length, 1);
  assert.ok(loaded.some(request => request.path.startsWith("/assets/")));
  assert.ok(loaded.every(request => request.allowed && !["fetch", "xhr"].includes(request.type)));
  assert.deepEqual(probe.sockets, []);
  console.log("Standalone production load", loaded);
}

async function checkOfflineHome(page) {
  await expect(page.locator("#open-lobby")).toBeHidden();
  await expect(page.locator("#lobby-connection")).toHaveText("Offline");
  await expect(page.locator("#lobby-feedback")).toHaveText("Connect through an Open Room host to play online.");
  for (const mode of ["coop", "coop4", "duel", "teams"]) await expect(modeButton(page, mode)).toBeDisabled();
  await expect(page.locator("main")).toHaveAttribute("data-seat", "");
  await expectDemo(page);
}

async function finishCoop(page) {
  await page.locator("#menu").click();
  await page.locator("#coop").click();
  await advanceBattle(page, 1);
  await expect(page.locator("#p2-lives")).toHaveText("3/3");
  const start = await colorCenter(page, CYAN);
  assert.ok(start);
  await hold(page, ["ArrowUp", "Enter"], () => advanceBattle(page, 8));
  assert.ok((await colorCenter(page, CYAN))?.y < start.y - 5);
  await expect(page.locator("#loadout")).toContainText("Cyan Lv 1");
  await page.screenshot({ path: ".local/ironwood-static-offline-coop.png" });
  await page.locator("#menu").click();
}

async function verifyOffline(probe, origin) {
  const { context, page, requests, sockets, errors } = probe;
  await ready(probe, origin);
  await context.setOffline(true);
  await checkOfflineHome(page);
  await checkStageGallery(page, 2);
  await page.locator("#stage-prev").click();
  await page.locator("#show-rules").click();
  await expect(page.locator("#rules-dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#show-rules")).toBeFocused();
  await startClassicSolo(page);
  await collectClassicStar(page);
  const saved = await saveSolo(page, localSave);
  assert.equal(saved.data.state.tick, 301);
  assert.equal(saved.data.state.players[0].level, 2);
  assert.ok(saved.data.resumable && saved.data.state.classic);
  const position = await colorCenter(page, AMBER);
  assert.ok(position);
  await page.screenshot({ path: ".local/ironwood-static-offline-solo.png" });
  assert.deepEqual(requests, []);
  await context.setOffline(false);
  await ready(probe, origin, true);
  await context.setOffline(true);
  await page.locator("#continue-solo").click();
  await expect(page.locator("#loadout")).toContainText("Amber Lv 2");
  await expect.poll(async () => {
    const restored = await colorCenter(page, AMBER);
    return restored ? Math.hypot(position.x - restored.x, position.y - restored.y) : Infinity;
  }).toBeLessThan(5);
  await pauseBattle(page);
  await finishCoop(page);
  await checkOfflineHome(page);
  assert.deepEqual({ requests, sockets, errors }, { requests: [], sockets: [], errors: [] });
  console.log("Offline solo, saved progress, resume and local co-op completed with zero network attempts.");
}

await mkdir(".local", { recursive: true });
const previewServer = await preview({ configFile: false, preview: { host: "127.0.0.1", port: 0 } });
let browser;
try {
  browser = await chromium.launch();
  const origin = `http://127.0.0.1:${previewServer.httpServer.address().port}`;
  const probe = await openProbe(browser, origin);
  try {
    await verifyOffline(probe, origin);
  } finally {
    await probe.context.close();
  }
} finally {
  await browser?.close();
  await new Promise(resolve => previewServer.httpServer.close(resolve));
}
