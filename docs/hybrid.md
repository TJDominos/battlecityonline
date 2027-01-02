# Hybrid solo and Open Room hosting

Tank Battle Online can run its browser campaign and browse the Player Shell
lobby before allocating a Room. On an eligible fullstack release, the
Player Shell can authorize persistent Solo saves and start Room setup when
the player chooses **Browse Open Room** or an online mode.

| Launch | Solo saves | Lobby and multiplayer |
| --- | --- | --- |
| Standalone static build served over HTTP | Browser storage when available | Fictional demo roster. Online actions are disabled. |
| Local Open Room harness | Browser storage when available | Fictional demo roster before connection, local Room entry on request. |
| Compatible hosted fullstack release | Player Shell progress storage (PAS) with the solo progress opt-in. Memory when saving is unavailable. | Authorized activity and Match reads before entry. Room setup on explicit action with the on-demand opt-in. |

Solo, shared-keyboard co-op, map browsing and editor tests work without
Room setup on the on-demand path. The standalone build also supports these
without a Player Shell. See [local setup](../README.md#run-locally) and
[Open Room play](open-room.md).

## Build and local preflight

Install the exact lockfile dependencies in a clean checkout with
`npm ci`. Use Browser SDK `@randseed/game-sdk@0.21.1`, preflight CLI
`@randseed/cli@0.3.0` and the pinned Server SDK Git revision
`e2a266cd4ff22607b7d69202f04a4939e1cf6bf4`.

```sh
npm run lint
npm run build
npm run build:backend-bundle
npm run --silent preflight -- --json
```

Run preflight on Linux with Node.js 22 or 24 and a trusted committed
revision. The CLI exports that commit, installs its locked dependencies
in a disposable directory and checks the local build and artifacts. Use
`npm run --silent preflight -- --read-only --json` for inspection without
the build. This repository has no deployment workflow, so workflow
verification reports `WORKFLOW_MISSING` as `UNVERIFIED`. The JSON command
exits 2 when checks remain unresolved and none fail, or 1 when any check
fails. Local package checks do not establish what is deployed or enable
release settings.

The [fullstack manifest](../randseed.fullstack.json) uses Open Room
allocation, `dist/` frontend assets and the Node.js 24 bundle. The
[quality configuration](../randseed.quality.json) selects the Room and
SDK version-build checks. Build steps, supported workflow versions and
host compatibility must also be verified for the target deployment.

## Platform release settings

The release operator enables each capability for the exact authorized game
and release. For on-demand play and PAS, use a compatible Creator, Player
Shell and Play deployment for fullstack Public or authorized Private Preview.

| Desired capability | Trusted configuration |
| --- | --- |
| Room setup on demand | Creator `ROOM_ON_DEMAND_RELEASES` for the exact game, environment, mode, release pin and Room runtime version. |
| Persistent Solo checkpoints | `soloProgress: true` on that same approved record. |
| Public display and online activity | Creator `LOBBY_PLAYER_CONTEXT_RELEASES` for the exact game, environment, mode and release pin. |
| Public Match browsing | Play `LOBBY_PUBLIC_MATCH_RELEASES` with the exact game, full Room environment, runtime version and approved public name. |

Creator uses the verified Public deployment and backend version pair for
its Public release pin and the verified private release ID for Private
Preview. Room version and Play scope come from the verified release. The RandSeed
Game Lobby SDK integration and Read game lobby context guides describe
these release settings.

The game uses the Player Shell's connected RuntimeClient and its
advertised capabilities. It handles unavailable and denied reads
independently and keeps local play available. Permission comes from the
host's verified release and current session.

## Activity and public Matches

**Online players** shows the authorized count of foreground players in
the game release scope. The names are a sample of up to 20, using public
display fields and a neutral fallback when a name is unavailable. The
total can exceed the number of displayed names. Activity has no next
page. The visible lobby refreshes every 25 seconds and offers manual
refresh. Counts reflect authorized foreground leases as of the latest
successful read.

**Public matches** reads the release's Match directory. Use **Next page**
when available or **Refresh** to return to the first page. An expired
cursor requires the first page again. Missing occupancy is omitted.
`request` is a hint that a compatible client could ask for entry.
`full` is a capacity hint for new participants. The game displays these
summaries without exposing Match references, player IDs or cursors.

The directory is read-only in this game. A waiting table inside an Open
Room does not publish a platform Match. Publishing requires an approved
release and the current authorized creator assignment. Exact Match
entry requires separate platform approval, a trusted target or
invitation, Room Observation v2 and the game server authorization
callback. This game supports ordinary Open Room admission. The RandSeed
exact Match entry and invitations guide describes the separate contract.

After admission, **Waiting rooms** shows joinable waiting tables inside
the current Open Room. **In-progress tables** shows mode and participant count
for in-progress tables. Each battlefield stays private to its participants.

## Solo saves and Room startup

The Player Shell must advertise progress load, save and flush. A fresh
authorized read unlocks mixed-mode storage and the host rechecks each
cloud write. The game uses slot `auto` with save schema version 1.
The checkpoint includes the actual Solo battlefield state, stage,
score and remaining lives. **Continue solo** restores a resumable
checkpoint after a fresh authorized read.

While saving is available, the game attempts a checkpoint every five
simulation seconds and when entering the next stage. **Settings → Save
solo** and returning to the lobby request a save and flush. Hiding or
leaving the page also attempts a save. A page exit may finish before
the write or cloud sync completes. Local co-op, Room games and editor
tests never write the Solo slot. A completed run cannot be continued.

The Shell separates Solo scope from static saves, Public from Private
Preview, and one account or guest from another. A denial or missing
storage leaves Solo playable in memory, with save status in Settings.

Selecting online play pauses Solo saving while the Shell starts a Room
session. The game waits for `started: true` before using on-demand Room
operations. A definite refusal allows the game to try fresh authorization
for the existing Solo scope. A successful or uncertain startup closes
Solo saving for the rest of that page. Reopen the game to use a newly
authorized Solo document. A write already accepted can finish or stay
queued for its original owner and scope.

For release acceptance, verify the deployed capabilities with authorized
Preview accounts before enabling hosted availability. The local browser
suites exercise synthetic owners and release scopes without contacting
a deployed host.
