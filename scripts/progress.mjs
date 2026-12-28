import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { setImmediate as settled } from "node:timers/promises";

const require = createRequire(import.meta.url);
const tsc = require.resolve("typescript/bin/tsc");
const compile = { cwd: new URL("../", import.meta.url), stdio: "inherit" };
execFileSync(process.execPath, [tsc, "--noEmit", "false", "--outDir", ".local/progress"], compile);
execFileSync(process.execPath, [
  tsc, "--module", "NodeNext", "--target", "ES2022", "--strict", "--skipLibCheck",
  "--outDir", ".local/tests", "src/simulation.ts", "src/modes.ts",
], compile);

const { createProgress } = await import("../.local/progress/src/progress.js");
const { LOCAL_SLOT_KEY, captureCheckpoint } = await import("../.local/progress/src/saveState.js");
const { STAR_SHIELD_TICKS } = await import("../.local/progress/src/model.js");
const { ROOM_MODES } = await import("../.local/progress/src/modes.js");
const { ownBattlefield } = await import("../.local/progress/src/roomSnapshot.js");
const { createState, step } = await import("../.local/progress/src/simulation.js");
const { checkClassicProgress } = await import("./classicProgress.mjs");
const { checkCampaignProgress } = await import("./campaignProgress.mjs");
const { legacyDefense } = await import("../tests/fixtures.js");
const invalidShieldTicks = [-1, STAR_SHIELD_TICKS + 1, 1.5, "1", null];

function localStore(initial = null) {
  let value = initial;
  const calls = [];
  globalThis.window = { localStorage: {
    getItem(key) {
      assert.equal(key, LOCAL_SLOT_KEY);
      calls.push("read");
      return value;
    },
    setItem(key, next) {
      assert.equal(key, LOCAL_SLOT_KEY);
      calls.push("write");
      value = next;
    },
  } };
  return { calls, raw: () => value, replace: next => { value = next; } };
}

function fixture(platform = { hosted: false }) {
  const statuses = [];
  const progress = createProgress(Promise.resolve(platform), (message, canContinue, canSave) => {
    statuses.push({ message, canContinue, canSave });
  });
  return { progress, latest: () => statuses.at(-1) };
}

function hostStore(overrides = {}) {
  const calls = [];
  let listener;
  const storage = {
    async getProgress({ slotId }) {
      assert.equal(slotId, "auto");
      return overrides.load ? overrides.load() : null;
    },
    async saveProgress(input) {
      assert.equal(input.schemaVersion, 1);
      assert.equal(input.slotId, "auto");
      calls.push(input);
      return overrides.save ? overrides.save() : { status: "queued" };
    },
    async flush() {
      calls.push("flush");
      return overrides.flush ? overrides.flush() : { flushed: 1, pending: 0 };
    },
    onSyncStatusChanged(next) { listener = next; },
  };
  const emit = (status, current, slotId = "auto") => listener({ slotId, status, current });
  return { ...fixture({ hosted: true, storage }), storage, calls, emit };
}

function advance(state, tick) {
  let next = state;
  while (next.tick < tick && next.phase === "playing") {
    next = step(next, { p1: { dir: "up", fire: true, seq: next.tick, fireSeq: next.tick } });
  }
  assert.equal(next.tick, tick);
  return next;
}

async function checkLocalProgress() {
  const store = localStore();
  const { progress, latest } = fixture();
  await settled();
  assert.deepEqual(latest(), { message: "No local solo save yet.", canContinue: false, canSave: true });
  const before = advance(createState("solo", 951), 99);
  progress.observe(before);
  await settled();
  assert.equal(store.raw(), null);

  const checkpoint = advance(before, 100);
  progress.observe(checkpoint);
  await settled();
  assert.equal(JSON.parse(store.raw()).data.state.tick, 100);
  assert.match(latest().message, /saved on this browser/);
  const { progress: reopened } = fixture();
  await settled();
  assert.deepEqual(reopened.resume(), checkpoint);
  reopened.resume().players[0].lastSeq = 0;
  assert.deepEqual(advance(reopened.resume(), 136), advance(checkpoint, 136));

  await Promise.all([progress.save(advance(checkpoint, 137)), progress.save(advance(checkpoint, 138))]);
  const manual = JSON.parse(store.raw());
  assert.equal(manual.data.state.tick, 138);
  assert.deepEqual(manual.summary, {
    level: manual.data.state.players[0].level, score: manual.data.state.score,
    playTimeSec: 6, milestones: [], leaderboards: [],
  });
  assert.ok(Buffer.byteLength(store.raw(), "utf8") < 64 * 1024);
  store.replace(JSON.stringify({ ...manual, schemaVersion: 2 }));
  const changed = store.raw();
  await progress.save(advance(checkpoint, 139));
  assert.equal(store.raw(), changed);
  assert.match(latest().message, /conflict/i);
}

async function checkInvalidSaves() {
  const state = legacyDefense("solo");
  const input = captureCheckpoint(state).input;
  const invalid = [
    data => { data.state.mode = "coop"; },
    data => { data.state.tiles[0] = "B............"; },
    data => { data.state.phase = "won"; },
    data => { data.state.players[0].level = 4; },
    data => { data.state.players[0].rapidTicks = 121; },
    ...invalidShieldTicks.map(ticks => data => { data.state.players[0].starShieldTicks = ticks; }),
    data => { data.state.players[0].lastSeq = -2; },
    data => { data.state.players[0].x = Infinity; },
    data => { data.state.players[0].lives = 4; },
    data => { data.state.players[0].cooldown = 15; },
    data => { data.state.enemies = new Array(1); },
    data => { data.state.enemies[0].id = "e999"; },
    data => { data.state.bullets = [{ x: -1, y: 48, dir: "up", owner: "p1" }]; },
    data => { data.state.effects = [{ x: 48, y: 48, ttl: 17 }]; },
    data => { data.state.pickups = [{ x: 48, y: 48, ttl: 201, kind: "star" }]; },
    data => { data.resumable = false; },
  ];
  for (const damage of invalid) {
    const corrupt = structuredClone(input);
    damage(corrupt.data);
    const host = hostStore({ load: () => corrupt });
    await host.progress.save(state);
    assert.equal(host.progress.resume(), undefined);
    assert.equal(host.calls.length, 0);
    assert.equal(host.latest().canSave, false);
  }
  for (const invalid of ["{", "null", " ".repeat(64 * 1024 + 1), JSON.stringify({ ...input, schemaVersion: 2 })]) {
    const local = localStore(invalid);
    const { progress, latest } = fixture();
    await progress.save(state);
    assert.equal(local.raw(), invalid);
    assert.equal(progress.resume(), undefined);
    assert.equal(latest().canSave, false);
  }
}

async function checkShieldSave() {
  const initial = legacyDefense("solo", 951);
  const legacy = captureCheckpoint(initial).input;
  assert.equal(Object.hasOwn(legacy.data.state.players[0], "starShieldTicks"), false);
  localStore(JSON.stringify(legacy));
  const { progress } = fixture();
  await settled();
  assert.deepEqual(progress.resume(), initial);
  const active = advance(progress.resume(), 17);
  assert.equal(active.players[0].starShieldTicks, STAR_SHIELD_TICKS);
  active.players[0].armor = true;
  active.players[0].rapidTicks = 120;
  await progress.save(active);
  const { progress: reopened } = fixture();
  await settled();
  assert.deepEqual(reopened.resume(), active);
  const expiration = active.tick + STAR_SHIELD_TICKS;
  assert.equal(advance(reopened.resume(), expiration - 1).players[0].starShieldTicks, 1);
  assert.equal(advance(reopened.resume(), expiration).players[0].starShieldTicks, 0);
  assert.deepEqual(advance(reopened.resume(), expiration + 1), advance(active, expiration + 1));
}

function checkRoomShieldSnapshots() {
  for (const mode of ROOM_MODES) {
    const battlefield = mode.startsWith("coop") ? legacyDefense(mode) : createState(mode);
    const seats = Object.fromEntries(battlefield.players.map(({ id }) => [id, `player-${id}`]));
    const frame = { tick: battlefield.tick, state: { battlefield, seats }, gameResult: { over: false } };
    const read = () => ownBattlefield(JSON.parse(JSON.stringify(frame)), seats.p1, mode);
    assert.deepEqual(read(), { state: battlefield, seat: "p1" });
    for (const ticks of [0, STAR_SHIELD_TICKS, ...invalidShieldTicks]) {
      battlefield.players[0].starShieldTicks = ticks;
      const expected = invalidShieldTicks.includes(ticks) ? undefined : { state: battlefield, seat: "p1" };
      assert.deepEqual(read(), expected);
    }
  }
}

async function checkCloudProgress() {
  let pending = 1;
  const host = hostStore({ flush: () => ({ flushed: Number(pending === 0), pending }) });
  const state = advance(createState("solo"), 100);
  await settled();
  host.progress.observe(state);
  await settled();
  assert.match(host.latest().message, /sync pending/);
  host.emit("synced", host.calls[0], "slot_1");
  assert.match(host.latest().message, /sync pending/);
  host.emit("synced", host.calls[0]);
  assert.match(host.latest().message, /synced to the cloud/);

  await host.progress.save(advance(state, 101));
  assert.equal(host.calls.at(-1), "flush");
  host.emit("synced", host.calls[0]);
  assert.match(host.latest().message, /sync pending/);
  pending = 0;
  await host.progress.save(advance(state, 102));
  assert.match(host.latest().message, /synced to the cloud/);

  const failed = hostStore({ flush: () => { throw Error("offline"); } });
  await failed.progress.save(state);
  assert.match(failed.latest().message, /cloud sync failed/);
  assert.deepEqual(failed.progress.resume(), state);
}

async function checkProtection() {
  const local = localStore();
  const state = advance(createState("solo"), 100);
  const existing = captureCheckpoint(state).input;
  const unavailable = fixture({ hosted: true });
  const failed = hostStore({ load: () => { throw Error("offline"); } });
  await unavailable.progress.save(state);
  await failed.progress.save(state);
  assert.match(unavailable.latest().message, /unavailable/);
  assert.match(failed.latest().message, /could not be loaded/);
  assert.deepEqual(local.calls, []);

  for (const status of ["conflict", "migration-required"]) {
    const conflict = hostStore({ load: () => existing });
    await settled();
    conflict.emit(status, existing);
    conflict.emit("synced", existing);
    conflict.progress.observe(advance(state, 200));
    await conflict.progress.save(state);
    assert.deepEqual(conflict.progress.resume(), state);
    assert.deepEqual(conflict.calls, []);
    assert.equal(conflict.latest().canSave, false);
  }
  const rejected = hostStore({ load: () => existing, save: () => {
    throw Object.assign(Error("newer revision"), { code: "SAVE_CONFLICT" });
  } });
  await rejected.progress.save(advance(state, 101));
  await rejected.progress.save(advance(state, 102));
  assert.equal(rejected.calls.length, 1);
  assert.match(rejected.latest().message, /conflict/i);
  const soloOnly = hostStore();
  for (const mode of ["coop", "coop4", "duel", "teams"]) {
    const battle = { ...createState(mode), tick: 100 };
    soloOnly.progress.observe(battle);
    await soloOnly.progress.save(battle);
  }
  await settled();
  assert.equal(soloOnly.latest().canSave, true);
  assert.deepEqual(soloOnly.calls, []);
  assert.deepEqual(local.calls, []);
}

async function checkLateWritesAndCompletion() {
  const firstWrite = Promise.withResolvers();
  const prior = advance(createState("solo"), 99);
  const host = hostStore({ load: () => captureCheckpoint(prior).input, save: () => firstWrite.promise });
  const first = advance(prior, 100);
  const firstSave = host.progress.save(first);
  await settled();
  assert.deepEqual(host.progress.resume(), prior);
  const second = host.progress.save(advance(first, 101));
  const terminal = { ...advance(first, 102), phase: "lost", baseAlive: false };
  host.progress.observe(terminal);
  assert.equal(host.progress.resume(), undefined);
  assert.equal(host.calls.length, 1);
  firstWrite.resolve({ status: "queued" });
  await Promise.all([firstSave, second]);
  const sent = host.calls.filter(value => value !== "flush");
  assert.deepEqual(sent.map(value => value.data.state.tick), [100, 102]);
  assert.equal(sent[1].data.resumable, false);
  assert.equal(host.progress.resume(), undefined);
  assert.equal(host.latest().canContinue, false);
  const reopened = hostStore({ load: () => sent[1] });
  await settled();
  assert.equal(reopened.progress.resume(), undefined);
  assert.match(reopened.latest().message, /complete/);

  const delayed = Promise.withResolvers();
  const waiting = hostStore({ load: () => delayed.promise });
  waiting.progress.observe(terminal);
  delayed.resolve(captureCheckpoint(first).input);
  await settled();
  assert.equal(waiting.progress.resume(), undefined);
  assert.equal(waiting.calls[0].data.resumable, false);
}

checkClassicProgress();
await checkLocalProgress();
await checkInvalidSaves();
await checkShieldSave();
checkRoomShieldSnapshots();
await checkCloudProgress();
await checkProtection();
await checkLateWritesAndCompletion();
await checkCampaignProgress({ fixture, hostStore, localStore });
console.log("Campaign, classic and legacy solo checkpoints, room snapshots, deterministic replay and hosted sync verified.");
