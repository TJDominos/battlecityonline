import assert from "node:assert/strict";
import test from "node:test";
import { createCampaign, createState, step } from "../.local/tests/simulation.js";
import { DEFAULT_PACK, STAGE_COUNT, registerStagePack, stageTiles } from "../.local/tests/stages.js";

test("starting a defense campaign on stage 1 preserves the default state and serialized shape", () => {
  const state = createCampaign("solo", 248);
  assert.equal(JSON.stringify(createCampaign("solo", 248, DEFAULT_PACK, 1)), JSON.stringify(state));
  assert.deepEqual(state.campaign, { stage: 1, pack: DEFAULT_PACK, startTick: 0, startScore: 0, advanceTicks: 0 });
  assert.equal(Object.hasOwn(state.campaign, "firstStage"), false);
});

test("selected defense stages start with fresh players, enemies, score and timing in every defense mode", () => {
  for (const mode of ["solo", "coop", "coop4"]) {
    const fresh = createState(mode, 248);
    for (const [stage, squadCount] of [[7, 54], [STAGE_COUNT, 120]]) {
      const { campaign, ...battlefield } = createCampaign(mode, 248, DEFAULT_PACK, stage);
      const remaining = mode === "coop4" ? squadCount - fresh.enemies.length : fresh.remaining;
      assert.deepEqual(battlefield, { ...fresh, tiles: stageTiles(stage), remaining });
      assert.deepEqual(campaign, { stage, pack: DEFAULT_PACK, startTick: 0, startScore: 0, advanceTicks: 0, firstStage: stage });
    }
  }
});

test("a selected stage uses its layout from the supplied pack", () => {
  const pack = registerStagePack({
    version: 1,
    stages: Array.from({ length: STAGE_COUNT }, (_, index) => ({
      id: `Test ${index + 1}`, header: " ".repeat(20), tiles: stageTiles((index + 1) % STAGE_COUNT + 1),
    })),
  });
  const state = createCampaign("solo", 248, pack, 7);
  assert.equal(state.campaign.pack, pack);
  assert.deepEqual(state.tiles, stageTiles(8));
  assert.deepEqual(step(state, {}).campaign, state.campaign);
});

test("defense stage selection rejects unavailable stages and unknown packs", () => {
  for (const stage of [-1, 0, 1.5, STAGE_COUNT + 1, NaN, Infinity, null, "7"]) {
    assert.throws(() => createCampaign("solo", 1, DEFAULT_PACK, stage), RangeError);
  }
  assert.throws(() => createCampaign("solo", 1, "unknown", 7), /Unknown campaign pack/);
});

test("stage and pack selection leave versus modes on their single arena", () => {
  for (const mode of ["duel", "teams"]) {
    const state = createCampaign(mode, 248, "unknown", STAGE_COUNT);
    assert.equal(Object.hasOwn(state, "campaign"), false);
    assert.deepEqual(state, createState(mode, 248));
  }
});
