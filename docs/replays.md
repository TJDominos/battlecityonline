# Records and replays

From the Tank Battle Online lobby, choose **Records**, then **Watch** on
a completed match. The list shows the mode, result, finish time, and
duration. Co-op records include the stages played and the team score.
The newest results appear first, ten per page.

The local Open Room harness records normally completed matches in 1v1,
2v2, 2P co-op, and 4P co-op. Co-op campaign wins and defense losses are
eligible. Competitive wins and draws are retained for viewing, with
only a winning team eligible for a competitive win. The game has no
competitive points or leaderboard, and co-op points are individual and
team match statistics. Waiting rooms, active matches, reconnect timeouts,
manual departures, Solo, and shared-keyboard games are outside the archive.

## Watch a battle

- Use **Pause** and **Play** to stop or resume. Adjust **Speed**
  to 0.5×, 1×, 2×, or 4×.
- Drag or tap **Replay position** to seek. With keyboard focus on the slider,
  use the arrow keys for a one-tick step, **Home** for the beginning, or
  **End** for the result. Each timeline tick is 0.05 seconds.
- A reconnect shows as a pause on the timeline. Match time spent paused
  is included in the displayed duration.
- After the result, choose **Replay from start**. Press **Escape** or
  use the back or close button to return to the list, then to the lobby.

Records shares the home lobby. It is unavailable while a player is
connecting, queued, or in a game that needs their attention. An
independent spectator can open the catalog directly without an account
or room session. A static build displays an availability message and
can still open the Records dialog offline.

Use **Retry** after a temporary read failure. A deleted record or a
file that fails validation cannot be played. If a replay reports a
different game version, use a compatible game build. The archive
checks replay format, simulation rules, and map versions independently.

## Data, storage, and hosting

The host archives matches as seat inputs and battlefield checkpoints.
Each chunk covers up to 20 seconds, including pauses. The player fetches
the chunks it needs and verifies the reconstructed state. The record
contains anonymous seat labels, outcome, score, elapsed and paused
ticks, and the battlefield needed for playback. Account data, display
names, credentials, and raw room identifiers are excluded. Anyone who
can reach a replay-enabled host can read that host's public catalog.

By default, `npm run room` saves completed matches in `private/records/`
beside the game source. Each record has an opaque directory name, a
summary, and gzip-compressed chunks. The host keeps incomplete writes
private and publishes the record only after it has saved the final
summary and all chunks. Completed records survive a host restart
when the archive directory is preserved. Preserve that directory when
moving the game to a different machine. The host serves the catalog
and chunks through read-only endpoints, and the underlying archive
directory stays outside Vite's public file serving. Completed records
are retained indefinitely. The local harness has no automatic cleanup.

This archive belongs to the local Open Room harness. A hosted shared
library would need a replay-enabled host with a persistent storage
backend, equivalent public read routes, and a defined retention and
version policy. The default static build and RandSeed full-stack entry
point do not provide that library. The local catalog scans the archive
directory for each page. For a larger shared library, an indexed
database can page the summaries while object storage serves the chunks.

## Capacity measurements

Run `npm test`, `npm run server:build`, `npm run build`, and then
`node scripts/replayBrowser.mjs` to measure real matches with a dedicated
loopback host and a temporary archive. File sizes are written to
`.local/replay-browser/capacity.json`. The report includes the summary,
raw normalized JSON, compressed chunk sizes, and allocated file blocks.
Storage varies with battle duration, input activity, and the file
system's allocation unit.

One isolated browser run produced the following files. Normalized bytes
count the summary and uncompressed chunks. Stored bytes include the
uncompressed summary and gzip chunks. Allocated bytes count regular-file
blocks on the test file system.

| Match | Result | Active + paused ticks | Time | Chunks | Normalized bytes | Stored bytes | Allocated bytes |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1v1 | Amber win | 556 + 16 | 28.60 s | 2 | 10,591 | 3,098 | 12,288 |
| 2v2 | Cyan win | 754 + 0 | 37.70 s | 2 | 22,484 | 5,377 | 12,288 |
| 2P co-op, Stage 1 | Defense loss | 781 + 0 | 39.05 s | 2 | 12,725 | 3,658 | 12,288 |
| 4P co-op, Stage 35 | Defense loss | 754 + 0 | 37.70 s | 2 | 25,823 | 6,199 | 12,288 |

A separate four-player Stage 35 victory in the authoritative v2
simulation took 2,824 active ticks plus 11 pause ticks. Its eight chunks
and summary used 41,257 bytes of normalized JSON and 13,075 bytes after
compressing the chunks. A longer v2 2P co-op codec fixture used 7,821
active ticks, 20 chunks, and 30,274 normalized bytes. Compressing both
its summary and chunks yielded 13,142 bytes. The stored examples above
retain uncompressed summaries.

The earlier internal v1 sizing fixture for a long
Solo practice campaign used 53,655 ticks (44 minutes 42.75 seconds) and
135 chunks, totaling 89,092 gzip bytes. The Solo fixture was a format
measurement and is outside the public archive.
