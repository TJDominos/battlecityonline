import type { MatchConfig } from "#server-sdk";
import type { CoopMode } from "../src/lobbyContract.js";
import { STAGE_COUNT } from "../src/stages.js";

type MatchIdentity = Pick<MatchConfig, "matchId" | "options">;

export function isCoopMode(value: unknown): value is CoopMode {
  return value === "coop" || value === "coop4";
}

export function matchSeed({ matchId, options }: MatchIdentity): number {
  const root = options?.randomSeed;
  const source = typeof root === "string" && /^[0-9a-f]{64}$/.test(root) ? `${matchId}:${root}` : matchId;
  // FNV-1a folds the server-provided match identity into the replay seed.
  let seed = 2166136261;
  for (const byte of new TextEncoder().encode(source)) seed = Math.imul(seed ^ byte, 16777619);
  return seed >>> 0;
}

export function selectStage(
  stage: number | "random", room: Pick<MatchConfig, "gameId" | "matchId" | "options">, tableId: string,
): number {
  if (stage !== "random") return stage;
  const seed = matchSeed({ matchId: JSON.stringify([room.gameId, room.matchId, tableId]), options: room.options });
  return seed % STAGE_COUNT + 1;
}
