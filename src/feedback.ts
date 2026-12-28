import type Phaser from "phaser";
import { DELTA } from "./arena.js";
import { CLASSIC_LEVELS } from "./classic.js";
import { drawPickupIcon, pickupColor } from "./art.js";
import { MAX_PICKUP_TICKS, MAX_TANK_LEVEL } from "./model.js";
import type { Direction, Pickup, PickupKind, Tank } from "./model.js";

type Ink = Phaser.GameObjects.Graphics;

export function drawPickup(ink: Ink, pickup: Pickup, time: number): void {
  const x = Math.round(pickup.x);
  const y = Math.round(pickup.y + Math.sin(time / 140) * 2);
  const color = pickupColor(pickup.kind);
  const pulse = .5 + .3 * Math.sin(time / 110);
  ink.fillStyle(0x111b18, .96).fillRect(x - 12, y - 10, 25, 23);
  ink.lineStyle(1, color, pickup.ttl <= 20 ? pulse : .85).strokeRect(x - 12, y - 10, 25, 23);
  drawPickupIcon(ink, pickup.kind, x, y);
}

export function drawTankFeedback(ink: Ink, tank: Tank, x: number, y: number, classic: boolean): void {
  if (classic) {
    if (tank.helmetTicks) drawHelmet(ink, x, y);
  } else {
    drawLegacyTank(ink, tank, x, y);
  }
  const level = Math.min(tank.level ?? 1, classic ? CLASSIC_LEVELS : MAX_TANK_LEVEL);
  if (level > 1) drawLevel(ink, level, x, y);
  if (tank.pickupKind && tank.pickupTicks) drawCollected(ink, tank.pickupKind, tank.pickupTicks, x, y);
}

function drawLevel(ink: Ink, level: number, x: number, y: number): void {
  ink.fillStyle(0x1b2118).fillRect(x - 17, y - 8, 4, level * 4 + 1);
  ink.fillStyle(0xffdc75);
  for (let pip = 0; pip < level; pip++) ink.fillRect(x - 16, y - 7 + pip * 4, 2, 3);
}

function drawLegacyTank(ink: Ink, tank: Tank, x: number, y: number): void {
  if (tank.starShieldTicks && tank.lives > 0) {
    const color = pickupColor("star");
    ink.fillStyle(color, .12).fillRect(x - 17, y - 17, 34, 34);
    ink.lineStyle(2, color).strokeRect(x - 17, y - 17, 34, 34);
  }
  if (tank.shieldTicks) ink.lineStyle(1, 0xd3ebe1, .85).strokeRect(x - 13, y - 13, 26, 26);
  if (tank.armor) drawArmor(ink, x, y);
  if ((tank.rapidTicks ?? 0) > 0) ink.fillStyle(pickupColor("rapid")).fillRect(x + 13, y - 4, 2, 8);
}

function drawHelmet(ink: Ink, x: number, y: number): void {
  const color = pickupColor("helmet");
  ink.fillStyle(color, .16).fillCircle(x, y, 19);
  ink.lineStyle(2, color).strokeCircle(x, y, 19);
}

export function drawEnemyFeedback(ink: Ink, tank: Tank, x: number, y: number, frozen: boolean): void {
  if (frozen) {
    ink.fillStyle(pickupColor("clock")).fillRect(x - 10, y + 13, 5, 2).fillRect(x + 5, y + 13, 5, 2);
    ink.fillRect(x - 7, y + 10, 2, 5).fillRect(x + 5, y + 10, 2, 5);
  }
  if (tank.carrier) {
    const top = Math.max(1, y - 20);
    ink.fillStyle(0x511e25).fillRect(x - 5, top, 10, 6);
    ink.fillStyle(0xffb4aa).fillRect(x - 3, top + 2, 6, 2);
  }
}

function drawArmor(ink: Ink, x: number, y: number): void {
  ink.fillStyle(0x71d1ed);
  ink.fillRect(x - 16, y - 13, 5, 2).fillRect(x - 16, y + 11, 5, 2);
  ink.fillRect(x + 11, y - 13, 5, 2).fillRect(x + 11, y + 11, 5, 2);
}

function drawCollected(ink: Ink, kind: PickupKind, ticks: number, x: number, y: number): void {
  const top = Math.max(9, y - 22 - Math.floor((MAX_PICKUP_TICKS - ticks) / 3));
  ink.fillStyle(0x111b18, .92).fillRect(x - 6, top - 5, 13, 12);
  drawPickupIcon(ink, kind, x, top, 1);
}

interface Shot {
  cooldown: number;
  lives: number;
  until?: number;
  direction?: Direction;
}

export class MuzzleFlashes {
  private previous = new Map<string, Shot>();

  clear(): void { this.previous.clear(); }

  paint(ink: Ink, tanks: readonly Tank[], time: number): void {
    const next = new Map<string, Shot>();
    for (const tank of tanks) {
      if (tank.lives === 0) continue;
      const shot = this.track(tank, time);
      next.set(tank.id, shot);
      if (shot.until && shot.until > time && shot.direction) this.draw(ink, tank, shot.direction, (shot.until - time) / 95);
    }
    this.previous = next;
  }

  private track(tank: Tank, time: number): Shot {
    const previous = this.previous.get(tank.id);
    const current = { cooldown: tank.cooldown, lives: tank.lives };
    if (!previous || tank.lives !== previous.lives) return current;
    if (tank.cooldown > previous.cooldown) return { ...current, until: time + 95, direction: tank.dir };
    return { ...current, until: previous.until, direction: previous.direction };
  }

  private draw(ink: Ink, tank: Tank, direction: Direction, alpha: number): void {
    const [dx, dy] = DELTA[direction];
    const x = Math.round(tank.x + dx * 16);
    const y = Math.round(tank.y + dy * 16);
    ink.fillStyle(0xffa24f, alpha);
    ink.fillRect(x - 3, y - 3, 7, 7);
    ink.fillRect(x - 2 + dx * 5, y - 2 + dy * 5, 5, 5);
    ink.fillStyle(0xfff3cf, alpha).fillRect(x - 1, y - 1, 3, 3);
    ink.fillRect(x - dy * 6, y + dx * 6, 2, 2);
    ink.fillRect(x + dy * 6, y - dx * 6, 2, 2);
  }
}
