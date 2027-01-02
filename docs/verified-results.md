# Verified results, rankings, and personal history

Design proposal for hosted Tank Battle Online. The game displays finished
tables in the [Open Room](open-room.md) and the local harness saves
[Records and replays](replays.md). The hosted bundle has a separate
[private settlement store](online-storage.md) with round-scoped seat points
for the game server. Official Result Units, account attribution, shared
replays, rankings and personal history remain proposed.

This proposal records the source-level interfaces reviewed for
[result delivery](hosted-plan.md#baseline-and-ownership). The
[hybrid release contract](hybrid.md) covers browsing, solo saves and Room
entry. Result delivery on a deployed Preview or public release is unverified.

## Eligibility and scoring

Each eligible winner of a normally completed online 1v1 or 2v2 table earns
exactly 10 competitive points in that mode. Losses, draws, co-op and offline
play earn zero competitive points. Queue exits, manual departures, reconnect
timeouts, and unfinished tables award zero points and create no completed
result or history entry. A reconnect that preserves the table can still lead
to a normal completion.

Show the Overall, 1v1 and 2v2 standings. Each award counts in its own mode.
Overall sums the two mode totals using the same effective awards. A player
with one win in each mode has 10 in 1v1, 10 in 2v2, and 20 Overall.

For a 1v1 Amber win, `p1` earns 10 in 1v1 and `p2` earns zero. For a 2v2 Amber
win, `teamFor` maps `p1` and `p3` to Amber. Each gains 10 in 2v2 and their own
Overall total rises by 10. `p2` and `p4` each earn zero. On a Cyan win, the
Cyan seats receive the same award and the Amber seats earn zero. A draw
records a draw for everyone. The winning team identifies who won that table.
Placement comes from accumulated board points.

For online 2P and 4P co-op, record each participant's final
`coopScores.bySeat[seat]`, the team total including `coopScores.unassigned`, the
first and final stages played, and the win or loss. Every pilot shares the
team outcome. For example, two pilots with 300 and 100 points and 100 unassigned
points have personal scores of 300 and 100 and a team total of 500. Keep zero
contributions as zero. Missing per-seat scores hold score publication pending
validation. A historical team total cannot establish individual contributions.

Season or all-time scope, identity eligibility, public aliases and visibility,
and guest and mixed-roster treatment require product decisions. The proposal
starts with host-verified stable accounts.
Hold ranked and personal publication for unresolved guest, mixed, missing, or
duplicate bindings until the applicable policy is verified. A completed match
can still appear in anonymous public Records once its archive is ready and
public Records is enabled. A later login or alias change cannot backfill or
claim old guest results.

## Authoritative result and SDK event

Under this proposal, the game derives a private result when `finishTable` records a
`completed` outcome during the authoritative Open Room tick. Use the frozen
`round.seats`, `seatsFor`, `teamFor`, and final battlefield. The host admits the
outer roster. The game uses the active subset for input and private views, and
the frozen table seats for results, so another admitted table's pilot cannot
appear in this result. A table completion emits a Result Unit via `tickRoom`
while `openGame().isGameOver()` remains false. The nested simulation uses
`matchId/tableId` internally. The Result Unit uses the host's outer `matchId`.

| Private result data | Proposed representation |
| --- | --- |
| Source | Canonical game, trusted environment including release channel, host outer match ID, table ID, committed source transition and its within-transition unit ID. |
| Result | Mode, reason `completed`, authoritative finish tick and time, rules and definition versions, winning team or draw for PvP, win or loss for co-op. |
| Participants | Frozen seat, host roster `playerId`, team and outcome, and co-op seat score where applicable. Stable account binding stays in the trusted host/read service. |
| Co-op | Team score, unassigned score, first and final stages. Validate the score breakdown before publishing. |
| Lifecycle | Effective event ID, predecessor and revision, private link to independent replay status and opaque replay ID when ready. |

Scope the private round key to canonical game, full trusted environment,
outer match ID, and table ID. Prove uniqueness across host restarts, releases,
and outer Room lifecycles. If the host can reuse an outer match ID for a new
incarnation, require a host-persisted incarnation in the private scope before
activation. Prove stable account binding across reconnects, supported releases,
and identity-key rotation. Retries and recovery reuse the round key. A rematch
uses a new table key.

Derive bounded opaque `unitId` and `eventId` from stable scoped identities via
an approved host mechanism. Keep the unit ID fixed for the round and give each
correction a distinct deterministic event ID. Keep the round key inside the
trusted result pipeline.

Use SDK schema version 1 and publish the versioned manifest `resultDefinition`
with declared `unitTypes` (one per online mode) and `metrics`. Declare direct
integer `coopSeatScore` (participant), `coopTeamScore` and `coopUnassignedScore`
(team) for both co-op unit types with `sum` aggregation. Calculate win, loss
and draw counts, eligible awards and placement in the projection. Keep award
amounts and standings out of the Result Unit. Version the scoring policy so
retries, corrections and rebuilds preserve the 10-point award and the Overall
sum. A policy change requires approval and a rebuild or a new board.

| SDK event field | Value |
| --- | --- |
| `schemaVersion`, `eventId`, `matchId`, `unitId` | `1`, stable event ID, host outer match ID, opaque round unit ID. |
| `unitType`, `rulesVersion`, `definitionVersion` | Declared mode unit type and versions pinned to the result. Optional `occurredAt` uses a deterministic trusted millisecond timestamp. |
| `participants` | Host-assigned `playerId`, `outcome` (`win`, `loss`, or `draw`), optional `teamId`, required `metrics` (empty for PvP). Omit `rank`. |
| `teams` | Optional array of `teamId`, `outcome`, and `metrics` objects. Use Amber and Cyan for PvP and one defense team with the declared co-op team metrics. |
| `correction` | Absent on original. Later use `{ action, supersedesEventId }`. A `replace` carries the full corrected result. A `retract` carries empty participants and teams. |

The SDK rejects extra fields and limits identifiers to 128 Unicode code
points, an event to 256 KiB, and a transition to 32 events with distinct event
and match/unit identities. Use one small unit per completed table and respect
any tighter host limits. The host checks frozen participants against the
allocated outer-match roster, which is retained on leave. Verify this behavior
through reconnect and correction. An invalid unit causes the host to reject
the whole transition, including its state and outbox. Validate before emission
and keep verified results disabled until roster and capacity guarantees hold.
Re-drive a recoverable rejection with the original seats and IDs. A persistent
rejection requires host repair before the result can be emitted.

Keep table IDs, private source keys, account mappings, stage metadata and replay
links outside the SDK event. Proposed host-side enrichment is versioned and
bound to the committed Room journal transition. Join it to the accepted
Archive event by full trusted source scope, outer match ID, unit ID and event
ID, checking the committed content identity. Join the seat binding to the
verified account through the trusted platform attestation. A missing or
mismatched required record holds publication. Replay readiness does not hold
an otherwise verified result. Both read views derive from one projection.

## Delivery, corrections, and capability gates

Pinned host source validates the manifest definition, outer match and roster,
and commits Room state, journal and a bounded Result Unit outbox together.
Archive ingest acknowledges validated events and maintains an effective event
and internal metric projection. Reuse those boundaries only after verifying
support for a continuing Open Room with several table units. The inspected
Archive ingress identifies the game without an explicit release-channel key.
Prove full environment isolation before using it as a source for standings.
Wait for a matching Archive acknowledgement before projecting results. Legacy
browser-reported scores remain unverified and cannot feed these views.

Room SQL and ephemeral KV are room-local. The host-mediated game document API
provides explicit writes but does not establish authoritative transition
capture, account binding or Results reads. Result Unit queries are internal.
A verified, authorized host path must provide bound enrichment, projection,
self reads and any approved public reads. Leave history and ranking unavailable
where that path is absent.

| Current state | Event and guard | Next state and effect |
| --- | --- | --- |
| Playing | Contiguous host tick completes table | Commit final state and one Result Unit/outbox event atomically. Capture its source link before pruning. |
| Awaiting Archive | Matching event and content acknowledged | Archive committed. Persist delivery state through restart or a lost acknowledgement. |
| Archive committed | Enrichment and account policy verified | Publish effective participant and winner rows atomically at a new read revision. Missing proof keeps publication pending. |
| Effective | Authorized replacement targets the current event for this unit | Reverse prior effects and apply corrected participants and awards in the same transaction as the new effective event and read revision. |
| Effective | Authorized retraction targets the current event for this unit | Preserve the audit chain, remove effective history and awards, and advance the read revision together. |

Deduplicate event IDs per trusted scope and compare content on retry. Uniquely
index each committed source transition and unit ID pair, each (scoped round,
participant) history row, and each (scoped round, winner) award. Store the mode
on the award. Derive both mode totals and Overall from those awards at the
same read revision. Apply projection changes and the effective-event
compare-and-set in one transaction. Repeating identical delivery leaves every
total unchanged. Changed content for the same event ID or an unrelated scope
is a conflict. Hold a delivery whose predecessor has not arrived for bounded
retry and repair. A correction whose predecessor is already superseded cannot
overwrite a newer revision.

In the 2v2 example, a replacement to Cyan removes 10 from each Amber player's
2v2 and Overall totals and adds 10 to each Cyan player's 2v2 and Overall totals.
Retracting the replacement removes 10 from each Cyan player's 2v2 and Overall
totals. The 1v1 totals are unchanged throughout. Rebuild from accepted events
to reproduce the same effective rows.

Retry transient Archive failures from the bounded durable outbox. Verify
saturation behavior before activation and surface stalled publication as
pending or unavailable. Send notifications after publication, keyed by event
and revision. Recover lost delivery by retry or readback without awarding
again. Replay archive failure leaves the result intact and exposes retryable
or unavailable playback. A retraction removes the private replay link from
history. Public replay integrity and withdrawal follow the Records lifecycle.

## Read views and privacy

The proposed personal view authorizes the current account in the platform shell
for the trusted game and environment. It shows only that account's history and
rank, with win, loss and draw counts by mode. For each mode, each rate divides
its count by `N = wins + losses + draws`. When `N` is zero, show zero counts
and no percentage. Completed co-op has wins and losses, with zero draws.
History pages include mode, verified finish time, own outcome, eligible points
or co-op contribution, team total and stages where applicable, and replay
status (`pending`, `ready`, `unavailable`, or `removed`). A ready link uses the
replay's opaque ID. A withdrawn replay shows as removed without a playback
link. Order history by finish time descending with a stable private tie-breaker.
The iframe supplies no account identifier or credentials. Room subjects, names
chosen by users and local aliases cannot bind accounts.

Proposed public rows contain only placement, competitive points and an approved
opaque board-scoped pseudonym, with minimal board metadata. Exclude account IDs,
roster IDs, raw room and match IDs, profiles, names, and replay links from public
rows and cursors. Order by points descending, then by opaque pseudonym ascending
for display. Equal scores share a placement of one plus the number of rows
with more points (for example, 1, 2, 2, 4). Placement on a board requires an
effective eligible award that contributes to that board. Use opaque cursors
bound to game, full environment, board scope, and read revision. Use bounded
pages (20 by default, 100 maximum). Pin pagination and the signed-in player's
own rank lookup to that revision, even when the player falls beyond the
first page.
If the revision expires, restart from the first page. Reject cross-scope reads
and writes. Isolate Preview, Sandbox, and public data in server authorization
and projection storage, and exclude the local harness. A public board remains
subject to disclosure approval and verified host support.

## Future hosted acceptance

- Verify one win in each mode yields 10 in 1v1, 10 in 2v2, and 20 Overall.
  For both 2v2 team colors, check each winner gains 10 in 2v2 and 10 Overall
  and each loser gains zero. Check draws, departures, timeouts, co-op and
  offline play leave all three totals unchanged.
- Repeat delivery and verify all totals stay fixed. Verify a rematch can
  earn its own award. Replace the 2v2 winner and retract the replacement.
  Check each affected player's 2v2 and Overall deltas and unchanged 1v1 totals.
- Verify 2P and 4P contribution and stage values, including an unassigned
  score, and keep local co-op out of the hosted projection.
- In an isolated authorized Preview, exercise same-tick table completions,
  reconnect, host restart, repeat delivery, lost acknowledgements, late
  corrections, retraction, and separate replay and notification failures.
  Verify rejection leaves the prior Room tick and outbox intact when the
  event has the wrong outer match, definition, or roster. Verify a different
  table's valid outer-roster member is rejected at the game boundary.
- Check that one account cannot read another's history, an unverified identity
  cannot claim an account, read revisions preserve ties across pages, and
  Preview data stays isolated. Verify own rank beyond page one.
