import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { createServer } from "vite";
import { AMBER, colorCenter } from "./feedback.mjs";

const SIZE = 32;
const WALLS = ".#urdl+XURDL=";
const EMPTY = ".".repeat(WALLS.length);
const TILES = Array.from({ length: WALLS.length }, () => EMPTY);
TILES[1] = WALLS;
TILES[3] = "..~~..II..**.";
TILES[4] = "..~...II..*..";
TILES[6] = "..B..C.......";
const VIEWPORT = { width: 1366, height: 768 };
const OUTPUT = ".local/terrain-visuals";
const SHELL = [255, 241, 212];

async function openFixture(page, origin) {
  await page.route("**/terrain-fixture", route => route.fulfill({
    contentType: "text/html",
    body: '<!doctype html><title>Terrain fixture</title><div id="arena"></div>',
  }));
  await page.goto(origin + "/terrain-fixture");
  await page.evaluate(async tiles => {
    const { startScene } = await import("/src/scene.ts");
    let state = {
      tick: 0, seed: 1, mode: "solo", phase: "playing", score: 0, tiles,
      players: [], enemies: [], bullets: [], effects: [], pickups: [], baseAlive: true,
      enemyBaseAlive: true, remaining: 0,
    };
    const game = startScene(() => state, () => {}, () => undefined);
    window.paintTerrainFixture = update => new Promise(resolve => {
      state = { ...state, ...update };
      game.events.once("postrender", () => resolve());
    });
  }, TILES.map(() => EMPTY));
  await expect(page.locator("#arena canvas")).toBeVisible();
  await paint(page, {});
}

async function paint(page, state) {
  await page.evaluate(update => window.paintTerrainFixture(update), state);
}

async function pixels(page, col, row) {
  return page.locator("#arena canvas").evaluate((canvas, [col, row, size]) => {
    const { data } = canvas.getContext("2d").getImageData(col * size, row * size, size, size);
    return Array.from({ length: size * size }, (_, index) => {
      const offset = index * 4;
      return (data[offset] << 16) | (data[offset + 1] << 8) | data[offset + 2];
    });
  }, [col, row, SIZE]);
}

function occupancy(before, after) {
  const counts = [0, 0, 0, 0];
  const half = SIZE / 2;
  after.forEach((color, i) => {
    if (color === before[i]) return;
    const east = Number(i % SIZE >= half);
    const south = Number(Math.floor(i / SIZE) >= half);
    counts[south * 2 + east]++;
  });
  assert.ok(counts.every(count => count === 0 || count >= 220), "Each quadrant is clearly full or open");
  return counts.map(count => Number(count !== 0)).join("");
}

async function checkWalls(page) {
  const baseline = await Promise.all([...WALLS].map((_, col) => pixels(page, col, 1)));
  await paint(page, { tiles: TILES });
  const drawn = await Promise.all([...WALLS].map((_, col) => pixels(page, col, 1)));
  const expected = ["0000", "1111", "1100", "0101", "0011", "1010", "1111",
    "1111", "1100", "0101", "0011", "1010", "1111"];
  assert.deepEqual(drawn.map((tile, col) => occupancy(baseline[col], tile)), expected);
  for (const col of [6, 12]) {
    const tile = drawn[col];
    assert.equal(tile[5 * SIZE + 16], tile[16 * SIZE + 5]);
    assert.notEqual(tile[5 * SIZE + 16], tile[5 * SIZE + 4]);
    assert.notEqual(tile[16 * SIZE + 5], tile[20 * SIZE + 5]);
  }
  await page.locator("#arena canvas").screenshot({ path: OUTPUT + "/surfaces.png" });
  return baseline;
}

async function checkOtherSurfaces(page) {
  const water = await pixels(page, 2, 3);
  const ice = await pixels(page, 6, 3);
  assert.equal(water[16], 0x53634b, "Exposed north water edge has a bank");
  assert.notEqual(water[16 * SIZE + 31], 0x53634b, "Adjacent water shares an open edge");
  assert.ok(water.includes(0x163b43) && water.includes(0x70a8a4), "Water has depth and ripples");
  assert.ok(ice.includes(0xabc6c2) && ice.includes(0xeff8e7), "Ice has pale flats and specular cracks");
  const forest = await pixels(page, 11, 3);
  assert.ok(forest.includes(0x769158) && forest.includes(0x202e24), "Canopy and forest-floor shadow coexist");
  const tank = { id: "p1", x: 11 * SIZE + 16, y: 3 * SIZE + 16, dir: "up", lives: 3 };
  await paint(page, { players: [tank], bullets: [{ x: 10 * SIZE + 16, y: 3 * SIZE + 16, owner: "p1", dir: "up" }] });
  const forestWithTank = await pixels(page, 11, 3);
  assert.ok(forestWithTank.includes(0xf9d877), "Tank is still readable from beneath canopy");
  assert.equal(forestWithTank[13 * SIZE + 14], forest[13 * SIZE + 14], "Canopy stays above the hull");
  assert.ok(await colorCenter(page, SHELL), "A shell is visible above the crowns");
  await page.locator("#arena canvas").screenshot({ path: OUTPUT + "/forest-overlap.png" });
  await paint(page, {});
  assert.deepEqual(await pixels(page, 2, 3), water, "Reduced motion fixes the animated water frame");
  assert.deepEqual(await pixels(page, 6, 3), ice, "Reduced motion fixes the animated ice frame");
}

async function checkTransitions(page, baseline) {
  const tiles = [...TILES];
  tiles[1] = WALLS.replace("+", "r").replace("=", ".");
  tiles[3] = "...~..II.....";
  await paint(page, { tiles, players: [], bullets: [], baseAlive: false, enemyBaseAlive: false });
  assert.equal(occupancy(baseline[6], await pixels(page, 6, 1)), "0101", "Split brick becomes the correct half");
  assert.deepEqual(await pixels(page, 12, 1), baseline[12], "Removed steel restores the underlay");
  assert.equal((await pixels(page, 3, 3))[16 * SIZE], 0x53634b, "A water bank follows its changing neighbor");
  assert.ok(!(await pixels(page, 11, 3)).includes(0x202e24), "Forest shadow clears with the canopy");
  for (const col of [2, 5]) assert.ok((await pixels(page, col, 6)).includes(0xe08c57), "Destroyed depots show rubble");
  await paint(page, { effects: [{ x: 7 * SIZE + 16, y: SIZE + 16, ttl: 5 }] });
  assert.ok(await colorCenter(page, [232, 247, 237]), "Steel impacts use a pale flash");
  await paint(page, { effects: [] });
  assert.equal(await colorCenter(page, [232, 247, 237]), null, "The impact flash clears with the effect");
}

async function checkAnimation(page) {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await paint(page, { tiles: TILES });
  const water = await pixels(page, 2, 3);
  const ice = await pixels(page, 6, 3);
  await expect.poll(() => pixels(page, 2, 3)).not.toEqual(water);
  await expect.poll(() => pixels(page, 6, 3)).not.toEqual(ice);
}

async function checkExistingPlay(browser, origin, viewport) {
  const page = await browser.newPage({ viewport, reducedMotion: "reduce" });
  try {
    await page.goto(origin);
    await page.locator("#solo").click();
    await expect.poll(() => colorCenter(page, AMBER)).not.toBeNull();
    await expect(page.locator("#arena canvas")).toBeVisible();
    await page.screenshot({ path: OUTPUT + "/solo-" + viewport.width + ".png" });
  } finally {
    await page.close();
  }
}

await mkdir(OUTPUT, { recursive: true });
const server = await createServer({ cacheDir: ".local/terrain-vite", server: { host: "127.0.0.1", port: 0 } });
let browser;
try {
  await server.listen();
  const origin = "http://127.0.0.1:" + server.httpServer.address().port;
  browser = await chromium.launch();
  const fixture = await browser.newPage({ viewport: VIEWPORT, reducedMotion: "reduce" });
  const errors = [];
  fixture.on("pageerror", error => errors.push(error.message));
  await openFixture(fixture, origin);
  const baseline = await checkWalls(fixture);
  await checkOtherSurfaces(fixture);
  await checkTransitions(fixture, baseline);
  await checkAnimation(fixture);
  assert.deepEqual(errors, []);
  await fixture.close();
  await checkExistingPlay(browser, origin, VIEWPORT);
  await checkExistingPlay(browser, origin, { width: 390, height: 844 });
  console.log("Verified terrain glyphs, transitions, layering, particles, motion and normal Solo play in Phaser.");
} finally {
  await browser?.close();
  await server.close();
}
