import assert from "node:assert/strict";
import { test } from "node:test";
import { PlatformClient } from "#server-sdk";
import { SettlementQueue } from "../.local/host/server/settlementQueue.js";
import { createSqlFixture } from "./sqlFixture.mjs";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const RECEIPT_WINDOW = 30 * 24 * 60 * MINUTE;

function settlement(id, ticks = 42) {
  return { id, value: {
    version: 1, mode: "duel", outcome: "won", winner: "amber", firstStage: 0, finalStage: 0,
    ticks, teamScore: 0, unassigned: 0, subject1: "seat-one", subject2: "seat-two",
    subject3: "", subject4: "", score1: 0, score2: 0, score3: 0, score4: 0,
    points1: 10, points2: 0, points3: 0, points4: 0,
  } };
}

const fields = Object.keys(settlement("schema").value);

function validate(item) {
  return typeof item?.id === "string" && item.id.length > 0 && item.value?.mode === "duel"
    && Object.keys(item.value).length === fields.length
    && fields.every(field => Object.hasOwn(item.value, field))
    && Number.isSafeInteger(item.value.ticks) && item.value.ticks > 0;
}

function setup(t, hooks) {
  const fixture = createSqlFixture(hooks);
  const { database, fetch, requests } = fixture;
  t.after(() => database.close());
  const platform = new PlatformClient({ fetch });
  const logs = [];
  let now = 1_000_000;
  return {
    database, requests, logs,
    make: (deliver = async () => "stored") => new SettlementQueue(platform, { deliver }, validate, {
      now: () => now, log: code => logs.push(code),
    }),
    row: id => database.prepare("SELECT * FROM tank_settlement_pending WHERE id = ?").get(id),
    advance: ms => { now += ms; },
    now: () => now,
  };
}

async function offer(queue, items = []) {
  queue.offer(items);
  await queue.idle();
}

test("stage before delivery, accept offers during a delayed write and stay idle after acknowledgement", async t => {
  const fixture = setup(t);
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  const delivered = [];
  const queue = fixture.make(async item => {
    const row = fixture.row(item.id);
    assert.deepEqual(JSON.parse(row.payload), item);
    assert.equal(row.first_attempt_at, fixture.now());
    delivered.push(item.id);
    if (item.id === "one") {
      started.resolve();
      await release.promise;
    }
    return "stored";
  });
  const first = settlement("one");
  queue.offer([first]);
  await started.promise;
  queue.offer([first, settlement("two")]);
  assert.equal(fixture.row("one").attempts, 1);
  release.resolve();
  await queue.idle();
  assert.deepEqual(delivered, ["one", "two"]);
  assert.equal(fixture.row("one"), undefined);
  assert.equal(fixture.row("two"), undefined);
  const count = fixture.requests.length;
  const reordered = { value: Object.fromEntries(Object.entries(first.value).reverse()), id: first.id };
  await offer(queue, [reordered, settlement("two"), settlement("invalid", -1)]);
  await offer(queue, [settlement("one", 99)]);
  fixture.advance(MINUTE);
  for (let tick = 0; tick < 20; tick++) await offer(queue, [first]);
  assert.equal(fixture.requests.length, count);
  assert.deepEqual(fixture.logs, ["settlement_invalid_offer", "settlement_conflicting_offer"]);
});

test("unknown and capacity outcomes stay durable and wait for bounded retry deadlines", async t => {
  const fixture = setup(t);
  const queue = fixture.make(async item => {
    if (fixture.row(item.id).attempts > 1) return "stored";
    if (item.id === "full") return "capacity";
    throw new Error("Synthetic lost acknowledgement with private details");
  });
  await offer(queue, [settlement("full"), settlement("unknown")]);
  assert.equal(fixture.row("full").status, "capacity");
  assert.equal(fixture.row("unknown").status, "uncertain");
  assert.equal(fixture.row("unknown").due_at, fixture.now() + SECOND);
  const count = fixture.requests.length;
  fixture.advance(SECOND - 1);
  await offer(queue);
  assert.equal(fixture.requests.length, count);
  fixture.advance(1);
  await offer(queue);
  assert.equal(fixture.row("unknown"), undefined);
  assert.equal(fixture.row("full").attempts, 1);
  fixture.advance(5 * MINUTE - SECOND);
  await offer(queue);
  assert.equal(fixture.row("full"), undefined);
  assert.deepEqual(fixture.logs, ["settlement_capacity", "settlement_uncertain"]);
});

test("disabled delivery survives restart and keeps later items durable until operator recovery", async t => {
  const fixture = setup(t);
  let deliveries = 0;
  const queue = fixture.make(async () => { deliveries++; return "disabled"; });
  await offer(queue, [settlement("disabled"), settlement("waiting")]);
  assert.equal(deliveries, 1);
  assert.equal(fixture.row("disabled").status, "disabled");
  assert.equal(fixture.row("disabled").due_at, null);
  const firstAttemptAt = fixture.now();
  fixture.advance(MINUTE);
  const resumed = fixture.make(async () => { deliveries++; return "stored"; });
  await offer(resumed, [settlement("new"), settlement("waiting")]);
  const count = fixture.requests.length;
  await offer(resumed, [settlement("new"), settlement("waiting")]);
  assert.equal(fixture.requests.length, count);
  assert.equal(deliveries, 1);
  assert.equal(fixture.row("waiting").attempts, 0);
  assert.equal(fixture.row("new").attempts, 0);
  fixture.database.prepare("UPDATE tank_settlement_pending SET status = 'pending', due_at = ? WHERE status = 'disabled'")
    .run(fixture.now());
  await offer(fixture.make(async item => {
    if (item.id === "disabled") assert.equal(fixture.row(item.id).first_attempt_at, firstAttemptAt);
    return "stored";
  }));
  for (const id of ["disabled", "waiting", "new"]) assert.equal(fixture.row(id), undefined);
});

test("restart validates SQL payloads and preserves the first payload on conflict or quarantine", async t => {
  const fixture = setup(t);
  await offer(fixture.make());
  const insert = fixture.database.prepare("INSERT INTO tank_settlement_pending (id, payload, due_at) VALUES (?, ?, ?)");
  insert.run("damaged", "{", fixture.now());
  insert.run("wrong-row", JSON.stringify(settlement("different-id")), fixture.now());
  insert.run("diverged", JSON.stringify(settlement("diverged")), fixture.now());
  const delivered = [];
  const queue = fixture.make(async item => {
    delivered.push(item);
    return item.id === "diverged" ? "conflict" : "invalid";
  });
  await offer(queue, [settlement("diverged", 99), settlement("invalid-at-host")]);
  assert.deepEqual(delivered, [settlement("diverged"), settlement("invalid-at-host")]);
  assert.equal(fixture.row("diverged").status, "conflict");
  assert.equal(fixture.row("diverged").payload, JSON.stringify(settlement("diverged")));
  for (const id of ["damaged", "wrong-row", "invalid-at-host"]) {
    assert.equal(fixture.row(id).status, "invalid");
    assert.equal(fixture.row(id).due_at, null);
  }
  assert.deepEqual(fixture.logs, ["settlement_conflicting_offer", "settlement_invalid", "settlement_conflict"]);
});

test("SQL outage pauses work and lost responses leave durable rows recoverable", async t => {
  let loseInsert = true;
  const fixture = setup(t, { afterQuery({ sql }) {
    if (!sql.startsWith("INSERT") || !loseInsert) return undefined;
    loseInsert = false;
    return new Response("Private diagnostic", { status: 503 });
  } });
  let deliveries = 0;
  const queue = fixture.make(async () => { deliveries++; return "stored"; });
  await offer(queue, [settlement("recover")]);
  assert.equal(fixture.row("recover").attempts, 0);
  const count = fixture.requests.length;
  await offer(queue, [settlement("next")]);
  assert.equal(fixture.requests.length, count);
  assert.equal(deliveries, 0);
  fixture.advance(SECOND);
  await offer(queue);
  assert.equal(deliveries, 2);
  assert.equal(fixture.row("recover"), undefined);
  assert.deepEqual(fixture.logs, ["settlement_sql_unavailable"]);
});

test("overlapping drains respect the lease and an old completion cannot delete a newer attempt", async t => {
  const fixture = setup(t);
  const oldStarted = Promise.withResolvers();
  const oldRelease = Promise.withResolvers();
  const oldQueue = fixture.make(async () => { oldStarted.resolve(); return oldRelease.promise; });
  oldQueue.offer([settlement("leased")]);
  await oldStarted.promise;
  const newStarted = Promise.withResolvers();
  const newRelease = Promise.withResolvers();
  const newQueue = fixture.make(async () => { newStarted.resolve(); return newRelease.promise; });
  await offer(newQueue);
  assert.equal(fixture.row("leased").attempts, 1);
  fixture.advance(MINUTE);
  newQueue.offer([]);
  await newStarted.promise;
  assert.equal(fixture.row("leased").attempts, 2);
  oldRelease.resolve("stored");
  await oldQueue.idle();
  assert.equal(fixture.row("leased").attempts, 2);
  newRelease.resolve("stored");
  await newQueue.idle();
  assert.equal(fixture.row("leased"), undefined);
});

test("an expired receipt permits reconciliation only and an unresolved read retains the item", async t => {
  const fixture = setup(t);
  const modes = [];
  await offer(fixture.make(async (_item, reconcileOnly) => {
    modes.push(reconcileOnly);
    return "uncertain";
  }), [settlement("old")]);
  const firstAttemptAt = fixture.now();
  fixture.advance(RECEIPT_WINDOW);
  const resumed = fixture.make(async (_item, reconcileOnly) => {
    modes.push(reconcileOnly);
    return modes.length === 2 ? "uncertain" : "stored";
  });
  await offer(resumed);
  assert.equal(fixture.row("old").first_attempt_at, firstAttemptAt);
  assert.equal(fixture.row("old").status, "uncertain");
  fixture.advance(2 * SECOND);
  await offer(resumed);
  assert.deepEqual(modes, [false, true, true]);
  assert.equal(fixture.row("old"), undefined);
});

test("capacity older than a receipt is quarantined when reconciliation confirms absence", async t => {
  const fixture = setup(t);
  await offer(fixture.make(async () => "capacity"), [settlement("expired-capacity")]);
  fixture.advance(RECEIPT_WINDOW + SECOND);
  let reads = 0;
  const resumed = fixture.make(async (_item, reconcileOnly) => {
    assert.equal(reconcileOnly, true);
    reads++;
    return "conflict";
  });
  await offer(resumed);
  const count = fixture.requests.length;
  fixture.advance(MINUTE);
  await offer(resumed, [settlement("expired-capacity")]);
  assert.equal(reads, 1);
  assert.equal(fixture.requests.length, count);
  assert.equal(fixture.row("expired-capacity").status, "conflict");
  assert.equal(fixture.row("expired-capacity").due_at, null);
});

test("backlog delivery is bounded by page size and a rolling room request budget", async t => {
  const fixture = setup(t);
  let deliveries = 0;
  const queue = fixture.make(async () => { deliveries++; return "stored"; });
  await offer(queue, Array.from({ length: 32 }, (_, index) => settlement(`round-${index}`)));
  assert.equal(deliveries, 8);
  for (let page = 0; page < 3; page++) {
    fixture.advance(SECOND);
    await offer(queue);
  }
  assert.equal(deliveries, 24);
  const count = fixture.requests.length;
  await offer(queue);
  assert.equal(fixture.requests.length, count);
  for (let page = 0; page < 3; page++) {
    fixture.advance(page ? SECOND : MINUTE - 3 * SECOND);
    await offer(queue);
  }
  assert.equal(deliveries, 32);
  assert.equal(fixture.row("round-31"), undefined);
});
