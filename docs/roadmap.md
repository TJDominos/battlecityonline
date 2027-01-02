# Multiplayer roadmap

- [x] Single-player and shared-keyboard co-op on the original test arena.
- [x] Two-player room prototype with authoritative simulation, reconnect and rematch checks.
- [x] Four-player defense with 40 enemies in stage 1 and 120 in stage 35.
- [x] 1v1 and 2v2 base battles with friendly fire disabled and unlimited respawns.
- [x] Local room isolation, player controls, reconnect, results and rematches in separate browser profiles.

## Battle tuning and player integration

- [x] Protected bases, mirrored flank attacks and equal routes to one random center pickup.
- [x] Three tank levels, single-hit armor and six-second rapid fire in PvP.
- [x] Phone and tablet layouts, two-thumb input and keyboard tap handling.
- [x] Solo checkpoints, restore after reload, sound controls and fullscreen handling.
- [x] Runtime SDK communication with a local test host and [control metadata](controls.json) for the game profile.

## Lives and protection

- [x] Personal and team lives in defense modes, with unlimited respawns labeled in base battles.
- [x] Defeat messages explain whether players ran out of lives, lost the depot or both.
- [x] Stars grant three seconds of protection in PvP and legacy Solo checkpoints.

## Classic defense

- [x] Fight 20 enemies solo or in pairs. Enemy tanks 4, 11 and 18 carry drops.
- [x] Increase the four-player wave size and active enemy cap while reducing the delay between reinforcements.
- [x] In four-player co-op, flash enemy 4 and every fifth tank after it. Keep up to three pickups at once and queue additional drops for the same stage.
- [x] Keep each pilot's contribution and the team total in co-op. Each enemy destroyed is worth 100 points.
- [x] Upgrade through four levels with stars. Use a helmet, shovel, grenade, clock or extra life.
- [x] Preserve classic timers and levels in new Solo saves and keep previous saves playable.

## Campaign

- [x] Play 35 distinct built-in defense stages in Solo, local co-op and both online co-op modes.
- [x] Carry forward the score, remaining lives and firepower. Clear timed effects at each new stage.
- [x] Resume Solo campaigns and retain compatibility with earlier single-stage saves.
- [x] Validate and import [authored stage files](local-stages.md) for Solo and local co-op.

## Open Room

- [x] Browse authorized hosted activity and public Match summaries before Room entry. Start Room setup only on an explicit online action on on-demand releases.
- [x] Let the game server manage waiting rooms and simultaneous matches within one [Open Room](open-room.md).
- [x] Support queue cancellation, reconnect, results, rematches and return to the lobby.
- [x] Save completed online game records on the local host. See [Replay storage](replays.md).
- [x] View public match records and seek through anonymized replays without joining a room.
- [x] Stage and deliver [private game-owned settlements](online-storage.md) in the hosted Open Room bundle.
- [ ] Rank PvP wins. Co-op, ties and losses do not award competitive points.
- [ ] Connect the public record archive to persistent shared hosting.
- [ ] Verify private settlement storage, recovery and scope on an authorized target host.
- [ ] Validate hosted accounts and rooms on RandSeed Preview.

See the [Hosted game delivery plan](hosted-plan.md).

The local demo uses one shared room. RandSeed handles edge routing for hosted games.

## Launch lobby and map selection

- [x] Start local and online modes from one screen, with direct access to rules and settings.
- [x] Preview the 35 maps and choose a starting stage for Solo and local co-op.
- [x] Create a co-op room with a chosen or random map and preview waiting rooms before joining one.
- [x] Show a labeled fictional roster in standalone and local builds. Show availability or live reads in the hosted lobby.
- [x] Support [Player Shell solo saves and active table summaries](hybrid.md) on compatible releases.
- [x] Preserve old checkpoints while adding ice, directional walls and damage to the new campaign.
- [x] Draw a stage locally, test it without overwriting Solo progress, then save or export it.
