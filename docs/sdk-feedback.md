# RandSeed SDK feedback from Tank Battle Online

Tested locally with Browser SDK `@randseed/game-sdk@0.21.1`, CLI
`@randseed/cli@0.3.0` and a matching document bridge on separate loopback
origins. The browser used the public SDK and a synthetic host adapter.
This exercise used no real players or deployed release.

## Activity size and Match pagination

`RuntimeClient.lobby.getActivity()` returns a scoped `onlineCount` and
up to 20 public player profiles. There is no activity cursor or page-size
parameter. The installed package documents these shapes in
`dist/runtimeProtocol/lobbyContext.d.ts`. In the local Chromium fixture,
the same authorized document received two different payloads from the
host adapter.

| Host adapter payload | Observed Browser SDK behavior |
| --- | --- |
| `onlineCount: 37` with 20 unique, valid player profiles | Accepted with total 37 and all 20 sample profiles. |
| `onlineCount: 37` with 21 unique, valid player profiles | Rejected with `INVALID_LOBBY_CONTEXT_RESPONSE`. The SDK does not truncate this payload. |

Run this check from the game checkout after installing its verification
dependencies and configuring the pinned local Shell fixture as described
in the [README](../README.md#verify).

```sh
node --test --test-name-pattern='rejects over-limit activity' scripts/directory.mjs
```

For a minimal reproduction, connect `RuntimeClient` through the official
`@randseed/game-sdk/internal/host` bridge. Advertise `lobby.getActivity`
and return 37 with 20 valid, distinct game-scoped identifiers. Use
`displayName: null` and `avatarUrl: null` where public fields are missing.
Repeat the read with a 21st valid profile. An entry without a game-scoped
identifier is outside the wire shape.

On the reviewed Player implementation, the total counts unexpired
authorized foreground activity in the exact game, environment, mode
and release pin. Guests do not contribute. One active foreground window
holds the lease for each account. Player selects sample rows with
game-scoped identifiers, then orders them by latest lease expiry with a
stable game-scoped identifier tie-break before applying the limit.
Those identifiers stay out of the game UI. A missing public display
name gets a neutral label. A missing sample can coexist with a positive
total, so sample length cannot stand in for the activity count.

Foreground activity renews every 30 seconds while visible and focused.
A disconnected window that cannot release its lease can count until the
90-second lease expires and a later query observes that expiry. The
game polls every 25 seconds while the lobby is visible and provides
manual refresh. The menu shows a snapshot from the latest successful read.

`RuntimeClient.lobby.listMatches({ limit, cursor, signal })` is a separate
read. Its page can return an opaque `nextCursor` for the same authorized
player and release. Start from the first page when the host rejects an
expired or stale cursor. The game requests 20 public Match summaries
per page. Match occupancy is optional and describes the approved
Match, while the activity total covers the game's release. A visible
label or entry hint gives no right to open or join that Match.

## Game fixes and platform boundaries

The game now uses the published Browser SDK and the authorized document
channel for browsing. The hosted lobby presents separate loading,
availability, denial and empty states. It displays authorized data in
place of the disconnected local demo. An explicit multiplayer action
starts the on-demand Room session. The browser waits for confirmation
before allocating or connecting. Solo progress uses the Player Shell
only while the release and document authorize it.

A compatible release must separately enable scoped activity, public
Match browsing, on-demand startup and Solo progress in the appropriate
Creator or Play settings. A capability can be absent on connect or
denied on a later read. The current game browses Match summaries and
uses ordinary Open Room entry. Publishing a platform Match or requesting
exact Match entry requires a separate authorized integration.

CLI preflight flagged a direct read of private Shell metadata in the
game's original host detection as `SOURCE_SHELL_ORIGIN_OVERRIDE`. The
game removed that selector and the CLI source check cleared. A
restricted local run reported `COMMAND_FAILED` at dependency install.
The official CLI completed installation, both builds, the package scan,
the Room probe and the version-build scenario in its normal isolated
environment. It exited 2 for `WORKFLOW_MISSING` because the repository
has no deployment workflow. Workflow compatibility, target-host
capabilities, account eligibility and hosted latency remain unverified.

## Follow-up for SDK and release teams

- Document the activity sample limit, null display values, scope, lease
  delay and lack of roster pagination next to `getActivity()`. For
  consumers, show the total independently of the sample and keep
  identifiers out of rendered data and screenshots.
- To support browsing every authorized online player, add a separate
  read-only roster API with bounded pages, an opaque continuation
  cursor and an explicit directory-changed response. Preserve
  `getActivity()` as the lightweight total and sample read. Bind
  roster cursors to the requesting player and release and return
  only approved public display fields.
- Test the producer with more than 20 eligible leases and keep the
  37/20 and 37/21 cases at the SDK boundary. The producer should cap
  the sample before sending it and preserve the actual total.
- Keep an expired or stale Match cursor distinct from permission denial
  or an empty directory. Test continuation with the authorized player
  and release that obtained the cursor.
- On a failed release check, record the Browser SDK and host versions,
  capability names, method, sanitized error code and whether the
  matching release settings were enabled. For CLI failures, include the
  check group and exit code. Exclude account IDs, scope pins, cursors,
  tokens and raw payloads from shared evidence.
