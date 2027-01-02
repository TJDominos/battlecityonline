import assert from "node:assert/strict";
import { test } from "node:test";
import { PlatformClient } from "#server-sdk";
import { SETTLEMENT_COLLECTION as collection, SETTLEMENT_SCHEMA as schema } from "../.local/host/server/settlementContract.js";
import { SettlementStore } from "../.local/host/server/settlementStore.js";
import { createDataFixture, dataFailure, dataSuccess } from "./dataFixture.mjs";

const expectedValue = {
  version: 1, mode: "duel", outcome: "won", winner: "amber",
  firstStage: 0, finalStage: 0, ticks: 142, teamScore: 0, unassigned: 0,
  subject1: "a".repeat(64), subject2: "b".repeat(64), subject3: "", subject4: "",
  score1: 0, score2: 0, score3: 0, score4: 0,
  points1: 10, points2: 0, points3: 0, points4: 0,
};

function round(n = 1, changes = {}) {
  return { id: n.toString(16).padStart(64, "0"), value: { ...expectedValue, ...changes } };
}

function validFixture(item) {
  if (!item || typeof item.id !== "string" || !item.value || item.value.mode !== "duel") return false;
  const value = item.value;
  if (Object.keys(value).length !== Object.keys(schema.fields).length) return false;
  return Object.entries(schema.fields).every(([key, type]) =>
    Object.hasOwn(value, key) && typeof value[key] === type &&
    (type !== "number" || (Number.isSafeInteger(value[key]) && !Object.is(value[key], -0))));
}

function storeFor(fixture, admission) {
  return new SettlementStore(new PlatformClient({ fetch: fixture.connect(admission) }).data, validFixture);
}

function recordFor(item, changes = {}) {
  return { ...item, revision: 1, deleted: false, ...changes };
}

function paths(fixture) {
  return fixture.calls.map(call => call.path);
}

function reorder(value) {
  return Object.fromEntries(Object.entries(value).reverse());
}

test("stores an immutable revision and reads it after restart and across admitted rooms", async () => {
  const host = createDataFixture();
  const firstRoom = storeFor(host);
  const item = round();
  host.interceptNext("/get", () => dataSuccess(recordFor(item, { value: reorder(item.value) })));
  assert.equal(await firstRoom.deliver(item), "stored");
  assert.deepEqual(paths(host), ["/schema", "/mutate", "/get"]);
  assert.deepEqual(host.calls[1].request, {
    idempotencyKey: `settlement:${item.id}`,
    mutations: [{ op: "put", collection, id: item.id, expectedRevision: 0, value: item.value }],
  });

  const otherRoom = storeFor(host, { roomId: "another-room" });
  assert.deepEqual(await otherRoom.read(item.id), item);
  assert.deepEqual(await storeFor(host).read(item.id), item);
  for (const admission of [{ environment: "dev:public" }, { environment: "test:preview" }, { gameId: "other-game" }]) {
    const isolated = storeFor(host, admission);
    assert.equal(await isolated.read(item.id), null);
    assert.equal(await isolated.deliver(round(1, { ticks: 360 })), "stored");
  }
  assert.deepEqual(await otherRoom.read(item.id), item);
});

test("retries registration and shares one registration among concurrent callers", async () => {
  const host = createDataFixture();
  const store = storeFor(host);
  host.interceptNext("/schema", () => dataFailure(503, "GAME_DATA_UNAVAILABLE"));
  assert.equal(await store.deliver(round()), "retry");
  const results = await Promise.all([
    store.deliver(round()), store.deliver(round()), store.deliver(round(1, { ticks: 999 })),
  ]);
  assert.deepEqual(results, ["stored", "stored", "conflict"]);
  assert.deepEqual(paths(host), ["/schema", "/schema", "/mutate", "/mutate", "/mutate", "/get", "/get", "/get"]);
  assert.deepEqual(await store.read(round().id), round());
});

test("reconciles a create conflict only when the immutable stored value matches", async () => {
  const host = createDataFixture();
  const store = storeFor(host);
  const item = round();
  host.seed(recordFor(item));
  assert.equal(await store.deliver(item), "stored");
  assert.equal(await store.deliver(round(1, { ticks: 2 })), "conflict");
  host.seed(recordFor(round(2), { revision: 2, deleted: true, value: null }));
  assert.equal(await store.deliver(round(2)), "conflict");
  await assert.rejects(store.read(round(2).id), { code: "conflict" });
  host.seed(recordFor(round(3), { revision: 2 }));
  assert.equal(await store.deliver(round(3)), "conflict");
  host.interceptNext("/get", () => dataFailure(503, "GAME_DATA_UNAVAILABLE"));
  assert.equal(await store.deliver(item), "uncertain");
});

test("constrains acknowledged writes to the expected nested receipt", async () => {
  const tamper = [
    receipt => ({ ...receipt, idempotencyKey: "wrong-key" }),
    receipt => ({ ...receipt, items: [] }),
    receipt => ({ ...receipt, items: [...receipt.items, receipt.items[0]] }),
    ...Object.entries({ collection: "other", id: round(9).id, revision: 2, deleted: true })
      .map(([key, value]) => receipt => ({ ...receipt, items: [{ ...receipt.items[0], [key]: value }] })),
  ];
  for (const change of tamper) {
    const host = createDataFixture();
    host.interceptNext("/mutate", async (_call, proceed) => dataSuccess(change((await proceed().json()).data)));
    const store = storeFor(host);
    assert.equal(await store.deliver(round()), "uncertain");
    assert.deepEqual(paths(host), ["/schema", "/mutate"]);
    assert.equal(await store.deliver(round()), "stored");
  }
});

test("requires authoritative readback and preserves read errors", async () => {
  const host = createDataFixture();
  const store = storeFor(host);
  const item = round();
  for (const invalid of [null, recordFor(round(9)), { ...recordFor(item), deleted: "false" }]) {
    host.interceptNext("/get", () => dataSuccess(invalid));
    assert.equal(await store.deliver(item), "uncertain");
  }
  host.interceptNext("/get", () => dataSuccess(recordFor(round(1, { ticks: 190 }))));
  assert.equal(await store.deliver(item), "conflict");

  host.interceptNext("/get", () => dataFailure(503, "GAME_DATA_UNAVAILABLE"));
  await assert.rejects(store.read(item.id), { code: "retry" });
  host.interceptNext("/get", () => dataSuccess({}));
  await assert.rejects(store.read(item.id), { code: "uncertain" });
  assert.equal(await store.read(round(2).id), null);
});

test("uses identical requests after ambiguous delivery and stops writing in reconcile-only mode", async () => {
  const host = createDataFixture();
  const store = storeFor(host);
  host.interceptNext("/mutate", (_call, proceed) => {
    assert.equal(proceed().status, 200);
    throw new TypeError("synthetic lost acknowledgement");
  });

  assert.equal(await store.deliver(round()), "uncertain");
  assert.equal(await store.deliver({ ...round(), value: reorder(round().value) }), "stored");
  const [first, retry] = host.calls.filter(call => call.path === "/mutate");
  assert.equal(first.body, retry.body);

  const restarted = storeFor(host);
  const before = host.calls.length;
  assert.equal(await restarted.deliver(round(), true), "stored");
  assert.equal(await restarted.deliver(round(2), true), "conflict");
  assert.equal(await restarted.deliver(round(1, { ticks: 1 }), true), "conflict");
  assert.equal(await storeFor(host, { gameId: "unregistered-game" }).deliver(round(), true), "uncertain");
  host.seed(recordFor(round(3), { deleted: true, revision: 2, value: null }));
  assert.equal(await restarted.deliver(round(3), true), "conflict");
  host.interceptNext("/get", () => dataFailure(503, "GAME_DATA_UNAVAILABLE"));
  assert.equal(await restarted.deliver(round(), true), "uncertain");
  assert.deepEqual(paths(host).slice(before), Array(6).fill("/get"));
});

test("separates temporary, stopped, invalid and uncertain outcomes", async () => {
  assert.equal(await storeFor(createDataFixture({ enabled: false })).deliver(round()), "disabled");
  const host = createDataFixture();
  const store = storeFor(host);
  for (const [status, code, expected] of [
    [503, "GAME_DATA_SCOPE_UNAVAILABLE", "disabled"],
    [403, "INVALID_SCOPE", "disabled"],
    [410, "GAME_DATA_RETIRED", "disabled"],
    [429, "DATA_RATE_LIMITED", "retry"],
    [503, "GAME_DATA_UNAVAILABLE", "uncertain"],
    [400, "INVALID_INPUT", "invalid"],
  ]) {
    host.interceptNext("/mutate", () => dataFailure(status, code));
    assert.equal(await store.deliver(round()), expected);
  }
  host.interceptNext("/mutate", () => new Response("unreadable"));
  assert.equal(await store.deliver(round()), "uncertain");
  assert.equal(await store.deliver(round()), "stored");
  assert.equal(await store.deliver({ ...round(), id: "invalid/id" }), "invalid");
  assert.equal(await store.deliver(round(2, { points1: Infinity })), "invalid");
  assert.equal(await store.read(round(2).id), null);
});

test("checks idempotency receipts before live document capacity and resumes after capacity is freed", async () => {
  const host = createDataFixture({ maxDocuments: 1 });
  const store = storeFor(host);
  const first = round();
  assert.equal(await store.deliver(first), "stored");
  assert.equal(await store.deliver(first), "stored");
  assert.equal(await store.deliver(round(2)), "capacity");
  assert.equal(await store.read(round(2).id), null);
  host.seed(recordFor(first, { revision: 2, deleted: true, value: null }));
  const after = round(2, { ticks: 913 });
  assert.equal(await store.deliver(after), "stored");
  assert.deepEqual(await store.read(after.id), after);
});

test("checks an identical receipt even at receipt quota and resumes after simulated expiration", async () => {
  const host = createDataFixture({ maxReceipts: 1 });
  const store = storeFor(host);
  const first = round();
  assert.equal(await store.deliver(first), "stored");
  assert.equal(await store.deliver(first), "stored");
  assert.equal(await store.deliver(round(2)), "capacity");
  assert.equal(await store.read(round(2).id), null);
  host.expireReceipts();
  const after = round(2, { ticks: 913 });
  assert.equal(await store.deliver(after), "stored");
  assert.deepEqual(await store.read(first.id), first);
  assert.deepEqual(await store.read(after.id), after);
});

test("returns bounded validated pages and rejects out-of-scope cursors or damaged pages", async () => {
  const host = createDataFixture();
  const store = storeFor(host);
  for (let n = 102; n > 0; n--) host.seed(recordFor(round(n)));
  host.seed(recordFor(round(103), { revision: 2, deleted: true, value: null }));

  const first = await store.page();
  assert.deepEqual(first.items, Array.from({ length: 100 }, (_, n) => round(n + 1)));
  assert.equal(typeof first.nextCursor, "string");
  assert.deepEqual(await store.page(first.nextCursor), { items: [round(101), round(102)] });
  const isolated = storeFor(host, { environment: "dev:sandbox" });
  await assert.rejects(isolated.page(first.nextCursor), { code: "invalid" });

  const duplicate = recordFor(round());
  for (const invalid of [
    { items: [duplicate, duplicate], nextCursor: null },
    { items: [], nextCursor: undefined },
    { items: [], nextCursor: 17 },
    { items: [], nextCursor: "empty-continuation" },
    { items: Array(101).fill(duplicate), nextCursor: null },
  ]) {
    host.interceptNext("/query", () => dataSuccess(invalid));
    await assert.rejects(store.page(), { code: "uncertain" });
  }
});

test("shares a rolling transport budget across registration, delivery, reads and pages", async t => {
  const host = createDataFixture();
  const store = storeFor(host);
  const clock = t.mock.method(performance, "now", () => 1_000);
  assert.equal(await store.deliver(round()), "stored");
  await store.page();
  await Promise.all(Array.from({ length: 93 }, () => store.read(round().id).catch(error => error.code)))
    .then(results => assert.equal(results.filter(result => result === "retry").length, 1));
  assert.equal(host.calls.length, 96);
  assert.equal(await store.deliver(round(2)), "retry");
  await assert.rejects(store.page(), { code: "retry" });
  assert.equal(host.calls.length, 96);
  clock.mock.mockImplementation(() => 61_000);
  assert.equal(await store.deliver(round(2)), "stored");
  assert.equal(host.calls.length, 98);
});

test("times out a stalled put and reconciles a late commit without a second write", async t => {
  const host = createDataFixture();
  const store = storeFor(host);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let finish;
  let sent;
  const started = new Promise(resolve => { sent = resolve; });
  host.interceptNext("/mutate", (_call, proceed) => new Promise(resolve => {
    finish = () => resolve(proceed());
    sent();
  }));

  const delivery = store.deliver(round());
  await started;
  t.mock.timers.tick(6_000);
  assert.equal(await delivery, "uncertain");
  assert.equal(await store.deliver(round(), true), "conflict");
  finish();
  assert.equal(await store.deliver(round(), true), "stored");
  assert.deepEqual(paths(host), ["/schema", "/mutate", "/get", "/get"]);
});
