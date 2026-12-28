import type Phaser from "phaser";
import { TILE } from "./model.js";
import type { PickupKind } from "./model.js";
import {
  box, brick, brush, forestFloor, ice, ICE_FRAMES, loam, LOAM_VARIANTS,
  steel, WALL_FACES, wallKey, water, WATER_FRAMES, WATER_TEXTURES,
} from "./terrainArt.js";

type Ink = Phaser.GameObjects.Graphics;
type Paint = (ink: Ink, variant: number) => void;
type Color = readonly [shadow: number, hull: number, trim: number, light: number];

const ARMOR = {
  p1: [0x7c5321, 0xc98e3c, 0xeab953, 0xf9d877],
  p2: [0x205a63, 0x459b9f, 0x76c3bd, 0xa2e4de],
  p3: [0x3b602e, 0x7d9f49, 0xa6c46a, 0xc6e389],
  p4: [0x554268, 0x816ca6, 0xac93d0, 0xd8b7f0],
  enemy: [0x73322b, 0xac4e3c, 0xd56c52, 0xf29b77],
  carrier: [0x732538, 0xbd343e, 0xef5a52, 0xff9590],
  "carrier-lit": [0x9e212b, 0xef4543, 0xff8272, 0xffe6bb],
} satisfies Record<string, Color>;

const GLYPHS: Record<string, readonly number[]> = {
  I: [31, 4, 4, 4, 4, 4, 31],
  R: [30, 17, 17, 30, 20, 18, 17],
  O: [14, 17, 17, 17, 17, 17, 14],
  N: [17, 25, 25, 21, 19, 19, 17],
  W: [17, 17, 17, 21, 21, 27, 17],
  D: [30, 17, 17, 17, 17, 17, 30],
};
const PICKUP_ART: Record<PickupKind, { light: number; shade: number; rows: readonly number[] }> = {
  star: { light: 0xffe078, shade: 0xe4963e, rows: [16, 16, 56, 511, 254, 124, 124, 238, 198] },
  armor: { light: 0xbdeff5, shade: 0x5cb8cd, rows: [124, 254, 455, 471, 471, 455, 238, 124, 56] },
  rapid: { light: 0xf0dfaa, shade: 0xa88afa, rows: [30, 60, 120, 252, 126, 30, 60, 48, 32] },
  helmet: { light: 0xb4dc9d, shade: 0x6a9d6b, rows: [56, 124, 254, 254, 511, 511, 231, 195, 195] },
  shovel: { light: 0xe9d6b1, shade: 0xb49b77, rows: [6, 9, 14, 24, 48, 232, 480, 448, 384] },
  grenade: { light: 0xffbc87, shade: 0xc46b48, rows: [28, 20, 24, 126, 254, 222, 254, 124, 56] },
  clock: { light: 0xb6ebed, shade: 0x64a5c4, rows: [56, 198, 273, 273, 285, 257, 257, 198, 56] },
  life: { light: 0xffb1bb, shade: 0xda6f87, rows: [16, 16, 214, 254, 511, 511, 254, 198, 198] },
};

export function pickupColor(kind: PickupKind): number {
  return PICKUP_ART[kind].light;
}

export function drawPickupIcon(ink: Ink, kind: PickupKind, x: number, y: number, pixel = 2): void {
  paintPickupPixels(kind, (color, column, row) => {
    box(ink, color, x + (column - 4) * pixel, y + (row - 4) * pixel, pixel, pixel);
  });
}

export function drawPickupLegend(canvas: HTMLCanvasElement, kind: PickupKind): void {
  const ink = canvas.getContext("2d");
  if (!ink) return;
  paintPickupPixels(kind, (color, column, row) => {
    ink.fillStyle = "#" + color.toString(16).padStart(6, "0");
    ink.fillRect(column, row, 1, 1);
  });
}

function paintPickupPixels(kind: PickupKind, paint: (color: number, column: number, row: number) => void): void {
  const { light, shade, rows } = PICKUP_ART[kind];
  rows.forEach((mask, row) => {
    const color = row < 4 ? light : shade;
    for (let column = 0; column < 9; column++) {
      if (mask & (256 >> column)) paint(color, column, row);
    }
  });
}

export function drawWordmark(canvas: HTMLCanvasElement): void {
  const ink = canvas.getContext("2d");
  if (!ink) return;
  [..."IRONWOOD"].forEach((letter, charIndex) => drawGlyph(ink, GLYPHS[letter], charIndex * 6));
}

function drawGlyph(ink: CanvasRenderingContext2D, rows: readonly number[], x: number): void {
  rows.forEach((mask, y) => {
    ink.fillStyle = y < 4 ? "#f2ecdb" : "#c8cfb8";
    for (let i = 0; i < 5; i++) {
      if (mask & (16 >> i)) ink.fillRect(x + i, y, 1, 1);
    }
  });
}

function depot(ink: Ink, destroyed: number, cyan = false): void {
  const accent = cyan ? [0x76c3bd, 0x8ecec7, 0x80d5d6] : [0xd9ac58, 0xf2d287, 0xf1cd7d];
  box(ink, 0x202521, 1, 3, 31, 29);
  box(ink, 0x8c8870, 1, 2, 29, 27);
  box(ink, 0x50574a, 3, 4, 25, 23);
  if (destroyed) {
    rubble(ink);
    return;
  }
  box(ink, 0x222a23, 6, 7, 19, 17);
  box(ink, accent[0], 7, 8, 17, 14);
  box(ink, accent[1], 8, 8, 15, 2);
  box(ink, 0x49503b, 9, 11, 13, 9);
  box(ink, 0xa5c293, 11, 14, 9, 3);
  box(ink, 0xa5c293, 14, 11, 3, 9);
  box(ink, 0xe5e6b7, 14, 13, 3, 4);
  box(ink, accent[2], 12, 24, 7, 2);
}

function rubble(ink: Ink): void {
  box(ink, 0x252522, 6, 6, 20, 18);
  box(ink, 0x7a4437, 8, 11, 13, 8);
  box(ink, 0x965c41, 12, 19, 13, 4);
  box(ink, 0xe08c57, 12, 15, 8, 2);
  box(ink, 0x483332, 7, 22, 8, 2);
}

function tread(ink: Ink, x: number, frame: number): void {
  box(ink, 0x151c17, x, 4, 6, 23);
  box(ink, 0x555c49, x + 1, 5, 4, 21);
  for (let j = 0; j < 5; j++) {
    const y = 6 + j * 4 + frame;
    box(ink, 0x8d9280, x + 1, y, 4, 1);
    box(ink, 0x252c24, x + 1, y + 1, 4, 1);
  }
}

function tank(ink: Ink, palette: Color, frame: number): void {
  const [shadow, hull, trim, light] = palette;
  box(ink, 0x1a2118, 6, 6, 22, 23);
  tread(ink, 5, frame);
  tread(ink, 21, frame);
  box(ink, shadow, 10, 6, 12, 22);
  box(ink, hull, 10, 6, 12, 18);
  box(ink, trim, 11, 8, 10, 9);
  box(ink, shadow, 11, 17, 10, 6);
  box(ink, light, 12, 9, 8, 2);
  box(ink, shadow, 13, 11, 8, 7);
  box(ink, trim, 12, 11, 8, 6);
  box(ink, light, 13, 11, 5, 1);
  box(ink, 0x292d25, 14, 1, 5, 11);
  box(ink, light, 15, 2, 2, 10);
  box(ink, trim, 17, 2, 1, 10);
  box(ink, 0xfff1cf, 15, 1, 2, 1);
  box(ink, 0x292c23, 12, 24, 8, 2);
  box(ink, hull, 13, 24, 6, 1);
}

function textures(scene: Phaser.Scene, name: string, frames: number, paint: Paint): void {
  const ink = scene.make.graphics({});
  for (let frame = 0; frame < frames; frame++) {
    ink.clear();
    paint(ink, frame);
    ink.generateTexture(name + frame, TILE, TILE);
  }
  ink.destroy();
}

export function makeTextures(scene: Phaser.Scene): void {
  textures(scene, "loam", LOAM_VARIANTS, loam);
  textures(scene, "brick", WALL_FACES * 3, brick);
  textures(scene, "steel", WALL_FACES, steel);
  textures(scene, "water", WATER_TEXTURES, water);
  textures(scene, "ice", ICE_FRAMES, ice);
  textures(scene, "brush", 3, brush);
  textures(scene, "forest-floor", LOAM_VARIANTS, forestFloor);
  textures(scene, "depot", 2, depot);
  textures(scene, "cyan-depot", 2, (ink, frame) => depot(ink, frame, true));
  Object.entries(ARMOR).forEach(([key, palette]) => textures(scene, key, 2, (ink, frame) => tank(ink, palette, frame)));
}

export function groundKey(x: number, y: number, forest = false): string {
  return (forest ? "forest-floor" : "loam") + (x * 5 + y * 7 + x * y) % LOAM_VARIANTS;
}

export function surfaceKey(
  tile: string, variant: number, baseAlive: boolean, time: number, cyanBaseAlive = true, shore = 0,
): string | undefined {
  if (tile === "C") return "cyan-depot" + (cyanBaseAlive ? 0 : 1);
  if (tile === "B") return "depot" + (baseAlive ? 0 : 1);
  if (tile === "~") return "water" + (shore * WATER_FRAMES + (Math.floor(time / 165) + variant) % WATER_FRAMES);
  if (tile === "I") return "ice" + (Math.floor(time / 640) + variant) % ICE_FRAMES;
  if (tile === "*") return "brush" + variant % 3;
  return wallKey(tile, variant);
}
