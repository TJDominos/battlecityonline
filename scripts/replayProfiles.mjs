import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { expect } from "@playwright/test";
import { checkPresence, createProfile, enterLobby, leaveMatch, legacyView,
  returnToLobby, startTable, table, tank, view, viewports } from "./openProfiles.mjs";
import { hold, observe } from "./profile.mjs";
import { driveBaseAttack, retreatToFlanks } from "./upgrade.mjs";

const modes = [
  ["coop4", 4, 35],
  ["coop", 2, 1],
  ["duel", 2],
  ["teams", 4],
];

function recordId(profile) {
  return createHash("sha256").update(JSON.stringify([profile.latest.matchId, table(profile).id])).digest("hex");
}

async function connectedProfiles(browser, origin, count) {
  return Promise.all(Array.from({ length: count }, async () => {
    const profile = await createProfile(browser, origin, viewports[0]);
    await enterLobby(profile);
    return profile;
  }));
}

async function startModes(browser, origin) {
  const [watcher] = await connectedProfiles(browser, origin, 1);
  const matches = [];
  for (const [mode, count, stage] of modes) {
    const profiles = await connectedProfiles(browser, origin, count);
    matches.push({ mode, stage, profiles });
  }
  await checkPresence([watcher, ...matches.flatMap(match => match.profiles)]);
  for (const match of matches) {
    await startTable(match.profiles, watcher, match.mode, match.stage);
    match.id = recordId(match.profiles[0]);
  }
  assert.equal(table(watcher), undefined);
  for (const { profiles: [pilot] } of matches) {
    for (const { profiles: [other] } of matches.filter(match => match.profiles[0] !== pilot)) {
      assert.ok(!JSON.stringify(view(pilot)).includes(table(other).id));
    }
  }
  assert.equal(new Set(matches.map(match => match.id)).size, modes.length);
  return { matches, watcher };
}

async function reconnect(local, [pilot, partner], independent) {
  const { id, seat } = table(pilot);
  const identity = view(pilot).self.playerId;
  const outer = pilot.latest.matchId;
  const earlierFrame = pilot.latest.tick;
  const resume = Promise.withResolvers();
  await pilot.page.routeWebSocket("**/ws/room/**", async socket => {
    await resume.promise;
    socket.connectToServer();
  });
  try {
    local.disconnectPlayer(identity);
    await expect(partner.page.locator("#room-status")).toContainText("Waiting for a pilot to reconnect");
    const frozen = table(partner).battlefield.tick;
    const advancing = table(independent).battlefield.tick;
    await observe(() => table(independent)?.battlefield.tick).toBeGreaterThan(advancing + 12);
    assert.equal(table(independent).paused, false);
    assert.equal(table(partner).battlefield.tick, frozen);
  } finally {
    resume.resolve();
  }
  await observe(() => table(pilot)?.paused).toBe(false);
  await observe(() => table(partner)?.paused).toBe(false);
  await observe(() => pilot.latest?.tick).toBeGreaterThan(earlierFrame);
  assert.equal(view(pilot).self.playerId, identity);
  assert.equal(pilot.latest.matchId, outer);
  assert.deepEqual([table(pilot).id, table(pilot).seat], [id, seat]);
}

async function finish(match) {
  const { profiles, mode } = match;
  const timeout = 240_000;
  const [first] = profiles;
  await observe(() => table(first)?.result?.reason, { timeout }).toBe("completed");
  const { result, battlefield } = table(first);
  assert.equal(first.latest.gameResult.over, false);
  for (const profile of profiles) {
    await observe(() => table(profile)?.result?.reason).toBe("completed");
    assert.deepEqual(table(profile).battlefield, battlefield);
    assert.deepEqual(table(profile).result, result);
    assert.deepEqual(profile.errors, []);
  }
  console.log(`Open Room ${mode} completed (${result.winner ?? result.outcome}, tick ${battlefield.tick}).`);
  return { id: match.id, mode, stage: match.stage, result, battlefield };
}

async function fireTowardEnemies(profile) {
  const shot = tank(profile, "p1").lastFireSeq;
  await hold(profile.page, ["KeyW", "Space"], () =>
    observe(() => tank(profile, "p1")?.lastFireSeq).toBeGreaterThan(shot));
}

async function abandon([first, second], watcher, missing) {
  await Promise.all([first, second].map(returnToLobby));
  await startTable([first, second], watcher, "duel");
  const left = recordId(first);
  await leaveMatch(first, [second]);
  await returnToLobby(second);
  await missing(left);
  await startTable([first, second], watcher, "duel");
  const timedOut = recordId(first);
  await second.context.close();
  await observe(() => table(first)?.paused).toBe(true);
  await observe(() => table(first)?.result?.reason, { timeout: 30_000 }).toBe("timeout");
  await missing(timedOut);
  return [left, timedOut];
}

export async function playOpenMatches(browser, local, assertUnpublished) {
  const { matches, watcher } = await startModes(browser, local.origin);
  const [squad, pair, duel, teams] = matches;
  console.log("Four simultaneous matches started across thirteen independent Open Room profiles.");
  const participants = [watcher, ...matches.flatMap(match => match.profiles)];
  const witnesses = participants.map(profile => [
    profile.latest.matchId, view(profile).self.playerId, view(profile).self.alias, table(profile)?.id,
  ].filter(Boolean));
  assert.deepEqual(await assertUnpublished(local.origin, matches.map(match => match.id)), []);
  await reconnect(local, duel.profiles, teams.profiles[0]);
  await fireTowardEnemies(squad.profiles[0]);
  await fireTowardEnemies(pair.profiles[0]);
  await retreatToFlanks(pair.profiles.map(legacyView));
  const [duelRecord, teamsRecord, ...defenseRecords] = await Promise.all([
    finishCompetitive(duel, teams, watcher, local.origin, assertUnpublished),
    finish(teams), finish(squad), finish(pair),
  ]);
  await Promise.all(participants.map(profile => profile.context.close()));
  return { witnesses: witnesses.flat(), records: [...defenseRecords, duelRecord, teamsRecord] };
}

async function finishCompetitive(duel, teams, watcher, origin, assertUnpublished) {
  // Stagger held browser keys so foreground changes cannot interrupt either attack.
  await driveBaseAttack(duel.profiles.map(legacyView), "amber");
  const end = await finish(duel);
  await driveBaseAttack(teams.profiles.map(legacyView), "cyan");
  await abandon(duel.profiles, watcher, id => assertUnpublished(origin, [id]));
  return end;
}
