import type { State, Tank } from "./model.js";
import { isVersus, seatsFor } from "./modes.js";

export const STARTING_LIVES = 3;
export const POINTS_PER_ENEMY = 100;

export function defeatEnemy(state: State, enemy: Tank, scorer?: string): void {
  if (enemy.lives <= 0) return;
  enemy.lives = 0;
  state.score += POINTS_PER_ENEMY;
  const { coopScores } = state;
  if (coopScores) {
    const seat = seatsFor(state.mode).find(seat => seat === scorer);
    if (seat) coopScores.bySeat[seat] = (coopScores.bySeat[seat] ?? 0) + POINTS_PER_ENEMY;
    else coopScores.unassigned += POINTS_PER_ENEMY;
  }
  state.effects.push({ x: enemy.x, y: enemy.y, ttl: 13 });
}

export function defenseLives(state: State): number {
  return state.players.reduce((total, player) => total + player.lives, 0);
}

export function defenseLoss(state: State): "base" | "lives" | "both" | null {
  if (isVersus(state.mode)) return null;
  const outOfLives = defenseLives(state) === 0;
  if (!state.baseAlive) return outOfLives ? "both" : "base";
  return outOfLives ? "lives" : null;
}
