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

Touchscreens support moving and firing together. In landscape, use the
left thumb for directions and the right thumb for Fire. Same-screen
co-op shows Amber above Cyan. Shots destroy brick, steel blocks shots,
and water blocks tanks.

In Solo and co-op, each player starts with three lives, including the
current tank. Same-screen co-op shows both players' lives. Online co-op
shows your lives and the team's remaining total. The match ends if enemy
fire destroys the depot or all players run out of lives. The result names
the cause and keeps the final score, enemy count, and base status visible.

In 1v1 and 2v2, friendly fire has no effect on tanks or bases, and
destroying both bases on the same simulation tick results in a draw.
Tanks have unlimited respawns. A destroyed tank returns to a safe tile
near its own base after two seconds. If every spawn tile is blocked, it
waits for one to clear. Its spawn protection lasts up to one second and
ends when it fires.

## Upgrades and saves

Solo and co-op start with stars ahead of the players. Competitive rooms
start with one random pickup at the center and keep the next drops there.
Collect stars to improve firing speed and protect your tank for three
seconds. Firing during the countdown keeps the star shield active, and
another star refreshes it. A star at maximum level also gives rapid fire.
Collect armor to absorb one hit, or bolts for temporary rapid fire.

In **Settings**, adjust sound effects or enter fullscreen in a supported
standalone browser. In the Player Shell, its sound mute takes precedence
over the game volume and its toolbar handles fullscreen.

Solo saves periodically and when returning to the menu or leaving the
page. Use **Settings → Save solo** to save on demand and **Continue solo**
to resume. Starting another Solo run replaces the single slot on its next
save. The standalone and local room harness use browser storage for solo
play. A hosted game uses Player Shell storage when provided. Cloud sync
may stay pending while offline, and saving may be unavailable in Preview
environments that omit storage. The game reports these states in Settings.
Local co-op and room games do not use the solo slot.

## Hosted control metadata

Open **Game Overview → Game Controls → Edit Controls** in the Creator
Portal. Enter the key and action pairs from [docs/controls.json](docs/controls.json)
and select **Save Controls**. The file lists up to 20 pairs with a key of
up to 60 characters and an action of up to 100 characters. The Player Shell
reads the saved game profile. A game build alone does not update that profile.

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
node scripts/survival.mjs
node scripts/platform.mjs
node scripts/progress.mjs
node scripts/app.mjs
```

Browser tests bind a loopback port and write screenshots to `.local/`.
The platform and app tests require `RANDSEED_GAMECREATOR_SOURCE` to exercise
the pinned runtime in a local Player Shell harness.
The local server runs one room per mode and keeps sessions in memory.
It reclaims idle waiting reservations after 30 seconds and vacated
active matches after two minutes.

Hosted builds select one room mode. Set `VITE_IRONWOOD_MODE` when building
the browser app and set `IRONWOOD_MODE` to the same value for the game
server. Both default to `coop`. The other values are `coop4`, `duel`,
and `teams`. Hosted validation requires a matching RandSeed Preview
deployment and separate accounts.

See the [multiplayer roadmap](docs/roadmap.md) for project status.
