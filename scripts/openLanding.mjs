import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { DEFAULT_PACK, stageName, STAGE_COUNT } from "../.local/tests/stages.js";

export const modeButton = (page, mode) => page.locator(`[data-queue-mode="${mode}"]`);
export const waitingRow = (page, id) => page.locator(`#lobby-waiting li[data-table="${id}"]`);
export const joinButton = (page, id) => waitingRow(page, id).locator(`[data-join-table="${id}"]`);
export const roomLabel = id => "Room " + id.slice("table-".length).padStart(2, "0");
export const stageLabel = stage => `Stage ${String(stage).padStart(2, "0")}`;

const thumbnail = (page, stage) => page.locator(`#maps-dialog [data-stage="${stage}"]`);
const preview = page => page.locator("#map-preview");

export async function expectDemo(page) {
  await expect(page.locator("#lobby-pilots-title")).toHaveText("Online players");
  await expect(page.locator("#lobby-empty-pilots")).toHaveText("Demo · Fictional roster");
  await expect(page.locator("#lobby-roster li")).toHaveCount(3);
  await expect(page.locator("#lobby-roster")).toContainText("Copper Comet");
  await expect(page.locator("#lobby-online")).toHaveText("3");
  await expect(page.locator("#lobby-waiting li")).toHaveCount(0);
}

export async function expectConnected(page) {
  await expect(page.locator("#lobby-connection")).toHaveAttribute("data-connection", "connected");
  await expect(page.locator("#lobby-pilots-title")).toHaveText("Room players");
  await expect(page.locator("#lobby-empty-pilots")).toBeHidden();
  await expect(page.locator("#lobby-roster")).not.toContainText("Copper Comet");
}

export async function selectOnlineStage(page, stage) {
  const maps = page.locator("#show-maps");
  await maps.click();
  await thumbnail(page, stage).click();
  await expect(maps).toHaveAttribute("data-stage", String(stage));
  await page.locator("#online-stage").check();
  await expect(page.locator("#online-stage-name")).toHaveText(`${stageLabel(stage)} · ${stageName(stage)}`);
}

export async function checkStageGallery(page, chooseStage) {
  const maps = page.locator("#show-maps");
  await expect(maps).toHaveAttribute("data-pack", DEFAULT_PACK);
  await maps.click();
  await expect(page.locator("#maps-dialog [data-stage]")).toHaveCount(STAGE_COUNT);
  await expect(thumbnail(page, 1)).toBeFocused();
  const selected = thumbnail(page, chooseStage);
  await expect(selected).toContainText(stageName(chooseStage));
  const before = await preview(page).evaluate(canvas => canvas.toDataURL());
  const expected = await selected.locator("canvas").evaluate(canvas => canvas.toDataURL());
  await page.keyboard.press("End");
  await expect(thumbnail(page, STAGE_COUNT)).toBeFocused();
  await selected.click();
  await expect(page.locator("#maps-dialog")).toBeHidden();
  await expect(maps).toBeFocused();
  await expect(maps).toHaveAttribute("data-stage", String(chooseStage));
  await expect(preview(page)).toHaveAccessibleName(`${stageLabel(chooseStage)} map, ${stageName(chooseStage)}`);
  const actual = await preview(page).evaluate(canvas => canvas.toDataURL());
  assert.notEqual(before, actual, "Selecting a stage changes the rendered map");
  assert.equal(actual, expected, "The selected preview matches its gallery thumbnail");
}

export async function checkWaitingStage(page, id, stage) {
  const row = waitingRow(page, id);
  await expect(row).toContainText(`${stageLabel(stage)} · ${stageName(stage)}`);
  await expect(row.locator("canvas")).toBeVisible();
}

export async function checkWidth(page) {
  const { visible, content } = await page.evaluate(() => ({
    visible: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
  }));
  assert.ok(content <= visible, "No horizontal overflow");
}

export async function reachControl(control, enabled = true) {
  await expect(control).toBeVisible();
  await control.scrollIntoViewIfNeeded();
  await expect(control).toBeInViewport({ ratio: 1 });
  if (enabled) await control.click({ trial: true });
}
