import assert from "node:assert/strict";
import test from "node:test";
import { MAP } from "../.local/tests/arena.js";
import { HZ } from "../.local/tests/model.js";
import { ROOM_MODES } from "../.local/tests/modes.js";
import { createCampaign, createState, step } from "../.local/tests/simulation.js";
import { DEFAULT_PACK, LEGACY_PACK, STAGE_BREAK_TICKS, STAGE_COUNT, stageName, stageTiles } from "../.local/tests/stages.js";

test("campaign stage one uses a fresh copy of the defense arena", () => {
  assert.equal(STAGE_COUNT, 35);
  assert.equal(STAGE_BREAK_TICKS, 3 * HZ);
  assert.equal(DEFAULT_PACK, "battle-v2");
  assert.equal(LEGACY_PACK, "ironwood-v1");
  const expected = [...MAP];
  const initial = stageTiles(1);
  assert.deepEqual(initial, expected);
  initial.pop();
  assert.deepEqual(MAP, expected);
  assert.deepEqual(stageTiles(1, DEFAULT_PACK), expected);
  assert.deepEqual(stageTiles(1, LEGACY_PACK), expected);
});

test("new campaigns use enhanced layouts while legacy stage IDs and rows remain available", () => {
  const enhanced = new Set();
  for (let stage = 2; stage <= STAGE_COUNT; stage++) {
    const old = stageTiles(stage, LEGACY_PACK);
    const next = stageTiles(stage, DEFAULT_PACK);
    assert.equal(stageName(stage, LEGACY_PACK), stageName(stage));
    assert.match(old.join(""), /^[.#X*~B]+$/);
    assert.notDeepEqual(next, old);
    for (const tile of next.join("")) enhanced.add(tile);
  }
  for (const tile of "IurdlURDL+=") assert.ok(enhanced.has(tile), tile);
  assert.equal(createCampaign("solo").campaign.pack, DEFAULT_PACK);
});

test("campaign rejects unavailable stages and unknown packs", () => {
  for (const stage of [0, 1.5, STAGE_COUNT + 1, NaN]) {
    assert.throws(() => stageTiles(stage), RangeError);
  }
  assert.throws(() => stageTiles(1, "other-pack"), /Unknown campaign pack/);
});

test("ordinary defense and PvP omit campaign metadata", () => {
  for (const mode of ["solo", ...ROOM_MODES]) {
    const initial = createState(mode);
    assert.equal(Object.hasOwn(initial, "campaign"), false, mode);
    assert.equal(Object.hasOwn(step(initial, {}), "campaign"), false, mode);
  }
});

test("opt-in campaign metadata survives a simulation step and JSON roundtrip", () => {
  const initial = createState("solo");
  const campaign = { stage: 1, startTick: initial.tick, startScore: initial.score, advanceTicks: 0, pack: DEFAULT_PACK };
  const next = step({ ...initial, campaign: { ...campaign } }, {});
  assert.equal(next.tick, initial.tick + 1);
  assert.deepEqual(next.campaign, campaign);
  assert.deepEqual(JSON.parse(JSON.stringify(next)).campaign, campaign);
});
