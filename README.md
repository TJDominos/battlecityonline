# battlecityonline

Ironwood is a browser tank game with solo defense, shared-keyboard co-op,
and multiplayer rooms backed by the RandSeed SDKs.

## Run locally

Use Node.js 22.12 or newer and install dependencies with `npm ci` in a fresh
checkout. SDK preparation requires access to the following Git revisions.

| SDK | Source checkout | Commit |
| --- | --- | --- |
| Browser | Gamecreator | `347d53dd35535de67f18ec9f17c096cb3ee8d4b9` |
| Server | RandseedSDK | `1989be912d3819760c29a6607ac4db91bbd691d9` |

Set each variable to your local path to the corresponding checkout before
building or starting the game.

```sh
export RANDSEED_GAMECREATOR_SOURCE=/path/to/Gamecreator
export RANDSEED_SERVER_SDK_SOURCE=/path/to/RandseedSDK
npm run room
```

Open [localhost:4179](http://localhost:4179) and choose **Solo** or
**Local co-op** to start immediately. For a room, use one browser profile
per player and select the same mode in each. Tabs sharing a profile share
its seat. Four players need four independent profiles. After the result,
everyone can return to the menu and rejoin for a new match.

| Room mode | Seats | Goal |
| --- | ---: | --- |
| Room co-op | 2 | Defend the depot and clear the enemy armor. |
| 4-player co-op | 4 | Defend the depot together against 24 enemy tanks. |
| 1v1 | 2 | Destroy the other team's base. |
| 2v2 | 4 | Destroy the other team's base with a teammate. |

| Controls | Move | Fire |
| --- | --- | --- |
| Solo or room | WASD or arrow keys | Space or Enter |
| Local co-op, Amber | WASD | Space |
| Local co-op, Cyan | Arrow keys | Enter |

Touch controls are available on touchscreens. Shots destroy brick, steel
blocks shots, and water blocks tanks. In co-op, losing the depot or every
player life ends the match. In 1v1 and 2v2, friendly fire has no effect on
tanks or bases, and destroying both bases on the same simulation tick
results in a draw.

In competitive rooms, a destroyed tank returns to a safe tile near its own
base after two seconds. If every spawn tile is blocked, it waits for one
to clear. The tank has up to one second of protection, which ends when
it fires.

## Verify

```sh
npm run lint
npm test
npm run build
npx playwright install chromium
node scripts/viewport.mjs
node scripts/room.mjs
node scripts/allocation.mjs
node scripts/acceptance.mjs
node scripts/multiplayer.mjs
```

Browser tests bind a loopback port and write screenshots to `.local/`.
The local server runs one room per mode and keeps sessions in memory.
It reclaims idle waiting reservations after 30 seconds and vacated
active matches after two minutes.

Hosted builds select one room mode. Set `VITE_IRONWOOD_MODE` when building
the browser app and set `IRONWOOD_MODE` to the same value for the game
server. Both default to `coop`. The other values are `coop4`, `duel`,
and `teams`. Hosted validation requires a matching RandSeed Preview
deployment and separate accounts.

See the [multiplayer roadmap](docs/roadmap.md) for project status.
