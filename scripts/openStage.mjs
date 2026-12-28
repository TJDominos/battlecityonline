import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { createGameServer } from "#server-sdk";
import { roomGame } from "../.local/host/server/game.js";
import { openGame } from "../.local/host/server/openRoom.js";
import { selectStage } from "../.local/host/server/selection.js";
import { HZ } from "../.local/host/src/model.js";
import { isRoomBattlefield } from "../.local/host/src/roomSnapshot.js";
import { DEFAULT_PACK, STAGE_COUNT, registerStagePack, stageTiles } from "../.local/host/src/stages.js";

const players = ["captain", "wingman", "observer"];
const [captain, wingman, observer] = players;

function alternatePack() {
  return registerStagePack({
    version: 1,
    stages: Array.from({ length: STAGE_COUNT }, (_, index) => ({
      id: `Alternate ${index + 1}`,
      header: " ".repeat(20),
      tiles: stageTiles((index + 1) % STAGE_COUNT + 1),
    })),
  });
}

async function post(origin, endpoint, data) {
  const response = await fetch(`${origin}/${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  assert.equal(response.status, 200);
  return response.json();
}

function intent({ playerViews }, playerId, type, fields) {
  return { playerId, data: { type, revision: playerViews[playerId].self.revision, ...fields } };
}

function tick(origin, { state }, inputs) {
  const tick = state.tick + 1;
  return post(origin, "tick", { state, players, ctx: { tick, elapsedSeconds: tick / HZ, inputs } });
}

test("the legacy room manifest uses the current game title", async () => {
  assert.equal((await roomGame("coop").manifest()).title, "Tank Battle Online");
});

test("random stage selection is repeatable and responds to server identity and seed", () => {
  const room = { gameId: "stage-test", matchId: "match-1", options: { randomSeed: "aa".repeat(32) } };
  const stages = source => Array.from({ length: STAGE_COUNT }, (_, index) =>
    selectStage("random", source, `table-${index + 1}`));
  const first = stages(room);
  assert(first.every(stage => Number.isInteger(stage) && stage >= 1 && stage <= STAGE_COUNT));
  assert(new Set(first).size > 1);
  assert.deepEqual(stages(structuredClone(room)), first);
  assert.notDeepEqual(stages({ ...room, options: { randomSeed: "bb".repeat(32) } }), first);
  assert.notDeepEqual(stages({ ...room, matchId: "match-2" }), first);
  assert.notDeepEqual(stages({ ...room, gameId: "stage-test-2" }), first);
});

test("Open Room SDK snapshots expose the built-in selected stage to participants only", async () => {
  const pack = alternatePack();
  const server = createGameServer(openGame(), { port: 0, host: "127.0.0.1" }, { gameId: "stage-test" });
  await once(server, "listening");
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    const manifest = await (await fetch(`${origin}/manifest`)).json();
    assert.equal(manifest.title, "Tank Battle Online");
    const launched = await post(origin, "init", {
      gameId: "stage-test", matchId: "private-stage-test", matchSeq: 1, players,
      options: { pack, stage: 20 },
    });
    const invalid = intent(launched, captain, "create", { mode: "coop", stage: 7, pack });
    const rejected = await tick(origin, launched, [invalid]);
    assert.equal(rejected.playerViews[captain].self.status, "idle");
    const waiting = await tick(origin, rejected, [intent(rejected, captain, "create", { mode: "coop", stage: 7 })]);
    const waitingTable = waiting.playerViews[observer].waitingRooms[0];
    assert.equal(waitingTable.stage, 7);
    assert.equal(waiting.playerViews[captain].self.queuedStage, waitingTable.stage);
    const joined = await tick(origin, waiting, [intent(waiting, wingman, "join", { tableId: waitingTable.id })]);
    const view = joined.playerViews[wingman];
    assert.equal(view.table.id, waitingTable.id);
    assert.equal(view.table.stage, 7);
    assert.equal(view.table.seat, "p2");
    assert(!Object.hasOwn(view.self, "queuedStage"));
    const { battlefield } = view.table;
    assert.equal(battlefield.campaign.stage, 7);
    assert.equal(battlefield.campaign.pack, DEFAULT_PACK);
    assert.equal(battlefield.seed, 0);
    assert.deepEqual(battlefield.tiles, stageTiles(7));
    assert.notDeepEqual(battlefield.tiles, stageTiles(7, pack));
    assert(isRoomBattlefield(battlefield, "coop"));
    assert.equal(joined.playerViews[observer].table, undefined);
    assert.deepEqual(joined.playerViews[observer].waitingRooms, []);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test("Open Room SDK resolves a random stage once and retains it through a replacement seat and rematch", async () => {
  const server = createGameServer(openGame(), { port: 0, host: "127.0.0.1" }, { gameId: "stage-test" });
  await once(server, "listening");
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    const config = { gameId: "stage-test", matchId: "random-stage-test", matchSeq: 1, players,
      options: { randomSeed: "ef".repeat(32) } };
    const initial = await post(origin, "init", config);
    const create = intent(initial, captain, "create", { mode: "coop", stage: "random" });
    const [first, replay] = await Promise.all([tick(origin, initial, [create]), tick(origin, initial, [create])]);
    const { id, stage } = first.playerViews[observer].waitingRooms[0];
    assert.equal(stage, selectStage("random", config, id));
    assert.equal(replay.playerViews[observer].waitingRooms[0].stage, stage);
    const joined = await tick(origin, first, [intent(first, wingman, "join", { tableId: id })]);
    assert.equal(joined.playerViews[wingman].table.stage, stage);
    assert.deepEqual(joined.playerViews[wingman].table.battlefield.tiles, stageTiles(stage));
    const left = await tick(origin, joined, [intent(joined, wingman, "leave-match", { tableId: id })]);
    const rematch = await tick(origin, left, [intent(left, captain, "rematch", { tableId: id })]);
    const waiting = rematch.playerViews[observer].waitingRooms[0];
    assert.notEqual(waiting.id, id);
    assert.equal(waiting.stage, stage);
    const replacement = await tick(origin, rematch, [intent(rematch, observer, "join", { tableId: waiting.id })]);
    assert.equal(replacement.playerViews[observer].table.id, waiting.id);
    assert.equal(replacement.playerViews[observer].table.stage, stage);
    assert.equal(replacement.playerViews[observer].table.seat, "p2");
    assert.equal(replacement.playerViews[wingman].table.id, id);
    assert.equal(replacement.playerViews[wingman].table.result.reason, "left");
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
