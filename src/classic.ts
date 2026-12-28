import { center, makeTank } from "./arena.js";
import type { Bullet, Mode, State, Tank } from "./model.js";
import { isVersus } from "./modes.js";

export const CLASSIC_LEVELS = 4;
export const CARRIER_NUMBERS = [4, 11, 18] as const;
const FIRST_SQUAD_CARRIER = 4;
const SQUAD_CARRIER_SPACING = 5;
export const HELMET_TICKS = 212;
export const FREEZE_TICKS = 212;
export const SHOVEL_TICKS = 426;
export const BASE_PROJECTILE_SPEED = 8;

const FAST_PROJECTILE_LEVEL = 2;
const FAST_PROJECTILE_SPEED = 16;
const SECOND_SHELL_LEVEL = 3;

export { defenseCount } from "./coopWaves.js";

export function isCarrier(mode: Mode, number: number): boolean {
  return mode === "coop4"
    ? number >= FIRST_SQUAD_CARRIER && (number - FIRST_SQUAD_CARRIER) % SQUAD_CARRIER_SPACING === 0
    : CARRIER_NUMBERS.some(carrier => carrier === number);
}

export function carrierCount(mode: Mode, spawned: number): number {
  return mode === "coop4" ? Math.max(0, 1 + Math.floor((spawned - FIRST_SQUAD_CARRIER) / SQUAD_CARRIER_SPACING))
    : CARRIER_NUMBERS.filter(number => number <= spawned).length;
}

export function deployClassicEnemy(state: State, column: number): void {
  const classic = state.classic;
  if (!classic || state.remaining <= 0) return;
  const number = ++classic.spawned;
  const enemy = makeTank(`e${number}`, center(column), center(0), "down", 1, 20);
  if (isCarrier(state.mode, number)) enemy.carrier = true;
  state.enemies.push(enemy);
  state.remaining--;
}

export function usesClassicProjectiles(state: State, owner: string): boolean {
  return state.classic !== undefined && !isVersus(state.mode)
    && state.players.some(player => player.id === owner);
}

export function projectileSpeed(bullet: Bullet): number {
  return (bullet.level ?? 1) >= FAST_PROJECTILE_LEVEL ? FAST_PROJECTILE_SPEED : BASE_PROJECTILE_SPEED;
}

export function canFireClassic(state: State, tank: Tank): boolean {
  const limit = (tank.level ?? 1) >= SECOND_SHELL_LEVEL ? 2 : 1;
  return state.bullets.filter(bullet => bullet.owner === tank.id).length < limit;
}
