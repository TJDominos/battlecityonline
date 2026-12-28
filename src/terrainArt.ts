import type Phaser from "phaser";
import { TILE } from "./model.js";

type Ink = Phaser.GameObjects.Graphics;
type Bounds = readonly [x: number, y: number, width: number, height: number];

const HALF = TILE / 2;
const WHOLE: Bounds = [0, 0, TILE, TILE];
const HALVES = [[0, 0, TILE, HALF], [HALF, 0, HALF, TILE],
  [0, HALF, TILE, HALF], [0, 0, HALF, TILE]] as const satisfies readonly Bounds[];
const QUARTERS = [[0, 0, HALF, HALF], [HALF, 0, HALF, HALF],
  [0, HALF, HALF, HALF], [HALF, HALF, HALF, HALF]] as const satisfies readonly Bounds[];
const SHORE_SIDES = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;

export const LOAM_VARIANTS = 8;
export const WALL_FACES = 6;
export const WATER_FRAMES = 4;
export const WATER_TEXTURES = WATER_FRAMES * (1 << SHORE_SIDES.length);
export const ICE_FRAMES = 3;

export function box(ink: Ink, color: number, x: number, y: number, w: number, h: number): void {
  ink.fillStyle(color).fillRect(x, y, w, h);
}

function mote(seed: number): number {
  return ((seed * 73 + seed * seed * 31) % 101) % 27 + 2;
}

export function loam(ink: Ink, index: number): void {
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

function masonry(ink: Ink, x: number, y: number, width: number, tone: number): void {
  box(ink, [0x8f4e37, 0x78442f, 0x9b5b41][tone], x, y + 1, width, 6);
  box(ink, [0xbf7857, 0xa86b4a, 0xc6875f][tone], x, y + 1, width, 1);
  box(ink, 0x593628, x, y + 6, width, 1);
  if (width > 6) box(ink, 0x633d2d, x + width - 5, y + 4, 3, 1);
}


function wallBounds(face: number): readonly Bounds[] {
  return face === 0 ? [WHOLE] : face === WALL_FACES - 1 ? QUARTERS : [HALVES[face - 1]];
}

export function wallKey(tile: string, variant: number): string | undefined {
  if (tile.length !== 1) return undefined;
  const brickFace = "#urdl+".indexOf(tile);
  if (brickFace >= 0) return "brick" + (brickFace * 3 + variant % 3);
  const steelFace = "XURDL=".indexOf(tile);
  return steelFace >= 0 ? "steel" + steelFace : undefined;
}

export function brick(ink: Ink, frame: number): void {
  wallBounds(Math.floor(frame / 3)).forEach(([x, y, width, height]) => {
    box(ink, 0x2b2521, x, y, width, height);
    for (let row = 0; row < height / 8; row++) {
      for (let col = row % 2 ? -8 : 0; col < width; col += 16) {
        const left = Math.max(col + 1, 1);
        const span = Math.min(col + 16, width - 1) - left;
        if (span > 0) masonry(ink, x + left, y + row * 8, span, (row + col + 8 + frame) % 3);
      }
    }
  });
}

export function steel(ink: Ink, frame: number): void {
  wallBounds(frame).forEach(([x, y, width, height]) => {
    box(ink, 0x20252a, x, y, width, height);
    box(ink, 0x899489, x + 1, y + 1, width - 3, height - 3);
    box(ink, 0x475854, x + 3, y + 3, width - 5, height - 5);
    box(ink, 0x64746b, x + 5, y + 5, width - 10, height - 10);
    box(ink, 0x78877a, x + 5, y + 5, width - 10, 1);
    box(ink, 0x4f5c55, x + 5, y + height - 6, width - 10, 1);
    box(ink, 0x2d3a38, x + 4, y + 4, 2, 2);
    box(ink, 0xa6af9d, x + 4, y + 4, 1, 1);
    box(ink, 0x2d3a38, x + width - 6, y + height - 6, 2, 2);
    box(ink, 0xa6af9d, x + width - 6, y + height - 6, 1, 1);
  });
}

export function shoreEdges(tiles: readonly string[], col: number, row: number): number {
  return SHORE_SIDES.reduce((mask, [dx, dy], side) =>
    tiles[row + dy]?.[col + dx] === "~" ? mask : mask | (1 << side), 0);
}

function shore(ink: Ink, mask: number): void {
  const banks: readonly Bounds[] = [[0, 0, TILE, 2], [TILE - 2, 0, 2, TILE],
    [0, TILE - 2, TILE, 2], [0, 0, 2, TILE]];
  const shallows: readonly Bounds[] = [[1, 2, TILE - 2, 2], [TILE - 4, 1, 2, TILE - 2],
    [1, TILE - 4, TILE - 2, 2], [2, 1, 2, TILE - 2]];
  banks.forEach((bank, side) => {
    if (!(mask & (1 << side))) return;
    box(ink, 0x53634b, ...bank);
    box(ink, 0x387278, ...shallows[side]);
  });
}

export function water(ink: Ink, frame: number): void {
  box(ink, 0x163b43, 0, 0, TILE, TILE);
  for (let row = 0; row < 4; row++) {
    const x = (row * 11 + frame % WATER_FRAMES * 3) % 18 + 2;
    const y = row * 8 + 1;
    box(ink, 0x1e5058, 0, y + 3, TILE, 4);
    box(ink, 0x2b6369, 0, y + 3, TILE, 1);
    box(ink, 0x387278, x, y + 2, 11, 1);
    box(ink, 0x70a8a4, x + 3, y + 1, 4, 1);
    box(ink, 0x102f3a, 21 - Math.floor(x / 3), y + 7, 7, 1);
  }
  shore(ink, Math.floor(frame / WATER_FRAMES));
}

export function ice(ink: Ink, frame: number): void {
  box(ink, 0x577b84, 0, 0, TILE, TILE);
  box(ink, 0x9ab7b3, 1, 1, TILE - 2, TILE - 2);
  box(ink, 0xabc6c2, 2, 2, TILE - 4, TILE - 4);
  box(ink, 0x91aeae, 3, 21, 26, 6);
  for (let step = 0; step < 7; step++) {
    box(ink, 0xeff8e7, 5 + step, 15 - step, 2, 1);
    box(ink, 0x779ba0, 15 + step, 12 + step, 2, 1);
    box(ink, 0xc8e1d7, 13 + step, 24 - step, 2, 1);
  }
  const glint = 5 + frame * 8;
  box(ink, 0xe8f6e8, glint, 5, 5, 1);
  box(ink, 0xd0e5de, glint + 6, 5, 1, 1);
}

const BUSHES = [[8, 9], [21, 8], [14, 18], [25, 22], [7, 25]] as const;

export function forestFloor(ink: Ink, variant: number): void {
  loam(ink, variant);
  BUSHES.forEach(([x, y]) => {
    box(ink, 0x202e24, x - 5, y - 2, 10, 9);
    box(ink, 0x2a3729, x - 3, y + 6, 8, 2);
  });
}

export function brush(ink: Ink, variant: number): void {
  BUSHES.forEach(([x, y], index) => crown(ink, x, y, (index + variant) % 3));
}

function crown(ink: Ink, x: number, y: number, tone: number): void {
  box(ink, 0x1a2c21, x - 5, y - 2, 10, 7);
  box(ink, 0x253e2a, x - 4, y - 4, 10, 7);
  box(ink, [0x456442, 0x3b613d, 0x4c7045][tone], x - 3, y - 4, 8, 5);
  box(ink, 0x57794a, x - 1, y - 5, 5, 3);
  box(ink, 0x769158, x, y - 5, 2, 1);
  box(ink, 0x324b32, x + 1, y + 1, 5, 3);
  box(ink, 0x4b7946, x - 4, y, 3, 2);
}
