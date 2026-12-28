export const COLS = 13;
export const ROWS = 13;
export const TILE = 32;
export const HZ = 20;

export type Direction = "up" | "down" | "left" | "right";
export type Mode = "solo" | "coop";
export type Phase = "playing" | "won" | "lost";

export interface Input {
  dir: Direction | null;
  fire: boolean;
  seq: number;
  fireSeq: number;
}

export interface Tank {
  id: string;
  x: number;
  y: number;
  dir: Direction;
  lives: number;
  cooldown: number;
  lastSeq: number;
  lastFireSeq: number;
}

export interface Bullet {
  x: number;
  y: number;
  dir: Direction;
  owner: string;
}

export interface Effect {
  x: number;
  y: number;
  ttl: number;
}

export interface State {
  tick: number;
  mode: Mode;
  phase: Phase;
  score: number;
  tiles: string[];
  players: Tank[];
  enemies: Tank[];
  bullets: Bullet[];
  effects: Effect[];
  baseAlive: boolean;
  remaining: number;
}
