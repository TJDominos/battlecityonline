import assert from "node:assert/strict";
import { test } from "node:test";
import { openGame } from "../.local/host/server/openRoom.js";
import { reinforcementInterval } from "../.local/host/src/ai.js";
import { center } from "../.local/host/src/arena.js";
import { defenseCount } from "../.local/host/src/classic.js";
import { defeatEnemy, POINTS_PER_ENEMY } from "../.local/host/src/defense.js";
import { seatsFor } from "../.local/host/src/modes.js";
import { isRoomBattlefield, ownBattlefield } from "../.local/host/src/roomSnapshot.js";
import { captureCheckpoint, readCheckpoint } from "../.local/host/src/saveState.js";
import { createCampaign, createState, step } from "../.local/host/src/simulation.js";
import { STAGE_BREAK_TICKS } from "../.local/host/src/stages.js";

const points = POINTS_PER_ENEMY;
const fire = { dir: "up", fire: true, seq: 0, fireSeq: 1 };
const json = value => JSON.parse(JSON.stringify(value));

function tally(state, credits = {}, unassigned = 0) {
  const bySeat = Object.fromEntries(seatsFor(state.mode).map(seat => [seat, credits[seat] ?? 0]));
  assert.deepEqual(state.coopScores, { bySeat, unassigned });
  assert.equal(state.score, Object.values(bySeat).reduce((sum, score) => sum + score, unassigned));
}

function prepared(mode) {
  const state = createState(mode, 29);
  state.classic.freezeTicks = 30;
  return state;
}

function hit(target, owner) {
  return { x: target.x, y: target.y + 12, dir: "up", owner, ...(owner.startsWith("p") ? { level: 1 } : {}) };
}

for (const [mode, shooters, collector] of [["coop", ["p1", "p2"], "p2"], ["coop4", ["p3", "p4"], "p2"]]) {
  test(`${mode} credits each fired shell and the grenade collector`, () => {
    const initial = prepared(mode);
    for (const [index, seat] of shooters.entries()) {
      const tank = initial.players.find(player => player.id === seat);
      Object.assign(tank, { x: initial.enemies[index].x, y: center(1) });
    }
    const launch = step(initial, Object.fromEntries(shooters.map(seat => [seat, fire])));
    assert.deepEqual(launch.bullets.map(bullet => bullet.owner), shooters);
    tally(initial);
    tally(launch);

    const scored = step(launch, {});
    const credits = Object.fromEntries(shooters.map(seat => [seat, points]));
    tally(scored, credits);
    tally(launch);
    assert(isRoomBattlefield(json(scored), mode));

    const { x, y } = scored.players.find(tank => tank.id === collector);
    scored.pickups = [{ x, y, kind: "grenade", ttl: 10 }];
    const collected = step(scored, {});
    assert.equal(collected.enemies.length, 0);
    tally(collected, { ...credits, [collector]: (credits[collector] ?? 0) + points });
    tally(scored, credits);
    assert(isRoomBattlefield(json(collected), mode));
  });
}

test("a shell can score after its shooter dies and simultaneous hits score only once", () => {
  const state = prepared("coop");
  state.players[0].lives = 1;
  const [enemy] = state.enemies;
  state.bullets = [hit(state.players[0], enemy.id), hit(enemy, "p1"), hit(enemy, "p2")];
  const next = step(state, {});
  assert.equal(next.players[0].lives, 0);
  assert.equal(next.enemies.length, 2);
  tally(next, { p1: points });
  tally(step(next, {}), { p1: points });
  tally(state);
  assert(isRoomBattlefield(json(next), "coop"));
});

test("unknown owners and guarded defeats cannot award another pilot points", () => {
  const state = prepared("coop");
  state.bullets = [hit(state.enemies[0], "p3"), hit(state.enemies[1], "constructor")];
  const next = step(state, {});
  tally(next, {}, 2 * points);
  assert(isRoomBattlefield(json(next), "coop"));

  const [enemy] = next.enemies;
  const effects = next.effects.length;
  defeatEnemy(next, enemy);
  defeatEnemy(next, enemy, "p2");
  tally(next, {}, 3 * points);
  assert.equal(next.effects.length, effects + 1);
});

test("a resumed simulation keeps unattributed team points and credits subsequent kills", () => {
  const state = prepared("coop4");
  state.bullets = [hit(state.enemies[0], "p3")];
  const previous = json(step(state, {}));
  delete previous.coopScores;
  assert.equal(isRoomBattlefield(previous, "coop4"), false);
  previous.bullets = [hit(previous.enemies[0], "p4")];
  const resumed = step(previous, {});
  tally(resumed, { p4: points }, points);
  assert(!Object.hasOwn(previous, "coopScores"));
  assert(isRoomBattlefield(json(resumed), "coop4"));
});

function beforeClear(mode) {
  const state = createCampaign(mode);
  const count = defenseCount(mode);
  const [enemy] = state.enemies;
  enemy.id = `e${count}`;
  state.enemies = [enemy];
  state.remaining = 0;
  state.tick = (count - 3) * reinforcementInterval(mode) - 1;
  state.classic.spawned = count;
  state.classic.freezeTicks = 5;
  state.score = (count - 1) * points;
  state.coopScores.bySeat.p1 = points;
  state.coopScores.unassigned = state.score - points;
  state.bullets = [hit(enemy, seatsFor(mode).at(-1))];
  return state;
}

function roomFrame(battlefield) {
  const seats = Object.fromEntries(seatsFor(battlefield.mode).map(seat => [seat, `actor-${seat}`]));
  return json({ tick: battlefield.tick, state: { battlefield, seats }, gameResult: { over: false } });
}

for (const mode of ["coop", "coop4"]) {
  test(`${mode} retains contribution totals through snapshots and the next campaign stage`, () => {
    const cleared = step(beforeClear(mode), {});
    const last = seatsFor(mode).at(-1);
    const credits = { p1: points, [last]: points };
    const unassigned = (defenseCount(mode) - 2) * points;
    const read = state => ownBattlefield(roomFrame(state), `actor-${last}`, mode);
    assert.equal(cleared.campaign.advanceTicks, STAGE_BREAK_TICKS);
    assert.deepEqual(read(cleared), { seat: last, state: cleared });
    tally(cleared, credits, unassigned);
    let state = read(cleared).state;
    for (let tick = 0; tick < STAGE_BREAK_TICKS; tick++) {
      const next = step(state, { [last]: fire });
      assert.deepEqual(read(next), { seat: last, state: next });
      tally(next, credits, unassigned);
      assert.notEqual(next.coopScores.bySeat, state.coopScores.bySeat);
      state = next;
    }
    assert.equal(state.campaign.stage, 2);
    assert.equal(state.campaign.startScore, state.score);
    assert.equal(state.players.at(-1).lastSeq, -1);
  });
}

test("authoritative Open Room resume and result preserve attributed score after JSON serialization", async () => {
  const game = openGame();
  const active = ["host", "guest"];
  const [host, guest] = active;
  let room = game.init({ gameId: "coop-proof", matchId: "fixture", players: active });
  const command = (playerId, data) => ({ playerId, data: { ...data, revision: room.playerViews[playerId].self.revision } });
  const tick = (inputs = [], roster = active) => game.tick({ tick: room.state.tick + 1, inputs }, room.state, roster);
  room = await tick([command(host, { type: "create", mode: "coop", stage: 1 })]);
  const tableId = room.playerViews[guest].waitingRooms[0].id;
  room = await tick([command(guest, { type: "join", tableId })]);
  const battle = room.state.tables[0].round.battlefield;
  const [enemy] = battle.enemies;
  battle.classic.freezeTicks = 5;
  battle.bullets = [hit(enemy, "p2")];
  room = json(await tick());
  const view = id => room.playerViews[id].table;
  const scored = view(host).battlefield;
  tally(scored, { p2: points });
  assert(isRoomBattlefield(scored, "coop"));

  room = json(game.onPlayerLeave(guest, room.state, [host]));
  assert.equal(view(host).paused, true);
  room = json(await tick([], [host]));
  assert.deepEqual(view(host).battlefield, scored);
  room = json(game.onPlayerJoin(guest, room.state, active));
  assert.equal(view(guest).seat, "p2");
  assert.equal(view(guest).paused, false);
  assert.deepEqual(view(guest).battlefield, scored);
  room = json(await tick());
  tally(view(guest).battlefield, { p2: points });

  room = json(await tick([command(guest, { type: "leave-match", tableId })]));
  assert.deepEqual(view(host).result, { reason: "left", outcome: null, winner: null, score: points });
  tally(view(host).battlefield, { p2: points });
  assert(isRoomBattlefield(view(host).battlefield, "coop"));
});

test("snapshots reject malformed or nonconserving co-op ledgers", () => {
  const state = prepared("coop");
  state.bullets = [hit(state.enemies[0], "p1")];
  const valid = json(step(state, {}));
  const corrupt = [
    s => { delete s.coopScores; },
    s => { s.coopScores = null; },
    s => { s.coopScores.bySeat = [points, 0]; },
    s => { s.coopScores.bySeat.p3 = 0; },
    s => { delete s.coopScores.bySeat.p2; },
    s => { delete s.coopScores.unassigned; },
    s => { s.coopScores.extra = 0; },
    s => { s.coopScores.bySeat.p1 = points * 2; },
    s => { s.coopScores.bySeat.p1 = Number.NaN; },
    s => { s.coopScores.bySeat.p1 = "100"; },
    s => { s.coopScores.bySeat.p1 = 50; s.coopScores.unassigned = 50; },
    s => { s.coopScores.bySeat.p2 = -points; s.coopScores.unassigned = points; },
    s => { s.coopScores.bySeat.p1 = Number.MAX_SAFE_INTEGER + 1; },
    s => { s.coopScores.bySeat.p2 = Number.MAX_SAFE_INTEGER - 91; },
    s => { s.coopScores.unassigned = 0.5; },
    s => { s.coopScores.unassigned = Infinity; },
  ];
  assert(isRoomBattlefield(valid, "coop"));
  for (const damage of corrupt) {
    const invalid = structuredClone(valid);
    damage(invalid);
    assert.equal(isRoomBattlefield(invalid, "coop"), false, damage.toString());
    assert.equal(ownBattlefield(roomFrame(invalid), "actor-p1", "coop"), undefined, damage.toString());
  }
});

test("Solo saves and PvP snapshots keep their existing score format", () => {
  const solo = prepared("solo");
  solo.bullets = [hit(solo.enemies[0], "p1")];
  const scored = step(solo, {});
  assert.equal(scored.score, points);
  assert(!Object.hasOwn(scored, "coopScores"));
  assert.deepEqual(readCheckpoint(json(captureCheckpoint(scored).input)), scored);
  assert.equal(captureCheckpoint({ ...scored, coopScores: { bySeat: { p1: points }, unassigned: 0 } }), undefined);
  for (const mode of ["duel", "teams"]) {
    const state = step(createCampaign(mode), { p1: fire });
    assert.equal(state.score, 0);
    assert(!Object.hasOwn(state, "coopScores"));
    assert(isRoomBattlefield(json(state), mode));
    assert.equal(isRoomBattlefield({ ...state, coopScores: undefined }, mode), false);
  }
});
