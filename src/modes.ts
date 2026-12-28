import type { Mode, RoomMode, Seat, Team } from "./model.js";

export const ROOM_MODES: readonly RoomMode[] = ["coop", "coop4", "duel", "teams"];

const PAIR: readonly Seat[] = ["p1", "p2"];
const SQUAD: readonly Seat[] = ["p1", "p2", "p3", "p4"];
const MODE_SEATS: Record<Mode, readonly Seat[]> = {
  solo: ["p1"],
  coop: PAIR,
  coop4: SQUAD,
  duel: PAIR,
  teams: SQUAD,
};

export function isRoomMode(value: unknown): value is RoomMode {
  return ROOM_MODES.some(mode => mode === value);
}

export function isVersus(mode: Mode): boolean {
  return mode === "duel" || mode === "teams";
}

export function seatsFor(mode: Mode): readonly Seat[] {
  return MODE_SEATS[mode];
}

export function teamFor(mode: Mode, id: string): Team | null {
  if (!isVersus(mode)) return null;
  const index = seatsFor(mode).findIndex(seat => seat === id);
  if (index < 0) return null;
  return index % 2 === 0 ? "amber" : "cyan";
}
