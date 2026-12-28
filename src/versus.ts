import { canSpawn, center, makeTank } from "./arena.js";
import { COLS, HZ, ROWS } from "./model.js";
import type { Mode, State, Tank, Team } from "./model.js";
import { seatsFor, teamFor } from "./modes.js";

// The south half is a 180-degree rotation of the north half.
const NORTH = [
  "X..#.#C#.#..X",
  ".X....#....X.",
  "..*..XXX..*..",
  ".X#.......#X.",
  ".~..X...X..~.",
  "..#...X...#..",
];
const CENTRE = ".X...*.*...X.";
const RESPAWN_TICKS = HZ * 2;
const SHIELD_TICKS = HZ;
const SOUTH_ROW = ROWS - 1;

interface Spawn {
  column: number;
  row: number;
}

export const VERSUS_MAP = [
  ...NORTH,
  CENTRE,
  ...NORTH.slice().reverse().map(row => [...row].reverse().join("").replace("C", "B")),
];

function rotate({ column, row }: Spawn): Spawn {
  return { column: COLS - 1 - column, row: SOUTH_ROW - row };
}

function spawnFor(id: string, team: Team): Spawn {
  const south = { column: id === "p1" || id === "p2" ? 4 : 8, row: SOUTH_ROW };
  return team === "amber" ? south : rotate(south);
}

export function createVersusPlayers(mode: Mode): Tank[] {
  return seatsFor(mode).map(id => {
    const team = teamFor(mode, id);
    if (!team) throw new Error("Versus seat has no team.");
    const { column, row } = spawnFor(id, team);
    const tank = makeTank(id, center(column), center(row), team === "amber" ? "up" : "down", 1);
    return { ...tank, respawnTicks: 0, shieldTicks: 0 };
  });
}

export function queueRespawn(tank: Tank): void {
  tank.lives = 0;
  tank.respawnTicks = RESPAWN_TICKS;
  tank.shieldTicks = 0;
}

function nearestSpawns(home: Spawn, team: Team): Spawn[] {
  const southHome = team === "amber" ? home : rotate(home);
  const centreRow = Math.floor(ROWS / 2);
  const cells: Spawn[] = [];
  for (let row = SOUTH_ROW; row > centreRow; row--) {
    for (let column = 0; column < COLS; column++) cells.push({ column, row });
  }
  const distance = (cell: Spawn) => Math.abs(cell.column - southHome.column) + Math.abs(cell.row - southHome.row);
  cells.sort((a, b) => distance(a) - distance(b));
  return team === "amber" ? cells : cells.map(rotate);
}

function respawn(state: State, tank: Tank): void {
  const team = teamFor(state.mode, tank.id);
  if (!team) return;
  const home = spawnFor(tank.id, team);
  const spot = nearestSpawns(home, team)
    .find(({ column, row }) => canSpawn(state, tank, center(column), center(row)));
  if (!spot) return;
  tank.x = center(spot.column);
  tank.y = center(spot.row);
  tank.dir = team === "amber" ? "up" : "down";
  tank.lives = 1;
  tank.cooldown = 0;
  tank.shieldTicks = SHIELD_TICKS;
}

export function respawnReadyPlayers(state: State): void {
  for (const tank of state.players) {
    if (tank.lives === 0 && tank.respawnTicks === 0) respawn(state, tank);
  }
}

export function resolveVersus(state: State): void {
  const cyanAlive = state.enemyBaseAlive === true;
  if (state.baseAlive && cyanAlive) return;
  if (!state.baseAlive && !cyanAlive) {
    state.phase = "draw";
    return;
  }
  state.phase = "won";
  state.winner = state.baseAlive ? "amber" : "cyan";
}
