import type { State } from "./model.js";
import { isVersus } from "./modes.js";

export const STARTING_LIVES = 3;

export function defenseLives(state: State): number {
  return state.players.reduce((total, player) => total + player.lives, 0);
}

export function defenseLoss(state: State): "base" | "lives" | "both" | null {
  if (isVersus(state.mode)) return null;
  const outOfLives = defenseLives(state) === 0;
  if (!state.baseAlive) return outOfLives ? "both" : "base";
  return outOfLives ? "lives" : null;
}
