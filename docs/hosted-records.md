# Hosted Records and online presence

**Design proposal.** The goal is a long-lived, shared, anonymous library of completed
online matches, with opt-in room play and an online roster that can work without a
seat. See [Open Room play and hosting](open-room.md) and [Records and replays](replays.md).

## Current boundaries

The local gateway runs `ReplayObserver.observe` after a successful Open Room tick.
`ReplayEncoder` writes through the local spool, and the browser reads ten summaries
per page and gzip chunks via `GET /__local/records`. Completed files survive a restart
if the archive directory survives. In-flight capture is in memory. The default
hosted entry point runs `openGame` without that observer, spool, or HTTP route.
Static builds can open Records and display its availability state.

At the SDK pins in the game README, Room owns tick commit and recovery. The
connected roster is room-local, and the container lacks outbound internet access.
Upstream has bounded transition outbox patterns and server-only scoped document
writes with revisions. Document writes run outside the Room transaction. Outer-match
archives and Solo storage serve other contracts. Per-table capture, public reads, and
no-seat presence need new capabilities. Preview and production remain unverified.

## Proposed capture and export

Game code owns the replay payload and reuses `startTable`, `advanceTables`,
`finishTable`, frozen `round.seats`, and `currentInputs`. In `tickRoom`, collect the
tick-zero battlefield, the exact admitted seat inputs passed to simulation, and
reconnect pause slots. Downtime adds no slots by itself. Capture the terminal
reason and state check before `pruneTables` discards context. The host stamps
finish time at commit and reuses it on retries. Waiting tables produce no capture.
`room.isGameOver` stays false. Each rematch has a different table from its source.

Use a private round key made of the canonical game, trusted environment and release
channel, host outer match ID, and table ID. Prove its uniqueness across host
restart, release changes, and outer lifecycle. If reuse is possible, require a
host-persisted incarnation before activation. Recovery reuses the original key and
pins the capture format, rules, map, and release from start. Keep the outer match ID
as the host ID in Result Units. Allocate a random 64-character lowercase hexadecimal
public ID once per capture and persist its association privately.

The missing Server SDK/Room capability is a versioned capture output on a proposed
transition, validated by the host and durably committed with the Room journal/head.
A start, slot, finish, or abort fact is keyed by round and committed Room tick.
The host atomically compares the expected head/incarnation and records the fact or
a capture-gap marker. Rejected or uncommitted ticks yield no archive facts.
The host admits bounded payloads, pending bytes, and export work per room. Reserve
metadata for a durable gap marker if the capture budget is exhausted so that an
archive-only failure can leave gameplay and a valid result available. Agree on
limits and prove that gap path before enabling capture. Export uses a trusted
host-managed sink. Container files, direct writes from tick callbacks, browser
storage, and arbitrary container egress are outside this contract.

| Capture state | Committed event or guard | Next state and durable effect |
| --- | --- | --- |
| Absent | Online table starts at tick zero | Capturing. Commit the start checkpoint and capture identity. |
| Capturing | Valid next committed slot | Capturing. Append an active input slot or a pause, deduplicated by tick. |
| Capturing | Normal `completed` outcome | Sealing. Record the terminal facts and close the input range. |
| Capturing | Left, timed out, or explicitly abandoned | Aborted. Record the reason and retire staging through bounded cleanup. |
| Capturing or Sealing | Proven gap, conflicting retry, or failed integrity check | Incomplete. Quarantine staging and preserve the last verified cursor. |
| Sealing | Contiguous chunks and terminal outcome verified, objects durable | Ready. Publish the catalog index row and immutable manifest pointer atomically. |
| Incomplete | Authorized repair verifies the exact committed source and expected revision | Capturing or Sealing as warranted by the recovered head. Preserve identity and fence stale exporters. |
| Ready | Authorized deletion or confirmed corruption | Withdrawn. Tombstone the read gates before cleanup or verified replacement. |

Co-op wins and defense losses and competitive wins and draws qualify. Solo,
shared-keyboard co-op, editor tests, active rounds, departures, and reconnect
timeouts yield no public replay. A validated result can be consumed once while
its replay is pending or unavailable. Archive retries cannot emit another result.
The authenticated self-history link reads archive state through the private round
key. Show pending, available, unavailable, or removed. Only an available link
opens the verified public replay at the beginning or a validated timeline offset.

A restart resumes from the last acknowledged chunk boundary and replays the
remaining committed deltas using the pinned encoder. Idempotent retries compare
the stored fact or chunk digest. A changed payload quarantines that capture.
Compress and export each segment asynchronously. A full segment spans 400
timeline slots at 20 Hz, including pauses. Seal the final partial segment on
completion. Bound each pass and retain the committed source until the corresponding
chunk and export cursor are durably acknowledged. A failed network or storage request
keeps the state private and retries with backoff. A truncated source stays incomplete
unless the exact missing committed facts can be recovered.

Store objects privately using create-only writes keyed by capture and segment.
Retry the same bytes and verify length and content digest after ambiguous writes.
The immutable manifest pins the summary, version tuple, count, timeline extent, and ordered
digest and byte length for each segment. Use bounded immutable index pages for long
manifests and verify their root before publication. Enforce the existing 256 KiB
uncompressed chunk bound before storage and during bounded decompression. Check timing,
input shape, checkpoint linkage, start, and reconstructed terminal state with the
pinned simulation. The viewer's checksums detect corruption. The host also
authenticates writes and validates the manifest and bytes before serving them.

## Proposed public read model and retention

The Worker resolves canonical game, environment, channel, and visibility from
trusted routing. Share published Records across rooms and compatible releases
within that scope. Public releases permit anonymous reads with no room connection.
Preview reads require an isolated shell grant and remain outside the public catalog.
Keep storage, indexes, cursors, and cache keys scope-bound. Opaque replay IDs
are locators. Authorization comes from the route and current visibility.

Keep the strict `ReplaySummary` and chunk shapes, including seat labels, game
outcome and scores, built-in map data, ticks, normalized seat actions, and bounded
battlefield checkpoints. The codec needs the derived gameplay seed after completion.
Exclude the host seed, names, account and room identifiers, rosters and chat,
credentials, raw inbound actions, and host snapshots. Use a nested allowlist.
The shell and Worker authorize self reads of private account-to-seat links.

Propose list, summary-by-ID, and chunk-by-index reads with a game adapter for
`replayApi`. Keep the current ten-row page and opaque cursor response. Sort by
finish time then public ID, both descending. Bind the cursor to scope, a pinned
publication revision, and the last key. New publications appear after refresh.
A deleted row is skipped even on old revisions. An expired cursor prompts refresh.
Expose empty, retryable unavailable, invalid, missing, and unsupported-version
states. Fetch only the needed chunk and cancel stale seek requests. Preserve
the current pause, seek, speed, and duration controls.

The current decoder supports replay/rules/map tuple `2/2/1`. Keep compatible
decoders, simulations, and built-in maps as immutable artifacts by tuple.
Select a decoder from the version tuple before validating each summary. An
unsupported record shows an availability message without failing the entire page.
Any future import of local files needs separate approval and revalidation.

Retain complete records long term. No automatic age or count cap is proposed.
Authorize deletion or game withdrawal, revoke list and chunk access first, and
fence late writers with a scope/revision tombstone. Purge served caches and
verify removal of owned objects in bounded retries, including uncertain
in-flight writes. Keep catalog and self-link status consistent while cleanup
is pending. Corrections never overwrite bytes under a published ID. A
verified replacement receives a fresh ID, after the old entry is withdrawn.
Staging cleanup timing and any future published retention policy need approval.

## Capacity and request planning

The measurements in [Records and replays](replays.md) are local. The following
scenarios multiply their measured stored bytes, including summaries. Write
counts assume one object per gzip chunk plus one manifest with the summary and
segment metadata for these short manifests. A MiB is 1,048,576 bytes.

| Scenario | Completed rounds | Stored payload baseline | Chunk objects | Baseline object puts |
| --- | ---: | ---: | ---: | ---: |
| 1,000 of each measured browser case | 4,000 | 18,332,000 B (17.48 MiB) | 8,000 | 12,000 |
| Four-player Stage 35 win sample | 1,000 | 13,075,000 B (12.47 MiB) | 8,000 | 9,000 |
| Longer v2 codec fixture, compressed summary | 1,000 | 13,142,000 B (12.53 MiB) | 20,000 | 21,000 |

The longer fixture's compressed summary differs from the browser samples.
Local block allocation for the first scenario is 49,152,000 B (46.88 MiB).
The v1 Solo fixture is format evidence outside the online workload.
Add manifest and index bytes, object metadata, durable cursors, temporary
backlog, and journal/index storage. The first workload alone yields 2,861,000
active-plus-pause slot facts before batching. Allow for validation CPU,
verification reads, retries, cache misses, and cleanup. At one catalog read
plus eight chunks per full watch, 1,000 Stage 35 watches give 9,000 browser
requests before seeks or retries. Budget summary reads for direct links, cursor
pages for browsing, and presence polling separately. These are workload
examples. Measure busy rooms and long campaigns in the target host.

## Lobby and acceptance

Local uses the existing catalog and fictional demo fallback while disconnected.
Static keeps local play and an offline Records availability message. Hosted
uses Records when the scoped read capability is enabled. Preview tests the same
flow with isolated access. Solo, shared keyboard, map editor, and Records
never allocate a Room. Connecting remains an explicit choice, with no region
selector. A connected view gives priority to the actual Room roster.

Propose a shell-mediated presence read and optional authenticated lease renewal.
Leases expire on inactivity or are revoked on sign-out. Count participants once per
scoped subject across tabs. Use approved pilot aliases and coarse activity only
under an explicit visibility policy. The game gets no membership tokens,
principal IDs, or room IDs from presence, and a lease never reserves a seat.
Until supported or on error, retain the labeled fictional demo or display
presence unavailable. Keep demo counts separate from live counts.

Before Preview acceptance, provision the compatible Worker, Server and browser
SDKs, shell, persistent export/index storage, and isolated grants. Use separate
profiles and test public reads, cross-scope denial, concurrent tables and rematches,
reconnect pause, restart mid-chunk, conflicting retries, and no partial replay on
outage or abort. Verify old playback, deletion, private self links, and zero-seat views.
The game owns replay and UI behavior. The Worker and SDKs own durable capture and
scoped reads, and the shell owns identity and Preview access. Rollout remains gated.
