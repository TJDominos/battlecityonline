import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { expect } from "@playwright/test";

export async function checkPaging({ frame, events, hold, release }, { matchesMethod, cursor }) {
  const readCursors = async () => (await events()).filter(event => event.method === matchesMethod)
    .map(event => event.cursor ?? null);
  await frame.locator("#directory-next").click();
  await expect(frame.locator("#public-matches")).toContainText("Quarry Patrol");
  await expect(frame.locator("#public-matches li span")).toHaveText("0 pilots");
  await expect.poll(readCursors).toEqual([null, cursor]);

  await frame.locator("#directory-first").click();
  await expect(frame.locator("#public-matches")).toContainText("Depot Patrol");
  await hold(matchesMethod);
  await frame.locator("#directory-next").click();
  await expect.poll(readCursors).toEqual([null, cursor, null, cursor]);
  await release(matchesMethod, { error: "LOBBY_DIRECTORY_CHANGED" });
  await expect(frame.locator("#public-match-status")).toHaveText("The directory changed. Open the first page again.");
  await expect(frame.locator("#public-matches li")).toHaveCount(0);
  await expect(frame.locator("#directory-next")).toBeHidden();
  await expect(frame.locator("#directory-first")).toBeVisible();

  await frame.locator("#directory-refresh").click();
  await expect(frame.locator("#public-matches")).toContainText("Depot Patrol");
  await expect.poll(readCursors).toEqual([null, cursor, null, cursor, null]);
}

export async function checkScheduledRefresh({ page, frame, hold, release }) {
  const activityMethod = "lobby.getActivity";
  await hold(activityMethod);
  await page.evaluate(() => hybridHost.setMatchPage(undefined, {
    matches: [{ reference: "5".repeat(32), label: "Fresh Patrol" }],
  }));
  await page.clock.fastForward(26_000);
  await expect(frame.locator("#public-matches")).toContainText("Fresh Patrol");
  await expect(frame.locator("#lobby-empty-pilots")).toContainText("Loading");
  await release(activityMethod, {
    onlineCount: 1, players: [{ playerId: "6".repeat(64), displayName: "Fresh Pilot", avatarUrl: null }],
  });
  await expect(frame.locator("#lobby-online")).toHaveText("1");
  await expect(frame.locator("#lobby-roster")).toHaveText("Fresh Pilot");
  await expect(frame.locator("#lobby-empty-pilots")).toBeHidden();
}

export async function checkResponsive({ page, frame }, desktop) {
  const layouts = [
    ["desktop", desktop],
    ["phone-portrait", { width: 390, height: 844 }],
    ["phone-landscape", { width: 844, height: 390 }],
    ["tablet-portrait", { width: 768, height: 1024 }],
    ["tablet-landscape", { width: 1024, height: 768 }],
  ];
  const screenshots = ".local/directory";
  await mkdir(screenshots, { recursive: true });
  for (const [name, viewport] of layouts) {
    await page.setViewportSize(viewport);
    await expect(frame.locator("#lobby-pilots-title")).toBeVisible();
    await expect(frame.locator("#lobby-rooms-title")).toBeVisible();
    await expect(frame.locator("#directory-refresh")).toBeEnabled();
    const layout = await frame.locator("#lobby").evaluate(lobby => {
      const [pilots, matches] = ["lobby-pilots-title", "lobby-rooms-title"]
        .map(id => document.getElementById(id).closest("section").getBoundingClientRect());
      return {
        fitsPage: document.documentElement.scrollWidth <= innerWidth,
        fitsLobby: lobby.scrollWidth <= lobby.clientWidth,
        separated: pilots.right <= matches.left || matches.right <= pilots.left
          || pilots.bottom <= matches.top || matches.bottom <= pilots.top,
      };
    });
    assert.deepEqual(layout, { fitsPage: true, fitsLobby: true, separated: true }, name);
    await frame.locator("#directory-refresh").scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${screenshots}/${name}.png` });
  }
}
