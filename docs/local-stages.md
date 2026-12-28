# Validate authored stage files locally

Create a UTF-8 text file for each stage you author. Put 20 printable
characters on the first line and 13 printable characters on each of the
next 13 lines. Spaces count as characters and are preserved. The reader
accepts LF or CRLF line endings, an optional UTF-8 byte order mark, and
an optional newline at the end of the file.

Use a `.txt` filename with a stem of up to 64 ASCII letters, digits,
spaces, underscores, or hyphens, starting with a letter or digit. For a
collection, put 1 to 64 stage text files at the root of a ZIP using store
or deflate compression. The archive reader ignores files outside the root
and filenames outside the stage naming rule. It sorts stages by filename
and requires names to be unique regardless of case. Each file can occupy
up to 1 KiB.

Run either form from the game repository with Python 3.9 or newer.

```sh
python3 -B scripts/read-stages.py /path/to/Practice.txt
python3 -B scripts/read-stages.py /path/to/authored-stages.zip
```

The reader writes a compact version 1 document to the Git-ignored
`.local/stages.json`. Each entry in `stages` contains `id` from the filename
stem, the `header` string, and the `tiles` array of row strings. Invalid
input leaves existing output intact. The output preserves the characters
for local authoring. The game continues to use its built-in arena.

```sh
python3 -B -m unittest discover -s tests -p stage_reader_test.py
```
