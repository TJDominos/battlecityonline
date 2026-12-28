"""Convert an authored 35-stage ZIP using an explicit terrain legend."""

import argparse
import json
from pathlib import Path
from runpy import run_path
from zipfile import BadZipFile
from zlib import error as DeflateError


READER = run_path(str(Path(__file__).with_name("read-stages.py")))
MANIFEST = "converted-stages.json"
MAX_LEGEND_BYTES = 4096
STAGE_COUNT = 35
SIZE = READER["SIZE"]
DEPOT = (SIZE // 2, SIZE - 1)
DEPOT_WALLS = ((5, 11), (6, 11), (7, 11), (5, 12), (7, 12))
SPAWNS = ((1, 0), (6, 0), (11, 0), (2, 12), (4, 12), (8, 12), (10, 12))
NEIGHBORS = ((1, 0), (0, 1), (-1, 0), (0, -1))
OPEN_GROUND = frozenset(".*I")
ROUTE_TERRAIN = OPEN_GROUND | frozenset("#+urdl")
TERRAIN = ROUTE_TERRAIN | frozenset("X=URDL~B")


def unique_symbols(entries):
    legend = dict(entries)
    if len(legend) != len(entries):
        raise ValueError("legend symbols must be unique")
    return legend


def validate_legend(legend):
    if not isinstance(legend, dict) or not legend:
        raise ValueError("legend must be a nonempty JSON object")
    for symbol, tile in legend.items():
        if len(symbol) != 1 or not symbol.isprintable():
            raise ValueError("legend keys must each be one printable character")
        if not isinstance(tile, str) or tile not in TERRAIN:
            raise ValueError(f"legend values must be one of {' '.join(sorted(TERRAIN))}")
    return legend


def read_legend(source):
    with source.open("rb") as stream:
        raw = stream.read(MAX_LEGEND_BYTES + 1)
    if len(raw) > MAX_LEGEND_BYTES:
        raise ValueError("legend exceeds the size limit")
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeError as error:
        raise ValueError("legend must use UTF-8") from error
    return validate_legend(json.loads(text, object_pairs_hook=unique_symbols))


def centered_entry(tile, delta_column):
    # A tile-center shot misses upper brick horizontally and left brick vertically.
    return not (tile == "u" and delta_column or tile == "l" and not delta_column)


def depot_routes(tiles):
    entrance = (DEPOT[0], DEPOT[1] - 1)
    reachable = {entrance}
    pending = [entrance]
    while pending:
        column, row = pending.pop()
        for delta_column, delta_row in NEIGHBORS:
            if not centered_entry(tiles[row][column], delta_column):
                continue
            x, y = column + delta_column, row + delta_row
            if (0 <= x < SIZE and 0 <= y < SIZE and tiles[y][x] in ROUTE_TERRAIN
                    and (x, y) not in reachable):
                reachable.add((x, y))
                pending.append((x, y))
    return reachable


def validate_depot(tiles, identifier):
    column, row = DEPOT
    if tiles[row][column] != "B" or sum(line.count("B") for line in tiles) != 1:
        raise ValueError(f"stage {identifier} needs one depot at the bottom center")
    if any(tiles[y][x] != "#" for x, y in DEPOT_WALLS):
        raise ValueError(f"stage {identifier} needs all five brick walls around the depot")


def validate_routes(tiles, identifier):
    reachable = depot_routes(tiles)
    for column, row in SPAWNS:
        if tiles[row][column] not in OPEN_GROUND:
            raise ValueError(f"stage {identifier} has a blocked spawn at row {row + 1}, column {column + 1}")
        if (column, row) not in reachable:
            raise ValueError(f"stage {identifier} needs a route from spawn at row {row + 1}, column {column + 1}")
    for row, line in enumerate(tiles):
        for column, tile in enumerate(line):
            if tile in OPEN_GROUND and (column, row) not in reachable:
                raise ValueError(f"stage {identifier} has ground isolated from the depot")


def translate_tiles(tiles, legend, identifier):
    translated = []
    for row, line in enumerate(tiles, start=1):
        mapped = []
        for column, symbol in enumerate(line, start=1):
            if symbol not in legend:
                raise ValueError(f"stage {identifier} has no legend entry for row {row}, column {column}")
            mapped.append(legend[symbol])
        translated.append("".join(mapped))
    return translated


def convert_stages(stages, legend):
    if len(stages) != STAGE_COUNT:
        raise ValueError(f"a local campaign needs exactly {STAGE_COUNT} stages")
    converted = []
    layouts = set()
    for stage in stages:
        identifier = stage["id"]
        tiles = translate_tiles(stage["tiles"], legend, identifier)
        validate_depot(tiles, identifier)
        validate_routes(tiles, identifier)
        layout = tuple(tiles)
        if layout in layouts:
            raise ValueError(f"stage {identifier} duplicates a translated layout")
        layouts.add(layout)
        converted.append({**stage, "tiles": tiles})
    return {"version": READER["VERSION"], "stages": converted}


def run(source, legend_path, worktree):
    output = READER["local_output"](worktree, MANIFEST, source, legend_path)
    legend = read_legend(legend_path)
    manifest = convert_stages(READER["read_source"](source), legend)
    READER["write_manifest"](manifest, output)
    return len(manifest["stages"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="ZIP of 35 authored stage text files")
    parser.add_argument("--legend", required=True, type=Path, help="UTF-8 JSON terrain legend")
    args = parser.parse_args()
    try:
        count = run(args.source, args.legend, Path(__file__).resolve().parents[1])
    except (BadZipFile, DeflateError, EOFError, OSError, ValueError) as error:
        parser.exit(1, f"{parser.prog}: {error}\n")
    print(f"Converted {count} stage(s) in .local/{MANIFEST}.")


if __name__ == "__main__":
    main()
