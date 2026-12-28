# Author stages and load a local campaign

**Map editor** in the Tank Battle Online lobby starts a draft from the
current map preview. Tap or drag to paint, or move with the arrow keys
and paint with Space. The depot, its walls, and the spawn tiles are fixed.
Use **Undo** or **Reset map** while editing. **Save draft** keeps one draft
in the current browser. Use **Load draft** to reopen it or **Delete saved
draft** to remove it after confirmation.

Use **Export .txt** to keep a copy of a stage and **Import .txt** to bring
an authored stage back into the editor. **Test map** checks for playable
routes and starts a fresh single-stage run. **Stop test** returns to the
draft. Testing leaves your Solo save and campaign selection intact.

## Stage file format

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
| `~` | Water. Stops tanks and lets shells pass. |
| `*` | Foliage. Tanks and shells can cross. The canopy hides tanks underneath. |
| `B` | The depot |
| `I` | Ice. Tanks slide briefly after releasing a direction. |
| `u`, `r`, `d`, `l` | Brick occupying the upper, right, lower, or left half. |
| `U`, `R`, `D`, `L` | Steel occupying the upper, right, lower, or left half. |
| `+` | Layered brick. A hit leaves the far half standing. |
| `=` | Layered steel. A level-four shot leaves the far half standing. |

Tanks and shells can cross an unoccupied half when they fit. Only
level-four defense shells can break steel.

Number columns from 1 at the left and rows from 1 at the top. Place a
single depot at column 7 of row 13. Place brick in columns 6 through 8
on row 12 and columns 6 and 8 on row 13.

Enemy spawns are columns 2, 7, and 12 on row 1. Player spawns are
columns 3, 5, 9, and 11 on row 13. Leave each spawn on open ground,
foliage, or ice. Each spawn and every other passable tile must have a
route to the depot wall through orthogonally adjacent tiles. The route
check allows open ground, foliage, ice, and destructible brick. A half
brick must allow travel or a shot along the relevant center lane. The
check treats water and steel as barriers.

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

### Convert a different terrain alphabet

Use the same text and ZIP structure for 35 stages you authored in another
terrain alphabet. Create a UTF-8 JSON object that maps each source
character to one terrain character from the table above. This
example maps `g` to open ground and `d` to the depot.

```json
{"g":".","r":"#","i":"X","w":"~","f":"*","d":"B"}
```

```sh
python3 -B scripts/convert-stages.py /path/to/authored-stages.zip \
  --legend /path/to/legend.json
```

Import `.local/converted-stages.json` as the local campaign. The converter
checks all 35 layouts before writing the Git-ignored file. An unmapped
character, duplicate translated layout, or invalid depot, spawn, or
route leaves the previous file intact. Diagnostics identify the affected
stage. Coordinates, where shown, start at 1. The converter preserves the
header as text and uses it for no gameplay rules.

If multiple source characters map to the same terrain, their distinction
is lost. Keep the original files for editing. The legend describes
terrain only. Source-specific spawn instructions, enemy sequences, and
other rules have no mapping. This format requires you to supply the
meaning of each source terrain character explicitly.

## Register the local campaign

The in-game stage registry accepts the parsed JSON through
`registerStagePack(value)`. The registry returns a `local-` ID derived
from the ordered manifest content. The same content yields the same ID.
Use that ID to select the campaign or resolve a save that refers to it.
The registry holds one local campaign at a time. If validation fails,
the previous campaign stays registered.

Keep authored manifests on the device used for standalone play. The
registry works in memory and the standalone UI persists the imported
manifest in browser storage. Import a JSON manifest up to 64 KiB in
**Settings → Local campaign** and choose **Imported stages**. Then choose
a starting stage for **Solo** or **Local co-op**. A saved Solo run that
uses an authored pack needs the same pack content to resume. New built-in
campaigns use `battle-v2`. Earlier built-in checkpoints can still use
`ironwood-v1`. Online co-op uses `battle-v2`.

```sh
python3 -B -m unittest discover -s tests -p '*_test.py'
```
