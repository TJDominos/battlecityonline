import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { expect } from "@playwright/test";
import { computeSaveChecksum } from "@randseed/game-sdk";
import { advanceBattle, pauseBattle, soloSlot } from "./classicPlay.mjs";
import { hold } from "./profile.mjs";

const require = createRequire(import.meta.url);
const root = new URL("../", import.meta.url);
const publicOwner = "pilot-a:public";

export async function campaignFixture() {
  execFileSync(process.execPath, [
    require.resolve("typescript/bin/tsc"), "--module", "NodeNext", "--target", "ES2022",
    "--strict", "--skipLibCheck", "--outDir", ".local/tests", "src/simulation.ts", "src/modes.ts",
  ], { cwd: root, stdio: "inherit" });
  const { createCampaign } = await import("../.local/tests/simulation.js");
  const { HZ } = await import("../.local/tests/model.js");
  const { STAGE_BREAK_TICKS } = await import("../.local/tests/stages.js");
  const { soloFrames } = await import("../tests/playthrough.js");
  const frames = [...soloFrames(1, undefined, createCampaign("solo"))];
  const finish = frames.findIndex(state => state.campaign.advanceTicks === STAGE_BREAK_TICKS);
  // Eight genuine input ticks before a legal Stage 01 clear, with one enemy remaining.
  const state = frames[finish - 8];
  assert.equal(state.score, 1900);
  const data = { resumable: true, state };
  const summary = {
    level: state.players[0].level,
    score: state.score,
    playTimeSec: Math.floor(state.tick / HZ),
    milestones: [],
    leaderboards: [],
  };
  const checkpoint = {
    slotId: "auto", schemaVersion: 1, revision: 1, data, summary,
    checksum: await computeSaveChecksum(summary, data),
  };
  return { checkpoint, clear: frames[finish], breakTicks: STAGE_BREAK_TICKS };
}

export async function manualSave(frame) {
  const settings = frame.locator("#settings");
  if (await settings.getAttribute("open") === null) await settings.locator("summary").click();
  await frame.locator("#save-solo").click();
}

async function expectBattle(frame, stage, score, lives) {
  await expect(frame.locator("#campaign-stage")).toHaveText(`Stage 0${stage} / 35`);
  await expect(frame.locator("#score")).toHaveText(String(score));
  await expect(frame.locator("#p1-lives")).toHaveText(`${lives}/3`);
}

async function resumeSolo({ page, frame }) {
  await expect(frame.locator("#arena canvas")).toHaveAttribute("role", "img");
  await page.bringToFront();
  await frame.locator("#continue-solo").focus();
  await expect(frame.locator("#continue-solo")).toBeFocused();
  await pauseBattle(frame);
  await frame.locator("#continue-solo").click();
  await expect(frame.locator("#arena")).toBeFocused();
}

async function advanceStage(journey, fixture) {
  const { page, frame, saved } = journey;
  const { clear, breakTicks } = fixture;
  const lives = clear.players[0].lives;
  await resumeSolo(journey);
  await expectBattle(frame, 1, 1900, lives);
  await hold(page, ["KeyW", "Space"], () => advanceBattle(frame, 8));
  await expect(frame.locator("#campaign-countdown")).toContainText("Next in 3s");
  await expectBattle(frame, 1, clear.score, lives);
  await advanceBattle(frame, breakTicks);
  await expectBattle(frame, 2, clear.score, lives);
  await expect.poll(async () => (await saved(publicOwner))?.data.state.campaign.stage).toBe(2);
  const checkpoint = await saved(publicOwner);
  assert.equal(checkpoint.data.state.score, clear.score);
  assert.equal(checkpoint.data.state.players[0].lives, lives);
  assert.equal(checkpoint.data.state.tick, clear.tick + breakTicks);
  return checkpoint;
}

export async function checkCampaign(journey, fixture) {
  const { page, frame, mount, saved, events } = journey;
  await page.evaluate(({ owner, checkpoint }) => hybridHost.seed(owner, checkpoint),
    { owner: publicOwner, checkpoint: fixture.checkpoint });
  await mount({ scope: publicOwner });
  await frame.locator("body").evaluate((_, { key, checkpoint }) => {
    localStorage.setItem(key, JSON.stringify(checkpoint));
  }, { key: soloSlot, checkpoint: fixture.checkpoint });
  await expect(frame.locator("#continue-stage")).toHaveText("Stage 01");
  const checkpoint = await advanceStage(journey, fixture);
  const beforeRemount = (await events()).length;
  await page.evaluate(() => shell.remount());
  await expect(frame.locator("#arena canvas")).toHaveAttribute("role", "img", { timeout: 10_000 });
  await expect.poll(async () => (await events()).slice(beforeRemount)
    .find(event => event.method === "storage.getProgress")).toEqual({
    method: "storage.getProgress", scope: publicOwner,
  });
  await expect(frame.locator("#continue-stage")).toHaveText("Stage 02");
  await resumeSolo(journey);
  await expectBattle(frame, 2, checkpoint.data.state.score, checkpoint.data.state.players[0].lives);
  await hold(page, ["KeyW", "Space"], () => advanceBattle(frame, 8));
  await manualSave(frame);
  await expect.poll(async () => (await saved(publicOwner))?.data.state.tick)
    .toBe(checkpoint.data.state.tick + 8);
  await expect(frame.locator("#save-status")).toContainText(/synced/i);
  const next = await saved(publicOwner);
  assert.equal(next.revision, checkpoint.revision + 1);
  assert.equal(next.data.state.campaign.stage, 2);
  assert.equal(next.checksum, await computeSaveChecksum(next.summary, next.data));
  assert.deepEqual(JSON.parse(await frame.locator("body").evaluate((_, key) => localStorage.getItem(key), soloSlot)),
    fixture.checkpoint);
}
