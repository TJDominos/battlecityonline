import assert from "node:assert/strict";
import { COLS, HZ, TILE } from "../.local/host/src/model.js";
import { isVersus } from "../.local/host/src/modes.js";

export const gameId = "settlement-fixture-game";
export const randomSeed = "ab".repeat(32);

// Drive the same authoritative callbacks as a Room checkpoint restore.
export class BattleRoom {
  static async start(game, active, matchId) {
    const current = await game.init({ gameId, matchId, matchSeq: 1, players: active, options: { randomSeed } });
    return new BattleRoom(game, active, current);
  }

  constructor(game, active, current) {
    this.game = game;
    this.active = active;
    this.current = current;
  }

  view(player) {
    return this.current.playerViews[player];
  }

  intent(playerId, type, fields = {}) {
    return { playerId, data: { type, revision: this.view(playerId).self.revision, ...fields } };
  }

  battle(player, dir, fire = false) {
    const { id: tableId, mode, battlefield } = this.view(player).table;
    const input = { dir, fire, seq: battlefield.tick, fireSeq: 0 };
    return this.intent(player, "battle", { tableId, mode, input });
  }

  projectTick(state, inputs) {
    const tick = state.tick + 1;
    return this.game.tick({ tick, elapsedSeconds: tick / HZ, inputs }, state, this.active);
  }

  async step(...inputs) {
    this.current = await this.projectTick(this.current.state, inputs);
  }

  async elapse(ticks) {
    for (let tick = 0; tick < ticks; tick++) await this.step();
  }

  async join(player) {
    this.active = [...this.active, player];
    this.current = await this.game.onPlayerJoin(player, this.current.state, this.active);
  }

  async leave(player) {
    this.active = this.active.filter(id => id !== player);
    this.current = await this.game.onPlayerLeave(player, this.current.state, this.active);
  }

  async startTable(mode, players, stage = 1) {
    if (isVersus(mode)) {
      await this.step(...players.map(player => this.intent(player, "queue", { mode })));
    } else {
      const [host, ...guests] = players;
      await this.step(this.intent(host, "create", { mode, stage }));
      const tableId = this.view(host).self.waitingTableId;
      await this.step(...guests.map(player => this.intent(player, "join", { tableId })));
    }
    assert.equal(this.view(players[0]).table.mode, mode);
    return this.view(players[0]).table.id;
  }
}

const BOARD_SIZE = COLS * TILE;
const REVERSED = { up: "down", left: "right", right: "left" };
const ROUTE_TICK_LIMIT = HZ * 20;

// Same arena route used by driveBaseAttack in upgrade.mjs, stepped without browser timing.
async function driveSegment(room, player, cyan, { dir, axis, target, fire }) {
  const direction = cyan ? REVERSED[dir] : dir;
  for (let ticks = 0; ticks < ROUTE_TICK_LIMIT; ticks++) {
    const { battlefield, seat, result } = room.view(player).table;
    if (result) {
      assert.equal(axis, undefined, "The battle should finish on the final segment");
      return;
    }
    const tank = battlefield.players.find(candidate => candidate.id === seat);
    if (axis && (cyan ? BOARD_SIZE - tank[axis] : tank[axis]) <= target) return;
    await room.step(room.battle(player, direction, fire));
  }
  assert.fail(`Arena route stalled moving ${direction}`);
}

export async function winVersus(room, player, winner) {
  const segments = [
    { dir: "up", axis: "y", target: 10.5 * TILE },
    { dir: "left", axis: "x", target: 2.5 * TILE },
    { dir: "up", axis: "y", target: TILE / 2, fire: true },
    { dir: "right", fire: true },
  ];
  for (const segment of segments) await driveSegment(room, player, winner === "cyan", segment);
  const { battlefield, result } = room.view(player).table;
  assert.equal(result.reason, "completed");
  assert.equal(result.winner, winner);
  const { seat } = room.view(player).table;
  assert.ok(battlefield.players.find(tank => tank.id === seat).lastSeq >= 0);
}

const BATTLE_LIMIT = HZ * 120;
const APPROACH_TICKS = HZ;
const DEFEND_TICKS = HZ * 15;

export async function playDefense(room, players) {
  const [leader] = players;
  const initialDeployment = room.view(leader).table.battlefield.classic.spawned;
  for (let tick = 0; tick < BATTLE_LIMIT; tick++) {
    const { battlefield, result } = room.view(leader).table;
    if (result) {
      assert.ok(battlefield.classic.spawned > initialDeployment, "AI should deploy reinforcements");
      assert.ok(battlefield.players.every(tank => tank.lastSeq === DEFEND_TICKS - 1), "Each player reached simulation");
      assert.deepEqual(result, { reason: "completed", outcome: "lost", winner: null, score: battlefield.score });
      return;
    }
    const inputs = tick < DEFEND_TICKS
      ? players.map(player => room.battle(player, tick < APPROACH_TICKS ? "up" : null, true)) : [];
    await room.step(...inputs);
  }
  assert.fail("The defense did not reach a normal result within two minutes of simulation");
}
