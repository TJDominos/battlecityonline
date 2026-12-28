import type Phaser from "phaser";
import { TILE } from "./model.js";
import type { PickupKind } from "./model.js";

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
const LOAM_VARIANTS = 8;
const SURFACES: Record<string, string> = { "#": "brick", X: "steel", "~": "water", "*": "brush", B: "depot" };

function box(ink: Ink, color: number, x: number, y: number, w: number, h: number): void {
  ink.fillStyle(color).fillRect(x, y, w, h);
}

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

function mote(seed: number): number {
  return ((seed * 73 + seed * seed * 31) % 101) % 27 + 2;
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

function loam(ink: Ink, index: number): void {
  box(ink, [0x31382d, 0x343a2e, 0x353c31, 0x32392e][index % 4], 0, 0, 32, 32);
  for (let i = 0; i < 13; i++) {
    const x = mote(i * 2 + index * 7);
    const y = mote(i * 3 + index * 11);
    box(ink, i % 4 ? 0x3f4736 : 0x4a513b, x, y, i % 3 + 1, 1);
    if (i < 4) box(ink, 0x2a3228, x + 1, y + 1, 3, 1);
  }
  if (index % 3 === 0) gravel(ink, index);
}

function gravel(ink: Ink, index: number): void {
  const x = 4 + index;
  box(ink, 0x282f26, x, 19, 5, 3);
  box(ink, 0x5b5d4b, x + 1, 18, 3, 2);
  box(ink, 0x454e3c, x + 4, 21, 3, 1);
}

function brick(ink: Ink, variant: number): void {
  box(ink, 0x2b2521, 1, 2, 31, 30);
  for (let row = 0; row < 4; row++) {
    const y = row * 8;
    const offset = row % 2 ? -8 : 0;
    for (let col = 0; col < 3; col++) {
      const x = offset + col * 16;
      const left = Math.max(x + 1, 1);
      const span = Math.min(x + 16, 31) - left;
      if (span > 0) masonry(ink, left, y, span, (row + col + variant) % 3);
    }
  }
}

function masonry(ink: Ink, x: number, y: number, width: number, tone: number): void {
  box(ink, [0x8f4e37, 0x78442f, 0x9b5b41][tone], x, y + 1, width, 6);
  box(ink, [0xbf7857, 0xa86b4a, 0xc6875f][tone], x, y + 1, width, 1);
  box(ink, 0x593628, x, y + 6, width, 1);
  if (width > 6) box(ink, 0x633d2d, x + width - 5, y + 4, 3, 1);
}

function steel(ink: Ink): void {
  box(ink, 0x20252a, 1, 2, 31, 30);
  box(ink, 0x899489, 1, 1, 29, 28);
  box(ink, 0x475854, 3, 3, 27, 26);
  box(ink, 0x64746b, 5, 6, 22, 19);
  box(ink, 0x78877a, 6, 7, 20, 2);
  box(ink, 0x4f5c55, 6, 23, 20, 2);
  [[6, 10], [24, 10], [6, 21], [24, 21]].forEach(([x, y]) => {
    box(ink, 0x2d3a38, x, y, 2, 2);
    box(ink, 0xa6af9d, x, y, 1, 1);
  });
  box(ink, 0x8c957f, 13, 12, 6, 1);
  box(ink, 0x52655c, 12, 14, 8, 5);
  box(ink, 0x7d8c78, 14, 15, 4, 3);
}

function water(ink: Ink, frame: number): void {
  box(ink, 0x163b43, 0, 0, 32, 32);
  for (let row = 0; row < 4; row++) {
    const x = (row * 11 + frame * 3) % 20 + 2;
    const y = row * 8 + 2;
    box(ink, 0x1e5058, 0, y + 3, 32, 4);
    box(ink, 0x387278, x, y + 2, 9, 1);
    box(ink, 0x70a8a4, x + 3, y + 1, 4, 1);
    box(ink, 0x2b6369, 18 - x / 3, y + 6, 5, 1);
  }
}

const BUSHES = [[8, 9], [21, 8], [14, 18], [25, 22], [7, 25]] as const;
function brush(ink: Ink, variant: number): void {
  BUSHES.forEach(([x, y], index) => crown(ink, x, y, (index + variant) % 3));
}

function crown(ink: Ink, x: number, y: number, tone: number): void {
  box(ink, 0x1a2c21, x - 6, y - 3, 13, 10);
  box(ink, 0x253e2a, x - 5, y - 5, 11, 10);
  box(ink, [0x456442, 0x3b613d, 0x4c7045][tone], x - 4, y - 5, 8, 6);
  box(ink, 0x57794a, x - 2, y - 6, 6, 4);
  box(ink, 0x769158, x - 1, y - 5, 3, 1);
  box(ink, 0x324b32, x + 1, y + 2, 5, 3);
  box(ink, 0x4b7946, x - 4, y + 1, 3, 2);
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
  textures(scene, "brick", 3, brick);
  textures(scene, "steel", 1, steel);
  textures(scene, "water", 4, water);
  textures(scene, "brush", 3, brush);
  textures(scene, "depot", 2, depot);
  textures(scene, "cyan-depot", 2, (ink, frame) => depot(ink, frame, true));
  Object.entries(ARMOR).forEach(([key, palette]) => textures(scene, key, 2, (ink, frame) => tank(ink, palette, frame)));
}

export function groundKey(x: number, y: number): string {
  return "loam" + (x * 5 + y * 7 + x * y) % LOAM_VARIANTS;
}

export function surfaceKey(tile: string, variant: number, baseAlive: boolean, time: number, cyanBaseAlive = true): string | undefined {
  if (tile === "C") return "cyan-depot" + (cyanBaseAlive ? 0 : 1);
  if (tile === "B") return "depot" + (baseAlive ? 0 : 1);
  if (tile === "X") return "steel0";
  if (tile === "~") return "water" + (Math.floor(time / 165) + variant) % 4;
  const surface = SURFACES[tile];
  return surface ? surface + variant % 3 : undefined;
}
