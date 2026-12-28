# Open Room play and hosting

Choose **Online lobby** to connect. Solo and local co-op start on the
device. The lobby lists the pilots currently online in your Open Room,
their activity, and waiting matches. Your row is marked **You**. The
game uses the display name supplied by the RandSeed SDK when available,
with an assigned **Pilot 01**-style alias as a fallback.

## Join a match

| Mode | Seats | Goal |
| --- | ---: | --- |
| Room co-op | 2 | Defend the depot through 35 stages with 20 enemies per stage. |
| 4-player co-op | 4 | Defend the depot through 35 stages with 24 enemies per stage. |
| 1v1 | 2 | Destroy the other player's base. |
| 2v2 | 4 | Destroy the opposing team's base with a teammate. |

Choose a mode to fill the oldest available waiting room for that mode.
The first pilot starts a waiting room and the server starts the match
automatically when its seats fill. The game displays an identifier such
as **Room 01**, the mode, occupancy and waiting pilot names. That
identifier stays with the match through its result. **Cancel queue**
releases your waiting seat. Each pilot's queue entry expires after 60
seconds if the match has yet to start.

The match panel shows your seat and its pilot status. Separate matches,
including several of the same mode, can run concurrently in the Open Room.
Each participant receives only their own match battlefield. The game
tracks each match result separately and uses no online ranking.

A dropped connection pauses the affected match for up to 15 seconds.
Reconnecting during that time restores your seat. The lobby stays
available to other pilots, and other matches continue. **Leave match**
ends the match and shows the result to all its participants. From a
result, use **Back to lobby** to choose another mode or **Rematch**
to queue the same mode again. Each player can act on their own result.

## Local harness

Run `npm run room` and open [localhost:4179](http://localhost:4179).
Use separate browser profiles for separate players. Tabs sharing a
profile share its local session and identity. The host uses loopback
HTTP and WebSocket with the pinned Room SDK's local v1 transport. Browser
storage holds solo saves and imported standalone campaigns.

The harness accepts up to 16 assigned identities. A disconnected pilot
keeps their assigned slot while the Room is in use. If the local host
reports that all slots are reserved, use a previously admitted profile,
or close all lobby and match tabs and wait 20 seconds after the last
pilot disconnects before trying again. Restarting the local host also
clears its in-memory assignments.

## RandSeed-hosted play

Deploy a compatible full-stack release through the Creator Portal.
Use the Open Room allocation policy (`room.allocationPolicy: "open"`)
and a Play host with Open Room support and verified membership
transport. Build the browser with `npm run build` and use the default
game server entry point from `npm run server`. Leave `VITE_IRONWOOD_MODE`
and `IRONWOOD_MODE` unset for this setup. The hosted browser uses Room
Observation protocol 2. The game server supplies authenticated private
views and participates in the active roster lifecycle through the
pinned server SDK.

RandSeed handles edge routing and assigns the outer Room when an
authorized pilot enters. Within that Room, the game assigns waiting
rooms and match seats. Online counts and match lists cover the current
Open Room. The game provides no region selector.

For hosted acceptance, use an authorized Preview on the target Play
host and separate accounts. Exercise opt-in entry, the initial private
snapshot, inputs, independent matches, results and reconnect there. See
the [RandSeed Room SDK guide](https://github.com/RandSeedOrg/Gamecreator/blob/dev/docs/guides/game-room-sdk.md#required-room-sdk-migration).
