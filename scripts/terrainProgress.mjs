import assert from "node:assert/strict";
import { setImmediate as settled } from "node:timers/promises";
import { reinforcementInterval } from "../.local/host/src/ai.js";
import { center, writeCell } from "../.local/host/src/arena.js";
import { defenseCount } from "../.local/host/src/classic.js";
import { initialDeployment } from "../.local/host/src/classicValidation.js";
import { POINTS_PER_ENEMY } from "../.local/host/src/defense.js";
import { HZ, TILE } from "../.local/host/src/model.js";
import { createProgress } from "../.local/host/src/progress.js";
import { isRoomBattlefield } from "../.local/host/src/roomSnapshot.js";
import { captureCheckpoint, LOCAL_SLOT_KEY, readCheckpoint } from "../.local/host/src/saveState.js";
import { createCampaign, createState, step } from "../.local/host/src/simulation.js";
import { DEFAULT_PACK, LEGACY_PACK, STAGE_COUNT } from "../.local/host/src/stages.js";

function roundTrip(state) {
  const saved = captureCheckpoint(state);
  assert.ok(saved);
  const input = JSON.parse(JSON.stringify(saved.input));
  assert.equal(input.schemaVersion, 1);
  assert.deepEqual(readCheckpoint(input), state);
  assert.deepEqual(readCheckpoint(input, true), state);
  return input;
}

function driveToIce(mode) {
  let state = createCampaign(mode, 1, DEFAULT_PACK, 2);
  for (let i = 0; i < 17; i++) {
    state = step(state, { p1: { dir: "up", fire: false, seq: i, fireSeq: 0 } });
  }
  assert.ok(state.players[0].iceTicks > 0);
  return state;
}

function checkResumedDrift(state) {
  let resumed = readCheckpoint(roundTrip(state));
  for (let i = 0; i < 5; i++) {
    const inputs = { p1: { dir: null, fire: false, seq: state.tick, fireSeq: 0 } };
    state = step(state, inputs);
    resumed = step(resumed, inputs);
    assert.deepEqual(resumed, state);
    roundTrip(state);
  }
  assert.equal(state.players[0].iceTicks, undefined);
  const multiplayer = JSON.parse(JSON.stringify(driveToIce("coop")));
  assert.ok(isRoomBattlefield(multiplayer, "coop"));
  assert.equal(isRoomBattlefield(createCampaign("coop", 1, LEGACY_PACK), "coop"), false);
  const versus = createState("duel");
  assert.ok(isRoomBattlefield(versus, "duel"));
  writeCell(versus.tiles, 0, 0, "I");
  assert.equal(isRoomBattlefield(versus, "duel"), false);
}

function checkTileChanges(state, column, row, valid, forged) {
  const changed = structuredClone(state);
  for (const tile of valid) {
    writeCell(changed.tiles, column, row, tile);
    roundTrip(changed);
  }
  for (const tile of forged) {
    const input = roundTrip(state);
    writeCell(input.data.state.tiles, column, row, tile);
    assert.equal(readCheckpoint(input), undefined, `Forged tile at ${column},${row}: ${tile}`);
  }
}

function checkTerrainValidation(state) {
  checkTileChanges(state, 3, 3, ["u", "."], ["r", "+", "I"]);
  checkTileChanges(state, 4, 3, ["l", "u", "r", "d", "."], ["L", "X", "I"]);
  checkTileChanges(state, 5, 6, ["D", "."], ["d", "L", "="]);
  checkTileChanges(state, 4, 10, ["I"], [".", "X"]);
  const orchard = step(createCampaign("solo", 1, DEFAULT_PACK, 4), {});
  checkTileChanges(orchard, 6, 7, ["U", "R", "D", "L", "."], ["u", "#", "X"]);
  const fitting = structuredClone(state);
  Object.assign(fitting.players[0], { x: center(3), y: 3 * TILE + 26 });
  delete fitting.players[0].iceTicks;
  roundTrip(fitting);
  fitting.players[0].y--;
  assert.equal(captureCheckpoint(fitting), undefined);
  for (const ticks of [0, 4, "2", null]) {
    const input = roundTrip(state);
    input.data.state.players[0].iceTicks = ticks;
    assert.equal(readCheckpoint(input), undefined);
  }
}

function checkPartialVictory() {
  const initial = createCampaign("solo", 1, DEFAULT_PACK, STAGE_COUNT);
  const total = defenseCount("solo");
  const terminal = step({
    ...initial, tick: (total - initialDeployment("solo")) * reinforcementInterval("solo"),
    score: total * POINTS_PER_ENEMY, enemies: [], remaining: 0, classic: { ...initial.classic, spawned: total },
  }, {});
  assert.equal(terminal.phase, "won");
  const saved = roundTrip(terminal);
  assert.equal(saved.data.resumable, false);
  assert.deepEqual(saved.summary.milestones, []);
}

async function checkAutosave(legacy) {
  const original = JSON.stringify(roundTrip(legacy));
  let stored = original;
  globalThis.window = { localStorage: {
    getItem(key) {
      assert.equal(key, LOCAL_SLOT_KEY);
      return stored;
    },
    setItem(key, value) {
      assert.equal(key, LOCAL_SLOT_KEY);
      stored = value;
    },
  } };
  const progress = createProgress(Promise.resolve({ hosted: false }), () => {});
  await settled();
  assert.deepEqual(progress.resume(), legacy);
  let state = createCampaign("solo", 1, DEFAULT_PACK, 2);
  progress.observe(state);
  while (state.tick < 5 * HZ - 1) state = step(state, {});
  progress.observe(state);
  await settled();
  assert.equal(stored, original);
  state = step(state, {});
  progress.observe(state);
  await settled();
  assert.deepEqual(readCheckpoint(JSON.parse(stored), true), state);
}

async function checkCloudLegacy(legacy) {
  const writes = [];
  const input = roundTrip(legacy);
  const storage = {
    getProgress: async () => input,
    saveProgress: async value => { writes.push(value); return { status: "queued" }; },
    flush: async () => ({ pending: 0, flushed: 1 }),
    onSyncStatusChanged: () => {},
  };
  const progress = createProgress(Promise.resolve({ hosted: true, storage }), () => {});
  const advanced = step(legacy, {});
  await progress.save(advanced);
  assert.deepEqual(writes, [roundTrip(advanced)]);
  assert.deepEqual(progress.resume(), advanced);
}

const icy = driveToIce("solo");
checkResumedDrift(icy);
checkTerrainValidation(icy);
checkPartialVictory();
const legacy = createCampaign("solo", 1, LEGACY_PACK, 12);
await checkAutosave(legacy);
await checkCloudLegacy(legacy);
console.log("Enhanced terrain, resumed drift, private room validation, legacy saves, and selected-stage progress verified.");
