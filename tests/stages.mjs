import assert from "node:assert/strict";
import test from "node:test";
import { center } from "../.local/tests/arena.js";
import { createState, step } from "../.local/tests/simulation.js";
import {
  DEFAULT_PACK, STAGE_COUNT, hasStagePack, registerStagePack, stageName, stageTiles,
} from "../.local/tests/stages.js";

const HEADER = "Practice layout v1  ";
const MIN_DISTINCT_CELLS = 24;

function authoredManifest() {
  return {
    version: 1,
    stages: Array.from({ length: STAGE_COUNT }, (_, index) => {
      const stage = index + 1;
      const prefix = String(stage).padStart(2, "0");
      return { id: `${prefix}-${stageName(stage)}`, header: HEADER, tiles: stageTiles(stage) };
    }),
  };
}

function withTile(stage, column, row, tile) {
  const line = stage.tiles[row];
  stage.tiles[row] = line.slice(0, column) + tile + line.slice(column + 1);
}

function differences(left, right) {
  return [...left].filter((tile, index) => tile !== right[index]).length;
}

test("all built-in stages have unique names, playable routes, and visibly different layouts", () => {
  const manifest = authoredManifest();
  const names = manifest.stages.map((_, index) => stageName(index + 1));
  assert.equal(new Set(names).size, STAGE_COUNT);
  const pack = registerStagePack(manifest);
  assert.ok(hasStagePack(pack));
  assert.deepEqual(stageTiles(STAGE_COUNT, pack), stageTiles(STAGE_COUNT));

  for (const [index, left] of manifest.stages.entries()) {
    for (const right of manifest.stages.slice(index + 1)) {
      const sameOrientation = differences(left.tiles.join(""), right.tiles.join(""));
      const reflected = differences(left.tiles.join(""), right.tiles.map(row => [...row].reverse().join("")).join(""));
      assert.ok(Math.min(sameOrientation, reflected) >= MIN_DISTINCT_CELLS, `${left.id} and ${right.id}`);
    }
  }
});

for (const { stage, mode, seat, column, brickRow } of [
  { stage: 8, mode: "coop", seat: 1, column: 8, brickRow: 9 },
  { stage: 15, mode: "solo", seat: 0, column: 4, brickRow: 8 },
  { stage: 25, mode: "solo", seat: 0, column: 4, brickRow: 10 },
  { stage: 35, mode: "coop4", seat: 2, column: 2, brickRow: 10 },
]) {
  test(`stage ${stage} supports firing through a brick and driving through the opening`, () => {
    let state = { ...createState(mode), tiles: stageTiles(stage) };
    const { id, x, y } = state.players[seat];
    assert.equal(x, center(column));
    assert.equal(state.tiles[brickRow][column], "#");
    for (let seq = 1; seq <= 54; seq++) {
      state = step(state, { [id]: { dir: "up", fire: true, seq, fireSeq: 1 } });
    }
    assert.equal(state.phase, "playing");
    assert.equal(state.players[seat].lastFireSeq, 1);
    assert.equal(state.tiles[brickRow][column], ".");
    assert.ok(state.players[seat].y < center(brickRow) && state.players[seat].y < y);
    assert.equal(stageTiles(stage)[brickRow][column], "#");
  });
}

test("local packs have stable content IDs and return copies of stage rows", () => {
  const manifest = authoredManifest();
  const pack = registerStagePack(manifest);
  assert.match(pack, /^local-[a-f0-9]{16}$/);
  assert.notEqual(pack, DEFAULT_PACK);
  assert.ok(hasStagePack(DEFAULT_PACK));
  assert.ok(hasStagePack(pack));
  assert.equal(stageName(STAGE_COUNT, pack), manifest.stages.at(-1).id);

  const reorderedFields = {
    stages: manifest.stages.map(({ id, header, tiles }) => ({ tiles, id, header })),
    version: manifest.version,
  };
  assert.equal(registerStagePack(JSON.parse(JSON.stringify(reorderedFields))), pack);
  assert.equal(registerStagePack(manifest), pack);
  const expected = [...manifest.stages[0].tiles];
  manifest.stages[0].id = "Edited";
  manifest.stages[0].tiles[0] = "Edited";
  stageTiles(1, pack).pop();
  assert.equal(stageName(1, pack), "01-Ironwood Depot");
  assert.deepEqual(stageTiles(1, pack), expected);
});

test("only a valid local replacement retires the previous pack ID", () => {
  const manifest = authoredManifest();
  const original = registerStagePack(manifest);
  manifest.stages.at(-1).header = "\u0000".repeat(20);
  assert.throws(() => registerStagePack(manifest), /printable header/);
  assert.ok(hasStagePack(original));
  assert.equal(stageName(STAGE_COUNT, original), "35-Ironwood Keep");

  manifest.stages.at(-1).header = "É🚜" + " ".repeat(18);
  const replacement = registerStagePack(manifest);
  assert.notEqual(original, replacement);
  assert.ok(!hasStagePack(original));
  assert.ok(hasStagePack(replacement));
  assert.throws(() => stageTiles(1, original), /Unknown campaign pack/);
  assert.ok(hasStagePack(DEFAULT_PACK));

  manifest.stages.reverse();
  const reordered = registerStagePack(manifest);
  assert.notEqual(reordered, replacement);
  assert.equal(stageName(1, reordered), "35-Ironwood Keep");
});

test("local packs reject incompatible versions, malformed fields, and duplicate entries", () => {
  assert.throws(() => registerStagePack(null), /version 1/);
  assert.throws(() => registerStagePack({ ...authoredManifest(), version: 2 }), /version 1/);
  assert.throws(() => registerStagePack({ version: 1, stages: [] }), /exactly 35/);
  const cases = [
    { edit: (stage) => { stage.id = "../unsafe"; }, message: /safe filename-based ID/ },
    { edit: (stage) => { stage.id = "Safe\n"; }, message: /safe filename-based ID/ },
    { edit: (stage) => { stage.header = "Too short"; }, message: /20 printable header/ },
    { edit: (stage) => { stage.tiles.pop(); }, message: /13 terrain rows/ },
    { edit: (stage) => { stage.tiles[0] = " ".repeat(13); }, message: /13 terrain cells/ },
    { edit: (stage, first) => { stage.id = first.id.toUpperCase(); }, message: /IDs must be unique/ },
    { edit: (stage, first) => { stage.tiles = [...first.tiles]; }, message: /distinct stage layouts/ },
  ];
  for (const { edit, message } of cases) {
    const manifest = authoredManifest();
    edit(manifest.stages.at(-1), manifest.stages[0]);
    assert.throws(() => registerStagePack(manifest), message);
  }
});

test("local packs enforce spawn cells, the depot, and connected routes", () => {
  const cases = [
    { column: 0, row: 0, tile: "B", message: /one depot at the bottom center/ },
    { column: 6, row: 12, tile: ".", message: /one depot at the bottom center/ },
    { column: 6, row: 11, tile: ".", message: /five brick walls/ },
    { column: 1, row: 0, tile: "#", message: /blocked enemy spawn/ },
    { column: 10, row: 12, tile: "~", message: /blocked player spawn/ },
  ];
  for (const { column, row, tile, message } of cases) {
    const manifest = authoredManifest();
    withTile(manifest.stages[0], column, row, tile);
    assert.throws(() => registerStagePack(manifest), message);
  }

  for (const column of [1, 6, 11]) {
    const manifest = authoredManifest();
    for (const [x, y] of [[column - 1, 0], [column + 1, 0], [column, 1]]) {
      withTile(manifest.stages[0], x, y, "X");
    }
    assert.throws(() => registerStagePack(manifest), /route from the enemy spawn/);
  }

  const trappedPlayer = authoredManifest();
  for (const [column, row] of [[1, 12], [2, 11], [3, 12]]) {
    withTile(trappedPlayer.stages[0], column, row, "X");
  }
  assert.throws(() => registerStagePack(trappedPlayer), /route from the player spawn/);

  const isolatedGround = authoredManifest();
  withTile(isolatedGround.stages[0], 0, 3, "X");
  withTile(isolatedGround.stages[0], 0, 5, "X");
  withTile(isolatedGround.stages[0], 1, 4, "X");
  assert.throws(() => registerStagePack(isolatedGround), /ground isolated from the depot/);
});
