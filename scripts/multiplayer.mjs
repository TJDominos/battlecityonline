import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { chromium, expect } from "@playwright/test";
import { startLocalRoom } from "../server/local.mjs";
import {
  checkConnected, checkLayout, checkRecovery, checkWaiting, hold, observe, openPlayer, selectMode, tank,
} from "./profile.mjs";

const roomSizes = { coop4: 4, duel: 2, teams: 4 };
const testStages = { coop4: "4-player co-op", duel: "1v1", teams: "2v2" };

async function fillRoom(clients, firstWaiting = false) {
  for (const [index, client] of clients.entries()) {
    if (index === 0 && firstWaiting) continue;
    await selectMode(client);
    if (index < clients.length - 1) await checkWaiting(client);
  }
  return checkConnected(clients);
}

async function checkMovementAndFire(clients, versus) {
  for (const [index, client] of clients.entries()) {
    const seat = "p" + (index + 1);
    const observer = clients[(index + 1) % clients.length];
    const before = tank(client, seat);
    const down = versus && index % 2 === 1;
    await hold(client.page, [down ? "ArrowDown" : "KeyW"], async () => {
      const movement = observe(() => tank(observer, seat)?.y);
      if (down) await movement.toBeGreaterThan(before.y);
      else await movement.toBeLessThan(before.y);
    });
    await hold(client.page, ["Space"], async () => {
      await observe(() => tank(observer, seat)?.lastFireSeq).toBeGreaterThan(before.lastFireSeq);
    });
    await observe(() => tank(client, seat)?.lastFireSeq).toBeGreaterThan(before.lastFireSeq);
  }
}

async function checkTeamHud(clients, mode) {
  for (const [index, client] of clients.entries()) {
    const team = index % 2 === 0 ? "Amber" : "Cyan";
    const playerName = mode === "teams" ? `${team} ${index < 2 ? 1 : 2}` : team;
    await expect(client.page.locator("#room-status")).toHaveText(`Room connected. You are ${playerName}.`);
    await expect(client.page.locator("#amber-base")).toHaveText("Secure");
    await expect(client.page.locator("#cyan-base")).toHaveText("Secure");
    await expect(client.page.locator(`#${team.toLowerCase()}-base-label`)).toContainText("Your base");
  }
}

async function driveBaseAttack(clients, winner) {
  const amber = winner === "amber";
  const player = clients[amber ? 0 : 1];
  const seat = amber ? "p1" : "p2";
  const forward = amber ? "KeyW" : "KeyS";
  await hold(player.page, [forward], async () => {
    const y = observe(() => tank(player, seat)?.y);
    if (amber) await y.toBeLessThanOrEqual(336);
    else await y.toBeGreaterThanOrEqual(80);
  });
  await hold(player.page, [amber ? "KeyD" : "KeyA"], async () => {
    const x = observe(() => tank(player, seat)?.x);
    if (amber) await x.toBeGreaterThanOrEqual(208);
    else await x.toBeLessThanOrEqual(208);
  });
  await hold(player.page, [forward, "Space"], async () => {
    await expect(player.page.locator("main")).toHaveAttribute("data-phase", "won", { timeout: 20_000 });
  });
}

async function checkOutcome(clients, winner) {
  const versus = winner !== undefined;
  const phase = versus ? "won" : /^(won|lost)$/;
  await Promise.all(clients.map(client => expect(client.page.locator("main"))
    .toHaveAttribute("data-phase", phase, { timeout: 125_000 })));
  const frame = clients[0].latest;
  const state = frame.state.battlefield;
  for (const [index, client] of clients.entries()) {
    assert.deepEqual(client.latest.state.battlefield, state);
    assert.deepEqual(client.latest.gameResult, frame.gameResult);
    assert.equal(client.latest.gameResult.over, true);
    if (versus) await checkBaseOutcome(client, index, state, winner);
    else {
      const title = state.phase === "won" ? "Depot defended" : "Mission lost";
      await expect(client.page.locator("#mission-title")).toHaveText(title);
      await expect(client.page.locator("#score")).toHaveText(String(state.score).padStart(4, "0"));
    }
  }
  return state;
}

async function checkBaseOutcome(client, index, state, winner) {
  assert.equal(state.winner, winner);
  const team = index % 2 === 0 ? "amber" : "cyan";
  const { page } = client;
  await expect(page.locator("#mission-title")).toHaveText(winner === team ? "Victory" : "Defeat");
  await expect(page.locator("#amber-base")).toHaveText(winner === "amber" ? "Secure" : "Lost");
  await expect(page.locator("#cyan-base")).toHaveText(winner === "cyan" ? "Secure" : "Lost");
}

async function rematch(clients, previous) {
  const ids = clients.map(client => client.allocation.playerId);
  await Promise.all(clients.map(async client => {
    await client.page.locator("#menu").click();
    client.latest = undefined;
    client.allocation = undefined;
  }));
  const next = await fillRoom(clients);
  assert.notEqual(next.matchId, previous.matchId);
  assert.notEqual(next.roomId, previous.roomId);
  assert.deepEqual(clients.map(client => client.allocation.playerId), ids);
  for (const client of clients) {
    const state = client.latest.state.battlefield;
    assert.equal(state.phase, "playing");
    assert.equal(state.score, 0);
    assert.ok(state.players.every(player => player.lastFireSeq === 0));
    assert.deepEqual(client.errors, []);
  }
}

async function capture(clients, stage) {
  await Promise.all(clients.map((client, index) => client.page.screenshot({
    path: `.local/ironwood-${client.mode}-${stage}-p${index + 1}.png`,
  })));
}

async function openRooms(browser, local) {
  const rooms = {};
  for (const [mode, count] of Object.entries(roomSizes)) {
    rooms[mode] = await Promise.all(Array.from({ length: count }, (_, index) =>
      openPlayer(browser, local.origin, mode, index)));
  }
  await Promise.all(Object.values(rooms).map(async ([client]) => {
    await selectMode(client);
    await checkWaiting(client);
  }));
  const firstRoomIds = Object.values(rooms).map(([first]) => first.allocation.roomId);
  assert.equal(new Set(firstRoomIds).size, Object.keys(roomSizes).length);
  return rooms;
}

async function run(browser, local) {
  const rooms = await openRooms(browser, local);
  const started = performance.now();
  const matches = {};
  try {
    for (const [mode, clients] of Object.entries(rooms)) {
      matches[mode] = await fillRoom(clients, true);
      await Promise.all(clients.map(checkLayout));
      await capture(clients, "start");
    }
    assert.equal(new Set(Object.values(matches).map(match => match.matchId)).size, 3);
    await checkMovementAndFire(rooms.coop4, false);
    await expect(rooms.coop4[2].page.locator("#team-lives")).toBeVisible();
    for (const [mode, winner] of [["duel", "amber"], ["teams", "cyan"]]) {
      const group = rooms[mode];
      await checkTeamHud(group, mode);
      await checkMovementAndFire(group, true);
      await checkRecovery(local, group);
      await driveBaseAttack(group, winner);
      const state = await checkOutcome(group, winner);
      await capture(group, "result");
      await rematch(group, matches[mode]);
      console.log(testStages[mode], { winner: state.winner, tick: state.tick, rematch: true });
    }
    const squad = rooms.coop4;
    await checkRecovery(local, squad);
    const state = await checkOutcome(squad);
    await capture(squad, "result");
    await rematch(squad, matches.coop4);
    console.log(testStages.coop4, {
      phase: state.phase, score: state.score, tick: state.tick,
      elapsedSeconds: Math.round((performance.now() - started) / 1000), rematch: true,
    });
  } finally {
    await Promise.all(Object.values(rooms).flat().map(client => client.context.close()));
  }
}

await mkdir(".local", { recursive: true });
const local = await startLocalRoom();
let browser;
try {
  browser = await chromium.launch();
  await run(browser, local);
  console.log("Mode isolation, distinct browser profiles, keyboard controls, reconnect, results and rematches passed.");
} finally {
  await browser?.close();
  await local.close();
}
