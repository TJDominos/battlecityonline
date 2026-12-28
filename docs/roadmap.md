# Multiplayer roadmap

- [x] Single-player and shared-keyboard co-op on the original test arena.
- [x] Two-player room prototype with authoritative simulation, reconnect and rematch checks.
- [x] Four-player defense against 24 enemy tanks at a shared depot.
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

- [x] Fight 20 enemies solo or in pairs and 24 in four-player rooms. Enemy tanks 4, 11 and 18 carry drops.
- [x] Upgrade through four levels with stars. Use a helmet, shovel, grenade, clock or extra life.
- [x] Preserve classic timers and levels in new Solo saves and keep previous saves playable.

## Campaign

- [x] Play 35 distinct built-in defense stages in Solo, local co-op and both online co-op modes.
- [x] Carry forward the score, remaining lives and firepower. Clear timed effects at each new stage.
- [x] Resume Solo campaigns and retain compatibility with earlier single-stage saves.
- [x] Validate and import [authored stage files](local-stages.md) for Solo and local co-op.

## Open Room

- [x] Connect only when the player enters the lobby. Show players in the current Open Room.
- [x] Let the game server manage waiting rooms and simultaneous matches within one [Open Room](open-room.md).
- [x] Support queue cancellation, reconnect, results, rematches and return to the lobby.
- [ ] Record match history and rank PvP wins. Co-op results do not award ranking points.
- [ ] Validate hosted accounts and rooms on RandSeed Preview.

The local demo uses one shared room. RandSeed handles edge routing for hosted games.
