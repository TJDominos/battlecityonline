# Multiplayer roadmap

- [x] Single-player and shared-keyboard co-op on the original test arena.
- [x] Two-player room prototype with authoritative simulation, reconnect and rematch checks.
- [x] Four-player defense against 24 enemy tanks at a shared depot.
- [x] 1v1 and 2v2 base battles with friendly fire disabled and unlimited respawns.
- [x] Local room isolation, player controls, reconnect, results and rematches in separate browser profiles.

## Battle tuning and player integration

- [x] Protected bases, mirrored flank attacks and equal routes to one random center pickup.
- [x] Three tank levels, single-hit armor and six-second rapid fire in the shared simulation.
- [x] Phone and tablet layouts, two-thumb input and keyboard tap handling.
- [x] Solo checkpoints, restore after reload, sound controls and fullscreen handling.
- [x] Runtime SDK communication with a local test host and [control metadata](controls.json) for the game profile.

## Lives and protection

- [x] Personal and team lives in defense modes, with unlimited respawns labeled in base battles.
- [x] Defeat messages explain whether players ran out of lives, lost the depot or both.
- [x] Stars shield the tank for three seconds even while firing. Solo saves preserve the countdown.

The local test server supports one concurrent match per room mode.
Automated playthroughs cover a four-player win and victories for both
teams on the symmetric battle map. Hosted account and room validation
still requires a RandSeed Preview deployment.
