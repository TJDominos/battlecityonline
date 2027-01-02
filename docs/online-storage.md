# Hosted online settlement storage

The hosted Open Room bundle records normally completed 1v1, 2v2, 2P co-op
and 4P co-op tables. The game derives each settlement from the server's final
battlefield and frozen, host-admitted seats. Tables abandoned on leave or
reconnect timeout never produce a settlement. Solo, local co-op, the editor,
the loopback room harness and dedicated legacy modes do not use this store.

This is a private server-side record. The separate [verified results
proposal](verified-results.md) covers official Result Units, stable account
eligibility, public rankings, and personal history. [Shared hosted
replays](hosted-records.md) have their own delivery plan. Browser Solo saves
use the [hybrid Player Shell integration](hybrid.md).

## Record and scope

The version 1 collection is `tankRoundsV1`. Each document contains the mode,
outcome, winning team or `none`, first and final campaign stages, finish tick,
team score, unassigned score, and up to four seat subjects, scores and competitive
points. Unused slots are empty or zero. Co-op stores each seat contribution and
the unassigned remainder. They sum to the team score. Co-op and drawn PvP
tables award zero competitive points. A normal PvP win awards 10 to each winning
seat, with zero for each losing seat. The server can sum 1v1 and 2v2 points
separately and add them for the overall total.

The document key is a deterministic digest of the canonical game, outer
match and table IDs. The create-only write expects revision zero, uses
`settlement:<document-key>` as the idempotency key, and validates revision one
and the stored value before acknowledging delivery. A rematch has a distinct
table ID. The store never overwrites or deletes a completed document.

Seat subjects are round-scoped pseudonyms derived from the document key and
the admitted opaque player key. The server can recompute a subject for a
known player key one round at a time. A party who knows that key can do the
same. The documents contain no raw player keys, profiles, principals, account
bindings, or replay data. They stay on the server. No browser view exposes
subjects or matches them across rounds.

Trusted Room admission sets the game and the full environment, including
release channel. Rooms and runtime versions share the collection within one
game and full environment. Other games and environments are isolated. The
game does not send its own scope.

## Delivery and recovery

1. A normal finish appends a settlement to the 32-entry recent tail in the
   private Room checkpoint. A game callback returns the state once through
   the normal Room transition. Settlement delivery makes no second Room
   state write and does not wait in the gameplay path.
2. A later trusted callback with the prior state offers its recent tail to
   the delivery queue. A first callback can also wake recovery with an empty
   tail. The queue stages immutable pending rows in `tank_settlement_pending`
   using Room SQL through the Server SDK. The 64-entry in-memory staging
   buffer and the 32-entry checkpoint tail serve different recovery steps.
3. The queue leases due SQL rows and sends them through `platform.data`. It
   removes a pending row after validating the create receipt and matching
   readback, or after reconciling an existing identical revision-one record.
   A staged row by itself only establishes pending work. The Room transition,
   Room SQL and Archive write have separate commit boundaries.

Ticks, joins and leaves with trusted prior state can wake delivery. A
dormant Room can retain due work until another callback runs. There is no
background retry timer or guarantee that a suspended Room will wake. If the
Room stops sending callbacks after a terminal transition, that last result
may remain in its checkpoint without reaching SQL or the Archive.
A container restart loses the in-memory buffer and throttle counters.
The next trusted callback can recover retained Room SQL and reoffer the
checkpoint tail. If SQL staging fails and a result rolls out of the checkpoint
tail before staging, the queue cannot recover it from that checkpoint. A new
Room in the same scope can read acknowledged documents. Pending SQL belongs
to the original Room.

## Limits

The platform allows 120 data requests per Room per minute. The game store
limits itself to 96 per minute across schema, reads and writes. The queue
attempts at most 24 deliveries per minute per running queue. Capacity
applies to the whole game and environment. The platform retains up to 4,096
idempotency receipts for 30 days and allows up to 8,192 live documents per
scope. Other collections and writes can consume that capacity.

A stable collection at the live-document limit takes 82 pages at 100 documents
per page. Keep the opaque cursor with the same query and scope and expect
expiry after 15 minutes. Pages have deterministic ID order. An ongoing scan
can see concurrent writes and does not provide a point-in-time snapshot. Restart
an expired or invalid scan and deduplicate by document key. Reserve request
headroom for writes. The limits bound how much history can be retained or
scanned.

## Operator recovery

Use the sanitized `settlement_*` categories and private Room diagnostics to
identify the affected scope. Keep pending payloads and player keys private.

| Category | Owner action |
| --- | --- |
| `retry`, `uncertain` | Leave the row for the next trusted callback after backoff. A failed acknowledgement or transport error can follow a successful write. Preserve the original key and value. Near the 30-day receipt boundary the queue switches to read-only reconciliation. |
| `sql_unavailable`, `staging_full` | Restore access to the original Room SQL and arrange an authorized callback while the source is still recoverable. Check pending rows and recent checkpoint coverage. If neither retained a result, record the gap. |
| `capacity` | Inspect the scope's document and receipt quotas. The queue retains the row and waits at least five minutes before its next attempt. Receipt expiry can free receipt capacity. Escalate exhausted live-document capacity to the release owner. |
| `disabled` | Restore the gate, admission or compatible host access first. Reset requires privileged repair in the original Room or an authorized maintenance release. Return affected disabled rows to `pending` with a `due_at` in epoch milliseconds and recreate the server queue. Preserve `first_attempt_at`, attempts, keys and payloads, then verify delivery through a trusted callback. A remaining disabled row keeps delivery paused. |
| `conflict`, `conflicting_offer`, `invalid`, `invalid_offer` | Preserve the first staged value and any existing document. Compare the retained trusted source, schema and revision, and escalate for owner review. Leave a disagreement or a missing record after receipt expiry unresolved. |
| `invalid_completion` | Investigate the source result and admission through privileged diagnostics. The validation failure produces a sanitized log and leaves no settlement for durable delivery. |

## Verification

Use Node.js 24 for the staged backend preflight. In a prepared game checkout,
run the four settlement scenarios against the compiled SDK path and local
fixtures. The bundled test also runs complete battles and checks isolation,
recovery and replay of delivery.

```sh
npm run server:build
node scripts/settlementDomain.mjs
node scripts/settlementStore.mjs
node scripts/settlementQueue.mjs
npm run build:backend-bundle
node scripts/settlementIntegration.mjs
npm run --silent preflight -- --json
```

The CLI builds a disposable export of the committed revision and can report
`WORKFLOW_MISSING` even when the build and local Room smoke succeed. Inspect
the individual checks. The local fixtures use synthetic players and make
no account writes. The [game verification commands](../README.md#verify)
cover browser, replay, hybrid Solo and gameplay regressions.

Target-host persistence is **UNVERIFIED** until a release owner confirms
the deployed SDK and Room runtime, `room-runtime-pilot`, the SQL and data
virtual routes, verified scoped admission, `GAME_DATA_STORE_ENABLED=true`
and Archive readiness. If the host uses the separate shard registry gate,
confirm its schema and readiness with the platform owner. The fixed
Node.js 24 host supplies the `RANDSEED_RUNTIME` marker used by the bundled
entry to select hosted settlement delivery. Authorization comes from
verified Room admission. Leave the marker unset for local checks.

In an authorized disposable scope, run a normal completion and verify its
receipt, document key, value and revision. Restart the container, recover
pending work and reread the acknowledged value. Open a different Room on an
authorized newer runtime for the same game and full environment, then
verify the record again. Use separate authorized game and environment
scopes to confirm isolation. Check the disabled/unavailable behavior in an
authorized fixture. Record the game revision, SDK and host versions,
environment and redacted outcomes before accepting the capability.
