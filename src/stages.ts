import { MAP } from "./arena.js";
import { HZ } from "./model.js";
import { readStagePack } from "./packReader.js";
import type { StageLayout, StagePack } from "./packReader.js";
import { LATER_LAYOUTS } from "./stageLayouts.js";

export const STAGE_COUNT = 35;
export const STAGE_BREAK_TICKS = 3 * HZ;
export const DEFAULT_PACK = "ironwood-v1";

const BUILT_IN_PACK: StagePack = {
  id: DEFAULT_PACK,
  stages: [
    { id: "Ironwood Depot", tiles: MAP },
    ...LATER_LAYOUTS.map(([id, ...rows]) => ({ id, tiles: [MAP[0], ...rows, ...MAP.slice(-2)] })),
  ],
};
let localPack: StagePack | undefined;

function findPack(id: string): StagePack | undefined {
  if (id === DEFAULT_PACK) return BUILT_IN_PACK;
  return localPack?.id === id ? localPack : undefined;
}

function findStage(stage: number, pack: string): StageLayout {
  const selected = findPack(pack);
  if (!selected) throw new Error("Unknown campaign pack.");
  if (!Number.isInteger(stage) || stage < 1 || stage > STAGE_COUNT) {
    throw new RangeError("Campaign stage is unavailable.");
  }
  return selected.stages[stage - 1];
}

export function stageTiles(stage: number, pack = DEFAULT_PACK): string[] {
  return [...findStage(stage, pack).tiles];
}

export function stageName(stage: number, pack = DEFAULT_PACK): string {
  return findStage(stage, pack).id;
}

export function hasStagePack(pack: string): boolean {
  return findPack(pack) !== undefined;
}

export function registerStagePack(value: unknown): string {
  localPack = readStagePack(value, STAGE_COUNT);
  return localPack.id;
}
