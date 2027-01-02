import * as Phaser from "phaser";
import { cellAt, DELTA as VECTORS } from "./arena.js";
import { groundKey, makeTextures, surfaceKey } from "./art.js";
import { BASE_PROJECTILE_SPEED, CLASSIC_LEVELS, projectileSpeed } from "./classic.js";
import { drawEnemyFeedback, drawPickup, drawTankFeedback, MuzzleFlashes } from "./feedback.js";
import { COLS, HZ, ROWS, TILE } from "./model.js";
import type { Bullet, Direction, Effect, Mode, Seat, State, Tank } from "./model.js";

import { isVersus, teamFor } from "./modes.js";
import { shoreEdges, wallKey } from "./terrainArt.js";

const FRAME_MS = 1000 / HZ;
const CARRIER_FLASH_MS = 250;
const ROTATION: Record<Direction, number> = { up: 0, right: 90, down: 180, left: 270 };
const PARTICLES = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]] as const;

function drawBullet(ink: Phaser.GameObjects.Graphics, bullet: Bullet, classic: boolean): void {
  const [dx, dy] = VECTORS[bullet.dir];
  const fast = classic && projectileSpeed(bullet) > BASE_PROJECTILE_SPEED;
  const steel = classic && (bullet.level ?? 1) >= CLASSIC_LEVELS;
  const trail = fast ? 8 : 0;
  const tail = trail || 4;
  const tailX = Math.round(bullet.x - dx * tail);
  const tailY = Math.round(bullet.y - dy * tail);
  const x = Math.round(bullet.x);
  const y = Math.round(bullet.y);
  ink.fillStyle(steel ? 0x8ee0ec : 0xff8b44, fast ? .8 : .44);
  ink.fillRect(tailX - 2 - Math.max(0, -dx * trail), tailY - 2 - Math.max(0, -dy * trail),
    4 + Math.abs(dx * trail), 4 + Math.abs(dy * trail));
  ink.fillStyle(steel ? 0xb6ebed : 0xffc963).fillRect(x - 2, y - 2, 5, 5);
  ink.fillStyle(0xfff1d4).fillRect(x - 1, y - 1, 3, 3);
}

function drawBlast(ink: Phaser.GameObjects.Graphics, effect: Effect, steel: boolean): void {
  const spread = Math.max(3, 20 - effect.ttl * 2);
  const size = Math.max(2, Math.min(7, effect.ttl));
  const alpha = Math.min(1, effect.ttl / 5);
  const x = Math.round(effect.x);
  const y = Math.round(effect.y);
  const [smoke, flash, light, dark, spark] = steel
    ? [0x59717a, 0xe8f7ed, 0xc5e4de, 0x83afba, 0xeffaf3]
    : [0xbf5932, 0xffd184, 0xffb258, 0xd57544, 0xffde9b];
  ink.fillStyle(smoke, alpha * .7).fillCircle(x, y, spread + 3);
  if (effect.ttl >= 4) ink.fillStyle(flash, alpha).fillRect(x - 3, y - 3, 6, 6);
  PARTICLES.forEach(([dx, dy], i) => {
    ink.fillStyle(i % 2 ? light : dark, alpha);
    ink.fillRect(x + dx * spread - 1, y + dy * spread - 1, size, size);
    ink.fillStyle(spark, alpha * .65).fillRect(x + dx * (spread + 5), y + dy * (spread + 5), 2, 2);
  });
}

function drawIceTracks(ink: Phaser.GameObjects.Graphics, tiles: readonly string[], tank: Tank, x: number, y: number): void {
  if (cellAt(tiles, x, y) !== "I") return;
  const [dx, dy] = VECTORS[tank.dir];
  const treadOffset = 8;
  const trailOffset = 15;
  for (const side of [-treadOffset, treadOffset]) {
    const trailX = Math.round(x - dx * trailOffset + dy * side);
    const trailY = Math.round(y - dy * trailOffset + dx * side);
    if (cellAt(tiles, trailX, trailY) === "I") {
      ink.fillStyle(0xe7f8ee, .75).fillRect(trailX, trailY, 1 + Math.abs(dx) * 2, 1 + Math.abs(dy) * 2);
    }
  }
}

interface Cell {
  ground: Phaser.GameObjects.Image;
  image: Phaser.GameObjects.Image;
  tile: string;
  variant: number;
}

interface TankSprite {
  image: Phaser.GameObjects.Image;
  travel: number;
}

export function startScene(
  read: () => State, step: () => void, seat: () => Seat | undefined, parent: string | HTMLElement = "arena",
): Phaser.Game {
  return new Phaser.Game({
    type: Phaser.CANVAS,
    parent,
    input: typeof parent === "string" ? undefined : { keyboard: false, mouse: false, touch: false },
    backgroundColor: "#31382d",
    width: COLS * TILE,
    height: ROWS * TILE,
    pixelArt: true,
    roundPixels: true,
    scene: new Arena(read, step, seat),
  });
}

class Arena extends Phaser.Scene {
  private cells: Cell[] = [];
  private tanks = new Map<string, TankSprite>();
  private readonly muzzles = new MuzzleFlashes();
  private readonly reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  private drawnState?: State;
  private ink!: Phaser.GameObjects.Graphics;
  private elapsed = 0;
  private marks!: Phaser.GameObjects.Graphics;

  constructor(
    private readonly read: () => State,
    private readonly tick: () => void,
    private readonly seat: () => Seat | undefined,
  ) {
    super("ironwood-arena");
  }

  create(): void {
    // Phaser's Canvas rounding pads sprites, which makes walls bleed into adjacent cells.
    this.cameras.main.setRoundPixels(false);
    makeTextures(this);
    for (let row = 0; row < ROWS; row++) this.makeRow(row);
    this.ink = this.add.graphics().setDepth(4);
    this.marks = this.add.graphics().setDepth(5);
    this.game.canvas.setAttribute("role", "img");
    this.game.canvas.setAttribute("aria-label", "Top-down tank battlefield");
  }

  private makeRow(row: number): void {
    const y = (row + .5) * TILE;
    for (let col = 0; col < COLS; col++) {
      const x = (col + .5) * TILE;
      this.cells.push({
        ground: this.add.image(x, y, groundKey(col, row)),
        image: this.add.image(x, y, "loam0").setVisible(false),
        tile: ".",
        variant: (col * 5 + row * 7) % 12,
      });
    }
  }

  update(time: number, delta: number): void {
    this.elapsed += Math.min(delta, FRAME_MS * 3);
    while (this.elapsed >= FRAME_MS) {
      this.elapsed -= FRAME_MS;
      this.tick();
    }
    const state = this.read();
    if (this.drawnState && (state.tick < this.drawnState.tick || state.mode !== this.drawnState.mode)) this.resetTanks();
    this.drawnState = state;
    const tanks = [...state.players, ...state.enemies];
    this.paintTerrain(state, this.reducedMotion.matches ? 0 : time);
    const flash = this.reducedMotion.matches || Math.floor(time / CARRIER_FLASH_MS) % 2 === 0;
    this.ink.clear();
    this.paintArmor(tanks, state, flash);
    this.paintMarks(state);
    this.muzzles.paint(this.ink, tanks, time);
    state.bullets.forEach(bullet => drawBullet(this.ink, bullet, state.classic !== undefined));
    state.effects.forEach(effect => {
      const tile = cellAt(state.tiles, effect.x, effect.y);
      drawBlast(this.ink, effect, wallKey(tile, 0)?.startsWith("steel") ?? false);
    });
    state.pickups.forEach(pickup => drawPickup(this.marks, pickup, time));
  }

  private paintTerrain(state: State, time: number): void {
    this.cells.forEach((cell, index) => {
      const col = index % COLS;
      const row = Math.floor(index / COLS);
      const tile = state.tiles[row]?.[col] ?? ".";
      if (cell.tile !== tile) {
        cell.tile = tile;
        cell.ground.setTexture(groundKey(col, row, tile === "*"));
        cell.image.setDepth(tile === "*" ? 3 : 1);
      }
      const shore = tile === "~" ? shoreEdges(state.tiles, col, row) : 0;
      const key = surfaceKey(tile, cell.variant, state.baseAlive, time, state.enemyBaseAlive, shore);
      cell.image.setVisible(key !== undefined);
      if (key && key !== cell.image.texture.key) cell.image.setTexture(key);
    });
  }

  private resetTanks(): void {
    for (const sprite of this.tanks.values()) sprite.image.destroy();
    this.tanks.clear();
    this.muzzles.clear();
  }

  private paintArmor(tanks: Tank[], state: State, flash: boolean): void {
    const { mode, classic, tiles } = state;
    const active = new Set<string>();
    tanks.forEach(tank => {
      if (tank.lives <= 0) return;
      active.add(tank.id);
      const color = classic && tank.carrier ? (flash ? "carrier-lit" : "carrier") : armorColor(mode, tank.id);
      this.paintTank(tank, color, tiles);
    });
    for (const [id, sprite] of this.tanks) {
      if (active.has(id)) continue;
      sprite.image.destroy();
      this.tanks.delete(id);
    }
  }

  private paintMarks(state: State): void {
    this.marks.clear();
    const ownSeat = this.seat();
    for (const tank of state.players) {
      const sprite = this.tanks.get(tank.id)?.image;
      if (!sprite) continue;
      const x = Math.round(sprite.x);
      const y = Math.round(sprite.y);
      if (tank.id === ownSeat) this.drawOwnMark(x, y);
      else if (ownSeat && teammate(state.mode, tank.id, ownSeat)) this.drawAllyMark(x, y);
      drawTankFeedback(this.marks, tank, x, y, state.classic !== undefined);
    }
    if (state.classic) this.paintEnemyMarks(state.enemies, state.classic.freezeTicks > 0);
  }

  private paintEnemyMarks(enemies: readonly Tank[], frozen: boolean): void {
    for (const tank of enemies) {
      const sprite = this.tanks.get(tank.id)?.image;
      if (!sprite) continue;
      drawEnemyFeedback(this.marks, tank, Math.round(sprite.x), Math.round(sprite.y), frozen);
    }
  }

  private drawOwnMark(x: number, y: number): void {
    const top = Math.max(1, y - 17);
    this.marks.fillStyle(0x151d1a).fillRect(x - 5, top, 10, 5);
    this.marks.fillStyle(0xf4f2dc).fillRect(x - 4, top, 8, 2);
    this.marks.fillRect(x - 1, top + 2, 2, 2);
  }

  private drawAllyMark(x: number, y: number): void {
    const bottom = Math.min(ROWS * TILE - 4, y + 13);
    this.marks.fillStyle(0x15211a).fillRect(x - 5, bottom, 10, 3);
    this.marks.fillStyle(0x9cbb9d).fillRect(x - 3, bottom, 6, 2);
  }

  private paintTank(tank: Tank, color: string, tiles: readonly string[]): void {
    const sprite = this.tanks.get(tank.id);
    if (!sprite) {
      const next = this.add.image(tank.x, tank.y, color + "0").setDepth(2).setAngle(ROTATION[tank.dir]);
      this.tanks.set(tank.id, { image: next, travel: 0 });
      return;
    }
    const { image } = sprite;
    const distance = Phaser.Math.Distance.Between(image.x, image.y, tank.x, tank.y);
    const fraction = distance < 1 || distance >= TILE ? 1 : .65;
    const x = Phaser.Math.Linear(image.x, tank.x, fraction);
    const y = Phaser.Math.Linear(image.y, tank.y, fraction);
    sprite.travel = distance >= TILE ? 0 : (sprite.travel + distance * fraction) % 10;
    const texture = color + Math.floor(sprite.travel / 5);
    image.setPosition(x, y).setAngle(ROTATION[tank.dir]);
    if (distance >= 1 && distance < TILE && !this.reducedMotion.matches) drawIceTracks(this.ink, tiles, tank, x, y);
    if (image.texture.key !== texture) image.setTexture(texture);
  }
}

function armorColor(mode: Mode, id: string): string {
  const team = teamFor(mode, id);
  if (team) return team === "amber" ? "p1" : "p2";
  return id === "p1" || id === "p2" || id === "p3" || id === "p4" ? id : "enemy";
}

function teammate(mode: Mode, id: string, ownSeat: Seat): boolean {
  return !isVersus(mode) || teamFor(mode, id) === teamFor(mode, ownSeat);
}
