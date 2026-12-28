import type { Mode } from "./model.js";
import { STAGE_COUNT } from "./stages.js";

const FIRST_WAVE = { count: 40, capacity: 5, interval: 40 };
const FINAL_WAVE = { count: 120, capacity: 8, interval: 20 };

function stageValue(first: number, last: number, stage: number): number {
  return Math.round(first + (last - first) * (stage - 1) / (STAGE_COUNT - 1));
}

export function defenseCount(mode: Mode, stage = 1): number {
  return mode === "coop4" ? stageValue(FIRST_WAVE.count, FINAL_WAVE.count, stage) : 20;
}

export function enemyCapacity(mode: Mode, stage = 1, classic = true): number {
  if (mode !== "coop4") return 3;
  return classic ? stageValue(FIRST_WAVE.capacity, FINAL_WAVE.capacity, stage) : 4;
}

export function reinforcementInterval(mode: Mode, stage = 1, classic = true): number {
  if (mode !== "coop4") return 75;
  return classic ? stageValue(FIRST_WAVE.interval, FINAL_WAVE.interval, stage) : 50;
}
