# battlecityonline

Ironwood is a browser tank game with a 35-stage defense campaign,
shared-keyboard co-op, and an online lobby backed by the RandSeed SDKs.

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
**Local co-op** to start immediately. Select **Online lobby** to join the
shared Open Room. Use one browser profile per online player in the local
harness. Tabs in the same profile share a seat. Choose the same mode in
each profile and the match starts when its waiting room fills. Everyone
can choose **Rematch** or **Back to lobby** from their result.

See [Open Room play and hosting](docs/open-room.md) for waiting rooms,
reconnection, local capacity, and the hosted setup.

| Room mode | Seats | Goal |
| --- | ---: | --- |
| Room co-op | 2 | Defend the depot and clear the enemy armor. |
| 4-player co-op | 4 | Defend the depot as a team through all 35 stages. |
| 1v1 | 2 | Destroy the other team's base. |
| 2v2 | 4 | Destroy the other team's base with a teammate. |

| Controls | Move | Fire |
| --- | --- | --- |
| Solo or room | WASD or arrow keys | Space or Enter |
| Local co-op, Amber | WASD | Space |
| Local co-op, Cyan | Arrow keys | Enter |

Touchscreens support moving and firing together. In landscape, use the
left thumb for directions and the right thumb for Fire. Same-screen
co-op shows Amber above Cyan. Shots destroy brick, and water blocks tanks.
In defense, a level-four shot can also break steel inside the arena.

## Defense campaign

Solo, local co-op, and two-player online co-op have 20 enemy tanks per
stage. Four-player online co-op has 24. Each player starts the campaign
with three lives, including the current tank. Clear the stage with the
depot intact to start the next one after a three-second break. Score,
remaining lives, and tank levels carry forward. Clearing stage 35 wins
the campaign.

Same-screen co-op shows both players' lives. Online co-op shows your lives
and the team's remaining total. The campaign ends if enemy fire destroys
the depot or all players run out of lives. The result names the cause and
keeps the final score, enemy count, and base status visible.

### Competitive matches

In 1v1 and 2v2, friendly fire has no effect on tanks or bases, and
destroying both bases on the same simulation tick results in a draw.
Tanks have unlimited respawns. A destroyed tank returns to a safe tile
near its own base after two seconds. If every spawn tile is blocked, it
waits for one to clear. Its spawn protection lasts up to one second and
ends when it fires.

## Upgrades and saves

In new defense games, the 4th, 11th, and 18th deployed enemy tanks are
flashing carriers. Destroy a carrier to reveal a pickup on reachable
ground for up to 10 seconds. The **Defense power-ups** guide shows the six items.

| Pickup | Defense effect |
| --- | --- |
| Star | Level 2 gives faster shells, level 3 permits two shots in flight, and level 4 breaks steel. Losing a tank resets its level to 1. |
| Helmet | Makes the collecting tank temporarily invincible, including while firing. |
| Clock | Temporarily pauses enemy movement, fire, and reinforcements. |
| Shovel | Temporarily reinforces the depot walls with steel. |
| Grenade | Destroys active enemies. The remaining reserves still deploy. |
| Extra life | Gives the collecting player one more life. |

Shells already in flight keep moving during Clock and after a Grenade.

The [Famicom manual](https://www.nintendo.co.jp/data/software/manual/man_FCTJ_00.pdf)
describes the carriers and item effects. The current 10.6-second Helmet
and Clock and 21.3-second Shovel durations are gameplay estimates based
on [community guides](https://yesthisgame.com/blog/battle-city-power-ups/)
and [the Virtual Console wiki](https://w.atwiki.jp/nintendo_vc/pages/210.html).
The game uses its own arenas and artwork. See [local stage packs](docs/local-stages.md)
for preparing a 35-stage pack from player-authored maps. Import the
validated JSON in **Settings → Local campaign** on the standalone menu
and select **Imported stages** before starting Solo or local co-op. Your
browser stores the pack locally. Online co-op always uses built-in stages.

Competitive rooms start with one random center pickup and keep the next
drops there. A star increases fire rate and gives a three-second shield
that stays active while firing. Another star refreshes it, and a star at
maximum level gives temporary rapid fire. Armor absorbs one hit, and
Rapid boosts firing speed temporarily. Existing solo saves with the
earlier defense rules resume with those rules, including their star
shield and other original pickup effects. Earlier single-stage saves
finish on their saved stage.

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

## Standalone and hosted play

Build with `npm run build` and serve `dist/` over HTTP for a standalone
preview. After the page loads, Solo, Continue solo, and shared-keyboard
co-op work offline. Online play requires the local room server or a
compatible RandSeed full-stack release and Player Shell.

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
npm run server:build
npx playwright install chromium
python3 -B -m unittest discover -s tests -p '*_test.py'
node scripts/campaignWin.mjs
node scripts/campaignUi.mjs
node scripts/openDomain.mjs
node scripts/openHost.mjs
node scripts/openPlay.mjs
node scripts/viewport.mjs
node scripts/room.mjs
node scripts/allocation.mjs
node scripts/acceptance.mjs
node scripts/multiplayer.mjs
node scripts/survival.mjs
node scripts/platform.mjs
node scripts/progress.mjs
node scripts/app.mjs
node scripts/static.mjs
```

Browser tests bind a loopback port and write screenshots to `.local/`.
The browser carrier checks in the app, survival, and static scripts reuse
the route compiled by `npm test`. The static check also uses `npm run build`.
The platform and app tests require `RANDSEED_GAMECREATOR_SOURCE` to exercise
the pinned runtime in a local Player Shell harness.
The campaign replay verifies all 35 stages from a single new Solo run
with ordinary inputs. Open Room tests cover the domain, the local SDK host,
and five independent Chromium profiles. Their screenshots are in
`.local/campaign/`.

See the [multiplayer roadmap](docs/roadmap.md) for project status.
