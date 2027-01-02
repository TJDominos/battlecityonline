import assert from "node:assert/strict";
import {
  SETTLEMENT_COLLECTION as collection, SETTLEMENT_SCHEMA as schema,
} from "../.local/host/server/settlementContract.js";

const defaultAdmission = {
  gameId: "fixture-game", environment: "dev:preview", roomId: "fixture-room",
};

export function dataSuccess(data) {
  return Response.json({ success: true, data });
}

export function dataFailure(status, code) {
  return Response.json({ success: false, code }, { status });
}

function revisionConflict() {
  return dataFailure(409, "DATA_REVISION_CONFLICT");
}

function mutate(state, request, body, limits) {
  const { idempotencyKey, mutations } = request;
  assert.match(idempotencyKey, /^[A-Za-z0-9._:-]{1,128}$/);
  assert.equal(mutations.length, 1);
  const [mutation] = mutations;
  const { id, value } = mutation;
  assert.deepEqual(mutation, { op: "put", collection, id, value, expectedRevision: 0 });
  assert.deepEqual(Object.fromEntries(Object.entries(value).map(([key, field]) => [key, typeof field])), schema.fields);

  const previous = state.receipts.get(idempotencyKey);
  if (previous) return previous.body === body ? dataSuccess(previous.receipt) : revisionConflict();
  if (state.receipts.size >= limits.maxReceipts) return dataFailure(507, "DATA_CAPACITY_REACHED");
  if (state.records.has(id)) return revisionConflict();

  const live = [...state.records.values()].filter(record => !record.deleted).length;
  if (live >= limits.maxDocuments) return dataFailure(507, "DATA_CAPACITY_REACHED");

  const info = { id, revision: 1, deleted: false };
  const receipt = { idempotencyKey, items: [{ collection, ...info }] };
  state.records.set(id, { ...info, value: structuredClone(value) });
  state.receipts.set(idempotencyKey, { body, receipt });
  return dataSuccess(receipt);
}

function query(state, request) {
  const { cursor, limit } = request;
  assert.deepEqual(request, { collection, limit, ...(cursor === undefined ? {} : { cursor }) });
  assert(Number.isInteger(limit) && limit >= 1 && limit <= 100);

  const anchor = state.cursors.get(cursor);
  if (cursor !== undefined && anchor?.limit !== limit) return dataFailure(400, "DATA_CURSOR_INVALID");
  const records = [...state.records.values()]
    .filter(record => !record.deleted && (anchor === undefined || record.id > anchor.after))
    .sort((a, b) => a.id.localeCompare(b.id));
  const items = records.slice(0, limit);
  if (records.length <= limit) return dataSuccess({ items, nextCursor: null });

  const after = items.at(-1).id;
  const nextCursor = `fixture-cursor:${state.key}:${limit}:${after}`;
  state.cursors.set(nextCursor, { limit, after });
  return dataSuccess({ items, nextCursor });
}

function dispatch(state, path, request, init, limits) {
  if (path === "/schema") {
    assert.deepEqual(request, { collection, schema });
    state.registered = true;
    return dataSuccess({});
  }
  if (!state.registered) return dataFailure(409, "DATA_SCHEMA_REQUIRED");

  switch (path) {
    case "/get":
      assert.deepEqual(request, { collection, id: request.id });
      return dataSuccess(state.records.get(request.id) ?? null);
    case "/mutate":
      assert.deepEqual(Object.keys(request).sort(), ["idempotencyKey", "mutations"]);
      return mutate(state, request, init.body, limits);
    case "/query":
      return query(state, request);
    default:
      assert.fail(`Unexpected platform.data route ${path}`);
  }
}

/** Synthetic host admission is captured by each fetcher and never sent in the request. */
export function createDataFixture({ maxDocuments = 8_192, maxReceipts = 4_096, enabled = true } = {}) {
  const stores = new Map();
  const interceptors = [];
  const calls = [];
  const limits = { maxDocuments, maxReceipts };

  function scoped(admission) {
    const key = JSON.stringify([admission.gameId, admission.environment]);
    if (!stores.has(key)) {
      stores.set(key, { key: stores.size, registered: false, records: new Map(), receipts: new Map(), cursors: new Map() });
    }
    return stores.get(key);
  }

  function connect(admission = {}) {
    const host = { ...defaultAdmission, ...admission };
    return async (address, init) => {
      const url = new URL(address);
      assert.equal(url.origin, "http://platform.data");
      assert.equal(init.method, "POST");
      assert.equal(new Headers(init.headers).get("Content-Type"), "application/json");
      const envelope = JSON.parse(init.body);
      assert.deepEqual(envelope, { protocolVersion: 1, request: envelope.request });
      const request = envelope.request;
      const path = url.pathname;
      const call = { host: { ...host }, path, request: structuredClone(request), body: init.body };
      calls.push(call);
      const proceed = () => enabled
        ? dispatch(scoped(host), path, request, init, limits)
        : dataFailure(503, "GAME_DATA_DISABLED");

      const index = interceptors.findIndex(entry => entry.path === path);
      return index < 0 ? proceed() : interceptors.splice(index, 1)[0].respond(call, proceed);
    };
  }

  function seed(record, admission = {}) {
    scoped({ ...defaultAdmission, ...admission }).records.set(record.id, structuredClone(record));
  }

  return {
    calls,
    connect,
    seed,
    expireReceipts(admission = {}) {
      scoped({ ...defaultAdmission, ...admission }).receipts.clear();
    },
    interceptNext(path, respond) {
      interceptors.push({ path, respond });
    },
  };
}
