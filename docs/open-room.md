# Open Room play and hosting

Choose **Browse Open Room** or select an online mode from the Tank Battle
Online home lobby to connect. Before you connect, eligible hosted releases
can show scoped **Online players** and **Public matches**. Local and static
builds show a **Demo · Fictional roster**. After connecting, **Room players**
shows players in your current Open Room. Your row is marked **You**. The
game uses the display name supplied by the RandSeed SDK when available,
with an assigned **Pilot 01**-style alias as a fallback.

## Join a match

| Mode | Seats | Goal |
| --- | ---: | --- |
| Create 2P co-op | 2 | Defend the depot through Stage 35 with 20 enemies per stage. |
| Create 4P co-op | 4 | Defend the depot through Stage 35, with enemy waves growing from 40 to 120 tanks. |
| 1v1 | 2 | Destroy the other player's base. |
| 2v2 | 4 | Destroy the opposing team's base with a teammate. |

Choose **Random map** or the selected built-in stage before creating a
co-op room. **Random map** lets the server pick a built-in start from
Stages 1–35 when the room is created. To choose a specific map, use
**Browse maps** with the built-in pack selected, then select that stage
under **Map for new co-op rooms**. Imported campaigns are for local play.

Each co-op creation opens a new waiting room. Other players use **Join**
on its row under **Waiting rooms**. The row shows the map preview, starting
stage, occupancy, and pilot names. In **1v1** and **2v2**, choosing the mode
fills its oldest waiting room with an open seat, or creates one if needed.
The server starts a match automatically when its seats fill.

A room identifier such as **Room 01** stays with the match through its
result. **Cancel queue** releases your waiting seat. Each pilot's queue
entry expires after 60 seconds if the match has yet to start.

The match panel shows your seat and its pilot status. Separate matches,
including several of the same mode, can run concurrently in the Open Room.
**In-progress tables** shows the mode and participant count of each in-progress
table in your current Open Room. Each participant receives only their own
match battlefield. The game tracks each match result separately and uses
no online ranking.

The server simulates matches at 20 ticks per second. In 4P co-op, the
on-field enemy limit rises from five to eight, and reinforcement attempts
go from once every two seconds to once per second. Enemies initially
target pilots and begin attacking the depot in groups as the stage
progresses. The 4th and every fifth deployed tank after it are carriers.
Up to three pickups can be active with independent 10-second timers.
Overflow drops wait for space and are cleared at the next stage.
A Grenade destroys active enemies without triggering carrier drops.
The shooter or Grenade collector receives 100 points per enemy, and
any unassigned points count toward the team total.

A dropped connection pauses the affected match for up to 15 seconds.
Reconnecting during that time restores your seat. The lobby stays
available to other pilots, and other matches continue. **Leave match**
ends the match and shows the result to all its participants. From a
result, use **Back to lobby** to choose another mode or **Rematch**
to queue the same mode again. Co-op rematches retain the original starting
stage. Each player can act on their own result.

Use **Disconnect** in the lobby to end your Open Room session. Starting
Solo, local co-op, or an editor test also disconnects it. While waiting for
a match, cancel the queue before switching to local play. Returning from
local play requires a new opt-in connection. A static preview has no Open
Room host and keeps online actions disabled.

## Local harness

Run `npm run room` and open [localhost:4179](http://localhost:4179).
Use separate browser profiles for separate players. Tabs sharing a
profile share its local session and identity. The host uses loopback
HTTP and WebSocket with the pinned Room SDK's local v1 transport. Browser
storage holds solo saves and imported standalone campaigns.

**Records** is available from the home lobby without connecting. It lists
normally completed matches from the host's local archive. See
[Records and replays](replays.md) for eligibility, playback, and storage.

The harness accepts up to 16 assigned identities. A disconnected pilot
keeps their assigned slot while the Room is in use. If the local host
reports that all slots are reserved, use a previously admitted profile,
or close all lobby and match tabs and wait 20 seconds after the last
pilot disconnects before trying again. Restarting the local host also
clears its in-memory assignments.

## RandSeed-hosted play

Deploy a compatible full-stack release through the Creator Portal.
Use the Open Room allocation policy (`room.allocationPolicy: "open"`)
and a Play host with Open Room support and verified membership transport.
The deployment manifest uses the browser assets built by `npm run build`
and the Node backend staged by `npm run build:backend-bundle`. Leave
`VITE_IRONWOOD_MODE` and `IRONWOOD_MODE` unset for this setup. The hosted
browser uses Room Observation protocol 2. The game server supplies
authenticated private views and participates in the active roster
lifecycle through the pinned Server SDK.

RandSeed handles edge routing and assigns the outer Room when an
authorized pilot enters. Within that Room, the game assigns waiting
rooms and match seats. The pre-entry directory covers the authorized
release scope. Waiting rooms, active tables and connected player counts
cover the current Open Room. The game provides no region selector.
See [hybrid hosting](hybrid.md) for release settings and browsing limits.

For hosted acceptance, use an authorized Preview on the target Play
host and separate accounts. Exercise opt-in entry, the initial private
snapshot, inputs, independent matches, results and reconnect there. See
the [RandSeed Room SDK guide](https://github.com/RandSeedOrg/Gamecreator/blob/dev/docs/guides/game-room-sdk.md#required-room-sdk-migration).
