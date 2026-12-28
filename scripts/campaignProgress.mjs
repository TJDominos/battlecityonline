import assert from "node:assert/strict";
import { setImmediate as settled } from "node:timers/promises";
import { reinforcementInterval } from "../.local/progress/src/ai.js";
import { writeCell } from "../.local/progress/src/arena.js";
import { defenseCount } from "../.local/progress/src/classic.js";
import { initialDeployment } from "../.local/progress/src/classicValidation.js";
import { POINTS_PER_ENEMY } from "../.local/progress/src/defense.js";
import { isRoomBattlefield } from "../.local/progress/src/roomSnapshot.js";
import { captureCheckpoint, readCheckpoint } from "../.local/progress/src/saveState.js";
import { createCampaign, createState, step } from "../.local/progress/src/simulation.js";
import { STAGE_BREAK_TICKS, STAGE_COUNT, registerStagePack, stageTiles } from "../.local/progress/src/stages.js";
import { soloFrames } from "../tests/playthrough.js";

function roundTrip(state, local = false) {
  const captured = captureCheckpoint(state, local);
  assert.ok(captured, `Stage ${state.campaign.stage} at tick ${state.tick} (${state.phase})`);
  const input = JSON.parse(JSON.stringify(captured.input));
  assert.equal(input.schemaVersion, 1);
  assert.deepEqual(readCheckpoint(input, local), state);
  return input;
}

function replay(state, ticks) {
  const input = roundTrip(state);
  let resumed = readCheckpoint(input);
  for (let i = 0; i < ticks; i++) {
    const seq = state.tick + 1;
    const inputs = { p1: { dir: "up", fire: true, seq, fireSeq: seq } };
    state = step(state, inputs);
    resumed = step(resumed, inputs);
    assert.deepEqual(resumed, state);
    roundTrip(resumed);
  }
  return resumed;
}

function checkCampaignRoute() {
  let victory;
  for (const state of soloFrames(1, undefined, createCampaign("solo"))) {
    const input = roundTrip(state);
    assert.deepEqual(input.summary.milestones, []);
    assert.deepEqual(input.summary.leaderboards, []);
    if (state.campaign.advanceTicks === STAGE_BREAK_TICKS) {
      victory = state;
      break;
    }
  }
  assert.ok(victory);
  const lastBreak = replay(victory, STAGE_BREAK_TICKS - 1);
  const second = replay(lastBreak, 1);
  assert.equal(second.campaign.stage, 2);
  assert.deepEqual(second.tiles, stageTiles(2));
  const battle = replay(second, 45);
  assert.equal(battle.phase, "playing");
  assert.equal(battle.campaign.stage, 2);
  return { lastBreak, second, battle };
}

function minimumClearTicks(mode) {
  return (defenseCount(mode) - initialDeployment(mode)) * reinforcementInterval(mode);
}

function clearStage(state) {
  const total = defenseCount(state.mode);
  return step({
    ...state, tick: state.campaign.startTick + minimumClearTicks(state.mode),
    score: state.campaign.startScore + total * POINTS_PER_ENEMY,
    remaining: 0, enemies: [], classic: { ...state.classic, spawned: total },
  }, {});
}

function checkFinalStage() {
  const initial = createCampaign("solo");
  const minimumClear = minimumClearTicks(initial.mode);
  const startTick = (STAGE_COUNT - 1) * (minimumClear + STAGE_BREAK_TICKS);
  const startScore = (STAGE_COUNT - 1) * defenseCount(initial.mode) * POINTS_PER_ENEMY;
  const terminal = clearStage({
    ...initial, tiles: stageTiles(STAGE_COUNT),
    campaign: { ...initial.campaign, stage: STAGE_COUNT, startScore, startTick },
  });
  const final = roundTrip(terminal);
  assert.equal(terminal.phase, "won");
  assert.equal(terminal.campaign.advanceTicks, 0);
  assert.equal(step(terminal, {}), terminal);
  assert.equal(final.data.resumable, false);
  assert.deepEqual(final.summary.milestones, ["solo_cleared"]);
  assert.deepEqual(final.summary.leaderboards, []);
}

function rejectCheckpoints(corruptions) {
  for (const [state, corrupt] of corruptions) {
    const input = roundTrip(state);
    corrupt(input.data.state);
    assert.equal(readCheckpoint(input), undefined, corrupt.toString());
    assert.equal(captureCheckpoint(input.data.state), undefined, corrupt.toString());
  }
}

function checkSelectedStart() {
  const initial = createCampaign("solo", 4, undefined, 7);
  roundTrip(initial);
  const cleared = clearStage(initial);
  Object.assign(cleared.players[0], { lives: 4, level: 2 });
  const next = replay(cleared, STAGE_BREAK_TICKS);
  const stageScore = defenseCount(initial.mode) * POINTS_PER_ENEMY;
  assert.deepEqual(next.campaign, {
    ...initial.campaign, stage: 8, startTick: cleared.tick + STAGE_BREAK_TICKS, startScore: stageScore,
  });
  assert.deepEqual([next.score, next.players[0].lives, next.players[0].level], [stageScore, 4, 2]);
  rejectCheckpoints([
    ...[0, 8, STAGE_COUNT + 1, 7.5, null, "7"].map(firstStage => [initial, state => { state.campaign.firstStage = firstStage; }]),
    [initial, state => { state.tick++; state.campaign.startTick++; }],
    [initial, state => { state.score += stageScore; state.campaign.startScore += stageScore; }],
    [initial, state => { state.players[0].lives++; }],
    [initial, state => { state.players[0].level++; }],
    [next, state => { state.players[0].lives = 7; }],
    [next, state => { state.tick = 1; state.campaign.startTick = 1; }],
  ]);
  const last = createCampaign("solo", 4, undefined, STAGE_COUNT);
  roundTrip(last);
  const final = roundTrip(clearStage(last));
  assert.equal(final.data.resumable, false);
  assert.deepEqual(final.summary.milestones, ["solo_cleared"]);
  assert.equal(final.summary.score, stageScore);
}

function checkRejections(second, battle, lastBreak) {
  rejectCheckpoints([
    [second, state => { state.campaign.stage = 36; }],
    [second, state => { state.campaign.pack = "unknown"; }],
    [second, state => { state.campaign.startTick = 0; }],
    [second, state => { state.campaign.startTick++; }],
    [second, state => { state.campaign.startScore = 0; }],
    [second, state => { state.campaign.advanceTicks = STAGE_BREAK_TICKS; }],
    [second, state => { state.campaign.foreign = 0; }],
    [second, state => { state.campaign = null; }],
    [second, state => { delete state.classic; }],
    [second, state => { state.remaining++; }],
    [second, state => { state.score += 100; }],
    [second, state => { state.players[0].id = "p2"; }],
    [second, state => { state.players[0].helmetTicks = 10; }],
    [battle, state => { state.players[0].lives = 7; }],
    [battle, state => { state.players[0].lastSeq = Number.MAX_SAFE_INTEGER; }],
    [battle, state => { state.classic.spawned++; state.remaining--; state.score += 100; }],
    [battle, state => { writeCell(state.tiles, 6, 12, "."); }],
    [lastBreak, state => { state.campaign.advanceTicks = 0; }],
    [lastBreak, state => { state.phase = "won"; }],
    [lastBreak, state => { state.baseAlive = false; }],
  ]);
  const priorAwards = structuredClone(second);
  priorAwards.players[0].lives = 6;
  roundTrip(priorAwards);
}

function authoredPack(label) {
  return {
    version: 1,
    stages: Array.from({ length: STAGE_COUNT }, (_, index) => ({
      id: `${label} ${index + 1}`, header: " ".repeat(20), tiles: stageTiles(index + 1),
    })),
  };
}

async function checkPackBoundaries({ fixture, hostStore, localStore }) {
  const pack = registerStagePack(authoredPack("Authored"));
  const state = createCampaign("solo", 4, pack, 7);
  const input = roundTrip(state, true);
  assert.equal(captureCheckpoint(state), undefined);
  assert.equal(readCheckpoint(input), undefined);
  assert.equal(isRoomBattlefield(createCampaign("coop", 4, pack), "coop"), false);

  const hosted = hostStore();
  const saved = hosted.progress.save(state);
  await saved;
  await hosted.progress.save(state);
  assert.deepEqual(hosted.calls, []);
  const reopenedHost = hostStore({ load: () => input });
  await settled();
  assert.equal(reopenedHost.progress.resume(), undefined);

  const store = localStore();
  const { progress } = fixture();
  await progress.save(state);
  assert.deepEqual(JSON.parse(store.raw()), input);
  const reopenedLocal = fixture();
  await settled();
  assert.deepEqual(reopenedLocal.progress.resume(), state);
  assert.notEqual(registerStagePack(authoredPack("Replacement")), pack);
  assert.equal(readCheckpoint(input, true), undefined);
  assert.equal(reopenedLocal.progress.resume(), undefined);
}

async function checkStageAutosave({ fixture, hostStore, localStore }, lastBreak, second) {
  const original = JSON.stringify(captureCheckpoint(createState("solo")).input);
  const store = localStore(original);
  const local = fixture();
  local.progress.observe(createCampaign("solo"));
  await settled();
  assert.equal(store.raw(), original);
  const early = [...soloFrames(1, undefined, createCampaign("solo"))][99];
  local.progress.observe(early);
  await settled();
  assert.deepEqual(JSON.parse(store.raw()).data.state, early);
  local.progress.observe(lastBreak);
  await settled();
  assert.deepEqual(JSON.parse(store.raw()).data.state, lastBreak);
  local.progress.observe(second);
  await settled();
  assert.deepEqual(JSON.parse(store.raw()).data.state, second);

  const host = hostStore();
  host.progress.observe(lastBreak);
  await settled();
  host.progress.observe(second);
  await settled();
  assert.deepEqual(host.calls.map(input => input.data.state), [lastBreak, second]);
  assert.deepEqual(host.progress.resume(), second);
}

export async function checkCampaignProgress(stores) {
  const { lastBreak, second, battle } = checkCampaignRoute();
  checkFinalStage();
  checkSelectedStart();
  checkRejections(second, battle, lastBreak);
  await checkStageAutosave(stores, lastBreak, second);
  await checkPackBoundaries(stores);
}
