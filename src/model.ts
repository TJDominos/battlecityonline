export const COLS = 13;
export const ROWS = 13;
export const TILE = 32;
export const HZ = 20;
export const STAR_SHIELD_TICKS = 3 * HZ;
export const MAX_TANK_LEVEL = 3;
export const MAX_RAPID_TICKS = 120;
export const MAX_PICKUP_TICKS = 24;
export const MAX_SQUAD_PICKUPS = 3;
export const PICKUP_KINDS = ["star", "armor", "rapid"] as const;
export const CLASSIC_KINDS = ["star", "helmet", "shovel", "grenade", "clock", "life"] as const;

export type Direction = "up" | "down" | "left" | "right";
export type Mode = "solo" | "coop" | "coop4" | "duel" | "teams";
export type RoomMode = Exclude<Mode, "solo">;
export type Seat = "p1" | "p2" | "p3" | "p4";
export type Team = "amber" | "cyan";
export type Phase = "playing" | "won" | "lost" | "draw";
export type ClassicKind = typeof CLASSIC_KINDS[number];
export type PickupKind = typeof PICKUP_KINDS[number] | ClassicKind;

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
  helmetTicks?: number;
  iceTicks?: number;
  carrier?: boolean;
}

export interface Bullet {
  x: number;
  y: number;
  dir: Direction;
  owner: string;
  level?: number;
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

export interface ClassicDefense {
  spawned: number;
  freezeTicks: number;
  shovelTicks: number;
  /** Unspawned pickup opportunities for the current four-player stage. */
  pendingDrops?: number;
}

export interface Campaign {
  /** One-based stage number within the pack. */
  stage: number;
  /** One-based starting stage, omitted for a run that starts at stage 1. */
  firstStage?: number;
  startTick: number;
  startScore: number;
  advanceTicks: number;
  pack: string;
}

export interface CoopScores {
  bySeat: Partial<Record<Seat, number>>;
  unassigned: number;
}

export interface State {
  tick: number;
  seed: number;
  mode: Mode;
  phase: Phase;
  score: number;
  coopScores?: CoopScores;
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
  classic?: ClassicDefense;
  campaign?: Campaign;
}
