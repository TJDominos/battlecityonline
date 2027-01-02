import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { chromium, expect } from "@playwright/test";
import { advanceBattle, prepareClassicDriver, soloSlot, startClassicSolo } from "./classicPlay.mjs";
import { campaignFixture, checkCampaign, manualSave } from "./hybridCampaign.mjs";
import { guardTraffic } from "./hybridHost.mjs";
import { startHarness } from "./shell.mjs";

const owner = "pilot-a:public";
const peer = "pilot-b:public";
const preview = "pilot-a:preview";
const guest = "guest:public";
const GET = "storage.getProgress";
const SAVE = "storage.saveProgress";
const FLUSH = "storage.flush";
const START = "room.startSession";
const blocked = /reopen|unavailable|lost when you leave/i;
const desktop = { width: 1280, height: 900 };

async function openJourney(t, browser, harness, { enableRoom = false } = {}) {
  const context = await browser.newContext({ viewport: desktop, serviceWorkers: "block" });
  const traffic = await guardTraffic(context, harness, enableRoom);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  await prepareClassicDriver(page);
  await page.goto(harness.shell.href);
  await page.waitForFunction(() => globalThis.mountGame);
  const frame = page.frameLocator("iframe");
  const mount = async ({
    scope = owner, storage = true, authority = scope, startMode = "confirmed", deny = false,
  } = {}) => {
    await page.evaluate(({ url, options, authority, deny }) => {
      hybridHost.setScope(authority);
      if (deny) hybridHost.deny();
      mountGame(url, options);
    }, { url: harness.app.href, options: { mixed: true, scope, storage, startMode }, authority, deny });
    await expect(frame.locator("#lobby")).toBeVisible();
    await expect(frame.locator("#arena canvas")).toHaveAttribute("role", "img", { timeout: 10_000 });
  };
  const events = () => page.evaluate(() => hybridHost.events);
  return {
    page, frame, mount, events, traffic,
    saved: scope => page.evaluate(scope => hybridHost.checkpoint(scope), scope),
  };
}

const methods = async (journey, prefix) => (await journey.events()).map(event => event.method)
  .filter(method => !prefix || method.startsWith(prefix));

async function expectMethods(journey, expected, prefix) {
  await expect.poll(() => methods(journey, prefix)).toEqual(expected);
}

async function assertPassive(journey) {
  assert.deepEqual(await methods(journey, "room."), []);
  assert.deepEqual(journey.traffic, { requests: [], sockets: [] });
}

async function playNonSolo(frame) {
  await frame.locator("#menu").click();
  await frame.locator("#coop").click();
  await expect(frame.locator("#p2-lives")).toHaveText("3/3");
  await frame.locator("#menu").click();
  await frame.locator("#show-editor").click();
  await frame.locator("#editor-test").click();
  await expect(frame.locator("main")).toHaveAttribute("data-mode", "construction");
  await frame.locator("#menu").click();
  await expect(frame.locator("#editor-dialog")).toBeVisible();
  await frame.locator("#editor-dialog").getByRole("button", { name: "Back to lobby" }).click();
}

async function checkSeparatedScopes(journey, fixture) {
  const { frame, mount, saved } = journey;
  const original = await saved(owner);
  for (const scope of [peer, preview, guest]) {
    await mount({ scope });
    await expect.poll(async () => (await journey.events()).at(-1)).toEqual({ method: GET, scope });
    await expect(frame.locator("#continue-solo")).toBeHidden();
    assert.equal(await saved(scope), null);
  }
  await mount({ scope: peer, deny: true });
  await expect(frame.locator("#progress-status")).toContainText(blocked);
  await expect(frame.locator("#continue-solo")).toBeHidden();
  await startClassicSolo(journey.page, frame);
  await advanceBattle(frame, 120);
  await expect(frame.locator("#save-solo")).toBeDisabled();
  assert.equal(await saved(peer), null);
  await mount({ scope: peer, storage: false });
  await expect(frame.locator("#progress-status")).toContainText(blocked);
  await expect(frame.locator("#continue-solo")).toBeHidden();
  assert.equal(await frame.locator("body").evaluate((_, key) => JSON.parse(localStorage.getItem(key)).checksum, soloSlot),
    fixture.checkpoint.checksum);
  assert.deepEqual(await saved(owner), original);
}

async function holdMethod(journey, method) {
  await journey.page.evaluate(key => hybridHost.hold(key), method);
}

async function releaseMethod(journey, method, outcome) {
  await journey.page.evaluate(({ key, outcome }) => hybridHost.release(key, outcome), { key: method, outcome });
}

async function settleChannel(frame) {
  await frame.locator("body").evaluate(() => new Promise(resolve => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => { channel.port1.close(); channel.port2.close(); resolve(); };
    channel.port2.postMessage(null);
  }));
}

async function checkDeniedStart(journey) {
  const { frame, mount, page } = journey;
  await mount({ startMode: "denied" });
  await startClassicSolo(page, frame);
  await manualSave(frame);
  await expectMethods(journey, [GET, SAVE, FLUSH], "storage.");
  await frame.locator("#menu").click();
  await expect(frame.locator("#continue-solo")).toBeVisible();
  await holdMethod(journey, GET);
  await frame.locator("#open-lobby").click();
  await expectMethods(journey, [START], "room.");
  await expect.poll(async () => (await methods(journey, "storage.")).at(-1)).toBe(GET);
  await expect(frame.locator("#continue-solo")).toBeHidden();
  await releaseMethod(journey, GET);
  await expect(frame.locator("#continue-solo")).toBeVisible();
  await expect(frame.locator("#lobby-connection")).toHaveAttribute("data-connection", "error");
  assert.deepEqual(journey.traffic, { requests: [], sockets: [] });
}

async function checkCancelledStart(journey) {
  const { frame, mount, page } = journey;
  await mount({ startMode: "held" });
  await holdMethod(journey, START);
  await frame.locator("#open-lobby").evaluate(button => { button.click(); button.click(); });
  await expectMethods(journey, [START], "room.");
  await expect(frame.locator("#lobby-connection")).toHaveAttribute("data-connection", "connecting");
  await frame.locator("#lobby-back").click();
  await expectMethods(journey, [START, "room.startAborted"], "room.");
  await releaseMethod(journey, START, "confirmed");
  await expect.poll(async () => (await methods(journey)).includes("fixture.roomResolved")).toBe(true);
  await settleChannel(frame);
  await expect(frame.locator("#lobby-connection")).toHaveAttribute("data-connection", "available");
  await expect(frame.locator("#progress-status")).toContainText(blocked);
  await expect(frame.locator("#continue-solo")).toBeHidden();
  assert.deepEqual(journey.traffic, { requests: [], sockets: [] });
  const calls = await methods(journey, "storage.");
  await startClassicSolo(page, frame);
  await advanceBattle(frame, 120);
  await frame.locator("#menu").click();
  assert.deepEqual(await methods(journey, "storage."), calls);
}

async function checkInvalidStart(journey) {
  const { frame, mount, page } = journey;
  await mount({ startMode: "invalid" });
  await expectMethods(journey, [GET], "storage.");
  await frame.locator("#open-lobby").click();
  await expect(frame.locator("#lobby-connection")).toHaveAttribute("data-connection", "error");
  await expect(frame.locator("#progress-status")).toContainText(blocked);
  assert.deepEqual(journey.traffic, { requests: [], sockets: [] });
  await frame.locator("#lobby-back").click();
  await startClassicSolo(page, frame);
  await advanceBattle(frame, 120);
  await expect(frame.locator("#save-solo")).toBeDisabled();
  await frame.locator("#menu").click();
  await expectMethods(journey, [GET], "storage.");
}

async function checkLateSave(journey) {
  const { frame, mount, page, saved } = journey;
  await mount({ startMode: "held" });
  await startClassicSolo(page, frame);
  await holdMethod(journey, SAVE);
  await manualSave(frame);
  await expectMethods(journey, [GET, SAVE], "storage.");
  await frame.locator("#menu").click();
  await holdMethod(journey, START);
  await frame.locator("#open-lobby").click();
  await expect(frame.locator("#progress-status")).toContainText(/paused/i);
  await expectMethods(journey, [], "room.");
  await page.evaluate(next => hybridHost.setScope(next), peer);
  await releaseMethod(journey, SAVE);
  await expect.poll(async () => (await saved(owner))?.revision).toBe(1);
  await expectMethods(journey, [START], "room.");
  await releaseMethod(journey, START, "denied");
  await expect(frame.locator("#lobby-connection")).toHaveAttribute("data-connection", "error");
  await expect(frame.locator("#progress-status")).toContainText(blocked);
  await expect(frame.locator("#continue-solo")).toBeHidden();
  const calls = await methods(journey, "storage.");
  assert.equal(calls.filter(method => method === SAVE).length, 1);
  assert.equal(calls.includes(FLUSH), false, "A late accepted save must not trigger a stale flush");
  assert.equal(await saved(peer), null);
  await mount({ scope: peer });
  await expect.poll(async () => (await journey.events()).at(-1)).toEqual({ method: GET, scope: peer });
  await expect(frame.locator("#continue-solo")).toBeHidden();
  assert.deepEqual(journey.traffic, { requests: [], sockets: [] });
}

async function checkRevokedAccess(journey, fixture) {
  const { frame, mount, page, saved } = journey;
  await page.evaluate(({ owner, checkpoint }) => hybridHost.seed(owner, checkpoint), {
    owner, checkpoint: fixture.checkpoint,
  });
  await mount();
  await expect(frame.locator("#continue-solo")).toBeVisible();
  await startClassicSolo(page, frame);
  await page.evaluate(next => hybridHost.setScope(next), peer);
  await manualSave(frame);
  await expect(frame.locator("#save-status")).toContainText(blocked);
  await expect(frame.locator("#save-solo")).toBeDisabled();
  await page.evaluate(scope => shell.notifyProgress({
    slotId: "auto", status: "synced", current: hybridHost.checkpoint(scope),
  }), owner);
  await settleChannel(frame);
  await expect(frame.locator("#save-status")).toContainText(blocked);
  await frame.locator("#menu").click();
  await expect(frame.locator("#continue-solo")).toBeHidden();
  await expectMethods(journey, [GET, SAVE], "storage.");
  assert.deepEqual(await saved(owner), fixture.checkpoint);
  assert.equal(await saved(peer), null);
  await assertPassive(journey);
}

async function checkConfirmedStart(journey) {
  const { frame, mount, page, traffic } = journey;
  await mount({ startMode: "held" });
  await expectMethods(journey, [GET], "storage.");
  await holdMethod(journey, START);
  await frame.locator("#open-lobby").click();
  await expectMethods(journey, [START], "room.");
  assert.deepEqual(traffic, { requests: [], sockets: [] });
  await releaseMethod(journey, START, "confirmed");
  await expect(frame.locator("#lobby-connection")).toHaveAttribute("data-connection", "connected");
  assert.deepEqual(traffic, {
    requests: [{ path: "/api/match", method: "POST" }],
    sockets: [{ path: "/ws/room/fixture-room", protocol: "2" }],
  });
  await frame.locator("#lobby-back").click();
  await expect(frame.locator("#progress-status")).toContainText(blocked);
  await startClassicSolo(page, frame);
  await advanceBattle(frame, 120);
  await expect(frame.locator("#save-solo")).toBeDisabled();
  await frame.locator("#menu").click();
  await expectMethods(journey, [GET], "storage.");
}

function checkSdkPin() {
  const entry = import.meta.resolve("@randseed/game-sdk");
  const pkg = JSON.parse(readFileSync(new URL("../package.json", entry), "utf8"));
  assert.equal(pkg.version, "0.21.1");
}

test("Browser SDK 0.21.1 mixed solo, cross-stage persistence and opt-in hosted Room lifecycle",
  { timeout: 100_000 }, async t => {
    checkSdkPin();
    const fixture = await campaignFixture();
    const harness = await startHarness(t);
    const browser = await chromium.launch();
    t.after(() => browser.close());
    await t.test("campaign and passive modes preserve PAS scope without Room traffic", async t => {
      const journey = await openJourney(t, browser, harness);
      await checkCampaign(journey, fixture);
      await playNonSolo(journey.frame);
      await checkSeparatedScopes(journey, fixture);
      await assertPassive(journey);
    });
    await t.test("definite refusal waits for fresh authorized GET", async t => {
      await checkDeniedStart(await openJourney(t, browser, harness));
    });
    await t.test("cancel and double-click suppress delayed success", async t => {
      await checkCancelledStart(await openJourney(t, browser, harness));
    });
    await t.test("invalid startup result keeps PAS locked", async t => {
      await checkInvalidStart(await openJourney(t, browser, harness));
    });
    await t.test("accepted write stays with its original owner through scope loss", async t => {
      await checkLateSave(await openJourney(t, browser, harness));
    });
    await t.test("revocation clears Continue and ignores late sync notices", async t => {
      await checkRevokedAccess(await openJourney(t, browser, harness), fixture);
    });
    await t.test("confirmed explicit start alone allocates and connects v2", async t => {
      await checkConfirmedStart(await openJourney(t, browser, harness, { enableRoom: true }));
    });
  });
