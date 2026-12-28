import assert from "node:assert/strict";
import { gunzipSync, gzipSync } from "node:zlib";
import { openGame } from "../.local/host/server/openRoom.js";
import { ReplayEncoder } from "../.local/host/server/replayEncoder.js";
import { isCarrier } from "../.local/host/src/classic.js";
import { POINTS_PER_ENEMY } from "../.local/host/src/defense.js";
import { HZ, MAX_PICKUP_TICKS, MAX_SQUAD_PICKUPS } from "../.local/host/src/model.js";
import { seatsFor } from "../.local/host/src/modes.js";
import { PICKUP_LIFETIME } from "../.local/host/src/pickups.js";
import { openReplayChunk, readReplaySummary, replayChunkIndex, verifyReplayRecord } from "../.local/host/src/replay.js";
import { REPLAY_CHUNK_TICKS, REPLAY_MAX_CHUNK_BYTES } from "../.local/host/src/replayTypes.js";
import { createCampaign, step } from "../.local/host/src/simulation.js";
import { STAGE_BREAK_TICKS, STAGE_COUNT, stageTiles } from "../.local/host/src/stages.js";
import { isBattlefield } from "../.local/host/src/stateValidation.js";
import { createSquadPilot } from "../tests/squadPilot.js";

const MODE = "coop4";
const SEATS = seatsFor(MODE);
const TIME_LIMIT = 5 * 60 * HZ;
const PAUSE_AT = REPLAY_CHUNK_TICKS - 3;
const PAUSE_TICKS = 11;
const MATCH_ID = "squad-pilot-2";
const FINAL_PROFILE = { order: 0, caution: 2 };

// Each entry is a simulation seed and driving profile found with ordinary inputs.
const WITNESSES = [
  [1, 0.25], [1, 0.25], [1, 0.25], [1, 0.65], [1, 0.65], [2, 4], [1, 0.65], [5, 0.25],
  [2, 0.25, "flank"], [1, 1.5], [1, 0.25], [1, 0.25], [1, 4], [1, 1.5], [1, 1], [2, 0.25],
  [1, 0.25], [1, 0.25], [1, 2], [1, 0.25, "flank"], [1, 0.25], [1, 0.65], [2, 0.65], [2, 0.25],
  [1, 1.5, "flank"], [1, 4], [1, 0.65], [2, 2], [29, 0.25], [2, 0.25],
  [1, 0.25], [3, 0.25], [2, 0.25], [1, 4],
];

function curve(stage, first, last) {
  return Math.round(first + (last - first) * (stage - 1) / (STAGE_COUNT - 1));
}

function counters() {
  return { peak: 0, drops: 0, expired: 0, collected: 0, pickupPilots: new Set(), laterCarriers: new Set() };
}

function validateFrame(state, stage) {
  const label = `Stage ${stage}, tick ${state.tick}`;
  assert.ok(isBattlefield(state, MODE), `${label} did not pass battlefield validation`);
  assert.equal(state.campaign.stage, stage, label);
  assert.equal(state.classic.spawned + state.remaining, curve(stage, 40, 120), label);
  assert.ok(state.enemies.length <= curve(stage, 5, 8), label);
  assert.equal(state.score, (state.classic.spawned - state.enemies.length) * POINTS_PER_ENEMY, label);
  assert.equal(state.coopScores.unassigned, 0, label);
  assert.equal(SEATS.reduce((sum, seat) => sum + state.coopScores.bySeat[seat], 0), state.score, label);
}

function pickupAged(before, after) {
  return before.x === after.x && before.y === after.y && before.kind === after.kind && before.ttl === after.ttl + 1;
}

function carrierDefeats(before, after) {
  const deployed = before.enemies.map(enemy => Number(enemy.id.slice(1)));
  for (let number = before.classic.spawned + 1; number <= after.classic.spawned; number++) deployed.push(number);
  return deployed.filter(number => isCarrier(MODE, number) && !after.enemies.some(enemy => enemy.id === `e${number}`));
}

function observePickups(before, after, stats) {
  assert.ok(after.pickups.length <= MAX_SQUAD_PICKUPS);
  const survivors = after.pickups.filter(pickup => pickup.ttl < PICKUP_LIFETIME);
  assert.ok(survivors.every(pickup => before.pickups.some(previous => pickupAged(previous, pickup))));
  const collections = before.pickups.filter(pickup => pickup.ttl > 1
    && !survivors.some(survivor => pickupAged(pickup, survivor)));
  const expired = before.pickups.filter(pickup => pickup.ttl === 1);
  const newDrops = after.pickups.length - survivors.length
    + (after.classic.pendingDrops ?? 0) - (before.classic.pendingDrops ?? 0);
  const shotCarriers = collections.some(pickup => pickup.kind === "grenade") ? [] : carrierDefeats(before, after);
  assert.equal(newDrops, shotCarriers.length, `Carrier drops at tick ${after.tick}`);
  for (const number of shotCarriers) {
    if (number > 18) stats.laterCarriers.add(number);
  }
  const collectors = after.players.filter(player => player.pickupTicks === MAX_PICKUP_TICKS);
  assert.ok(collectors.length <= collections.length);
  for (const player of collectors) stats.pickupPilots.add(player.id);
  stats.drops += newDrops;
  stats.expired += expired.length;
  stats.collected += collections.length;
}

function observeStep(before, after, stats) {
  assert.equal(after.tick, before.tick + 1);
  validateFrame(after, before.campaign.stage);
  stats.peak = Math.max(stats.peak, after.enemies.length);
  for (const seat of SEATS) assert.ok(after.coopScores.bySeat[seat] >= before.coopScores.bySeat[seat]);
  observePickups(before, after, stats);
}

function assertClear(state, stage, stats) {
  const final = stage === STAGE_COUNT;
  const label = `Stage ${stage} stopped at tick ${state.tick}, score ${state.score}, peak ${stats.peak}`;
  assert.equal(state.phase, final ? "won" : "playing", label);
  assert.equal(state.campaign.advanceTicks, final ? 0 : STAGE_BREAK_TICKS, label);
  assert.equal(state.enemies.length, 0, label);
  assert.equal(state.remaining, 0, label);
  assert.equal(state.score, curve(stage, 40, 120) * POINTS_PER_ENEMY, label);
  assert.equal(state.baseAlive, true, label);
  assert.ok(state.players.some(player => player.lives > 0), label);
}

function printEvidence(state, stats) {
  console.log(JSON.stringify({
    stage: state.campaign.stage,
    outcome: state.phase === "won" ? "won" : "cleared",
    ticks: state.tick,
    seconds: state.tick / HZ,
    enemies: state.classic.spawned,
    peak: stats.peak,
    score: state.score,
    bySeat: state.coopScores.bySeat,
    lives: state.players.map(player => player.lives),
    drops: stats.drops,
    collected: stats.collected,
    pickupPilots: [...stats.pickupPilots].sort(),
    expired: stats.expired,
    shotCarriersAfter18: [...stats.laterCarriers].sort((a, b) => a - b),
  }));
}

function playIndependentStage(stage, [seed, caution, style]) {
  const profile = { order: seed - 1, caution, flank: style === "flank" };
  const command = createSquadPilot(profile);
  const stats = counters();
  let state = createCampaign(MODE, seed, undefined, stage);
  validateFrame(state, stage);
  assert.deepEqual(state.tiles, stageTiles(stage));
  assert.equal(state.enemies.length, 3);
  while (state.tick < TIME_LIMIT && state.phase === "playing" && !state.campaign.advanceTicks) {
    const next = step(state, command(state));
    observeStep(state, next, stats);
    state = next;
  }
  assertClear(state, stage, stats);
  if (stage === 1 || stage === 18) assertPickupCombat(stats);
  printEvidence(state, stats);
}

function assertPickupCombat(stats) {
  assert.ok(stats.collected > 1 && stats.pickupPilots.size > 1);
  assert.ok(stats.laterCarriers.size > 0);
}

function lobbyFixture() {
  const game = openGame();
  let roster = [...SEATS];
  let snapshot = game.init({ gameId: "squad-proof", matchId: MATCH_ID, players: roster });
  const view = seat => snapshot.playerViews[seat];
  return {
    view,
    battlefield(tableId) {
      return snapshot.state.tables.find(table => table.id === tableId).round.battlefield;
    },
    command(seat, type, fields) {
      return { playerId: seat, data: { type, revision: view(seat).self.revision, ...fields } };
    },
    async tick(inputs = []) {
      const tick = snapshot.state.tick + 1;
      snapshot = await game.tick({ tick, elapsedSeconds: tick / HZ, inputs }, snapshot.state, roster);
    },
    leave(seat) {
      roster = roster.filter(member => member !== seat);
      snapshot = game.onPlayerLeave(seat, snapshot.state, roster);
    },
    rejoin(seat) {
      roster = [...roster, seat];
      snapshot = game.onPlayerJoin(seat, snapshot.state, roster);
    },
  };
}

async function openFinalStage(lobby) {
  await lobby.tick([lobby.command("p1", "create", { mode: MODE, stage: STAGE_COUNT })]);
  const { waitingTableId: tableId } = lobby.view("p1").self;
  assert.ok(tableId);
  await lobby.tick(SEATS.slice(1).map(seat => lobby.command(seat, "join", { tableId })));
  const initial = lobby.battlefield(tableId);
  assert.deepEqual(initial, createCampaign(MODE, initial.seed, undefined, STAGE_COUNT));
  assert.deepEqual(SEATS.map(seat => lobby.view(seat).table.seat), SEATS);
  validateFrame(initial, STAGE_COUNT);
  return tableId;
}

async function disconnect(lobby, frames, encoder, tableId) {
  const frozen = lobby.battlefield(tableId);
  const projected = lobby.view("p1").table.battlefield;
  assert.equal(projected.seed, 0);
  assert.ok(frozen.players.find(player => player.id === "p4").lives > 0);
  const stale = lobby.command("p4", "battle", {
    tableId, mode: MODE, input: { dir: null, fire: false, seq: frozen.tick + 1, fireSeq: 0 },
  });
  lobby.leave("p4");
  assert.equal(lobby.view("p4"), undefined);
  for (let slot = 0; slot < PAUSE_TICKS; slot++) {
    assert.equal(lobby.view("p1").table.paused, true);
    assert.deepEqual(lobby.view("p1").table.battlefield, projected);
    assert.deepEqual(lobby.battlefield(tableId), frozen);
    frames.push({ state: frozen, paused: true });
    await lobby.tick();
  }
  encoder.recordPause(PAUSE_TICKS);
  lobby.rejoin("p4");
  for (const seat of SEATS) {
    assert.equal(lobby.view(seat).table.seat, seat);
    assert.equal(lobby.view(seat).table.paused, false);
    assert.deepEqual(lobby.view(seat).table.battlefield, projected);
  }
  assert.deepEqual(lobby.battlefield(tableId), frozen);
  return stale;
}

async function recordFinalStage() {
  const lobby = lobbyFixture();
  const tableId = await openFinalStage(lobby);
  const command = createSquadPilot(FINAL_PROFILE);
  const stats = counters();
  const frames = [];
  let state = lobby.battlefield(tableId);
  const encoder = new ReplayEncoder(state);
  while (state.tick < TIME_LIMIT && state.phase === "playing") {
    const stale = state.tick === PAUSE_AT ? await disconnect(lobby, frames, encoder, tableId) : undefined;
    const inputs = command(state);
    const commands = Object.entries(inputs).map(([seat, input]) => lobby.command(seat, "battle", {
      tableId, mode: MODE, input,
    }));
    if (stale) commands.push(stale);
    frames.push({ state, paused: false });
    await lobby.tick(commands);
    const next = lobby.battlefield(tableId);
    assert.deepEqual(next, step(state, inputs), `Authoritative Stage 35 tick ${state.tick + 1}`);
    observeStep(state, next, stats);
    encoder.recordTick(inputs, next);
    state = next;
  }
  assertClear(state, STAGE_COUNT, stats);
  assert.equal(lobby.view("p4").table.result.reason, "completed");
  assertPickupCombat(stats);
  assert.ok(stats.expired > 0);
  assert.equal(stats.peak, 8);
  printEvidence(state, stats);
  frames.push({ state, paused: false });
  return { ...encoder.finish("a".repeat(64), 1_800_000_000_000), frames };
}

function replayPayloads(record) {
  const summary = Buffer.from(JSON.stringify(record.summary));
  const chunks = record.chunks.map(chunk => Buffer.from(JSON.stringify(chunk)));
  const compressed = chunks.map(chunk => gzipSync(chunk));
  const rawBytes = summary.length + chunks.reduce((total, chunk) => total + chunk.length, 0);
  const storedBytes = summary.length + compressed.reduce((total, chunk) => total + chunk.length, 0);
  assert.ok(chunks.every(chunk => chunk.length <= REPLAY_MAX_CHUNK_BYTES));
  assert.ok(storedBytes < rawBytes);
  return {
    summary: readReplaySummary(JSON.parse(summary)),
    chunks: compressed.map(chunk => JSON.parse(gunzipSync(chunk))),
    rawBytes,
    storedBytes,
  };
}

function verifyFinalReplay(record) {
  const { summary, chunks, rawBytes, storedBytes } = replayPayloads(record);
  const { frames } = record;
  assert.equal(summary.initialStage, STAGE_COUNT);
  assert.equal(summary.finalStage, STAGE_COUNT);
  assert.equal(summary.outcome, "won");
  assert.equal(summary.pausedTicks, PAUSE_TICKS);
  assert.deepEqual(summary.coopScores, frames.at(-1).state.coopScores);
  assert.equal(chunks.length, summary.chunkCount);
  verifyReplayRecord(summary, chunks);
  for (const [index, chunk] of chunks.entries()) {
    const playback = openReplayChunk(summary, chunk, index);
    const last = index === chunks.length - 1 ? playback.endTick : playback.endTick - 1;
    for (let tick = playback.startTick; tick <= last; tick++) {
      assert.equal(replayChunkIndex(summary, tick), index);
      assert.deepEqual(playback.frameAt(tick), frames[tick], `Replay timeline tick ${tick}`);
    }
  }
  assert.equal(frames.length, summary.ticks + summary.pausedTicks + 1);
  console.log(JSON.stringify({ stage: STAGE_COUNT, replayFrames: frames.length, pauseAt: PAUSE_AT,
    pauseTicks: PAUSE_TICKS, chunks: chunks.length, rawBytes, storedBytes, bySeat: summary.coopScores.bySeat }));
}

assert.equal(WITNESSES.length, STAGE_COUNT - 1);
console.log("Independent four-player starts on all 35 stages.");
for (const [index, witness] of WITNESSES.entries()) playIndependentStage(index + 1, witness);
verifyFinalReplay(await recordFinalStage());
