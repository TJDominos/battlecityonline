import type { Bullet, Mode, State, Tank } from "./model.js";
import { isVersus } from "./modes.js";

export const CLASSIC_LEVELS = 4;
export const CARRIER_NUMBERS = [4, 11, 18] as const;
export const HELMET_TICKS = 212;
export const FREEZE_TICKS = 212;
export const SHOVEL_TICKS = 426;
export const BASE_PROJECTILE_SPEED = 8;

const FAST_PROJECTILE_LEVEL = 2;
const FAST_PROJECTILE_SPEED = 16;
const SECOND_SHELL_LEVEL = 3;

export function defenseCount(mode: Mode): number {
  return mode === "coop4" ? 24 : 20;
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
