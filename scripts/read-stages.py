"""Validate authored stage text files and normalize them locally."""

import argparse
import json
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
from zipfile import BadZipFile, ZIP_DEFLATED, ZIP_STORED, ZipFile
from zlib import error as DeflateError


MANIFEST = "stages.json"
VERSION = 1
MAX_MAP_BYTES = 1024
MAX_STAGES = 64
HEADER_LENGTH = 20
SIZE = 13
MAP_NAME = re.compile(r"([a-z0-9][a-z0-9 _-]{0,63})\.txt", re.ASCII | re.IGNORECASE)


def read_stage(stream, identifier):
    raw = stream.read(MAX_MAP_BYTES + 1)
    if len(raw) > MAX_MAP_BYTES:
        raise ValueError(f"stage {identifier} exceeds the size limit")
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeError as error:
        raise ValueError(f"stage {identifier} must use UTF-8") from error
    header, *tiles = text.replace("\r\n", "\n").removesuffix("\n").split("\n")
    if len(header) != HEADER_LENGTH or not header.isprintable():
        raise ValueError(f"stage {identifier} needs {HEADER_LENGTH} printable header characters")
    if len(tiles) != SIZE or not all(len(row) == SIZE and row.isprintable() for row in tiles):
        raise ValueError(f"stage {identifier} needs {SIZE} rows of {SIZE} printable characters")
    return {"id": identifier, "header": header, "tiles": tiles}


def archive_entries(archive):
    entries = []
    for entry in archive.infolist():
        name = MAP_NAME.fullmatch(entry.orig_filename)
        if name is not None:
            entries.append((name[1], entry))
    if not 1 <= len(entries) <= MAX_STAGES:
        raise ValueError(f"ZIP needs 1 to {MAX_STAGES} stage text files at its root")
    if len({identifier.casefold() for identifier, _ in entries}) != len(entries):
        raise ValueError("stage filenames must be unique, ignoring case")
    return sorted(entries, key=lambda item: item[0].casefold())


def read_zip_stages(source):
    stages = []
    with ZipFile(source) as archive:
        for identifier, entry in archive_entries(archive):
            if entry.file_size > MAX_MAP_BYTES:
                raise ValueError(f"stage {identifier} exceeds the size limit")
            if entry.flag_bits & 1 or entry.compress_type not in {ZIP_STORED, ZIP_DEFLATED}:
                raise ValueError(f"stage {identifier} needs stored or deflated ZIP data without encryption")
            with archive.open(entry) as stream:
                stages.append(read_stage(stream, identifier))
    return stages


def read_source(source):
    if source.suffix.lower() == ".zip":
        return read_zip_stages(source)
    name = MAP_NAME.fullmatch(source.name)
    if name is None:
        raise ValueError("input must be a named stage text file or a ZIP of stage text files")
    with source.open("rb") as stream:
        return [read_stage(stream, name[1])]


def write_manifest(manifest, output):
    output.parent.mkdir(mode=0o700, exist_ok=True)
    file = NamedTemporaryFile(mode="w", encoding="utf-8", dir=output.parent, delete=False)
    temporary = Path(file.name)
    try:
        with file:
            json.dump(manifest, file, ensure_ascii=False, separators=(",", ":"))
            file.write("\n")
        temporary.replace(output)
    finally:
        temporary.unlink(missing_ok=True)


def local_output(worktree, name, *inputs):
    destination = worktree / ".local"
    if destination.is_symlink():
        raise ValueError("the workspace .local directory must not be a symbolic link")
    output = destination / name
    if output.is_symlink() or any(source.resolve() == output.resolve() for source in inputs):
        raise ValueError("the input and local output must be separate files")
    return output


def run(source, worktree):
    output = local_output(worktree, MANIFEST, source)
    stages = read_source(source)
    write_manifest({"version": VERSION, "stages": stages}, output)
    return len(stages)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="authored text stage or ZIP of authored stages")
    args = parser.parse_args()
    try:
        count = run(args.source, Path(__file__).resolve().parents[1])
    except (BadZipFile, DeflateError, EOFError, OSError, ValueError) as error:
        parser.exit(1, f"{parser.prog}: {error}\n")
    print(f"Validated {count} stage(s) in .local/{MANIFEST}.")


if __name__ == "__main__":
    main()
