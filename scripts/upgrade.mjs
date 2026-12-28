import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { AMBER, CYAN, colorCenter } from "./feedback.mjs";
import { hold, observe, tank } from "./profile.mjs";

const shell = [255, 241, 212];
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

export async function retreatToFlanks([amber, cyan]) {
  const moveAmber = driver(amber, "p1", false);
  const moveCyan = driver(cyan, "p2", false);
  // Leave the depot lane open so live enemies can reach the objective.
  await moveAmber("KeyS", "y", boardSize - 16, false);
  await moveAmber("KeyA", "x", 16, true);
  await moveCyan("KeyS", "y", boardSize - 16, false);
  await moveCyan("KeyD", "x", boardSize - 16, false);
}

async function checkRespawnLayout({ page, viewport }) {
  const layout = await page.locator("main").evaluate(game => ({
    status: game.querySelector("#tank-status").textContent,
    height: document.body.scrollHeight,
    boxes: [...game.querySelectorAll(".hud, #loadout, .help")].map(element => {
      const { top, bottom, left, right } = element.getBoundingClientRect();
      return { top, bottom, left, right };
    }),
  }));
  assert.match(layout.status, /^Respawn /);
  assert.ok(layout.height <= viewport.height, "Landscape respawn fits without scrolling");
  assert.ok(layout.boxes.every(({ top, bottom, left, right }) =>
    top >= 0 && bottom <= viewport.height - 5 && left >= 0 && right <= viewport.width),
  "Respawn HUD, loadout and controls help fit: " + JSON.stringify(layout));
}

export async function driveDuelRespawn([amber, cyan]) {
  const amberMove = driver(amber, "p1", false);
  const cyanMove = driver(cyan, "p2", true);
  // Face an opposing tank across a clear row away from either base.
  await amberMove("KeyW", "y", 336, true);
  await amberMove("KeyA", "x", 112, true);
  await amberMove("KeyW", "y", 112, true);
  await cyanMove("KeyW", "y", boardSize - 112, true);
  await hold(amber.page, ["KeyD"], () => observe(() => tank(amber, "p1")?.dir).toBe("right"));
  await hold(amber.page, ["Space"], () => observe(() => tank(amber, "p2")?.lives).toBe(0));
  await expect(cyan.page.locator("#tank-status")).toContainText("Respawn ");
  await expect(cyan.page.locator("#tank-status")).toBeInViewport();
  await expect(cyan.page.locator("#respawn-rule")).toHaveText("Unlimited respawns");
  await expect(cyan.page.locator("#respawn-rule")).toBeInViewport();
  await checkRespawnLayout(cyan);
  await cyan.page.screenshot({ path: ".local/ironwood-duel-respawning.png" });
  await Promise.all([amber, cyan].map(client => observe(() => tank(client, "p2")?.lives).toBe(1)));
  await observe(() => tank(cyan, "p2")?.shieldTicks ?? 0).toBeGreaterThan(0);
  await expect(cyan.page.locator("main")).toHaveAttribute("data-phase", "playing");
  await expect(cyan.page.locator("#amber-base")).toHaveText("Secure");
  await expect(cyan.page.locator("#cyan-base")).toHaveText("Secure");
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
  if (kinds[0] === "star") await checkFreshStar(clients, client, seat);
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

async function checkFreshStar(clients, client, seat) {
  await Promise.all(clients.map(observer =>
    observe(() => tank(observer, seat)?.starShieldTicks ?? 0).toBeGreaterThan(0)));
  await expect(client.page.locator("#loadout")).toContainText(/Star shield \d\.\ds/);
}

export async function checkLocalCoop(page) {
  await page.locator("#coop").click();
  await expect(page.locator("#p1-lives-label")).toHaveText("P1 lives");
  await expect(page.locator("#p1-lives")).toHaveText("3/3");
  await expect(page.locator("#p2-lives")).toHaveText("3/3");
  await expect(page.locator("#p2-lives")).toBeVisible();
  await expect(page.locator("#enemies")).toHaveText("20");
  const loadout = page.locator("#loadout");
  await expect(loadout).toContainText("Amber Lv 1");
  await expect(loadout).toContainText("Cyan Lv 1");
  const amber = await colorCenter(page, AMBER);
  const cyan = await colorCenter(page, CYAN);
  assert.ok(amber && cyan);
  await hold(page, ["KeyW", "ArrowUp", "Space", "Enter"], async () => {
    await Promise.all([
      observe(async () => (await colorCenter(page, AMBER))?.y).toBeLessThan(amber.y - 5),
      observe(async () => (await colorCenter(page, CYAN))?.y).toBeLessThan(cyan.y - 5),
      observe(() => colorCenter(page, shell, { x: 132, y: 280, width: 24, height: 94 })).not.toBeNull(),
      observe(() => colorCenter(page, shell, { x: 260, y: 280, width: 24, height: 94 })).not.toBeNull(),
    ]);
  });
  await expect(loadout).toContainText("Amber Lv 1");
  await expect(loadout).toContainText("Cyan Lv 1");
  await page.screenshot({ path: ".local/ironwood-local-coop.png" });
  await page.locator("#menu").click();
}
