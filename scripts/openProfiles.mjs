import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { checkWaitingStage, expectConnected, joinButton, modeButton, roomLabel, selectOnlineStage, waitingRow } from "./openLanding.mjs";
import { observe, tank as profileTank } from "./profile.mjs";

export const viewports = [
  { width: 1366, height: 768 },
  { width: 844, height: 390 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
];

export async function createProfile(browser, origin, viewport) {
  const touch = viewport.width !== viewports[0].width;
  const context = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch });
  try {
    const page = await context.newPage();
    const profile = { context, page, viewport, touch, errors: [], requests: [], latest: undefined };
    watchRoom(profile, origin);
    await page.goto(origin);
    await expect(page.getByRole("heading", { name: "Tank Battle Online" })).toBeVisible();
    await expect(page.locator("#lobby")).toBeVisible();
    await expect(page.locator("#arena")).toBeHidden();
    return profile;
  } catch (error) {
    await context.close();
    throw error;
  }
}

function watchRoom(profile, origin) {
  const { page, errors, requests } = profile;
  page.on("pageerror", error => errors.push(error.name));
  page.on("request", request => {
    const { origin: source, pathname } = new URL(request.url());
    if (source === origin && /^\/(?:__local\/session|api\/(?:match|room)(?:\/|$))/.test(pathname)) {
      requests.push(pathname);
    }
  });
  page.on("websocket", socket => {
    const url = new URL(socket.url());
    if (url.host !== new URL(origin).host || !url.pathname.startsWith("/ws/room/")) return;
    requests.push("/ws/room/");
    socket.on("framereceived", ({ payload }) => {
      const frame = JSON.parse(payload.toString());
      if (frame.type === "snapshot") profile.latest = frame;
    });
  });
}

export const view = profile => profile.latest?.state;
export const table = profile => view(profile)?.table;
export const tank = (profile, seat) => profileTank(legacyView(profile), seat);

export async function enterLobby(profile) {
  const button = profile.page.locator("#open-lobby");
  await activate(profile, button);
  await expectConnected(profile.page);
  await observe(() => view(profile)?.self.status).toBe("idle");
}

function activate(profile, button) {
  return profile.touch ? button.tap() : button.click();
}

export function queue(profile, mode) {
  return activate(profile, modeButton(profile.page, mode));
}

export async function waiting(profile, observer, mode, size, capacity) {
  await observe(() => view(profile)?.self.queuedMode).toBe(mode);
  const id = view(profile).self.waitingTableId;
  assert.match(id, /^table-[1-9][0-9]*$/);
  await expect(profile.page.locator("#lobby-queue")).toContainText(roomLabel(id));
  const row = waitingRow(observer.page, id);
  await expect(row).toContainText(roomLabel(id));
  await expect(row).toContainText(`${size}/${capacity} · Waiting`);
  await expect(row).toContainText(view(profile).self.alias);
  return id;
}

export async function startTable(profiles, watcher, mode, stage) {
  const [first, ...others] = profiles;
  const capacity = profiles.length;
  if (stage !== undefined) await selectOnlineStage(first.page, stage);
  await queue(first, mode);
  const id = await waiting(first, watcher, mode, 1, capacity);
  if (stage !== undefined) {
    await checkWaitingStage(watcher.page, id, stage);
    await expect(joinButton(first.page, id)).toHaveCount(0);
  }
  for (const [index, client] of others.entries()) {
    if (stage === undefined) await queue(client, mode);
    else await activate(client, joinButton(client.page, id));
    const seats = index + 2;
    if (seats < capacity) assert.equal(await waiting(client, watcher, mode, seats, capacity), id);
  }
  await checkSeats(profiles, mode, id);
  await expect(waitingRow(watcher.page, id)).toHaveCount(0);
  return id;
}

export async function checkSeats(profiles, mode, id) {
  for (const [index, profile] of profiles.entries()) {
    const seat = "p" + (index + 1);
    const { page } = profile;
    await expect(page.locator("main")).toHaveAttribute("data-table", id);
    await expect(page.locator("main")).toHaveAttribute("data-room-mode", mode);
    await expect(page.locator("main")).toHaveAttribute("data-seat", seat);
    await expect(page.locator("#open-match-title")).toContainText(roomLabel(id));
    await observe(() => table(profile)?.seat).toBe(seat);
    assert.equal(table(profile).participants.find(pilot => pilot.seat === seat)?.alias, view(profile).self.alias);
    assert.equal(table(profile).battlefield.seed, 0);
  }
  assert.equal(new Set(profiles.map(profile => view(profile).self.playerId)).size, profiles.length);
}

export async function checkPresence(profiles) {
  const count = profiles.length;
  for (const profile of profiles) {
    const { page } = profile;
    await expectConnected(page);
    await expect(page.locator("#lobby-online")).toHaveText(String(count));
    await expect(page.locator("#lobby-roster li")).toHaveCount(count);
    const name = view(profile).self.alias;
    assert.match(name, /^Pilot [0-9]{2}$/);
    await expect(page.locator("#lobby-roster b").filter({ hasText: "· You" })).toHaveText(name + " · You");
  }
  assert.equal(new Set(profiles.map(profile => view(profile).self.alias)).size, count);
  assert.equal(new Set(profiles.map(profile => profile.latest.matchId)).size, 1);
}

export async function returnToLobby(profile) {
  await expect(profile.page.locator("#menu")).toContainText("Back to lobby");
  await profile.page.locator("#menu").click();
  await expect(profile.page.locator("#lobby")).toBeVisible();
  await observe(() => view(profile)?.self.status).toBe("idle");
}

export async function leaveMatch(leaver, remaining) {
  await expect(leaver.page.locator("#menu")).toContainText("Leave match");
  await leaver.page.locator("#menu").click();
  for (const profile of [leaver, ...remaining]) {
    await observe(() => table(profile)?.result?.reason).toBe("left");
    await expect(profile.page.locator("#mission-title")).toHaveText("Match ended");
    await expect(profile.page.locator("#mission-text")).toHaveText("A pilot left the match.");
  }
  await returnToLobby(leaver);
}

export function legacyView(profile) {
  return {
    page: profile.page,
    get latest() {
      const battlefield = table(profile)?.battlefield;
      return battlefield && { state: { battlefield } };
    },
  };
}
