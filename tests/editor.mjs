import assert from "node:assert/strict";
import test from "node:test";
import { DRAFT_KEY, MapDraft, fixedCell, parseDraft, stageText, traceCells } from "../.local/tests/editorData.js";
import { STAGE_COUNT, stageName, stageTiles } from "../.local/tests/stages.js";

const HEADER = "  Custom stage 678  ";
const MAP = stageTiles(1);

function textFile(tiles = MAP, header = HEADER) {
  return stageText({ id: "Practice", header, tiles });
}

function storage() {
  const data = new Map();
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
  };
}

function withTile(column, row, glyph) {
  return MAP.map((line, index) => index === row ? line.slice(0, column) + glyph + line.slice(column + 1) : line);
}

test("draft text matches the authored stage format and preserves the header including spaces", () => {
  const original = textFile();
  const loaded = parseDraft("Practice.TXT", "\uFEFF" + original.trimEnd().replaceAll("\n", "\r\n"));
  assert.equal(loaded.header, HEADER);
  assert.deepEqual(loaded.tiles, MAP);
  assert.equal(stageText(loaded), original);
});

test("malformed text and invalid protected cells cannot become a draft", () => {
  for (const name of ["Practice.zip", "../Practice.txt", "!bad.txt"]) {
    assert.throws(() => parseDraft(name, textFile()), /filename|\.txt/);
  }
  assert.throws(() => parseDraft("Practice.txt", textFile(MAP, "short")), /20 printable/);
  assert.throws(() => parseDraft("Practice.txt", textFile(MAP.slice(1))), /13 terrain rows/);
  assert.throws(() => parseDraft("Practice.txt", textFile(withTile(0, 2, "C"))), /13 terrain cells/);
  assert.throws(() => parseDraft("Practice.txt", textFile(withTile(1, 0, "X"))), /blocked enemy spawn/);
  assert.throws(() => parseDraft("Practice.txt", textFile(withTile(4, 12, "#"))), /blocked player spawn/);
  assert.throws(() => parseDraft("Practice.txt", textFile(withTile(6, 12, "."))), /one depot/);
  assert.throws(() => parseDraft("Practice.txt", textFile(withTile(5, 11, "X"))), /five brick walls/);
  assert.throws(() => parseDraft("Practice.txt", "A".repeat(1025)), /1 KiB/);
});

test("painting skips protected cells, uses the directional alphabet, and undoes one whole stroke", () => {
  const draft = MapDraft.fromTemplate("Practice", MAP);
  const guarded = [[1, 0], [4, 12], [6, 12], [6, 11]];
  assert.deepEqual(guarded.map(cell => fixedCell(...cell)), ["Enemy spawn", "Player spawn", "Depot", "Depot wall"]);
  draft.paint(guarded, "~");
  assert.deepEqual(draft.stage.tiles, MAP);
  assert.equal(draft.canUndo, false);
  draft.paint([[0, 1]], "u");
  draft.paint(traceCells([0, 1], [3, 1]), "L");
  draft.finishStroke();
  assert.equal(draft.stage.tiles[1].slice(0, 4), "uLLL");
  assert.equal(MAP[1].slice(0, 4), "..##");
  draft.undo();
  assert.deepEqual(draft.stage.tiles, MAP);
});

test("an unreachable work in progress saves separately and can be reopened, but cannot run", () => {
  const blocked = MAP.map((line, row) => row === 1 ? "X".repeat(line.length) : line);
  const draft = MapDraft.fromTemplate("Practice", MAP);
  draft.replace(parseDraft("Barrier.txt", textFile(blocked)));
  assert.throws(() => draft.playable(), /route/);
  const local = storage();
  local.setItem("ironwood.progress.auto", "solo fixture");
  draft.save(local);
  const reopened = MapDraft.fromTemplate("Other", stageTiles(2));
  reopened.load(local);
  assert.deepEqual(reopened.stage, draft.stage);
  assert.equal(local.getItem("ironwood.progress.auto"), "solo fixture");
  reopened.reset();
  assert.deepEqual(reopened.stage.tiles, stageTiles(2));
  reopened.undo();
  assert.deepEqual(reopened.stage.tiles, blocked);
  local.setItem(DRAFT_KEY, "[null]");
  assert.throws(() => reopened.load(local), /unreadable/);
  assert.deepEqual(reopened.stage.tiles, blocked);
});

test("every built-in stage can be opened as a playable template without changing the campaign", () => {
  for (let stage = 1; stage <= STAGE_COUNT; stage++) {
    const tiles = stageTiles(stage);
    const draft = MapDraft.fromTemplate(stageName(stage), tiles);
    assert.deepEqual(draft.playable().tiles, tiles);
    assert.deepEqual(stageTiles(stage), tiles);
  }
});
