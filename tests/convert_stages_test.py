"""Test local legend conversion with synthetic stage layouts."""

import json
from pathlib import Path
from runpy import run_path
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZIP_DEFLATED, ZipFile


CONVERTER = run_path(str(Path(__file__).resolve().parents[1] / "scripts/convert-stages.py"))
HEADER = "T7" * 9 + " α"
LEGEND = {"g": ".", "r": "#", "i": "X", "w": "~", "f": "*", "d": "B", "W": "~"}
EXTENDED_LEGEND = dict(zip("ABCDEFGHIJK", "IurdlURDL+="))


def stage_rows(index):
    rows = [list("g" * 13) for _ in range(13)]
    rows[0][1] = "f"
    rows[1][1] = "i"
    rows[3 + index // 7][2 + index % 7] = "w"
    rows[11][5:8] = "rrr"
    rows[12][5:8] = "rdr"
    return rows


def write_pack(source, stages=35, replacements=None):
    replacements = replacements or {}
    with ZipFile(source, "w", compression=ZIP_DEFLATED) as archive:
        for index in reversed(range(stages)):
            rows = replacements.get(index, stage_rows(index))
            text = "\r\n".join([HEADER, *("".join(row) for row in rows)]) + "\r\n"
            archive.writestr(f"{index + 1:02}-Trial.txt", text.encode("utf-8-sig"))


class ConvertStagesTest(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.worktree = Path(directory.name)
        self.source = self.worktree / "authored.zip"
        self.legend = self.worktree / "legend.json"
        self.legend.write_text(json.dumps(LEGEND), encoding="utf-8")
        self.output = self.worktree / ".local" / CONVERTER["MANIFEST"]

    def convert(self):
        return CONVERTER["run"](self.source, self.legend, self.worktree)

    def test_convert_complete_campaign_preserves_order_header_and_input(self):
        write_pack(self.source)
        input_bytes = self.source.read_bytes()
        self.assertEqual(self.convert(), 35)
        result = json.loads(self.output.read_text(encoding="utf-8"))
        self.assertEqual(result["version"], 1)
        expected = [
            {"id": f"{index + 1:02}-Trial", "header": HEADER,
             "tiles": ["".join(LEGEND[tile] for tile in row) for row in stage_rows(index)]}
            for index in range(35)
        ]
        self.assertEqual(result["stages"], expected)
        self.assertEqual(self.source.read_bytes(), input_bytes)
        self.assertEqual(self.legend.read_text(encoding="utf-8"), json.dumps(LEGEND))
        self.assertEqual(list(self.output.parent.iterdir()), [self.output])

    def test_explicit_extended_terrain_legend_and_directional_route(self):
        legend = {**LEGEND, **EXTENDED_LEGEND}
        self.legend.write_text(json.dumps(legend), encoding="utf-8")
        rows = stage_rows(0)
        extended = "ABCDEFGHIJK"
        rows[0][1] = "A"
        rows[6][1:12] = extended
        write_pack(self.source, replacements={0: rows})
        self.assertEqual(self.convert(), 35)
        first = json.loads(self.output.read_text(encoding="utf-8"))["stages"][0]
        self.assertEqual(first["tiles"][0][1], "I")
        self.assertEqual(first["tiles"][6][1:12], "IurdlURDL+=")
        rows[2] = list("iiiiiiEiiiiii")
        write_pack(self.source, replacements={0: rows})
        with self.assertRaisesRegex(ValueError, "route from spawn"):
            self.convert()

    def test_rejects_incomplete_campaign(self):
        write_pack(self.source, stages=34)
        with self.assertRaisesRegex(ValueError, "exactly 35"):
            self.convert()
        self.assertFalse(self.output.exists())

    def test_rejects_unknown_symbol_without_overwriting_previous_pack(self):
        write_pack(self.source)
        self.convert()
        previous = self.output.read_bytes()
        rows = stage_rows(34)
        rows[2][3] = "?"
        write_pack(self.source, replacements={34: rows})
        with self.assertRaisesRegex(ValueError, "35-Trial has no legend entry for row 3, column 4"):
            self.convert()
        self.assertEqual(self.output.read_bytes(), previous)

    def test_rejects_invalid_legend(self):
        write_pack(self.source)
        for legend, message in (
            (b"[]", "nonempty JSON object"),
            (b'{"g":".","g":"~"}', "unique"),
            (b'{"gg":"."}', "one printable character"),
            (b'{"g":"x"}', "legend values"),
            (b'{"g":["."]}', "legend values"),
            (b'{"g":', "Expecting value"),
            (b"\xff", "UTF-8"),
            (b" " * (CONVERTER["MAX_LEGEND_BYTES"] + 1), "size limit"),
        ):
            with self.subTest(legend=legend[:32]):
                self.legend.write_bytes(legend)
                with self.assertRaisesRegex(ValueError, message):
                    self.convert()
                self.assertFalse(self.output.exists())

    def test_rejects_layouts_duplicated_by_legend(self):
        rows = stage_rows(0)
        rows[3][2] = "W"
        write_pack(self.source, replacements={34: rows})
        with self.assertRaisesRegex(ValueError, "duplicates a translated layout"):
            self.convert()
        self.assertFalse(self.output.exists())

    def test_rejects_map_geometry_and_disconnected_routes(self):
        for changes, message in (
            ([(12, 6, "g")], "one depot"),
            ([(1, 0, "d")], "one depot"),
            ([(11, 6, "g")], "five brick walls"),
            ([(0, 6, "i")], "blocked spawn"),
            ([(2, column, "i") for column in range(13)], "route from spawn"),
            ([(5, 6, "i"), (6, 5, "w"), (6, 7, "i"), (7, 6, "w")], "ground isolated"),
        ):
            with self.subTest(message=message):
                rows = stage_rows(0)
                for row, column, symbol in changes:
                    rows[row][column] = symbol
                write_pack(self.source, replacements={0: rows})
                with self.assertRaisesRegex(ValueError, message):
                    self.convert()
                self.assertFalse(self.output.exists())

    def test_inputs_and_output_cannot_share_a_path(self):
        write_pack(self.source)
        self.output.parent.mkdir()
        self.legend.rename(self.output)
        before = self.output.read_bytes()
        with self.assertRaisesRegex(ValueError, "separate files"):
            CONVERTER["run"](self.source, self.output, self.worktree)
        self.assertEqual(self.output.read_bytes(), before)
