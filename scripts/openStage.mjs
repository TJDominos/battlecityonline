import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { createGameServer } from "#server-sdk";
import { roomGame } from "../.local/host/server/game.js";
import { openGame } from "../.local/host/server/openRoom.js";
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

function queue(views, playerId, fields) {
  return { playerId, data: { type: "queue", revision: views[playerId].self.revision, mode: "coop", ...fields } };
}

function tick(origin, { state }, inputs) {
  const tick = state.tick + 1;
  return post(origin, "tick", { state, players, ctx: { tick, elapsedSeconds: tick / HZ, inputs } });
}

test("the legacy room manifest uses the current game title", async () => {
  assert.equal((await roomGame("coop").manifest()).title, "Battle City Online");
});

test("Open Room SDK snapshots expose the built-in selected stage to participants only", async () => {
  const pack = alternatePack();
  const server = createGameServer(openGame(), { port: 0, host: "127.0.0.1" }, { gameId: "stage-test" });
  await once(server, "listening");
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    const manifest = await (await fetch(`${origin}/manifest`)).json();
    assert.equal(manifest.title, "Battle City Online");
    const launched = await post(origin, "init", {
      gameId: "stage-test", matchId: "private-stage-test", matchSeq: 1, players,
      options: { pack, stage: 20 },
    });
    const rejected = await tick(origin, launched, [queue(launched.playerViews, captain, { stage: 7, pack })]);
    assert.equal(rejected.playerViews[captain].self.status, "idle");
    const waiting = await tick(origin, rejected, [queue(rejected.playerViews, captain, { stage: 7 })]);
    const waitingTable = waiting.playerViews[observer].waitingRooms[0];
    assert.equal(waitingTable.stage, 7);
    assert.equal(waiting.playerViews[captain].self.queuedStage, waitingTable.stage);
    const joined = await tick(origin, waiting, [queue(waiting.playerViews, wingman, {})]);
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
