import { MAP } from "./arena.js";
import { HZ } from "./model.js";

export const STAGE_COUNT = 35;
export const STAGE_BREAK_TICKS = 3 * HZ;
export const DEFAULT_PACK = "ironwood-v1";

export function stageTiles(stage: number, pack = DEFAULT_PACK): string[] {
  if (pack !== DEFAULT_PACK) throw new Error("Unknown campaign pack.");
  if (stage !== 1) throw new RangeError("Campaign stage is unavailable.");
  return [...MAP];
}
