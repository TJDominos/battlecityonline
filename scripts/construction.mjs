import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { preview } from "vite";
import { stageName, stageTiles } from "../.local/tests/stages.js";
import { startOpenRoom } from "../server/local.mjs";
import { checkShortTap, colorCenter } from "./feedback.mjs";

const evidence = ".local/construction";
const desktop = { width: 1366, height: 768 };
const soloKey = "ironwood.progress.auto";
const draftKey = "ironwood.map-draft.v1";
const header = "  Custom stage 678  ";
const editor = page => page.locator("#editor-dialog");
const cell = (page, column, row) => page.locator(`[data-cell="${column},${row}"]`);
const brush = (page, glyph) => page.locator(`[data-brush="${glyph}"]`);
const action = (page, name) => page.locator(`#editor-${name}`);
const storage = (page, key) => page.evaluate(key => localStorage.getItem(key), key);
const mapImage = (page, id) => page.locator(id).evaluate(canvas => canvas.toDataURL());
async function openEditor(page) {
  await page.locator("#show-editor").click();
  await expect(editor(page)).toBeVisible();
  await expect(page.getByRole("gridcell")).toHaveCount(169);
}
async function selectStage(page, stage) {
  await page.locator("#show-maps").click();
  await page.locator(`#maps-dialog [data-stage="${stage}"]`).click();
  await expect(page.locator("#show-maps")).toHaveAttribute("data-stage", String(stage));
}
async function point(locator) {
  const box = await locator.boundingBox();
  assert.ok(box);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
async function drag(page, touch, from, to) {
  const start = await point(from);
  const finish = await point(to);
  if (!touch) {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(finish.x, finish.y);
    await page.mouse.up();
    return;
  }
  const session = await page.context().newCDPSession(page);
  try {
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [finish] });
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } finally {
    await session.detach();
  }
}
async function verifyPainting(page, touch = false) {
  await expect(cell(page, 6, 12)).toHaveAttribute("aria-readonly", "true");
  await brush(page, "I").click();
  await expect(brush(page, "I")).toHaveAttribute("aria-pressed", "true");
  await drag(page, touch, cell(page, 0, 5), cell(page, 4, 5));
  for (let column = 0; column <= 4; column++) await expect(cell(page, column, 5)).toHaveAttribute("data-tile", "I");
  await action(page, "undo").click();
  await expect(cell(page, 4, 5)).not.toHaveAttribute("data-tile", "I");
  await cell(page, 6, 12).click();
  await expect(cell(page, 6, 12)).toHaveAttribute("data-tile", "B");
  if (touch) {
    await cell(page, 5, 5).tap();
    await expect(cell(page, 5, 5)).toHaveAttribute("data-tile", "I");
    return;
  }
  await cell(page, 0, 5).focus();
  await page.keyboard.press("ArrowRight");
  await expect(cell(page, 1, 5)).toBeFocused();
  await page.keyboard.press("Space");
  await expect(cell(page, 1, 5)).toHaveAttribute("data-tile", "I");
}

function authoredText(blocked = false) {
  const tiles = stageTiles(1).map((line, row) => {
    if (row === 1 && blocked) return "X".repeat(line.length);
    if (row === 4) return "U" + ".".repeat(line.length - 1);
    return row < 11 ? ".".repeat(line.length) : line;
  });
  return [header, ...tiles, ""].join("\r\n");
}
async function upload(page, name, buffer) {
  await action(page, "file").setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(buffer) });
}
async function verifyDraftFiles(page) {
  await upload(page, "Broken.txt", "short\n");
  await expect(action(page, "status")).toContainText("20 printable");
  await expect(cell(page, 1, 5)).toHaveAttribute("data-tile", "I");
  await upload(page, "Blocked.txt", authoredText(true));
  await expect(action(page, "status")).toHaveText("Stage file imported.");
  await action(page, "test").click();
  await expect(action(page, "status")).toContainText("needs a route");
  await expect(page.locator("#game-station")).toBeHidden();
  await upload(page, "Practice.txt", "\uFEFF" + authoredText());
  await expect(action(page, "name")).toHaveText("Practice");
  await action(page, "save").click();
  await expect(action(page, "status")).toHaveText("Draft saved on this device.");
  await action(page, "reset").click();
  await expect(action(page, "name")).toHaveText(stageName(7));
  await action(page, "undo").click();
  await expect(action(page, "name")).toHaveText("Practice");
  await page.reload();
  await selectStage(page, 7);
  await openEditor(page);
  await action(page, "load").click();
  await expect(action(page, "name")).toHaveText("Practice");
  await expect(cell(page, 0, 4)).toHaveAttribute("data-tile", "U");
  const [download] = await Promise.all([page.waitForEvent("download"), action(page, "export").click()]);
  assert.equal(download.suggestedFilename(), "Practice.txt");
  const bytes = await readFile(await download.path());
  assert.equal(bytes.toString(), authoredText().replaceAll("\r\n", "\n"));
  await action(page, "reset").click();
  await upload(page, download.suggestedFilename(), bytes);
  await expect(cell(page, 0, 4)).toHaveAttribute("data-tile", "U");
}
async function verifyTest(page) {
  const before = await mapImage(page, "#editor-map");
  await action(page, "test").click();
  await expect(page.locator("main")).toHaveAttribute("data-mode", "construction");
  await expect(editor(page)).toBeHidden();
  await expect(page.locator("#campaign-stage")).toBeHidden();
  await expect(page.locator("#field-name")).toHaveText("Test · Practice");
  await expect(page.locator("#p1-lives")).toHaveText("3/3");
  await expect(page.locator("#score")).toHaveText("0000");
  await expect(page.locator("#loadout")).toContainText("Amber Lv 1");
  await expect(page.locator("#arena")).toBeFocused();
  await expect(page.locator("#arena canvas")).toBeVisible();
  await expect.poll(() => colorCenter(page, [137, 148, 137], { x: 0, y: 128, width: 32, height: 16 })).not.toBeNull();
  await checkShortTap(page);
  await page.screenshot({ path: `${evidence}/test-desktop.png` });
  await page.locator("#menu").getByText("Stop test").click();
  await expect(editor(page)).toBeVisible();
  await expect(action(page, "test")).toBeFocused();
  assert.equal(await mapImage(page, "#editor-map"), before);
  await action(page, "test").click();
  await page.keyboard.press("Escape");
  await expect(editor(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#show-editor")).toBeFocused();
}
async function verifyRules(page, screenshot) {
  await page.locator("#show-rules").click();
  const rules = page.locator("#rules-dialog");
  await expect(rules).toBeVisible();
  await expect(rules.locator("#rules-terrain code")).toHaveCount(17);
  await expect(rules.locator("#rules-pickups canvas")).toHaveCount(6);
  await expect(rules.locator("#rules-versus-pickups canvas")).toHaveCount(3);
  await expect(rules.locator("#rules-pickups")).toContainText("through level 4");
  await expect(rules.locator("#rules-versus-pickups")).toContainText("3-second shield");
  await expect(rules.locator("#rules-versus-pickups")).toContainText("At maximum level");
  await page.screenshot({ path: `${evidence}/rules-${screenshot}.png` });
  await page.keyboard.press("Escape");
  await expect(page.locator("#show-rules")).toBeFocused();
}
async function verifyOffline(browser, origin) {
  const page = await browser.newPage({ viewport: desktop });
  const errors = [];
  const network = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => {
    if (["fetch", "xhr"].includes(request.resourceType())) network.push(request.url());
  });
  page.on("websocket", socket => network.push(socket.url()));
  await page.goto(origin);
  await selectStage(page, 7);
  await page.locator("#solo").click();
  await page.locator("#settings summary").click();
  await page.locator("#save-solo").click();
  await expect(page.locator("#save-status")).toContainText("saved");
  await page.locator("#menu").click();
  const saved = await storage(page, soloKey);
  assert.ok(saved);
  const preview = await mapImage(page, "#map-preview");
  await openEditor(page);
  await expect(action(page, "name")).toHaveText(stageName(7));
  assert.equal(await mapImage(page, "#editor-map"), preview);
  await verifyPainting(page);
  await page.screenshot({ path: `${evidence}/editor-desktop.png` });
  await verifyDraftFiles(page);
  await verifyTest(page);
  await expect(page.locator("#show-maps")).toHaveAttribute("data-stage", "7");
  assert.equal(await mapImage(page, "#map-preview"), preview);
  assert.equal(await storage(page, soloKey), saved);
  await openEditor(page);
  page.once("dialog", dialog => dialog.accept());
  await action(page, "delete").click();
  await expect(action(page, "status")).toHaveText("Saved draft deleted.");
  assert.equal(await storage(page, draftKey), null);
  await page.keyboard.press("Escape");
  await verifyRules(page, "desktop");
  assert.deepEqual({ errors, network }, { errors: [], network: [] });
  await page.close();
}
async function verifyTouch(browser, origin, width, height) {
  const page = await browser.newPage({ viewport: { width, height }, isMobile: true, hasTouch: true });
  await page.goto(origin);
  await openEditor(page);
  await verifyPainting(page, true);
  await expect(action(page, "test")).toBeEnabled();
  assert.equal(await editor(page).evaluate(dialog => dialog.scrollWidth > dialog.clientWidth), false);
  await editor(page).evaluate(dialog => { dialog.scrollTop = 0; });
  await page.screenshot({ path: `${evidence}/editor-${width}.png` });
  await page.keyboard.press("Escape");
  await verifyRules(page, String(width));
  await page.close();
}
async function verifyWaiting(browser, origin) {
  const page = await browser.newPage({ viewport: desktop });
  const connecting = page.waitForEvent("websocket", socket => new URL(socket.url()).pathname.startsWith("/ws/room/"));
  await page.goto(origin);
  await expect(page.locator("#lobby-connection")).toHaveText("Disconnected");
  await page.locator("[data-queue-mode=coop]").click();
  const socket = await connecting;
  await expect(page.locator("#lobby-cancel")).toBeVisible();
  await openEditor(page);
  await expect(action(page, "test")).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.locator("#lobby-cancel").click();
  await expect(page.locator("#lobby-cancel")).toBeHidden();
  await openEditor(page);
  const disconnected = socket.waitForEvent("close", { timeout: 5000 });
  await action(page, "test").click();
  await disconnected;
  await expect(page.locator("main")).toHaveAttribute("data-mode", "construction");
  await page.locator("#menu").click();
  await page.keyboard.press("Escape");
  await expect(page.locator("#lobby-connection")).toHaveText("Disconnected");
  await page.close();
}

await mkdir(evidence, { recursive: true });
const open = await startOpenRoom();
let app, browser;
try {
  app = await preview({ configFile: false, preview: { host: "127.0.0.1", port: 0 } });
  browser = await chromium.launch();
  const origin = `http://127.0.0.1:${app.httpServer.address().port}`;
  await verifyOffline(browser, origin);
  for (const [width, height] of [[360, 740], [390, 844], [844, 390]]) await verifyTouch(browser, origin, width, height);
  await verifyWaiting(browser, open.origin);
  console.log("Map construction verified with mouse, keyboard, touch, local text files, real Test inputs, rules and Open Room lifecycle.");
} finally {
  await Promise.all([browser?.close(), app && new Promise(resolve => app.httpServer.close(resolve)), open.close()]);
}
