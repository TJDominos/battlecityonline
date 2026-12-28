import type { Mode, State } from "./model.js";
import { seatsFor } from "./modes.js";

export function isCoop(mode: Mode): mode is "coop" | "coop4" {
  return mode === "coop" || mode === "coop4";
}

export function copyCoopScores(state: State): Pick<State, "coopScores"> {
  if (!isCoop(state.mode)) return {};
  const { coopScores } = state;
  const bySeat = coopScores ? { ...coopScores.bySeat }
    : Object.fromEntries(seatsFor(state.mode).map(seat => [seat, 0]));
  return { coopScores: { bySeat, unassigned: coopScores?.unassigned ?? state.score } };
}
