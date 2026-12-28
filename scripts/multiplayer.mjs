import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { chromium, expect } from "@playwright/test";
import { startLocalRoom } from "../server/local.mjs";
import {
  checkConnected, checkLayout, checkRecovery, checkWaiting, hold, observe, openPlayer, selectMode, tank,
} from "./profile.mjs";
import { checkDefenseHud, checkDefenseResult, checkReconnectCounters, checkRoomStartingLives } from "./survival.mjs";
import { checkUpgrade, claimCenter, driveBaseAttack, driveDuelRespawn } from "./upgrade.mjs";

const roomSizes = { coop4: 4, duel: 2, teams: 4 };
const testStages = { coop4: "4-player co-op", duel: "1v1", teams: "2v2" };
const landscape = { width: 844, height: 390 };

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
    assert.equal(client.latest.state.battlefield.classic, undefined);
    const team = index % 2 === 0 ? "Amber" : "Cyan";
    const playerName = mode === "teams" ? `${team} ${index < 2 ? 1 : 2}` : team;
    await expect(client.page.locator("#room-status")).toHaveText(`Room connected. You are ${playerName}.`);
    await expect(client.page.locator("#amber-base")).toHaveText("Secure");
    await expect(client.page.locator("#cyan-base")).toHaveText("Secure");
    await expect(client.page.locator(`#${team.toLowerCase()}-base-label`)).toContainText("Your base");
    await expect(client.page.locator("#respawn-rule")).toHaveText("Unlimited respawns");
    await expect(client.page.locator("#respawn-rule")).toBeVisible();
    await expect(client.page.locator("#p1-lives")).toBeHidden();
    await expect(client.page.locator("#team-lives")).toBeHidden();
  }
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
    else await checkDefenseResult(client.page, state, `p${index + 1}`);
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
    assert.ok(state.players.every(player => player.lastFireSeq === 0
      && player.level === 1 && !player.armor && player.rapidTicks === 0 && !player.starShieldTicks));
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
      openPlayer(browser, local.origin, mode, index, mode === "duel" && index === 1 ? landscape : undefined)));
  }
  await Promise.all(Object.values(rooms).map(async ([client]) => {
    await selectMode(client);
    await checkWaiting(client);
  }));
  const firstRoomIds = Object.values(rooms).map(([first]) => first.allocation.roomId);
  assert.equal(new Set(firstRoomIds).size, Object.keys(roomSizes).length);
  return rooms;
}

async function checkCompetitive(local, clients, mode, winner) {
  const match = await fillRoom(clients, true);
  await checkTeamHud(clients, mode);
  await Promise.all(clients.map(checkLayout));
  await checkMovementAndFire(clients, true);
  const claim = await claimCenter(clients, winner === "amber");
  await checkRecovery(local, clients, claim.client);
  await checkUpgrade(clients, claim.client, claim.seat, claim.kind);
  await capture(clients, "center-claim");
  await driveBaseAttack(clients, winner);
  const state = await checkOutcome(clients, winner);
  await capture(clients, "result");
  await rematch(clients, match);
  if (mode === "duel") await driveDuelRespawn(clients);
  console.log(testStages[mode], { winner: state.winner, tick: state.tick, claim: claim.kind, rematch: true });
  return match;
}

async function startSquad(local, squad) {
  const match = await fillRoom(squad, true);
  await checkRoomStartingLives(squad);
  await Promise.all(squad.map(checkLayout));
  await capture(squad, "start");
  await checkMovementAndFire(squad, false);
  await Promise.all(squad.map(client => observe(() => client.latest.state.battlefield.enemies
    .find(enemy => enemy.id === "e4")?.carrier).toBe(true)));
  const spawned = squad[0].latest.state.battlefield.classic.spawned;
  await checkRecovery(local, squad);
  checkReconnectCounters(squad, spawned);
  assert.ok(tank(squad[0], "p1").lastFireSeq > 0, "Reconnect preserves the seat’s fired input");
  await capture(squad, "active");
  await checkDefenseHud(squad[0].page, squad[0].latest.state.battlefield, "p1");
  return match;
}

async function finishSquad(squad, match, started) {
  const state = await checkOutcome(squad);
  await capture(squad, "result");
  await rematch(squad, match);
  await checkRoomStartingLives(squad);
  console.log(testStages.coop4, {
    phase: state.phase, score: state.score, tick: state.tick,
    elapsedSeconds: Math.round((performance.now() - started) / 1000), rematch: true,
  });
}

async function run(browser, local) {
  const rooms = await openRooms(browser, local);
  const started = performance.now();
  try {
    const squad = await startSquad(local, rooms.coop4);
    const duel = await checkCompetitive(local, rooms.duel, "duel", "amber");
    const teams = await checkCompetitive(local, rooms.teams, "teams", "cyan");
    await finishSquad(rooms.coop4, squad, started);
    assert.equal(new Set([duel.matchId, teams.matchId, squad.matchId]).size, 3);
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
