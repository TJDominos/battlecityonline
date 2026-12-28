import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { DEFAULT_PACK } from "../.local/tests/stages.js";
import { startOpenRoom } from "../server/local.mjs";
import { AMBER, colorCenter } from "./feedback.mjs";
import { checkStageGallery, expectDemo } from "./openLanding.mjs";
import {
  checkPresence, checkSeats, createProfile, enterLobby, leaveMatch, legacyView,
  queue, returnToLobby, startTable, table, tank, view, viewports, waiting,
} from "./openProfiles.mjs";
import { capture, captureLobby, captureTitle, checkMatchLayout, checkSafeArea, checkTouchBattle, evidence } from "./openViewport.mjs";
import { hold, observe } from "./profile.mjs";
import { driveBaseAttack, retreatToFlanks } from "./upgrade.mjs";

async function checkOptIn(profiles) {
  const { page } = profiles[0];
  for (const profile of profiles) {
    await expectDemo(profile.page);
    await captureTitle(profile);
  }
  await checkStageGallery(profiles[2].page, 7);
  for (const mode of ["solo", "coop"]) {
    await page.locator("#" + mode).click();
    await expect(page.locator("main")).toHaveAttribute("data-mode", mode);
    await expect(page.locator("#campaign-stage")).toContainText("01 / 35");
    await page.locator("#menu").click();
  }
  for (const profile of profiles) assert.deepEqual(profile.requests, []);
  await enterLobby(profiles[0]);
  await checkPresence(profiles.slice(0, 1));
  for (const profile of profiles.slice(1)) await enterLobby(profile);
  await checkPresence(profiles);
  for (const profile of profiles) {
    assert.ok(profile.requests.includes("/__local/session") && profile.requests.includes("/ws/room/"));
    await expect(profile.page.getByRole("combobox", { name: /region/i })).toHaveCount(0);
    await captureLobby(profile);
  }
  console.log("Title, Solo and local co-op make zero room requests. Five opted-in profiles share one lobby.");
}

async function checkQueue(observer) {
  await queue(observer, "teams");
  const canceled = await waiting(observer, observer, "teams", 1, 4);
  await capture(observer, "waiting");
  await observer.page.locator("#lobby-cancel").click();
  await expect(observer.page.locator("#lobby-feedback")).toHaveText("Queue canceled.");
  await expect(observer.page.locator(`#lobby-waiting li[data-table="${canceled}"]`)).toHaveCount(0);

  await queue(observer, "teams");
  const expires = await waiting(observer, observer, "teams", 1, 4);
  assert.notEqual(expires, canceled);
  await expect(observer.page.locator("#lobby-feedback")).toContainText("Waiting room expired", { timeout: 110_000 });
  await expect(observer.page.locator(`#lobby-waiting li[data-table="${expires}"]`)).toHaveCount(0);
  await expect(observer.page.locator('[data-queue-mode="teams"]')).toBeEnabled();
  assert.equal(table(observer), undefined);
  console.log("Queue cancellation and real clock expiry release the waiting room.");
}

async function checkKeyboard(actor, partner, unrelated) {
  const { y, lastFireSeq } = tank(actor, "p1");
  const position = await colorCenter(actor.page, AMBER);
  assert.ok(position, "Amber tank is rendered");
  const unaffected = tank(unrelated, "p1");
  const partnerFire = tank(actor, "p2").lastFireSeq;
  await hold(actor.page, ["KeyW", "Space"], async () => {
    await observe(() => tank(partner, "p1")?.y).toBeLessThan(y);
    await observe(() => tank(partner, "p1")?.lastFireSeq).toBeGreaterThan(lastFireSeq);
    await observe(async () => (await colorCenter(actor.page, AMBER))?.y).toBeLessThan(position.y);
  });
  const after = tank(unrelated, "p1");
  assert.deepEqual([after.x, after.y, after.lastFireSeq], [unaffected.x, unaffected.y, unaffected.lastFireSeq]);
  assert.equal(tank(actor, "p2").lastFireSeq, partnerFire);
}

async function checkReconnect(local, actor, partner, unrelated) {
  const seat = table(actor).seat;
  const id = table(actor).id;
  const identity = view(actor).self.playerId;
  const outer = actor.latest.matchId;
  const previousFrame = actor.latest.tick;
  const earlierTick = table(unrelated).battlefield.tick;
  const pause = expect(partner.page.locator("#room-status")).toContainText("Waiting for a pilot to reconnect");
  local.disconnectPlayer(identity);
  await pause;
  assert.equal(table(unrelated).paused, false);
  await observe(() => table(unrelated)?.battlefield.tick).toBeGreaterThan(earlierTick);
  await observe(() => table(actor)?.paused).toBe(false);
  await observe(() => table(partner)?.paused).toBe(false);
  await expect(partner.page.locator("#room-status")).not.toContainText("Waiting for a pilot");
  await observe(() => actor.latest.tick).toBeGreaterThan(previousFrame);
  assert.ok(view(actor).self.playerId === identity, "Same local session reconnected");
  assert.ok(actor.latest.matchId === outer, "Outer room survived reconnect");
  assert.equal(table(actor).id, id);
  assert.equal(table(actor).seat, seat);
}

async function checkDuelRematch(first, second, observer, oldTable) {
  await first.page.locator("#open-rematch").click();
  const queued = await waiting(first, observer, "duel", 1, 2);
  assert.notEqual(queued, oldTable);
  await expect(second.page.locator("#open-rematch")).toBeEnabled();
  assert.equal(table(second).id, oldTable);
  await second.page.locator("#open-rematch").click();
  await checkSeats([first, second], "duel", queued);
  await expect(first.page.locator("main")).toHaveAttribute("data-phase", "playing");
  assert.equal(table(first).result, undefined);
  assert.ok(table(first).battlefield.players.every(player => player.lastFireSeq === 0), "New duel starts without prior fire input");
  await leaveMatch(first, [second]);
  await returnToLobby(second);
}

async function checkDuels(local, [first, second, third, fourth, observer]) {
  const primary = await startTable([first, second], observer, "duel");
  const parallel = await startTable([third, fourth], observer, "duel");
  assert.notEqual(primary, parallel);
  assert.equal(table(observer), undefined);
  assert.ok(!JSON.stringify(view(first)).includes(parallel));
  assert.ok(!JSON.stringify(view(third)).includes(primary));
  await checkKeyboard(first, second, third);
  await checkReconnect(local, first, second, third);
  await checkMatchLayout(first);
  await checkMatchLayout(second);
  await capture(first, "duel");

  const otherTick = table(third).battlefield.tick;
  await driveBaseAttack([first, second].map(legacyView), "amber");
  for (const profile of [first, second]) {
    await observe(() => table(profile)?.result?.reason).toBe("completed");
    assert.equal(table(profile).result.winner, "amber");
    assert.equal(profile.latest.gameResult.over, false);
  }
  await capture(first, "duel-result");
  await observe(() => table(third)?.battlefield.tick).toBeGreaterThan(otherTick);
  assert.equal(table(third).result, undefined);

  await checkDuelRematch(first, second, observer, primary);
  assert.equal(table(third).id, parallel);
  assert.equal(table(third).result, undefined);
  console.log("Parallel duels isolate input, reconnect, real PvP result, leave and rematch.");
}

async function checkDefense([first, second, third, fourth, observer]) {
  const duelTick = table(third).battlefield.tick;
  await startTable([first, second], observer, "coop", 1);
  await observe(() => table(third)?.battlefield.tick).toBeGreaterThan(duelTick);
  assert.equal(table(third).mode, "duel");
  assert.equal(table(third).result, undefined);
  await leaveMatch(third, [fourth]);
  await returnToLobby(fourth);
  for (const profile of [first, second]) {
    await expect(profile.page.locator("#campaign-stage")).toContainText("01 / 35");
    assert.equal(table(profile).battlefield.campaign.stage, 1);
    assert.equal(table(profile).battlefield.campaign.pack, DEFAULT_PACK);
    await checkMatchLayout(profile);
  }
  await checkTouchBattle(second, first, "p2");
  await checkSafeArea(second);
  await retreatToFlanks([first, second].map(legacyView));
  for (const profile of [first, second]) {
    const timeout = 125_000;
    await expect(profile.page.locator("main")).toHaveAttribute("data-phase", "lost", { timeout });
    await observe(() => table(profile)?.result?.outcome).toBe("lost");
    await expect(profile.page.locator("#mission-title")).toHaveText("Mission lost");
    assert.equal(profile.latest.gameResult.over, false);
  }
  assert.deepEqual(table(first).battlefield, table(second).battlefield);
  await capture(second, "defense-result");
  await returnToLobby(first);
  assert.equal(table(second).result.outcome, "lost");
  await returnToLobby(second);
  console.log("Two-player campaign uses built-in stage 1, accepts simultaneous touch move/fire, and reports the same real loss.");
}

async function checkFourSeatModes(profiles) {
  const [observer, ...players] = profiles;
  await startTable(players, observer, "coop4", 1);
  for (const profile of players) {
    await expect(profile.page.locator("#campaign-stage")).toContainText("01 / 35");
    await expect(profile.page.locator("#enemies")).toHaveText("24");
    await checkMatchLayout(profile);
    await capture(profile, "coop4");
  }
  const third = players[2];
  await third.page.locator("#open-match-title").click();
  await expect(third.page.locator("#open-match-pilots li")).toHaveCount(4);
  await expect(third.page.locator("#open-match-pilots b").filter({ hasText: "· You" }))
    .toHaveText(view(third).self.alias + " · You");
  await leaveMatch(players[0], players.slice(1));
  for (const profile of players.slice(1)) await returnToLobby(profile);

  await startTable(players, observer, "teams");
  for (const profile of players) {
    await expect(profile.page.locator("#campaign-stage")).toBeHidden();
    assert.equal(table(profile).battlefield.players.length, 4);
  }
  await leaveMatch(players[0], players.slice(1));
  for (const profile of players.slice(1)) await returnToLobby(profile);
  console.log("Four-player defense and 2v2 allocate four sequential seats and remain independent.");
}

async function reserveLocalSeat(origin) {
  const headers = { Origin: origin };
  const session = await fetch(origin + "/__local/session", { method: "POST", headers });
  assert.equal(session.status, 200);
  await session.body.cancel();
  const response = await fetch(origin + "/api/match", {
    method: "POST",
    headers: { ...headers, Cookie: session.headers.get("set-cookie").split(";")[0], "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(response.status, 200);
  await response.body.cancel();
}

async function checkCapacity(browser, origin, active) {
  await Promise.all(Array.from({ length: 16 - active }, () => reserveLocalSeat(origin)));
  const extra = await createProfile(browser, origin, viewports[0]);
  try {
    await extra.page.locator("#open-lobby").click();
    const state = extra.page.locator("#lobby-connection");
    await expect(state).toHaveAttribute("data-connection", "error");
    const notice = extra.page.locator("#lobby-feedback");
    await expect(notice).toContainText(/all 16 seats are reserved|room is full/i);
    await expect(notice).toContainText(/20 seconds after everyone leaves/i);
    await expect(extra.page.locator("#lobby-roster")).toBeEmpty();
    await expect(extra.page.locator("#lobby-empty-pilots")).toHaveText("Open Room presence unavailable.");
    await expect(extra.page.locator("#lobby-retry")).toBeVisible();
    await capture(extra, "capacity");
  } finally {
    await extra.context.close();
  }
  console.log("A seventeenth local profile receives the capacity message and retry action.");
}

async function run(browser, local) {
  const profiles = [];
  try {
    for (const viewport of viewports) profiles.push(await createProfile(browser, local.origin, viewport));
    await checkOptIn(profiles);
    const [first, , , , observer] = profiles;
    const outer = first.latest.matchId;
    await Promise.all([
      checkQueue(observer),
      (async () => {
        await checkDuels(local, profiles);
        await checkDefense(profiles);
      })(),
    ]);
    await checkFourSeatModes(profiles);
    await checkPresence(profiles);
    assert.ok(profiles.every(profile => profile.latest.matchId === outer), "All tables kept the original outer room");
    await checkCapacity(browser, local.origin, profiles.length);
    await observer.page.locator("#lobby-back").click();
    await expect(observer.page.locator("#open-lobby")).toBeVisible();
    await expectDemo(observer.page);
    await expect(first.page.locator("#lobby-online")).toHaveText("4");
    for (const profile of profiles) assert.deepEqual(profile.errors, []);
  } finally {
    await Promise.all(profiles.map(profile => profile.context.close()));
  }
}

await mkdir(evidence, { recursive: true });
const local = await startOpenRoom();
let browser;
try {
  browser = await chromium.launch();
  await run(browser, local);
  console.log("Open Room browser proof passed.");
} finally {
  try {
    await browser?.close();
  } finally {
    await local.close();
  }
}
