# battlecityonline

Ironwood is a browser tank-defense prototype. Protect the depot and clear
the enemy armor in an original arena. Play solo, share a keyboard, or join
a local two-player room through the RandSeed SDKs.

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
**Local co-op** to start immediately. For **Room co-op**, use two browser
profiles, such as a normal window and a private window, and select the mode
in both. After the match, both players can return to the menu and rejoin for
a new match. Restart the server to clear its local sessions.

| Mode | Move | Fire |
| --- | --- | --- |
| Solo or room | WASD or arrow keys | Space or Enter |
| Local co-op, Amber | WASD | Space |
| Local co-op, Cyan | Arrow keys | Enter |

Touch controls are available on touchscreens. Shots destroy brick, steel
blocks shots, and water blocks tanks. Losing the depot or every player life
ends the match.

## Verify

```sh
npm run lint
npm test
npm run build
npx playwright install chromium
node scripts/viewport.mjs
node scripts/room.mjs
node scripts/acceptance.mjs
```

Browser tests bind a loopback port and write screenshots to `.local/`.
The local host holds room state and sessions in memory. Hosted validation
requires a RandSeed Preview deployment and separate accounts.

See the [multiplayer roadmap](docs/roadmap.md) for planned modes.
