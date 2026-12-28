export const COLS = 13;
export const ROWS = 13;
export const TILE = 32;
export const HZ = 20;
export const STAR_SHIELD_TICKS = 3 * HZ;
export const MAX_TANK_LEVEL = 3;
export const MAX_RAPID_TICKS = 120;
export const MAX_PICKUP_TICKS = 24;
export const PICKUP_KINDS = ["star", "armor", "rapid"] as const;

export type Direction = "up" | "down" | "left" | "right";
export type Mode = "solo" | "coop" | "coop4" | "duel" | "teams";
export type RoomMode = Exclude<Mode, "solo">;
export type Seat = "p1" | "p2" | "p3" | "p4";
export type Team = "amber" | "cyan";
export type Phase = "playing" | "won" | "lost" | "draw";
export type PickupKind = typeof PICKUP_KINDS[number];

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
  respawnTicks?: number;
  shieldTicks?: number;
  starShieldTicks?: number;
  level?: number;
  armor?: boolean;
  rapidTicks?: number;
  pickupKind?: PickupKind;
  pickupTicks?: number;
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

export interface Pickup {
  x: number;
  y: number;
  kind: PickupKind;
  ttl: number;
}

export interface State {
  tick: number;
  seed: number;
  mode: Mode;
  phase: Phase;
  score: number;
  tiles: string[];
  players: Tank[];
  enemies: Tank[];
  bullets: Bullet[];
  effects: Effect[];
  pickups: Pickup[];
  baseAlive: boolean;
  enemyBaseAlive?: boolean;
  winner?: Team | null;
  remaining: number;
}
