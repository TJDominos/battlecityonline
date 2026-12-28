import assert from "node:assert/strict";
import test from "node:test";
import { DELTA, cellAt, center, passable } from "../.local/tests/arena.js";
import { COLS, HZ, ROWS, TILE } from "../.local/tests/model.js";
import { teamFor } from "../.local/tests/modes.js";
import { createState, step } from "../.local/tests/simulation.js";
import { intent } from "./fixtures.js";

const MODES = ["duel", "teams"];
const MIDDLE = center(Math.floor(COLS / 2));
const OPPOSITE = { up: "down", down: "up", left: "right", right: "left" };

function driver(mode, seat) {
  const cyan = teamFor(mode, seat) === "cyan";
  let state = createState(mode);
  return {
    advance(dir, ticks, done, fire = false) {
      const heading = cyan ? OPPOSITE[dir] : dir;
      for (let i = 0; i < ticks && !done(); i++) {
        state = step(state, { [seat]: intent(state.tick, heading, fire) });
      }
      assert.ok(done(), `${mode} ${seat} stalled driving ${heading} at tick ${state.tick}`);
    },
    position() {
      const { x, y } = state.players.find(tank => tank.id === seat);
      return cyan ? { x: COLS * TILE - x, y: ROWS * TILE - y } : { x, y };
    },
    state: () => state,
  };
}

function centerDistance(tiles, { x, y }) {
  const queue = [{ x, y, distance: 0 }];
  const visited = new Set([`${x},${y}`]);
  for (const cell of queue) {
    if (cell.x === MIDDLE && cell.y === MIDDLE) return cell.distance;
    for (const [dx, dy] of Object.values(DELTA)) {
      const next = { x: cell.x + dx * TILE, y: cell.y + dy * TILE, distance: cell.distance + 1 };
      const key = `${next.x},${next.y}`;
      if (visited.has(key) || !passable(cellAt(tiles, next.x, next.y))) continue;
      visited.add(key);
      queue.push(next);
    }
  }
  return Infinity;
}

function enterFlank(drive, column) {
  const left = drive.position().x < MIDDLE;
  const target = center(left ? column : COLS - 1 - column);
  drive.advance("up", 24, () => drive.position().y <= center(10));
  drive.advance(left ? "left" : "right", 24,
    () => left ? drive.position().x <= target : drive.position().x >= target);
  return left ? "right" : "left";
}

function reachCenter(mode, seat) {
  const drive = driver(mode, seat);
  const towardMiddle = enterFlank(drive, 3);
  drive.advance("up", 45, () => drive.position().y <= MIDDLE);
  drive.advance(towardMiddle, 32, () => drive.position().x === MIDDLE);
  assert.deepEqual(drive.position(), { x: MIDDLE, y: MIDDLE });
  return drive.state().tick;
}

function attackBase(mode, seat) {
  const drive = driver(mode, seat);
  const towardBase = enterFlank(drive, 2);
  drive.advance("up", 135, () => drive.position().y <= center(0), true);
  drive.advance(towardBase, 50, () => drive.state().phase === "won", true);
  return drive.state();
}

test("every spawn has two forward tiles clear and mirrored routes to the center", () => {
  for (const mode of MODES) {
    const { tiles, players } = createState(mode);
    assert.equal(cellAt(tiles, MIDDLE, MIDDLE), ".");
    const distances = players.map(player => centerDistance(tiles, player));
    assert.deepEqual(distances, players.map(() => 8));
    const times = players.map(player => reachCenter(mode, player.id));
    assert.deepEqual(times, players.map(() => times[0]));
    for (const player of players) {
      const dy = DELTA[player.dir][1] * TILE;
      for (const offset of [0, 1, 2]) {
        assert.equal(cellAt(tiles, player.x, player.y + dy * offset), ".");
      }
    }
  }
});

test("each team can win with normal controls through either available flank", () => {
  for (const mode of MODES) {
    const players = createState(mode).players;
    const victories = players.map(player => attackBase(mode, player.id));
    for (const [index, victory] of victories.entries()) {
      const { id } = players[index];
      const team = teamFor(mode, id);
      assert.equal(victory.winner, team);
      assert.ok(victory.tick > 7 * HZ, `${mode} ${id} reached the base too quickly`);
      assert.deepEqual([victory.baseAlive, victory.enemyBaseAlive], [team === "amber", team === "cyan"]);
      assert.equal(step(victory, { [id]: intent(victory.tick, "right", true) }), victory);
    }
    assert.equal(victories[0].tick, victories[1].tick);
    if (mode === "teams") assert.equal(victories[2].tick, victories[3].tick);
  }
});
