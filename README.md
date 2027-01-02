# Tank Battle Online

Tank Battle Online is a browser tank game with a 35-stage defense campaign,
shared-keyboard co-op, a local map editor, and Open Room multiplayer backed
by the RandSeed SDKs.

## Run locally

Use Node.js 22.12 or newer. The lockfile pins the Browser SDK
`@randseed/game-sdk@0.21.1`, the CLI `@randseed/cli@0.3.0` and the
Server SDK Git revision `e2a266cd4ff22607b7d69202f04a4939e1cf6bf4`.
Installing requires npm registry and Git access.

```sh
npm ci
npm run room
```

Open [localhost:4179](http://localhost:4179). The home lobby includes local
and online play, a campaign map preview, **Records**, **Rules**, and **Settings**.
Use the arrows beside the preview or **Browse maps** to choose a stage.
Choose **Solo** or **Local co-op** to start there. **Continue solo**
resumes your checkpoint at its saved stage and pack.

Choose **Browse Open Room** or an online mode to connect. The disconnected
local harness shows a **Demo · Fictional roster**. After entry, **Room players**
shows the current Open Room roster.
Use one browser profile per online player in the local harness. Tabs in the
same profile share a seat. See [Open Room play and hosting](docs/open-room.md)
for creating and joining co-op rooms, matchmaking, reconnecting, and hosting.

| Room mode | Seats | Goal |
| --- | ---: | --- |
| Create 2P co-op | 2 | Defend the depot and clear the enemy armor. |
| Create 4P co-op | 4 | Defend the depot as a team through Stage 35. |
| 1v1 | 2 | Destroy the other team's base. |
| 2v2 | 4 | Destroy the other team's base with a teammate. |

| Controls | Move | Fire |
| --- | --- | --- |
| Solo or room | WASD or arrow keys | Space or Enter |
| Local co-op, Amber | WASD | Space |
| Local co-op, Cyan | Arrow keys | Enter |

Touchscreens support moving and firing together. In landscape, use the
left thumb for directions and the right thumb for Fire. Same-screen
co-op shows Amber above Cyan. Open **Rules** for the terrain legend,
objectives, and defense and competitive pickups.

## Defense campaign

Solo, local co-op, and two-player online co-op have 20 enemy tanks per
stage. Four-player online co-op rises from 40 enemies on Stage 1 to 120 on
Stage 35, with 5 to 8 enemies on the field and reinforcement attempts
every 2 to 1 seconds. The Open Room server runs at 20 simulation ticks
per second. Each player starts the campaign with three lives, including
the current tank. Clear the stage with the
depot intact to start the next one after a three-second break. Score,
remaining lives, and tank levels carry forward. Clearing Stage 35 wins
the run. A later starting stage counts the stages you actually clear.
A new Stage 1 run can earn a full campaign clear. Earlier single-stage
saves retain their original finish condition.

Same-screen co-op shows both players' lives. Online co-op shows your lives
and the team's remaining total. The campaign ends if enemy fire destroys
the depot or all players run out of lives. The result names the cause and
keeps the final score, enemy count, and base status visible.

The co-op team earns 100 points per enemy destroyed. A shell credits
its shooter and a Grenade credits the pilot who collected it. Unassigned
points still count toward the team total. Co-op scores are match statistics.

### Competitive matches

In 1v1 and 2v2, friendly fire has no effect on tanks or bases, and
destroying both bases on the same simulation tick results in a draw.
Tanks have unlimited respawns. A destroyed tank returns to a safe tile
near its own base after two seconds. If every spawn tile is blocked, it
waits for one to clear. Its spawn protection lasts up to one second and
ends when it fires.

## Upgrades and saves

In new Solo, local co-op, and 2P co-op games, the 4th, 11th, and 18th
deployed enemy tanks are flashing carriers. In online 4P co-op, the
4th and every fifth enemy after it carry pickups. Up to three pickups
can appear at once, each with a separate 10-second timer. Extra drops
wait for space and the queue resets between stages. **Rules** shows all
six defense pickups.

| Pickup | Defense effect |
| --- | --- |
| Star | Level 2 gives faster shells, level 3 permits two shots in flight, and level 4 breaks steel. Losing a tank resets its level to 1. |
| Helmet | Makes the collecting tank temporarily invincible, including while firing. |
| Clock | Temporarily pauses enemy movement, fire, and reinforcements. |
| Shovel | Temporarily reinforces the depot walls with steel. |
| Grenade | Destroys active enemies without triggering more carrier drops. The remaining reserves still deploy. |
| Extra life | Gives the collecting player one more life. |

Shells already in flight keep moving during Clock and after a Grenade.

The [Famicom manual](https://www.nintendo.co.jp/data/software/manual/man_FCTJ_00.pdf)
describes the carriers and item effects. The current 10.6-second Helmet
and Clock and 21.3-second Shovel durations are gameplay estimates based
on [community guides](https://yesthisgame.com/blog/battle-city-power-ups/)
and [the Virtual Console wiki](https://w.atwiki.jp/nintendo_vc/pages/210.html).
The game uses its own arenas and artwork. New built-in runs use the enhanced
campaign, which adds ice, directional half walls, and layered brick and
steel to later stages. Checkpoints from the previous built-in pack still
resume with that pack. Online co-op uses the current built-in stages.

Competitive rooms start with one random center pickup and keep the next
drops there. A star increases fire rate and gives a three-second shield
that stays active while firing. Another star refreshes it, and a star at
maximum level gives temporary rapid fire. Armor absorbs one hit, and
Rapid boosts firing speed temporarily. Existing solo saves with the
earlier defense rules resume with those rules, including their star
shield and other original pickup effects.

In **Settings**, adjust sound effects or enter fullscreen in a supported
standalone browser. In the Player Shell, its sound mute takes precedence
over the game volume and its toolbar handles fullscreen.

Solo saves periodically and when returning to the lobby or leaving the
page. Use **Settings → Save solo** to save on demand and **Continue solo**
to resume. Starting another Solo run replaces the single slot on its next
save. The standalone and local room harness use browser storage for solo
play. A compatible hosted release uses Player Shell storage with the
release's solo progress permission. Without current access, solo play can
continue in memory and Settings shows the save status. See the
[solo save lifecycle](docs/hybrid.md#solo-saves-and-room-startup).
Local co-op and room games do not use the solo slot.

## Map editor and local campaigns

Choose **Map editor** to paint a 13×13 draft based on the previewed stage.
You can undo changes, reset to the template, save or load one draft on the
device, delete the saved draft with confirmation, and import or export an
authored `.txt` stage. **Test map** validates the stage and starts a fresh
single-stage Solo test. **Stop test** returns to the draft. Editor tests
leave the Solo checkpoint and campaign selection intact.

To play a 35-stage authored pack, prepare a [local stage manifest](docs/local-stages.md).
In standalone play, import its JSON in **Settings → Local campaign** and
select **Imported stages** before starting Solo or local co-op. The browser
stores the pack locally. The editor does not upload or share maps, and
authored files do not define custom enemy sequences.

## Standalone and hosted play

Build with `npm run build` and serve `dist/` over HTTP for a standalone
preview. After the page loads, Solo, Continue solo, and shared-keyboard
co-op work offline. The map browser, Rules, and editor are also available
without an Open Room connection. Online buttons are disabled on a static
preview. Online play requires the local room server or a compatible
RandSeed full-stack release and Player Shell. Starting a local game leaves
the Open Room, and returning to the lobby leaves you disconnected until
you opt in again.

On a compatible hosted release, the home lobby can show an authorized
activity total, a sample of online pilots and a separate public Match
directory before you connect. See [hybrid hosting and preflight](docs/hybrid.md)
for release setup, storage and directory eligibility.

On compatible hosted Open Rooms, the server stages normal table completions
in Room SQL and delivers private settlement documents to RandSeed game data.
See the [online settlement storage guide](docs/online-storage.md) for scoring,
recovery, capacity and host requirements.

## Records and replays

Open **Records** from the home lobby of the local Open Room harness to
watch normally completed 1v1, 2v2, 2P co-op, and 4P co-op matches. You can
watch without joining the room. See [Records and replays](docs/replays.md)
for playback controls, public data, archive storage, and capacity examples.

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
node scripts/home.mjs
node scripts/construction.mjs
node scripts/terrainProgress.mjs
node scripts/terrainVisuals.mjs
node scripts/roomChooser.mjs
node scripts/openDomain.mjs
node scripts/openStage.mjs
node scripts/openHost.mjs
node scripts/openPlay.mjs
node scripts/replayCodec.mjs
node scripts/replayStore.mjs
node scripts/replayView.mjs
node scripts/replayBrowser.mjs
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
node scripts/hybrid.mjs
node scripts/directory.mjs
node scripts/activeTables.mjs
node scripts/settlementDomain.mjs
node scripts/settlementStore.mjs
node scripts/settlementQueue.mjs
npm run build:backend-bundle
node scripts/settlementIntegration.mjs
```

Browser tests bind a loopback port and write screenshots to `.local/`.
The browser carrier checks in the app, survival, and static scripts reuse
the route compiled by `npm test`. The static check also uses `npm run build`.
The platform, app, hybrid and directory browser tests use
`RANDSEED_GAMECREATOR_SOURCE`, the path to a Gamecreator checkout with the
pinned runtime revision available to the local Player Shell harness.
The campaign replay verifies all 35 stages from a single new Solo run
with ordinary inputs. Open Room tests cover the domain, the local SDK host,
and five independent Chromium profiles. Their screenshots are in
`.local/campaign/`.
The live replay check runs four matches in a disposable Open Room and
writes screenshots and measured file sizes to `.local/replay-browser/`.
The settlement checks use synthetic SDK requests and local SQLite. See the
[storage gate](docs/online-storage.md#verification) for the committed build
preflight and the separate target-host checks.

See the [multiplayer roadmap](docs/roadmap.md) for project status.
