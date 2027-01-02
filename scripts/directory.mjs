import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium, expect } from "@playwright/test";
import { checkPaging, checkResponsive, checkScheduledRefresh } from "./directoryViews.mjs";
import { guardTraffic } from "./hybridHost.mjs";
import { startHarness } from "./shell.mjs";

const activityMethod = "lobby.getActivity";
const matchesMethod = "lobby.listMatches";
const scope = "directory-fixture:public";
const cursor = "fixture_page_2";
const playerId = index => index.toString(16).padStart(64, "0");
const reference = "2".repeat(32);
const fixtureNames = ["Orchid Pilot", null, playerId(3)];
const activity = {
  onlineCount: 37,
  players: Array.from({ length: 20 }, (_, index) => ({
    playerId: playerId(index + 1),
    displayName: index < fixtureNames.length ? fixtureNames[index] : `Fixture Pilot ${index + 1}`,
    avatarUrl: null,
  })),
};
const matches = {
  matches: [
    { reference, label: "Depot Patrol", occupancy: 3, joinability: "request" },
    { reference: "3".repeat(32), label: "Ridge Patrol", joinability: "full" },
  ],
  nextCursor: cursor,
};
const pageTwo = { matches: [{ reference: "4".repeat(32), label: "Quarry Patrol", occupancy: 0 }] };
const desktop = { width: 1366, height: 768 };

async function mountDirectory(t, browser, harness, options = {}) {
  const context = await browser.newContext({ viewport: desktop, serviceWorkers: "block" });
  t.after(() => context.close());
  const traffic = await guardTraffic(context, harness, false);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.clock.install();
  await page.goto(harness.shell.href);
  await page.waitForFunction(() => globalThis.mountGame);
  const source = options.sdkFixture ? harness.game : harness.app;
  await page.evaluate(({ app, options, activity, matches, cursor, pageTwo, scope }) => {
    hybridHost.setScope(scope);
    hybridHost.setActivity(activity);
    hybridHost.setMatchPage(undefined, matches);
    hybridHost.setMatchPage(cursor, pageTwo);
    for (const method of options.hold ?? []) hybridHost.hold(method);
    mountGame(app, { mixed: true, scope, showActivity: true, showMatches: true, ...options });
  }, { app: source.href, options, activity, matches, cursor, pageTwo, scope });

  const frame = page.frameLocator("iframe");
  if (!options.sdkFixture) {
    await expect(frame.locator("#arena canvas")).toHaveAttribute("role", "img", { timeout: 10_000 });
  }
  const events = () => page.evaluate(() => hybridHost.events);
  return {
    page, frame, traffic, errors, events,
    hold: method => page.evaluate(key => hybridHost.hold(key), method),
    release: (method, outcome) => page.evaluate(
      ({ key, value }) => hybridHost.release(key, value), { key: method, value: outcome },
    ),
  };
}

async function assertPassive({ events, traffic, errors }) {
  assert.deepEqual(traffic, { requests: [], sockets: [] });
  assert.deepEqual(errors, []);
  assert.deepEqual((await events()).filter(event => event.method.startsWith("room.")), []);
}

async function checkFirstPage({ frame }) {
  await expect(frame.locator("#lobby-pilots-title")).toHaveText("Online players");
  await expect(frame.locator("#lobby-online")).toHaveText("37");
  await expect(frame.locator("#lobby-empty-pilots")).toHaveText("Showing 20 of 37 players.");
  await expect(frame.locator("#lobby-roster li")).toHaveCount(20);
  await expect(frame.locator("#lobby-roster li").first()).toHaveText("Orchid Pilot");
  await expect(frame.locator("#lobby-roster li").nth(1)).toHaveText("Pilot");
  await expect(frame.locator("#lobby-roster li").nth(2)).toHaveText("Pilot");
  await expect(frame.locator("#lobby-rooms-title")).toHaveText("Public matches");
  const rows = frame.locator("#public-matches li");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).locator("span")).toHaveText("3 pilots · Entry by request");
  await expect(rows.nth(1).locator("span")).toHaveText("Full");
  await expect(frame.locator("#public-matches").locator("button, a")).toHaveCount(0);

  const forbidden = [...activity.players.map(player => player.playerId), reference, cursor, scope, "Copper Comet"];
  const markup = await frame.locator("#lobby").evaluate(lobby => lobby.outerHTML);
  assert.equal(forbidden.some(value => markup.includes(value)), false);
}

async function checkPartial(journey, blockedMethod) {
  const { frame, events } = journey;
  if (blockedMethod === activityMethod) {
    await expect(frame.locator("#lobby-empty-pilots")).toContainText("unavailable");
    await expect(frame.locator("#lobby-online")).toHaveText("—");
    await expect(frame.locator("#public-matches")).toContainText("Depot Patrol");
  } else {
    await expect(frame.locator("#public-match-status")).toContainText("unavailable");
    await expect(frame.locator("#lobby-roster")).toContainText("Orchid Pilot");
  }
  assert.equal((await events()).some(event => event.method === blockedMethod), false);
  await assertPassive(journey);
}

async function checkDenialAndEmpty(journey) {
  const { frame, release, hold, events } = journey;
  await expect(frame.locator("#lobby-empty-pilots")).toContainText("Loading");
  await expect(frame.locator("#public-matches")).toContainText("Depot Patrol");
  await release(activityMethod, { error: "LOBBY_CONTEXT_DENIED" });
  await expect(frame.locator("#lobby-empty-pilots")).toHaveText("You do not have access to online players.");
  await expect(frame.locator("#lobby-online")).toHaveText("—");
  await expect(frame.locator("#lobby-roster li")).toHaveCount(0);
  await expect(frame.locator("#public-matches")).toContainText("Depot Patrol");

  await hold(activityMethod);
  await hold(matchesMethod);
  await frame.locator("#directory-refresh").click();
  await expect.poll(async () => (await events()).filter(event => event.method === matchesMethod).length).toBe(2);
  await release(activityMethod, { onlineCount: 0, players: [] });
  await release(matchesMethod, { error: "LOBBY_CONTEXT_DENIED" });
  await expect(frame.locator("#lobby-online")).toHaveText("0");
  await expect(frame.locator("#lobby-empty-pilots")).toHaveText("No players online.");
  await expect(frame.locator("#public-matches li")).toHaveCount(0);
  await expect(frame.locator("#public-match-status")).toHaveText("You do not have access to public matches.");
  await assertPassive(journey);
}

async function checkFailureRecovery(journey) {
  const { frame, hold, release } = journey;
  await expect(frame.locator("#lobby-roster")).toContainText("Orchid Pilot");
  await expect(frame.locator("#public-match-status")).toContainText("Loading");
  await release(matchesMethod, { error: "LOBBY_DIRECTORY_UNAVAILABLE" });
  await expect(frame.locator("#public-match-status")).toContainText("Try Refresh");
  await expect(frame.locator("#lobby-roster")).toContainText("Orchid Pilot");

  await hold(activityMethod);
  await hold(matchesMethod);
  await frame.locator("#directory-refresh").click();
  await expect(frame.locator("#public-match-status")).toContainText("Loading");
  await release(activityMethod, { onlineCount: 4, players: [] });
  await release(matchesMethod, { matches: [] });
  await expect(frame.locator("#lobby-online")).toHaveText("4");
  await expect(frame.locator("#lobby-empty-pilots")).toHaveText("No public profiles available.");
  await expect(frame.locator("#public-match-status")).toHaveText("No public matches.");
  await assertPassive(journey);
}

async function checkCancellation(journey) {
  const { frame, page, hold, release, events } = journey;
  await expect(frame.locator("#public-matches")).toContainText("Depot Patrol");
  await hold(activityMethod);
  await hold(matchesMethod);
  await frame.locator("#directory-refresh").click();
  await expect.poll(async () => (await events()).filter(event => event.method === matchesMethod).length).toBe(2);
  await frame.locator("#solo").click();
  await expect(frame.locator("main")).toHaveAttribute("data-mode", "solo");
  await expect.poll(async () => (await events()).filter(event => event.method.endsWith(".aborted"))
    .map(event => event.method).sort()).toEqual([`${activityMethod}.aborted`, `${matchesMethod}.aborted`]);
  await release(activityMethod, { onlineCount: 0, players: [] });
  await release(matchesMethod, { matches: [{ reference, label: "Retired response" }] });

  await page.clock.fastForward(30_000);
  assert.equal((await events()).filter(event => event.method === matchesMethod).length, 2);
  await expect(frame.locator("#lobby")).toBeHidden();
  await expect(frame.locator("#public-matches")).not.toContainText("Retired response");
  await frame.locator("#menu").click();
  await checkFirstPage(journey);
  await assertPassive(journey);
}

test("Browser SDK rejects over-limit activity instead of truncating it", { timeout: 35_000 }, async t => {
  const harness = await startHarness(t);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const journey = await mountDirectory(t, browser, harness, { sdkFixture: true });
  const body = journey.frame.locator("body");
  await expect(body).toHaveAttribute("data-fixture-ready", "true");
  const read = () => body.evaluate(async () => {
    const { runtime } = await globalThis.game.platform.ready;
    try {
      const { onlineCount, players } = await runtime.lobby.getActivity();
      return { onlineCount, sampled: players.length };
    } catch (error) {
      return { code: error.code };
    }
  });
  assert.deepEqual(await read(), { onlineCount: 37, sampled: 20 });
  await journey.page.evaluate(value => hybridHost.setActivity(value), {
    onlineCount: 37,
    players: [...activity.players, { playerId: playerId(21), displayName: null, avatarUrl: null }],
  });
  assert.deepEqual(await read(), { code: "INVALID_LOBBY_CONTEXT_RESPONSE" });
  assert.equal((await journey.events()).filter(event => event.method === activityMethod).length, 2);
  await assertPassive(journey);
});

test("hosted lobby activity and public Matches use the Browser SDK without Room entry", { timeout: 100_000 }, async t => {
  const harness = await startHarness(t);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  await t.test("PAS and both directory reads coexist before opt-in Room entry", async t => {
    const journey = await mountDirectory(t, browser, harness, { storage: true, startMode: "confirmed" });
    await expect(journey.frame.locator("#progress-status")).toHaveText("No solo save yet.");
    await expect(journey.frame.locator("#open-lobby")).toBeEnabled();
    await checkFirstPage(journey);
    await checkPaging(journey, { matchesMethod, cursor });
    await checkResponsive(journey, desktop);
    await assertPassive(journey);
  });
  await t.test("scheduled activity and Match refreshes stay independent", async t => {
    const journey = await mountDirectory(t, browser, harness);
    await checkFirstPage(journey);
    await checkScheduledRefresh(journey);
    await assertPassive(journey);
  });
  await t.test("directory works without activity permission", async t => {
    await checkPartial(await mountDirectory(t, browser, harness, { showActivity: false }), activityMethod);
  });
  await t.test("activity works without directory permission", async t => {
    await checkPartial(await mountDirectory(t, browser, harness, { showMatches: false }), matchesMethod);
  });
  await t.test("denied reads differ from empty activity and preserve successful peers", async t => {
    await checkDenialAndEmpty(await mountDirectory(t, browser, harness, { hold: [activityMethod] }));
  });
  await t.test("temporary directory failure and manual refresh to an empty listing", async t => {
    await checkFailureRecovery(await mountDirectory(t, browser, harness, { hold: [matchesMethod] }));
  });
  await t.test("entering Solo aborts reads and ignores late responses", async t => {
    await checkCancellation(await mountDirectory(t, browser, harness));
  });
});
