import assert from "node:assert/strict";
import test from "node:test";
import { center, writeCell } from "../.local/tests/arena.js";
import { createCampaign, createState, step } from "../.local/tests/simulation.js";
import { DEFAULT_PACK, STAGE_BREAK_TICKS, STAGE_COUNT, stageTiles } from "../.local/tests/stages.js";
import { FIRST_CARRIER_ROUTE, soloFrames } from "./playthrough.js";

function classicState({ campaign, ...state }) {
  return state;
}

function clearStage(state) {
  const total = state.classic.spawned + state.remaining;
  const lastEnemy = { ...state.enemies[0], id: `e${total}`, x: center(1), y: center(0) };
  return step({
    ...state,
    classic: { spawned: total, freezeTicks: 12, shovelTicks: 0 },
    score: state.campaign.startScore + (total - 1) * 100,
    remaining: 0,
    enemies: [lastEnemy],
    bullets: [...state.bullets, { x: lastEnemy.x, y: lastEnemy.y + 12, dir: "up", owner: "p1", level: 1 }],
  }, {});
}

function finishBreak(state, inputs = {}) {
  for (let i = 0; i < STAGE_BREAK_TICKS; i++) state = step(state, inputs);
  return state;
}

test("ordinary solo movement and fire clear Stage 1 and continue on Stage 2", () => {
  const frames = [...soloFrames(1, undefined, createCampaign("solo"))];
  const victory = frames.find(state => state.campaign.advanceTicks === STAGE_BREAK_TICKS);
  assert.ok(victory);
  assert.deepEqual([victory.tick, victory.score, victory.phase, victory.baseAlive], [1352, 2000, "playing", true]);
  const next = finishBreak(victory);
  assert.deepEqual(next.tiles, stageTiles(2));
  assert.deepEqual(next.campaign, {
    stage: 2, startTick: 1352 + STAGE_BREAK_TICKS, startScore: 2000, advanceTicks: 0, pack: DEFAULT_PACK,
  });
  assert.equal(next.tick, next.campaign.startTick);
  const [tank] = next.players;
  const moved = step(next, { p1: { dir: "up", fire: true, seq: tank.lastSeq + 1, fireSeq: tank.lastFireSeq + 1 } });
  assert.ok(moved.players[0].y < tank.y);
  assert.ok(moved.bullets.some(bullet => bullet.owner === "p1"));
  assert.equal(moved.players[0].lastFireSeq, tank.lastFireSeq + 1);
});

test("campaign Stage 1 preserves every tank, projectile, drop, and RNG outcome in the seed 248 replay", () => {
  const classic = [...soloFrames(248, FIRST_CARRIER_ROUTE)];
  const campaign = [...soloFrames(248, FIRST_CARRIER_ROUTE, createCampaign("solo", 248))];
  assert.deepEqual(campaign.map(classicState), classic);
  assert.deepEqual(campaign[277].pickups, [{ x: 176, y: 48, kind: "star", ttl: 200 }]);
  assert.equal(campaign[300].players[0].level, 2);
});

test("all stages carry persistent player state, freeze for 60 ticks, and win only after Stage 35", () => {
  let state = createCampaign("coop", 248);
  Object.assign(state.players[0], { lives: 4, level: 4, lastSeq: 51, lastFireSeq: 25, helmetTicks: 30 });
  Object.assign(state.players[1], { lives: 0, lastSeq: 9, lastFireSeq: 8 });
  writeCell(state.tiles, 5, 11, ".");
  state.bullets.push({ x: center(0), y: center(0), dir: "down", owner: "e1" });
  state.pickups.push({ x: center(0), y: center(0), ttl: 50, kind: "shovel" });
  const action = { p1: { dir: "up", fire: true, seq: 52, fireSeq: 26 } };
  for (let stage = 1; stage <= STAGE_COUNT; stage++) {
    const cleared = clearStage(state);
    assert.equal(cleared.campaign.stage, stage);
    assert.equal(cleared.score, 2000 * stage);
    assert.equal(cleared.enemies.length, 0);
    if (stage === STAGE_COUNT) {
      assert.equal(cleared.phase, "won");
      assert.equal(cleared.campaign.advanceTicks, 0);
      assert.equal(step(cleared, action), cleared);
      continue;
    }
    assert.equal(cleared.phase, "playing");
    assert.equal(cleared.campaign.advanceTicks, STAGE_BREAK_TICKS);
    const resting = step(cleared, action);
    assert.deepEqual(classicState(resting), { ...classicState(cleared), tick: cleared.tick + 1 });
    assert.equal(resting.campaign.advanceTicks, STAGE_BREAK_TICKS - 1);
    state = finishBreak(cleared, action);
    assertStageStart(state, cleared, stage + 1);
  }
});

function assertStageStart(state, cleared, stage) {
  const initial = createState("coop", cleared.seed);
  assert.deepEqual(state.campaign, {
    stage, startTick: cleared.tick + STAGE_BREAK_TICKS, startScore: cleared.score, advanceTicks: 0, pack: DEFAULT_PACK,
  });
  assert.equal(state.tick, state.campaign.startTick);
  assert.deepEqual(state.tiles, stageTiles(stage));
  assert.equal(state.seed, cleared.seed);
  for (const key of ["enemies", "remaining", "classic", "bullets", "effects", "pickups", "baseAlive"]) {
    assert.deepEqual(state[key], initial[key]);
  }
  assert.deepEqual(state.players, initial.players.map((tank, index) => {
    const { lives, level, lastSeq, lastFireSeq } = cleared.players[index];
    return { ...tank, lives, level, lastSeq, lastFireSeq };
  }));
  const stale = step(state, { p1: { dir: "up", fire: true, seq: 51, fireSeq: 25 } });
  assert.deepEqual(stale.players, state.players);
  assert.ok(!stale.bullets.some(bullet => bullet.owner === "p1"));
}

test("simultaneous last enemy and depot destruction ends the run in defeat", () => {
  const state = createCampaign("solo");
  writeCell(state.tiles, 6, 11, ".");
  state.bullets.push({ x: center(6), y: 383, dir: "down", owner: "e1" });
  const lost = clearStage(state);
  assert.deepEqual([lost.phase, lost.baseAlive, lost.score, lost.campaign.advanceTicks], ["lost", false, 2000, 0]);
  assert.equal(step(lost, {}), lost);
});

test("later-stage enemies use elapsed stage ticks for targeting, attacking and waves", () => {
  for (const mode of ["coop", "coop4"]) {
    let early = createCampaign(mode, 1, DEFAULT_PACK, 18);
    early.enemies.pop();
    early.score = 100;
    early.coopScores.unassigned = 100;
    const offset = 2401;
    let late = {
      ...structuredClone(early), tick: offset,
      campaign: { ...early.campaign, startTick: offset },
    };
    for (let elapsed = 0; elapsed < 260; elapsed++) {
      early = step(early, {});
      late = step(late, {});
      assert.deepEqual(classicState(late), { ...classicState(early), tick: early.tick + offset }, `${mode} at ${elapsed}`);
    }
    assert.ok(early.classic.spawned > 3);
  }
});

test("versus remains single-arena and old defense runs still stop on their first win", () => {
  for (const mode of ["duel", "teams"]) {
    assert.deepEqual(createCampaign(mode, 9), createState(mode, 9));
  }
  const legacy = [...soloFrames(1)].at(-1);
  assert.equal(legacy.phase, "won");
  assert.equal(legacy.campaign, undefined);
  assert.equal(step(legacy, {}), legacy);
});
