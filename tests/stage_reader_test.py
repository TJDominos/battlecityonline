"""Test the local stage reader with authored synthetic maps."""

import json
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory
import unittest
from zipfile import BadZipFile, ZIP_BZIP2, ZIP_DEFLATED, ZipFile


READER = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/read-stages.py"))
run = READER["run"]
HEADER = "Q7" * 9 + " α"
ROWS = ["." * 13] * 12 + ["@■ " + "." * 10]


def stage_text(separator="\n", header=HEADER, rows=ROWS):
    return separator.join([header, *rows])


class StageReaderTest(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.source = self.root / "Practice.txt"
        self.output = self.root / ".local" / "stages.json"

    def archive(self, *entries, compression=ZIP_DEFLATED):
        source = self.root / "authored.zip"
        with ZipFile(source, "w", compression=compression) as archive:
            for name, data in entries:
                archive.writestr(name, data)
        return source

    def test_plain_utf8_stage_preserves_header_and_tiles(self):
        text = stage_text("\r\n") + "\r\n"
        self.source.write_bytes(text.encode("utf-8-sig"))
        self.assertEqual(run(self.source, self.root), 1)
        expected = {"version": 1, "stages": [{"id": "Practice", "header": HEADER, "tiles": ROWS}]}
        self.assertEqual(self.output.read_text(encoding="utf-8"),
                         json.dumps(expected, ensure_ascii=False, separators=(",", ":")) + "\n")
        self.assertEqual(self.source.read_bytes(), text.encode("utf-8-sig"))

    def test_zip_orders_root_maps_without_extracting_members(self):
        source = self.archive(("Stage Two.txt", stage_text()), ("../unused.txt", "ignored"),
                              ("stage one.txt", stage_text()), ("docs/note.txt", "ignored"))
        self.assertEqual(run(source, self.root), 2)
        stages = json.loads(self.output.read_text(encoding="utf-8"))["stages"]
        self.assertEqual([stage["id"] for stage in stages], ["stage one", "Stage Two"])
        self.assertEqual(set(self.root.iterdir()), {source, self.output.parent})
        self.assertEqual(list(self.output.parent.iterdir()), [self.output])

    def test_bad_maps_preserve_existing_output(self):
        self.source.write_text(stage_text(), encoding="utf-8")
        run(self.source, self.root)
        previous = self.output.read_bytes()
        for data, error in (
            (stage_text(header="a" * 19).encode(), "printable header"),
            (stage_text(rows=ROWS[:-1]).encode(), "printable characters"),
            (stage_text(rows=[*ROWS[:-1], "." * 14]).encode(), "printable characters"),
            (stage_text(rows=[*ROWS[:-1], "\t" + "." * 12]).encode(), "printable characters"),
            (b"\xff", "UTF-8"),
            (b" " * (READER["MAX_MAP_BYTES"] + 1), "size limit"),
        ):
            with self.subTest(error=error):
                self.source.write_bytes(data)
                with self.assertRaisesRegex(ValueError, error):
                    run(self.source, self.root)
                self.assertEqual(self.output.read_bytes(), previous)

    def test_invalid_zip_collections_are_rejected(self):
        text = stage_text()
        too_many = tuple((f"{index}.txt", text) for index in range(READER["MAX_STAGES"] + 1))
        for entries, error in (
            ((("nested/only.txt", text),), "at its root"),
            (too_many, "at its root"),
            ((("A.txt", text), ("a.txt", text)), "filenames must be unique"),
            ((("big.txt", b" " * (READER["MAX_MAP_BYTES"] + 1)),), "size limit"),
            ((("good.txt", text), ("short.txt", "short")), "printable header"),
        ):
            with self.subTest(error=error):
                with self.assertRaisesRegex(ValueError, error):
                    run(self.archive(*entries), self.root)
                self.assertFalse(self.output.exists())

    def test_rejects_invalid_zip_and_unsupported_compression(self):
        source = self.archive(("Practice.txt", stage_text()), compression=ZIP_BZIP2)
        with self.assertRaisesRegex(ValueError, "stored or deflated"):
            run(source, self.root)
        source.write_bytes(b"invalid ZIP")
        with self.assertRaises(BadZipFile):
            run(source, self.root)
        self.assertFalse(self.output.exists())

    def test_refuses_output_directory_and_file_symlinks(self):
        self.source.write_text(stage_text(), encoding="utf-8")
        external = self.root / "external"
        external.mkdir()
        self.output.parent.symlink_to(external, target_is_directory=True)
        with self.assertRaisesRegex(ValueError, "symbolic link"):
            run(self.source, self.root)
        self.output.parent.unlink()
        self.output.parent.mkdir()
        self.output.symlink_to(external / self.output.name)
        with self.assertRaisesRegex(ValueError, "separate files"):
            run(self.source, self.root)
        self.assertEqual(list(external.iterdir()), [])
