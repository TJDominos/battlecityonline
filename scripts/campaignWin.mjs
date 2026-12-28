import assert from "node:assert/strict";
import { defenseCount } from "../.local/tests/classic.js";
import { POINTS_PER_ENEMY, STARTING_LIVES } from "../.local/tests/defense.js";
import { DIRECTIONS } from "../.local/tests/arena.js";
import { createCampaign, step } from "../.local/tests/simulation.js";
import { DEFAULT_PACK, STAGE_BREAK_TICKS, STAGE_COUNT, stageName, stageTiles } from "../.local/tests/stages.js";
import { campaignRoute, CAMPAIGN_SEED } from "../tests/campaignRoute.js";

const ROUTE_DIRECTIONS = [null, ...DIRECTIONS];
const INPUT_VARIANTS = ROUTE_DIRECTIONS.length * 2;
const MAX_RUN = 25;
const STAGE_SCORE = defenseCount("solo") * POINTS_PER_ENEMY;

function* decodeRoute(route, startTick) {
  const bytes = Buffer.from(route, "base64");
  assert.equal(bytes.toString("base64"), route, "Route encoding must be canonical");
  let seq = startTick;
  for (const byte of bytes) {
    assert.ok(byte < INPUT_VARIANTS * MAX_RUN, "Invalid input run length");
    const code = byte % INPUT_VARIANTS;
    const dir = ROUTE_DIRECTIONS[code % ROUTE_DIRECTIONS.length];
    const fire = code >= ROUTE_DIRECTIONS.length;
    const duration = Math.floor(byte / INPUT_VARIANTS) + 1;
    for (let tick = 0; tick < duration; tick++) {
      yield { dir, fire, seq: seq++, fireSeq: 0 };
    }
  }
}

function playStage(state, route) {
  const { stage, startTick } = state.campaign;
  for (const input of decodeRoute(route, startTick)) {
    assert.equal(state.phase, "playing", `Stage ${stage} accepted input after the game ended`);
    assert.equal(state.campaign.advanceTicks, 0, `Stage ${stage} accepted input after clearing`);
    assert.equal(input.seq, state.tick);
    assert.ok(input.seq > state.players[0].lastSeq, "Input sequence must increase");
    const next = step(state, { p1: input });
    assert.equal(next.tick, state.tick + 1);
    assert.equal(next.players[0].lastSeq, input.seq);
    state = next;
  }
  return state;
}

function playStageBreak(state) {
  const tick = state.tick;
  const { stage } = state.campaign;
  const [{ lives, level, lastSeq, lastFireSeq }] = state.players;
  for (let elapsed = 0; elapsed < STAGE_BREAK_TICKS; elapsed++) {
    assert.equal(state.campaign.advanceTicks, STAGE_BREAK_TICKS - elapsed);
    state = step(state, {});
    assert.equal(state.tick, tick + elapsed + 1);
  }
  assert.deepEqual(state.campaign, {
    stage: stage + 1, pack: DEFAULT_PACK, startTick: tick + STAGE_BREAK_TICKS, startScore: state.score, advanceTicks: 0,
  });
  const [player] = state.players;
  assert.deepEqual(
    [player.lives, player.level, player.lastSeq, player.lastFireSeq],
    [lives, level, lastSeq, lastFireSeq],
  );
  return state;
}

function assertStageResult(state, checkpoint) {
  const { stage, startTick } = state.campaign;
  const [{ lives, level }] = state.players;
  const finalStage = stage === STAGE_COUNT;
  assert.deepEqual(
    [state.tick - startTick, lives, level, state.seed],
    checkpoint,
    `Unexpected checkpoint at stage ${stage}`,
  );
  assert.equal(state.phase, finalStage ? "won" : "playing");
  assert.equal(state.campaign.advanceTicks, finalStage ? 0 : STAGE_BREAK_TICKS);
  assert.equal(state.baseAlive, true);
  assert.equal(state.remaining, 0);
  assert.equal(state.enemies.length, 0);
  assert.ok(lives > 0);
  assert.equal(state.score, stage * STAGE_SCORE);
}

function playCampaign() {
  let state = createCampaign("solo", CAMPAIGN_SEED);
  assert.equal(state.players[0].lives, STARTING_LIVES);
  assert.equal(campaignRoute.length, STAGE_COUNT);
  const layouts = new Set();
  const stages = [];
  for (const [index, { route, checkpoint }] of campaignRoute.entries()) {
    const stage = index + 1;
    assert.equal(state.campaign.stage, stage);
    assert.equal(state.campaign.pack, DEFAULT_PACK);
    assert.equal(state.campaign.startScore, index * STAGE_SCORE);
    assert.deepEqual(state.tiles, stageTiles(stage));
    layouts.add(state.tiles.join("\n"));
    state = playStage(state, route);
    assertStageResult(state, checkpoint);
    stages.push({ stage, name: stageName(stage), tick: state.tick, score: state.score, lives: state.players[0].lives });
    if (stage < STAGE_COUNT) state = playStageBreak(state);
  }
  assert.equal(layouts.size, STAGE_COUNT);
  assert.equal(step(state, {}), state);
  return { stages, state };
}

const first = playCampaign();
assert.deepEqual(playCampaign(), first, "Replay must produce the same checkpoints and final state");
for (const { stage, name, tick, score, lives } of first.stages) {
  console.log(`Stage ${stage} ${name}, tick ${tick}, score ${score}, lives ${lives}`);
}
console.log(`Seed ${CAMPAIGN_SEED} cleared all ${STAGE_COUNT} stages twice with identical results.`);
