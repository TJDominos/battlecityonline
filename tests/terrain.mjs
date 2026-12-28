import assert from "node:assert/strict";
import test from "node:test";
import { advanceEnemies } from "../.local/tests/ai.js";
import { DELTA, MAP, TANK_RADIUS, center, moveTank, writeCell } from "../.local/tests/arena.js";
import { CLASSIC_LEVELS } from "../.local/tests/classic.js";
import { advanceCombat } from "../.local/tests/combat.js";
import { TILE } from "../.local/tests/model.js";
import { createState, step } from "../.local/tests/simulation.js";
import { STAGE_COUNT, registerStagePack, stageTiles } from "../.local/tests/stages.js";
import { ICE, ICE_COAST_TICKS, tankFitsTerrain } from "../.local/tests/terrain.js";

const COLUMN = 5;
const ROW = 5;
const LEFT = COLUMN * TILE;
const TOP = ROW * TILE;
const MID = TILE / 2;
const OPEN = MAP.map(row => ".".repeat(row.length));
const SHAPES = [
  { brick: "u", steel: "U", heading: "right", tank: [LEFT - TANK_RADIUS, TOP + MID + TANK_RADIUS], offset: [0, -1] },
  { brick: "r", steel: "R", heading: "down", tank: [LEFT + MID - TANK_RADIUS, TOP - TANK_RADIUS], offset: [1, 0] },
  { brick: "d", steel: "D", heading: "right", tank: [LEFT - TANK_RADIUS, TOP + MID - TANK_RADIUS], offset: [0, 1] },
  { brick: "l", steel: "L", heading: "down", tank: [LEFT + MID + TANK_RADIUS, TOP - TANK_RADIUS], offset: [-1, 0] },
];

function field(tile = ".") {
  const state = createState("solo");
  state.tiles = [...OPEN];
  state.enemies = [];
  writeCell(state.tiles, COLUMN, ROW, tile);
  return state;
}

function fireAt(state, heading, x, y, level = 1, owner = "p1") {
  const [dx, dy] = DELTA[heading];
  const bullet = { x: x - dx, y: y - dy, dir: heading, owner };
  if (level !== null) bullet.level = level;
  state.bullets = [bullet];
  advanceCombat(state);
  return { tile: state.tiles[ROW][COLUMN], hit: state.bullets.length === 0 };
}

for (const { brick, steel, heading, tank, offset } of SHAPES) {
  test(`shells respect the occupied and missing halves of ${brick} and ${steel}`, () => {
    const [ox, oy] = offset;
    const freeX = LEFT + MID - Number(ox > 0);
    const freeY = TOP + MID - Number(oy > 0);
    for (const tile of [brick, steel]) {
      assert.deepEqual(fireAt(field(tile), heading, freeX, freeY, CLASSIC_LEVELS), { tile, hit: false });
      const expected = tile === brick ? "." : steel;
      assert.deepEqual(fireAt(field(tile), heading, freeX + ox, freeY + oy), { tile: expected, hit: true });
      assert.deepEqual(
        fireAt(field(tile), heading, freeX + ox, freeY + oy, CLASSIC_LEVELS),
        { tile: ".", hit: true },
      );
    }
  });

  test(`tank bounds skim the gap and collide one pixel into ${brick} and ${steel}`, () => {
    const [x, y] = tank;
    const [ox, oy] = offset;
    const [dx, dy] = DELTA[heading];
    for (const tile of [brick, steel]) {
      const state = field(tile);
      const player = state.players[0];
      Object.assign(player, { x, y, dir: heading });
      assert.equal(moveTank(state, player, heading, 3), true);
      assert.deepEqual([player.x, player.y], [x + dx * 3, y + dy * 3]);
      assert.equal(tankFitsTerrain(state.tiles, player.x + ox, player.y + oy, TANK_RADIUS), false);
      Object.assign(player, { x: x + ox, y: y + oy });
      assert.equal(moveTank(state, player, heading, 3), false);
      assert.deepEqual([player.x, player.y], [x + ox, y + oy]);
    }
  });
}

test("a tank can turn across an offset lane beside a half wall", () => {
  const state = field("u");
  const player = state.players[0];
  Object.assign(player, { x: center(COLUMN - 1), y: TOP + MID + TANK_RADIUS, dir: "down" });
  for (let tick = 0; tick < 17; tick++) assert.equal(moveTank(state, player, "right", 3), true);
  assert.ok(player.x > LEFT + TILE);
  assert.equal(player.y, TOP + MID + TANK_RADIUS);
});

for (const { heading, brick, steel, x, y } of [
  { heading: "up", brick: "u", steel: "U", x: LEFT + MID, y: TOP + TILE - 1 },
  { heading: "right", brick: "r", steel: "R", x: LEFT, y: TOP + MID },
  { heading: "down", brick: "d", steel: "D", x: LEFT + MID, y: TOP },
  { heading: "left", brick: "l", steel: "L", x: LEFT + TILE - 1, y: TOP + MID },
]) {
  test(`layered walls leave the far half after a shot heading ${heading}`, () => {
    const wall = field("+");
    assert.deepEqual(fireAt(wall, heading, x, y), { tile: brick, hit: true });
    const armor = field("=");
    assert.deepEqual(fireAt(armor, heading, x, y, null, "e1"), { tile: "=", hit: true });
    assert.deepEqual(fireAt(armor, heading, x, y), { tile: "=", hit: true });
    assert.deepEqual(fireAt(armor, heading, x, y, CLASSIC_LEVELS), { tile: steel, hit: true });
    const centered = [LEFT + MID, TOP + MID];
    const occupied = centered.map((value, axis) => value - Number(DELTA[heading][axis] < 0));
    assert.deepEqual(fireAt(wall, heading, ...occupied), { tile: ".", hit: true });
    assert.deepEqual(fireAt(armor, heading, ...occupied, CLASSIC_LEVELS), { tile: ".", hit: true });
  });
}

test("terrain collision treats the left and upper field bounds as solid", () => {
  const state = field();
  assert.equal(tankFitsTerrain(state.tiles, TANK_RADIUS, TANK_RADIUS, TANK_RADIUS), true);
  assert.equal(tankFitsTerrain(state.tiles, TANK_RADIUS - 1, TANK_RADIUS, TANK_RADIUS), false);
  assert.equal(tankFitsTerrain(state.tiles, TANK_RADIUS, TANK_RADIUS - 1, TANK_RADIUS), false);
  for (const [dir, x, y] of [["left", -1, TOP], ["up", LEFT, -1], ["right", TILE * MAP.length, TOP]]) {
    assert.deepEqual(fireAt(state, dir, x, y, CLASSIC_LEVELS), { tile: ".", hit: true });
    assert.deepEqual(state.effects, []);
  }
});

test("the enemy routes through and shoots through a layered brick in a narrow lane", () => {
  const state = field("+");
  state.remaining = 0;
  state.tiles[ROW - 1] = state.tiles[ROW + 1] = "X".repeat(MAP.length);
  const enemy = { ...createState("solo").enemies[0], dir: "right", x: center(COLUMN - 1), y: center(ROW) };
  state.enemies = [enemy];
  Object.assign(state.players[0], { x: center(COLUMN + 3), y: center(ROW) });
  for (let tick = 1; tick <= 115; tick++) {
    state.tick = tick;
    enemy.cooldown = Math.max(0, enemy.cooldown - 1);
    advanceEnemies(state);
    advanceCombat(state);
  }
  assert.equal(state.tiles[ROW][COLUMN], ".");
  assert.ok(enemy.x >= center(COLUMN + 1));
});

function icyPlayer(x = center(COLUMN), y = center(ROW)) {
  const state = field(ICE);
  Object.assign(state.players[0], { x, y, dir: "up" });
  return state;
}

function input(state, dir, seq = state.tick + 1) {
  return step(state, { p1: { dir, fire: false, seq, fireSeq: 0 } });
}

test("fresh release on ice coasts for three ticks and preserves the preceding state", () => {
  const before = icyPlayer();
  const moving = input(before, "up");
  assert.equal(moving.players[0].iceTicks, ICE_COAST_TICKS);
  assert.equal(before.players[0].iceTicks, undefined);
  assert.equal(before.players[0].y, center(ROW));
  let state = moving;
  for (let drift = ICE_COAST_TICKS; drift > 0; drift--) state = input(state, null);
  assert.equal(state.players[0].y, moving.players[0].y - ICE_COAST_TICKS * 2);
  assert.equal(state.players[0].iceTicks, undefined);
  assert.equal(input(state, null).players[0].y, state.players[0].y);
});

test("ground, stale input, absent input, turning, and leaving the ice cancel drift", () => {
  const ground = field();
  assert.equal(input(ground, "up").players[0].iceTicks, undefined);
  const moving = input(icyPlayer(), "up");
  for (const canceled of [step(moving, {}), input(moving, null, moving.players[0].lastSeq)]) {
    assert.equal(canceled.players[0].y, moving.players[0].y);
    assert.equal(canceled.players[0].iceTicks, undefined);
    assert.equal(input(canceled, null).players[0].y, moving.players[0].y);
  }
  const reversed = input(moving, "down");
  assert.equal(reversed.players[0].iceTicks, undefined);
  assert.equal(input(reversed, null).players[0].y, reversed.players[0].y);
  const nearEdge = input(icyPlayer(center(COLUMN), TOP + 3), "up");
  assert.equal(nearEdge.players[0].iceTicks, ICE_COAST_TICKS);
  const offIce = input(nearEdge, null);
  assert.equal(offIce.players[0].y, TOP - 1);
  assert.equal(offIce.players[0].iceTicks, undefined);
});

test("ice drift stops at a wall and disappears upon a hit, respawn, or defeat", () => {
  const nearWall = icyPlayer(center(COLUMN), TOP + TANK_RADIUS + 4);
  writeCell(nearWall.tiles, COLUMN, ROW - 1, "X");
  const stopped = input(input(nearWall, "up"), null);
  assert.equal(stopped.players[0].y, TOP + TANK_RADIUS);
  assert.equal(stopped.players[0].iceTicks, undefined);
  for (const lives of [1, 2]) {
    const hit = input(icyPlayer(), "up");
    hit.players[0].lives = lives;
    const { x, y } = hit.players[0];
    hit.bullets = [{ owner: "e1", dir: "up", x, y: y + 5 }];
    const next = input(hit, null);
    assert.equal(next.players[0].lives, lives - 1);
    assert.equal(next.players[0].iceTicks, undefined);
    if (lives === 1) assert.equal(next.phase, "lost");
    else assert.equal(input(next, null).players[0].y, next.players[0].y);
  }
});

test("authored packs accept ice and split bricks and reject a missed central route", () => {
  const stages = Array.from({ length: STAGE_COUNT }, (_, index) => ({
    id: `Fixture ${index + 1}`, header: " ".repeat(20), tiles: stageTiles(index + 1),
  }));
  const tiles = stages[0].tiles;
  writeCell(tiles, 1, 0, ICE);
  tiles[1] = "XXXXXX+XXXXXX";
  tiles[0] = "I".repeat(MAP.length);
  const pack = registerStagePack({ version: 1, stages });
  assert.deepEqual(stageTiles(1, pack), tiles);
  tiles[1] = "XXXXXXlXXXXXX";
  assert.throws(() => registerStagePack({ version: 1, stages }), /route from the enemy spawn/);
});
