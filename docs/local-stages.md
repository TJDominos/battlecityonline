# Author stages and load a local campaign

Create a UTF-8 text file for each stage. The first line holds 20 printable
characters. The next 13 lines each hold 13 terrain characters. The reader
accepts LF or CRLF line endings, an optional UTF-8 byte order mark, and
an optional newline at the end of the file. Spaces count in the header.
The game keeps the header as text and uses the filename stem as the stage
name.

Use a `.txt` filename with a stem of up to 64 ASCII letters, digits,
spaces, underscores, or hyphens, starting with a letter or digit. For a
collection, put 1 to 64 stage text files at the root of a ZIP using store
or deflate compression. The reader ignores files outside the root and
filenames outside the stage naming rule. It sorts stages by filename and
requires names to be unique regardless of case. Each file can occupy up
to 1 KiB.

## Build a playable campaign

A local campaign needs exactly 35 distinct layouts. Prefix filenames
with `01-` through `35-` to control their order in the ZIP.

| Character | Terrain |
| --- | --- |
| `.` | Open ground |
| `#` | Destructible brick |
| `X` | Steel |
| `~` | Water |
| `*` | Foliage that tanks can cross |
| `B` | The depot |

Number columns from 1 at the left and rows from 1 at the top. Place a
single depot at column 7 of row 13. Place brick in columns 6 through 8
on row 12 and columns 6 and 8 on row 13.

Enemy spawns are columns 2, 7, and 12 on row 1. Player spawns are
columns 3, 5, 9, and 11 on row 13. Leave each spawn on open ground or
foliage. Each spawn and every other passable tile must have a route to
the depot wall through orthogonally adjacent open ground, foliage, or
destructible brick. Water and steel cut off routes.

## Convert to a stage manifest

Run the reader from the game repository with Python 3.9 or newer.

```sh
python3 -B scripts/read-stages.py /path/to/Practice.txt
python3 -B scripts/read-stages.py /path/to/authored-stages.zip
```

A single file is enough to check text formatting. Use a ZIP containing
all 35 stages to produce a playable campaign.

The reader writes a compact version 1 document to the Git-ignored
`.local/stages.json`. Each entry in `stages` contains `id` from the filename
stem, the `header` string, and the `tiles` array of row strings. Invalid
input leaves the previous output intact. The reader preserves the
characters as written. The game checks terrain and campaign rules when
registering the manifest.

## Register the local campaign

The in-game stage registry accepts the parsed JSON through
`registerStagePack(value)`. The registry returns a `local-` ID derived
from the ordered manifest content. The same content yields the same ID.
Use that ID to select the campaign or resolve a save that refers to it.
The registry holds one local campaign at a time. If validation fails,
the previous campaign stays registered.

Keep authored manifests on the device used for standalone play. The
registry works entirely in memory. The built-in campaign is also
available under `ironwood-v1`.

```sh
python3 -B -m unittest discover -s tests -p stage_reader_test.py
```
