# Hosted game delivery plan

Ranking, shared records and deployed Preview gates remain open. The game-side lobby uses the [hybrid release contract](hybrid.md).
The [roadmap](roadmap.md) tracks shipped game features. This plan breaks down its
three open items for ranking, shared records and hosted acceptance.

The hosted game bundle implements [private game-owned settlement
storage](online-storage.md). It records a normally completed table through
Room SQL staging and RandSeed game data. The account and public publication
work below still requires its own contracts and acceptance. Confirm the
deployment and its data scope with the release owner before testing it.

Read [settlement and player history](verified-results.md) alongside
[shared replays and presence](hosted-records.md). The same completed table
supplies both paths. A player can see a verified result while its replay is
still processing. A spectator opens Records without taking a seat.

## Confirmed scoring

Award each eligible winner 10 points for a completed online 1v1 or 2v2.
Show Overall, 1v1 and 2v2 standings. Overall sums the two mode totals.
A player's single win changes one mode and Overall by 10 each.
Store one award per winner for that round.

## Baseline and ownership

The design baseline is `fa85cf10`. The SDK interfaces discussed here reflect
Gamecreator and RandseedSDK source at that snapshot. See the [current game
pins](../README.md#run-locally) and verify the target host separately.

- The game server owns table state, final seat outcomes and anonymous playback
  data. The browser renders projections and submits actions only.
- RandSeed owns verified identity, Room commits, archive access and separation
  of environments. New host functions need platform review and a compatible
  SDK before this game may depend on them.
- The platform Player Shell and browser SDK own authenticated read capabilities.
  Keep login and credentials outside the game. A change to the platform's
  React interface requires its own review. No platform change ships here.

## Work in dependency order

| ID | Depends on | Responsible party and deliverable | Evidence to close |
| --- | --- | --- | --- |
| A | Product decisions and platform review | Game and platform owners freeze a versioned result definition, participant eligibility, scope and read rules. | Show two signed-in accounts, a guest and a reconnect in an isolated fixture. Confirm case handling without accepting a browser-supplied identity. |
| B | A | Game server emits a single result for a completed table. Platform confirms atomic commit, retry and archive isolation. | Complete one duel while another table continues. Repeat delivery and rematch. Recover the original once and count the rematch separately. |
| C | B | Platform projects public rankings and private player history. Game connects the lobby and personal views. | Verify both winning teammates, ties across pages, current player's position, late updates, corrected results and denied cross-account reads. |
| D | A, with the same table key as B | Host and game validate a durable capture path, private staging, an anonymous catalog and playback access. | Interrupt a long campaign during upload. Resume after host recovery and reproduce its last frame. Demonstrate that recording failure leaves no partial public replay. |
| E | B, C, D | Game and host join own history to the published replay without coupling score delivery to archive timing. | Delay or retry either path. Check totals remain unchanged by replay repair. A spectator watches without a seat or another player's identity. |
| F | Independent of B–E | The game reads authorized activity and public Match summaries through the Player Shell. Target-host verification remains open. | Compare disconnected, unavailable, idle and connected views. On-demand releases make no Room calls merely by opening the lobby. |
| G | A–F and explicit Preview access | Release owners exercise the pinned game and host together in an isolated Preview. | Record the evidence below. Track missing capabilities as blocked, never as an empty successful response. |

## Acceptance checklist

- [ ] **A–B.** Isolate games and release channels. Reject stale or duplicate
  seats. Finish multiple tables on one tick, restart during delivery and
  expire a reconnect. Only normal results enter history. Replay an identical
  event, submit conflicting content and verify one durable contribution
  per participant. Simulate a lost acknowledgement and a failed commit.
- [ ] **C.** Check 1v1 and both 2v2 team colors. Losses and draws do not add
  points. Finish winning and losing 2P and 4P campaigns. Compare each seat
  and the unassigned remainder to the team score. Co-op must leave every
  competitive total unchanged. Verify ordering after simultaneous finishes,
  pagination during an update and recovery of a stale cursor.
- [ ] **C scoring.** Win a duel and a 2v2. Expect 10 in each mode and 20
  Overall. Both 2v2 winners receive 10 each. Retry delivery without changing
  totals. Draws, losses, interruptions and co-op each contribute zero.
- [ ] **D–E.** Compare a normal watch, a paused reconnect and seeks at chunk
  boundaries. Test missing and damaged chunks, an incompatible version,
  out-of-order completion, retry after restart and read access after a release
  change. Keep unfinished and abandoned matches out of public results.
- [ ] **F.** Read the lobby without a Room, enter only on explicit request and
  distinguish current Room members from broader presence. Use a static build
  with no gateway and confirm Solo, Continue, shared-keyboard play and map
  tests make zero Room requests.
- [ ] **G.** Use separate authorized accounts and browser contexts, including
  a spectator. Run simultaneous isolated tables, recover a connection and
  confirm a completed result never closes another table. Check both desktop
  and touch layouts. Validate account switching and Preview isolation. Verify
  that the public catalog and player views contain only their allowed fields.

For future implementation, reuse the [existing game checks](../README.md#verify).
Start with `scripts/openDomain.mjs`, `scripts/openHost.mjs` and
`scripts/openPlay.mjs` for B, the replay scripts for D–E, and
`scripts/static.mjs`, `scripts/hybrid.mjs` and `scripts/directory.mjs` for
local checks of F. Before G, verify admission, persistence, reads and
recovery against the authorized host.

For each gate record the exact game revision, SDK and host versions, isolated
environment, scenario, observed totals, anonymous replay references and a
redacted result. Report missing evidence separately. On incompatibility,
disable the affected capability, preserve pending writes and keep local play
available. Reconcile accepted events before re-enabling reads. Do not
recompute standings from local saves or replay files.
