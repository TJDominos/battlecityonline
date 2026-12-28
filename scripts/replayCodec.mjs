import assert from "node:assert/strict";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { ReplayEncoder } from "../.local/host/server/replayEncoder.js";
import { center } from "../.local/host/src/arena.js";
import { defenseCount } from "../.local/host/src/classic.js";
import { POINTS_PER_ENEMY } from "../.local/host/src/defense.js";
import { HZ } from "../.local/host/src/model.js";
import { ROOM_MODES } from "../.local/host/src/modes.js";
import { openReplayChunk, readReplaySummary, replayChecksum, replayChunkIndex, verifyReplayRecord } from "../.local/host/src/replay.js";
import { REPLAY_CHUNK_TICKS, REPLAY_MAX_CHUNK_BYTES } from "../.local/host/src/replayTypes.js";
import { createCampaign, step } from "../.local/host/src/simulation.js";

const ID = "a".repeat(64);
const ENDED_AT = 1_800_000_000_000;
const PAUSE = 2 * REPLAY_CHUNK_TICKS + 7;
const MINUTE_TICKS = 60 * HZ;
const DEFENSE_DIRECTIONS = ["up", "right", "down", "left"];
const LONG_HOLD = 5 * MINUTE_TICKS;
const PATROL_INTERVAL = 4 * HZ;

function fixture(mode, stage, seed = 1) {
  let state = createCampaign(mode, seed, undefined, stage);
  const encoder = new ReplayEncoder(state);
  const frames = [];
  return {
    get state() { return state; },
    tick(inputs = {}) {
      frames.push({ state, paused: false });
      state = step(state, inputs);
      encoder.recordTick(inputs, state);
    },
    pause(ticks) {
      encoder.recordPause(ticks);
      for (let tick = 0; tick < ticks; tick++) frames.push({ state, paused: true });
    },
    finish() {
      frames.push({ state, paused: false });
      return { ...encoder.finish(ID, ENDED_AT), frames };
    },
    drainChunks: () => encoder.drainChunks(),
  };
}

function drive(battle, dir, maxTicks, done, fire = false) {
  for (let count = 0; count < maxTicks && !done(); count++) {
    const seq = battle.state.tick;
    battle.tick({ p1: { dir, fire, seq, fireSeq: 0 } });
  }
  assert.ok(done(), `The battle stalled while driving ${dir}.`);
}

function playVersus(mode, pause = 0, seed = 1) {
  const battle = fixture(mode, undefined, seed);
  const lead = () => battle.state.players[0];
  const seq = Number.MAX_SAFE_INTEGER - 1;
  battle.tick({ p2: { dir: null, fire: false, seq, fireSeq: -1 } });
  if (pause) battle.pause(pause);
  battle.tick({ p2: { dir: null, fire: false, seq: seq + 1, fireSeq: seq + 1 } });
  drive(battle, "up", 24, () => lead().y <= center(10));
  drive(battle, "left", 24, () => lead().x <= center(2));
  drive(battle, "up", 135, () => lead().y <= center(0), true);
  drive(battle, "right", 50, () => battle.state.phase === "won", true);
  assert.equal(battle.state.winner, "amber");
  return battle;
}

function playDefense(mode, stage, pause = 0, moveTicks = PATROL_INTERVAL) {
  const battle = fixture(mode, stage);
  assert.equal(battle.state.remaining + battle.state.enemies.length, defenseCount(mode, stage));
  battle.tick();
  if (pause) battle.pause(pause);
  for (let tick = 0; tick < LONG_HOLD && battle.state.phase === "playing"; tick++) {
    battle.tick(defenseFire(battle.state, () => tick < moveTicks ? "up" : null));
  }
  assert.equal(battle.state.phase, "lost");
  return battle;
}

function defenseFire(state, direction) {
  return Object.fromEntries(state.players.map(({ id }, index) => [id, {
    dir: direction(index), fire: true, seq: state.tick, fireSeq: 0,
  }]));
}

function longDefense() {
  const battle = fixture("coop", 35);
  while (battle.state.tick < 2 * LONG_HOLD && battle.state.phase === "playing") {
    const elapsed = battle.state.tick - LONG_HOLD;
    battle.tick(defenseFire(battle.state, index => elapsed < 0 ? null
      : DEFENSE_DIRECTIONS[(Math.floor(elapsed / PATROL_INTERVAL) + index) % DEFENSE_DIRECTIONS.length]));
  }
  assert.equal(battle.state.phase, "lost");
  assert.ok(battle.state.tick > LONG_HOLD);
  return battle.finish();
}

function sizeOf(value) {
  const raw = Buffer.from(JSON.stringify(value));
  return [raw.length, gzipSync(raw).length];
}

function reportSize({ summary, chunks, frames }) {
  let [raw, gzip] = sizeOf(summary);
  let fullRaw = raw;
  let fullGzip = gzip;
  const slots = frames.length - 1;
  for (const chunk of chunks) {
    const [chunkRaw, chunkGzip] = sizeOf(chunk);
    assert.ok(chunkRaw <= REPLAY_MAX_CHUNK_BYTES);
    raw += chunkRaw;
    gzip += chunkGzip;
    const end = Math.min(slots, chunk.startTick + REPLAY_CHUNK_TICKS);
    const [snapshotsRaw, snapshotsGzip] = sizeOf(frames.slice(chunk.startTick + 1, end + 1).map(frame => frame.state));
    fullRaw += snapshotsRaw;
    fullGzip += snapshotsGzip;
  }
  const bytesPerMinute = Object.fromEntries(Object.entries({ raw, gzip, fullRaw, fullGzip })
    .map(([label, bytes]) => [label, Math.round(bytes * MINUTE_TICKS / slots)]));
  console.log(JSON.stringify({ mode: summary.mode, ticks: summary.ticks, pausedTicks: summary.pausedTicks,
    chunks: chunks.length, raw, gzip, fullRaw, fullGzip, bytesPerMinute }));
  assert.ok(raw < fullRaw && gzip < fullGzip);
}

function seekSample(summary, chunks, frames) {
  const final = summary.ticks + summary.pausedTicks;
  const points = [final, 0, 1, Math.floor(final / 3), final - 1];
  for (let boundary = REPLAY_CHUNK_TICKS; boundary <= final; boundary += REPLAY_CHUNK_TICKS) {
    points.push(boundary, boundary - 1);
  }
  for (const tick of points) {
    const index = replayChunkIndex(summary, tick);
    const player = openReplayChunk(summary, chunks[index], index);
    assert.deepEqual(player.frameAt(tick), frames[tick], `Timeline tick ${tick}`);
  }
  const player = openReplayChunk(summary, chunks.at(-1));
  assert.equal(replayChecksum(player.frameAt(final).state), replayChecksum(frames.at(-1).state));
  assert.throws(() => player.frameAt(final + 1), RangeError);
  assert.throws(() => replayChunkIndex(summary, -1), RangeError);
}

function rehash(chunk) {
  const { streamChecksum: _previous, ...content } = chunk;
  return { ...content, streamChecksum: replayChecksum(content) };
}

for (const mode of ROOM_MODES) {
  test(`${mode} records a normal terminal result and seeks across independent checkpoints`, () => {
    const versus = mode === "duel" || mode === "teams";
    const pause = mode === "duel" ? PAUSE : mode === "coop4" ? 21 : 0;
    const local = (versus ? playVersus(mode, pause) : playDefense(mode, mode === "coop" ? 8 : 15, pause, HZ)).finish();
    const { summary, chunks } = JSON.parse(JSON.stringify({ summary: local.summary, chunks: local.chunks }));
    assert.deepEqual(readReplaySummary(summary), summary);
    assert.equal(summary.ticks, local.frames.at(-1).state.tick);
    assert.equal(summary.pausedTicks, pause);
    assert.equal(summary.chunkCount, chunks.length);
    assert.equal(summary.winner, versus ? "amber" : null);
    assert.deepEqual(summary.coopScores, local.frames.at(-1).state.coopScores ?? null);
    verifyReplayRecord(summary, chunks);
    seekSample(summary, chunks, local.frames);
    reportSize({ summary, chunks, frames: local.frames });
  });
}

for (const stage of [1, 18, 35]) {
  test(`squad stage ${stage} replays battle contributions across a pause and checkpoint boundaries`, () => {
    const record = playDefense("coop4", stage, PAUSE).finish();
    const { summary, chunks } = JSON.parse(JSON.stringify({ summary: record.summary, chunks: record.chunks }));
    const final = record.frames.at(-1).state;
    assert.equal(summary.initialStage, stage);
    assert.equal(summary.pausedTicks, PAUSE);
    assert.ok(Object.values(summary.coopScores.bySeat).filter(points => points > 0).length >= 2);
    assert.deepEqual(summary.coopScores, final.coopScores);
    verifyReplayRecord(summary, chunks);
    seekSample(summary, chunks, record.frames);
  });
}

test("a long co-op battle preserves pilot contributions over successive checkpoints", () => {
  const record = longDefense();
  const { summary, chunks } = record;
  assert.ok(summary.coopScores.bySeat.p1 > 0);
  assert.ok(summary.coopScores.bySeat.p2 > 0);
  verifyReplayRecord(summary, chunks);
  seekSample(summary, chunks, record.frames);
  reportSize(record);
});

test("the replay summary copies the terminal co-op attribution and rejects malformed or redistributed points", () => {
  const battle = playDefense("coop4", 1);
  const { summary, chunks } = battle.finish();
  const score = summary.coopScores;
  assert.notEqual(score, battle.state.coopScores);
  assert.notEqual(score.bySeat, battle.state.coopScores.bySeat);
  assert.ok(Object.isFrozen(score.bySeat));
  assert.ok(!Object.isFrozen(battle.state.coopScores.bySeat));
  const { p1, p2, p3, ...missingSeat } = score.bySeat;
  for (const coopScores of [
    null, undefined, { ...score, bySeat: missingSeat }, { ...score, bySeat: { ...score.bySeat, account: p1 } },
    { ...score, bySeat: { ...score.bySeat, p1: -POINTS_PER_ENEMY } },
    { ...score, bySeat: { ...score.bySeat, p2: p2 + 1 } }, { ...score, unassigned: POINTS_PER_ENEMY },
  ]) assert.throws(() => readReplaySummary({ ...summary, coopScores }), /Invalid replay summary/);

  const moved = { ...score, bySeat: { ...score.bySeat, p3: p3 - POINTS_PER_ENEMY } };
  assert.ok(p3 >= POINTS_PER_ENEMY);
  const transfers = [
    { ...moved, bySeat: { ...moved.bySeat, p1: p1 + POINTS_PER_ENEMY } },
    { ...moved, unassigned: POINTS_PER_ENEMY },
  ];
  for (const coopScores of transfers) {
    const tampered = readReplaySummary({ ...summary, coopScores });
    assert.throws(() => openReplayChunk(tampered, chunks.at(-1)), /Replay result mismatch/);
  }
});

test("the clock preserves missing input, idle input, tap sequencing and disconnect pauses", () => {
  const { summary, chunks, frames } = playVersus("duel", PAUSE).finish();
  const initial = openReplayChunk(summary, chunks[0]);
  const resumed = openReplayChunk(summary, chunks[replayChunkIndex(summary, PAUSE + 2)]);
  assert.equal(initial.frameAt(0).state.players[1].lastSeq, -1);
  assert.equal(initial.frameAt(1).state.players[1].lastSeq, Number.MAX_SAFE_INTEGER - 1);
  assert.equal(initial.frameAt(1).paused, true);
  assert.equal(initial.frameAt(REPLAY_CHUNK_TICKS - 1).state.tick, 1);
  assert.deepEqual(chunks[1].inputs, [[], []]);
  assert.deepEqual(chunks[1].timing, [-REPLAY_CHUNK_TICKS]);
  assert.deepEqual(resumed.frameAt(PAUSE + 1), frames[PAUSE + 1]);
  assert.equal(resumed.frameAt(PAUSE + 1).paused, false);
  assert.equal(resumed.frameAt(PAUSE + 2).state.players[1].lastFireSeq, Number.MAX_SAFE_INTEGER);
  assert.equal(resumed.frameAt(PAUSE + 3).state.players[1].lastSeq, Number.MAX_SAFE_INTEGER);
  assert.equal(resumed.frameAt(PAUSE + 3).state.tick, 3);
  assert.ok(Object.isFrozen(initial.frameAt(1).state.players[1]));
});

test("a spool releases sealed chunks without losing continuity or counting them twice", () => {
  const battle = playVersus("duel", PAUSE);
  const drained = battle.drainChunks();
  const { summary, chunks } = battle.finish();
  assert.equal(drained.length, 2);
  assert.equal(chunks.length, 1);
  assert.equal(summary.chunkCount, drained.length + chunks.length);
  assert.deepEqual(battle.drainChunks(), []);
  verifyReplayRecord(summary, [...drained, ...chunks]);
});

test("a terminal frame at an exact chunk boundary belongs to the last chunk", () => {
  const baseline = playVersus("duel").state.tick;
  const { summary, chunks, frames } = playVersus("duel", REPLAY_CHUNK_TICKS - baseline).finish();
  assert.equal(summary.chunkCount, 1);
  assert.equal(replayChunkIndex(summary, REPLAY_CHUNK_TICKS), 0);
  const playback = openReplayChunk(summary, chunks[0]);
  assert.equal(playback.endTick, REPLAY_CHUNK_TICKS);
  assert.deepEqual(playback.frameAt(playback.endTick), frames.at(-1));
});

test("damage, mismatched results and unsupported versions fail closed", () => {
  const { summary, chunks } = playVersus("duel", PAUSE).finish();
  const [first, second, last] = chunks;
  const { coopScores: _absent, ...legacy } = summary;
  assert.throws(() => readReplaySummary({ ...legacy, version: 1, rulesVersion: 1 }), /Unsupported replay version/);
  assert.throws(() => readReplaySummary({ ...summary, rulesVersion: 1 }), /Unsupported replay version/);
  assert.throws(() => readReplaySummary({ ...summary, mapVersion: 2 }), /Unsupported replay version/);
  assert.throws(() => openReplayChunk(summary, { ...first, version: 1 }), /Unsupported replay version/);
  assert.throws(() => openReplayChunk(summary, { ...first, timing: [-1, 1, -(REPLAY_CHUNK_TICKS - 2)] }), /checksum/);
  assert.throws(() => openReplayChunk(summary, { ...first, timing: [REPLAY_CHUNK_TICKS + 1] }), /timing/);
  assert.throws(() => openReplayChunk(summary, { ...first, checkpointChecksum: "00000000" }), /checksum/);
  assert.throws(() => openReplayChunk(summary, rehash({ ...first, checksum: "00000000" })), /end state checksum/);
  assert.throws(() => openReplayChunk(summary, rehash({ ...first, inputs: [[[1, 10, 0, 0]], first.inputs[1]] })), /input run/);
  assert.throws(() => openReplayChunk(summary, rehash({ ...first, inputs: [[[2]], first.inputs[1]] })), /Invalid replay input run/);
  assert.throws(() => openReplayChunk({ ...summary, winner: "cyan" }, last), /result mismatch/);
  assert.throws(() => verifyReplayRecord(summary, [first, last]), /Incomplete/);
  assert.throws(() => verifyReplayRecord(summary, [second, first, last]), /index/);
  const foreign = playVersus("duel", PAUSE, 2).finish().chunks[1];
  assert.throws(() => verifyReplayRecord(summary, [first, foreign, last]), /contiguous/);
});

test("the wire rejects private or unrecognized fields and unfinished or offline games", () => {
  const { summary, chunks: [first] } = playVersus("duel").finish();
  const encoder = new ReplayEncoder(first.checkpoint);
  const next = step(first.checkpoint, {});
  assert.throws(() => encoder.finish(ID, ENDED_AT), /completed/);
  assert.throws(() => readReplaySummary({ ...summary, id: `${ID}\n` }), /Invalid/);
  assert.throws(() => readReplaySummary({ ...summary, mode: "solo" }), /Invalid/);
  assert.throws(() => readReplaySummary({ ...summary, coopScores: { bySeat: { p1: 0, p2: 0 }, unassigned: 0 } }), /Invalid/);
  assert.throws(() => readReplaySummary({ ...summary, matchId: "private-match" }), /Invalid/);
  assert.throws(() => readReplaySummary({ ...summary, seats: ["p1", "private-player"] }), /Invalid/);
  assert.throws(() => encoder.recordPause(0), /Invalid/);
  assert.throws(() => encoder.recordTick({ p3: { dir: null, fire: false, seq: 1, fireSeq: 0 } }, next), /Invalid/);
  assert.throws(() => encoder.recordTick({ p1: { dir: null, fire: false, seq: 1, fireSeq: 0, playerId: "private" } }, next), /Invalid/);
  assert.throws(() => encoder.recordTick({}, { ...next, tick: 2 }), /contiguous/);
  assert.throws(() => new ReplayEncoder(createCampaign("solo")), /online/);
  assert.throws(() => new ReplayEncoder({ ...first.checkpoint, randomSeed: "private" }), /Invalid/);
  assert.throws(() => openReplayChunk(summary, { ...first, rawInputs: [] }), /Invalid/);
  const extra = structuredClone(first);
  extra.checkpoint.players[0].playerId = "private-player";
  assert.throws(() => openReplayChunk(summary, rehash(extra)), /Invalid/);
  const sparse = structuredClone(first);
  delete sparse.checkpoint.players[0];
  assert.throws(() => openReplayChunk(summary, rehash(sparse)), /Invalid/);
});
