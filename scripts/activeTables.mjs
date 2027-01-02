import assert from "node:assert/strict";
import { test } from "node:test";
import { openGame } from "../.local/host/server/openRoom.js";
import { isLobbyActiveTables, OPEN_CAPACITY } from "../.local/host/src/lobbyContract.js";
import { HZ } from "../.local/host/src/model.js";

const players = [
  "duel-left", "duel-right", "coop-left", "coop-right", "team-one", "team-two",
  "team-three", "team-four", "waiting-pilot", "lobby-observer",
];
const [duelLeft, duelRight, coopLeft, coopRight, ...remaining] = players;
const [teamOne, teamTwo, teamThree, teamFour, waiting, observer] = remaining;

function openRoom() {
  const game = openGame();
  const config = { gameId: "privacy-fixture", matchId: "private-room", matchSeq: 1, players };
  let current = game.init(config);
  const view = player => current.playerViews[player];
  return {
    view,
    views: () => current.playerViews,
    async step(...intents) {
      const tick = current.state.tick + 1;
      const inputs = intents.map(([playerId, data]) => ({
        playerId, data: { ...data, revision: view(playerId).self.revision },
      }));
      current = await game.tick({ tick, inputs, elapsedSeconds: tick / HZ }, current.state, players);
    },
    disconnect(id) {
      current = game.onPlayerLeave(id, current.state, players.filter(player => player !== id));
    },
  };
}

test("an observer sees only frozen counts and modes for active subgames", async () => {
  const room = openRoom();
  assert.deepEqual(room.view(observer).activeTables, []);
  await room.step(
    [duelLeft, { type: "queue", mode: "duel" }], [duelRight, { type: "queue", mode: "duel" }],
    [coopLeft, { type: "create", mode: "coop", stage: 3 }],
    [teamOne, { type: "queue", mode: "teams" }], [teamTwo, { type: "queue", mode: "teams" }],
    [teamThree, { type: "queue", mode: "teams" }], [teamFour, { type: "queue", mode: "teams" }],
    [waiting, { type: "create", mode: "coop4", stage: 6 }],
  );
  const duel = room.view(duelLeft).table.id;
  const coop = room.view(coopLeft).self.waitingTableId;
  assert.deepEqual(room.view(observer).activeTables, [{ mode: "duel", participants: 2 }, { mode: "teams", participants: 4 }]);
  await room.step(
    [duelLeft, { type: "leave-match", tableId: duel }],
    [coopRight, { type: "join", tableId: coop }],
  );
  const summaries = [{ mode: "coop", participants: 2 }, { mode: "teams", participants: 4 }];
  assert.deepEqual(room.view(observer).waitingRooms.map(table => [table.mode, table.stage]), [["coop4", 6]]);
  assert.equal(room.view(duelRight).table.result.reason, "left");
  assert.equal(room.view(coopRight).table.id, coop);
  assert.equal(room.view(coopRight).table.seat, "p2");
  assert.equal(room.view(coopRight).table.battlefield.seed, 0);
  assert.equal(room.view(observer).table, undefined);
  assert.equal(room.view("unassigned-pilot"), undefined);
  for (const view of Object.values(room.views())) {
    // Deep comparison also rejects accidental fields containing IDs, maps, results or seat state.
    assert.deepEqual(view.activeTables, summaries);
  }
  room.disconnect(coopRight);
  assert.equal(room.view(coopRight), undefined);
  assert.equal(room.view(coopLeft).table.paused, true);
  assert.deepEqual(room.view(observer).activeTables, summaries);
});

test("active table wire validation accepts legacy v1 and rejects malformed summaries", () => {
  const duel = { mode: "duel", participants: 2 };
  assert.equal(isLobbyActiveTables(undefined), true);
  assert.equal(isLobbyActiveTables([]), true);
  assert.equal(isLobbyActiveTables([duel, { mode: "coop4", participants: 4 }]), true);
  for (const malformed of [
    null, {}, [null], [{ mode: "solo", participants: 1 }], [{ ...duel, participants: 0 }],
    [{ ...duel, participants: "2" }], [{ ...duel, participants: 4 }],
    [{ ...duel, id: "table-3" }], [{ ...duel, playerId: "hidden" }],
    Array.from({ length: OPEN_CAPACITY + 1 }, () => duel),
  ]) {
    assert.equal(isLobbyActiveTables(malformed), false);
  }
});
