import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { hold, observe, tank } from "./profile.mjs";

const middle = 208;
const boardSize = 416;
const mirrored = { KeyW: "KeyS", KeyA: "KeyD", KeyD: "KeyA" };

function driver(client, seat, cyan) {
  return async (key, axis, target, descending, fire = false) => {
    const direction = cyan ? mirrored[key] : key;
    await hold(client.page, fire ? [direction, "Space"] : [direction], async () => {
      const position = observe(() => {
        const value = tank(client, seat)?.[axis];
        return cyan ? boardSize - value : value;
      });
      if (descending) await position.toBeLessThanOrEqual(target);
      else await position.toBeGreaterThanOrEqual(target);
    });
  };
}

export async function driveBaseAttack(clients, winner) {
  const cyan = winner === "cyan";
  const [client, seat] = cyan ? [clients[1], "p2"] : [clients[0], "p1"];
  const advance = driver(client, seat, cyan);
  await advance("KeyW", "y", 336, true);
  await advance("KeyA", "x", 80, true);
  await advance("KeyW", "y", 16, true, true);
  await hold(client.page, [cyan ? "KeyA" : "KeyD", "Space"], () =>
    expect(client.page.locator("main")).toHaveAttribute("data-phase", "won", { timeout: 20_000 }));
}

function centerDrop(client) {
  const items = client.latest.state.battlefield.pickups;
  assert.equal(items.length, 1);
  const [{ x, y, kind }] = items;
  assert.deepEqual([x, y], [middle, middle]);
  assert.ok(["star", "armor", "rapid"].includes(kind));
  return kind;
}

export async function claimCenter(clients, cyan) {
  await Promise.all(clients.map(client => observe(() => client.latest.state.battlefield.pickups.length).toBe(1)));
  const kinds = clients.map(centerDrop);
  assert.equal(new Set(kinds).size, 1);
  const [client, seat] = cyan ? [clients[1], "p2"] : [clients[0], "p1"];
  const advance = driver(client, seat, cyan);
  await advance("KeyW", "y", 336, true);
  await advance("KeyA", "x", 112, true);
  await advance("KeyW", "y", middle, true);
  await hold(client.page, [cyan ? "KeyA" : "KeyD"], () =>
    observe(() => tank(client, seat)?.pickupKind).toBe(kinds[0]));
  await Promise.all(clients.map(observer =>
    observe(() => observer.latest.state.battlefield.pickups.length).toBe(0)));
  assert.ok(clients.every(observer => observer.latest.state.battlefield.players
    .filter(player => player.pickupKind).map(player => player.id).join() === seat));
  await checkUpgrade(clients, client, seat, kinds[0]);
  return { client, seat, kind: kinds[0] };
}

export async function checkUpgrade(clients, client, seat, kind) {
  const expected = {
    star: { field: "level", active: value => value === 2, text: "Lv 2" },
    armor: { field: "armor", active: value => value === true, text: "Armor ready" },
    rapid: { field: "rapidTicks", active: value => value > 0, text: "Rapid " },
  }[kind];
  await Promise.all(clients.map(observer =>
    observe(() => expected.active(tank(observer, seat)?.[expected.field])).toBe(true)));
  await expect(client.page.locator("#loadout")).toContainText(expected.text);
}

export async function collectDefenseStars(clients) {
  for (const [index, client] of clients.entries()) {
    const seat = "p" + (index + 1);
    await hold(client.page, [index % 2 ? "ArrowUp" : "KeyW"], () => checkUpgrade(clients, client, seat, "star"));
  }
}

export async function checkLocalUpgrades(page) {
  const loadout = page.locator("#loadout");
  await page.locator("#solo").click();
  await hold(page, ["KeyW"], () => expect(loadout).toContainText("Amber Lv 2"));
  await page.screenshot({ path: ".local/ironwood-solo-upgrade.png" });
  await page.locator("#menu").click();
  await page.locator("#coop").click();
  await hold(page, ["KeyW", "ArrowUp"], async () => {
    await expect(loadout).toContainText("Amber Lv 2");
    await expect(loadout).toContainText("Cyan Lv 2");
  });
  await page.screenshot({ path: ".local/ironwood-local-coop-upgrades.png" });
  await page.locator("#menu").click();
}
