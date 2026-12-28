import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { startOpenRoom } from "../server/local.mjs";
import {
  createProfile, enterLobby, leaveMatch, returnToLobby, startTable, table, view,
} from "./openProfiles.mjs";
import { checkMatchLayout } from "./openViewport.mjs";
import { hold, observe } from "./profile.mjs";

const evidence = ".local/score-ui";
const viewports = [
  { width: 1366, height: 768 }, { width: 360, height: 740 }, { width: 844, height: 390 },
  { width: 768, height: 1024 }, { width: 390, height: 844 },
];
const names = ["Amber", "Cyan", "Jade", "Violet"];
const teamPoints = battlefield => String(battlefield.score).padStart(4, "0");

async function capture({ page, viewport }, label) {
  await page.screenshot({ path: `${evidence}/${label}-${viewport.width}x${viewport.height}.png` });
}

async function verifyRules(page) {
  await page.locator("#show-rules").click();
  const rules = page.locator("#rules-dialog");
  for (const text of ["20 enemies in Solo or pairs", "40 on Stage 1 to 120 on Stage 35", "shell or a grenade",
    "do not award ranking points", "fourth enemy and every fifth", "three pickups", "10 seconds each",
    "Grenade kills do not drop pickups"]) {
    await expect(rules).toContainText(text);
  }
  await rules.getByRole("button", { name: "Close" }).click();
}

async function verifyLocal(profile) {
  const { page } = profile;
  await page.locator("#solo").click();
  await expect(page.locator("#score-label")).toHaveText("Score");
  await expect(page.locator("#score")).toHaveText("0000");
  await expect(page.locator("#coop-scores")).toBeHidden();
  await page.locator("#menu").click();
  await page.locator("#coop").click();
  await expect(page.locator("#coop-scores dt")).toHaveText(["P1 points", "P2 points"]);
  await expect(page.locator("#coop-scores dd")).toHaveText(["0", "0"]);
  await expect(page.locator("#touch-controls .touch-pad")).toHaveCount(2);
  await checkMatchLayout(profile);
  const hud = await page.locator(".hud > div:not([hidden])").evaluateAll(cards => cards.map(card => ({
    top: card.querySelector("strong").getBoundingClientRect().top,
    fits: card.querySelector("span").scrollWidth <= card.querySelector("span").clientWidth,
  })));
  assert.ok(hud.every(cell => cell.fits && Math.abs(cell.top - hud[0].top) < 1), "Narrow HUD labels and numbers align");
  await capture(profile, "local-pair");
  const recap = await page.evaluate(async () => {
    const { renderHud } = await import("/src/hud.ts");
    const { createCampaign } = await import("/src/simulation.ts");
    const state = { ...createCampaign("coop", 1), phase: "lost", score: 400,
      coopScores: { bySeat: { p1: 100, p2: 200 }, unassigned: 100 } };
    renderHud(state, "coop");
    return [...document.querySelectorAll("#coop-final-scores > div")].map(row => [...row.children].map(node => node.textContent));
  });
  assert.deepEqual(recap, [["Amber", "100"], ["Cyan", "200"], ["Unassigned", "100"]]);
  await page.locator("#menu").click();
}

async function verifyLive(profile) {
  const { page } = profile;
  const { seat, battlefield } = table(profile);
  await expect(page.locator("#score-label")).toHaveText("Team score");
  await expect(page.locator("#score")).toHaveText(teamPoints(battlefield));
  const own = page.locator(`#coop-scores [data-seat="${seat}"]`);
  await expect(own.locator("dt")).toHaveText("Your points");
  await expect(own.locator("dd")).toHaveText(battlefield.coopScores.bySeat[seat].toLocaleString());
  await expect(page.locator("#coop-scores > div")).toHaveCount(1);
  await expect(page.locator("#coop-final-scores")).toBeHidden();
  await expect(page.locator("#p1-lives")).toBeVisible();
  await expect(page.locator("#team-lives")).toBeVisible();
  await checkMatchLayout(profile);
}

async function verifyLargeNumbers(profile) {
  const { seat, battlefield } = table(profile);
  const actual = await profile.page.evaluate(async ({ seat, battlefield }) => {
    const { renderHud } = await import("/src/hud.ts");
    const state = { ...battlefield, score: 280_000, remaining: 120, enemies: [],
      coopScores: { bySeat: { ...battlefield.coopScores.bySeat, [seat]: 278_000 }, unassigned: 2_000 } };
    renderHud(state, "coop4", seat, true);
    const selectors = ["#score", "#enemies", "#p1-lives", "#team-lives", "#coop-scores dd"];
    const clipped = [...document.querySelectorAll(selectors.join(","))].filter(node => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const value = range.getBoundingClientRect();
      const cell = node.parentElement.getBoundingClientRect();
      return value.left < cell.left || value.right > cell.right || value.left < 0 || value.right > innerWidth;
    }).map(node => node.textContent);
    const blocked = [...document.querySelectorAll("#touch-controls:not([hidden]) button")].filter(button => {
      const rect = button.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0
        && document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) !== button;
    }).map(button => button.getAttribute("aria-label"));
    const read = selector => document.querySelector(selector).textContent;
    return { clipped, blocked, team: read("#score"), enemies: read("#enemies"),
      own: read(`#coop-scores [data-seat="${seat}"] dd`), unassigned: read('#coop-scores [data-seat="unassigned"] dd') };
  }, { seat, battlefield });
  assert.deepEqual(actual, { clipped: [], blocked: [], team: "280000", enemies: "120", own: "278,000", unassigned: "2,000" });
}

async function verifyRecap(profile, seats) {
  const { page } = profile;
  const { battlefield } = table(profile);
  await expect(page.locator("#coop-scores")).toBeHidden();
  await expect(page.locator("#coop-final-scores dt")).toHaveText(names.slice(0, seats));
  await expect(page.locator("#coop-final-scores dd")).toHaveText(Object.values(battlefield.coopScores.bySeat).map(n => n.toLocaleString()));
  await expect(page.locator("#score")).toHaveText(teamPoints(battlefield));
  assert.ok(await page.locator("#coop-final-scores").evaluate(node => node.scrollWidth <= node.clientWidth));
  await capture(profile, "recap");
}

async function verifyReconnect(host, pilot, partner) {
  const { seat, id } = table(pilot);
  const identity = view(pilot).self.playerId;
  const resume = Promise.withResolvers();
  await pilot.page.routeWebSocket("**/ws/room/**", async socket => {
    await resume.promise;
    socket.connectToServer();
  });
  let frozen;
  try {
    host.disconnectPlayer(identity);
    await expect(partner.page.locator("#room-status")).toContainText("Waiting for a pilot to reconnect");
    const { battlefield, reconnectTicks } = table(partner);
    assert.ok(reconnectTicks > 0);
    frozen = battlefield;
    await observe(() => table(partner)?.reconnectTicks).toBeLessThan(reconnectTicks);
    assert.deepEqual(table(partner).battlefield, frozen);
  } finally {
    resume.resolve();
  }
  await observe(() => table(pilot)?.paused).toBe(false);
  await observe(() => table(pilot)?.battlefield.tick).toBeGreaterThan(frozen.tick);
  assert.equal(view(pilot).self.playerId, identity);
  assert.equal(table(pilot).id, id);
  assert.equal(table(pilot).seat, seat);
  assert.ok(table(pilot).battlefield.coopScores.bySeat[seat] >= frozen.coopScores.bySeat[seat]);
  await verifyLive(pilot);
}

async function verifySquad(host, profiles) {
  const [lead, narrow, landscape, tablet, observer] = profiles;
  const squad = [lead, narrow, landscape, tablet];
  await startTable(squad, observer, "coop4", 35);
  for (const profile of squad) {
    await expect(profile.page.locator("#enemies")).toHaveText("120");
    await verifyLive(profile);
    await capture(profile, "room-squad");
    await verifyLargeNumbers(profile);
  }
  await narrow.page.setViewportSize(observer.viewport);
  await verifyLive({ ...narrow, viewport: observer.viewport });
  await capture({ ...narrow, viewport: observer.viewport }, "room-squad");
  await verifyLargeNumbers(narrow);
  await narrow.page.setViewportSize(narrow.viewport);
  await hold(lead.page, ["Space"], () => observe(() => table(lead)?.battlefield.score, { timeout: 20_000 }).toBeGreaterThan(0));
  assert.ok(table(lead).battlefield.coopScores.bySeat.p1 > 0);
  await verifyReconnect(host, lead, narrow);
  await leaveMatch(tablet, [lead, narrow, landscape]);
  for (const profile of [lead, narrow, landscape]) {
    await verifyRecap(profile, 4);
    await returnToLobby(profile);
  }
}

async function verifyPair([pilot, departing], observer) {
  await startTable([pilot, departing], observer, "coop", 1);
  for (const profile of [pilot, departing]) {
    await verifyLive(profile);
    await expect(profile.page.locator("#enemies")).toHaveText("20");
  }
  await departing.context.close();
  await observe(() => table(pilot)?.result?.reason, { timeout: 25_000 }).toBe("timeout");
  await expect(pilot.page.locator("#mission-text")).toHaveText("A pilot did not reconnect in time.");
  await verifyRecap(pilot, 2);
  await returnToLobby(pilot);
}

async function verifyVersus([pilot, partner], observer) {
  await startTable([pilot, partner], observer, "duel");
  await expect(pilot.page.locator("#score-card")).toBeHidden();
  await expect(pilot.page.locator("#coop-scores")).toBeHidden();
  await expect(pilot.page.locator("#coop-final-scores")).toBeHidden();
  await expect(pilot.page.locator("#respawn-rule")).toHaveText("Unlimited respawns");
  await leaveMatch(pilot, [partner]);
  await returnToLobby(partner);
}

await mkdir(evidence, { recursive: true });
const host = await startOpenRoom();
const profiles = [];
let browser;
try {
  browser = await chromium.launch();
  for (const viewport of viewports) profiles.push(await createProfile(browser, host.origin, viewport));
  const [desktop, narrow, , tablet, phone] = profiles;
  await verifyRules(desktop.page);
  await verifyLocal(narrow);
  for (const profile of profiles) await enterLobby(profile);
  await verifySquad(host, profiles);
  await verifyVersus([desktop, tablet], narrow);
  await verifyPair([phone, tablet], narrow);
  const records = await fetch(`${host.origin}/__local/records`);
  assert.equal(records.status, 200);
  assert.deepEqual((await records.json()).records, [], "Abandoned matches do not create public records");
  for (const profile of profiles) assert.deepEqual(profile.errors, []);
  console.log("Verified live and final co-op points, reconnect, leave, timeout, large scores and touch layouts.");
} finally {
  try {
    await browser?.close();
  } finally {
    await host.close();
  }
}
