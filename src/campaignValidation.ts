import { reinforcementInterval } from "./ai.js";
import { stageTick } from "./campaign.js";
import { CARRIER_NUMBERS, defenseCount } from "./classic.js";
import { classicDefense, initialDeployment } from "./classicValidation.js";
import { POINTS_PER_ENEMY, defenseLoss } from "./defense.js";
import type { Campaign, ClassicDefense, State, Tank } from "./model.js";
import { createState } from "./simulation.js";
import { DEFAULT_PACK, LEGACY_PACK, STAGE_BREAK_TICKS, STAGE_COUNT, hasStagePack, stageTiles } from "./stages.js";

function sameTank(actual: Tank, expected: Tank): boolean {
  const keys = Object.keys(actual) as (keyof Tank)[];
  return keys.length === Object.keys(expected).length && keys.every(key => actual[key] === expected[key]);
}

function freshPlayer(actual: Tank, expected: Tank, completedStages: number): boolean {
  if (completedStages === 0) return sameTank(actual, expected);
  const { lives, level, lastSeq, lastFireSeq } = actual;
  return sameTank(actual, { ...expected, lives, level, lastSeq, lastFireSeq });
}

function freshStage(
  state: State, classic: ClassicDefense, campaign: Campaign, tiles: readonly string[], completedStages: number,
): boolean {
  const fresh = createState(state.mode, state.seed);
  return state.phase === "playing" && state.baseAlive && state.score === campaign.startScore
    && classic.freezeTicks === 0 && classic.shovelTicks === 0
    && state.bullets.length === 0 && state.effects.length === 0 && state.pickups.length === 0
    && tiles.every((row, index) => state.tiles[index] === row)
    && state.enemies.length === fresh.enemies.length
    && state.enemies.every((enemy, index) => sameTank(enemy, fresh.enemies[index]))
    && state.players.every((player, index) => freshPlayer(player, fresh.players[index], completedStages));
}

function legalTiming(state: State, classic: ClassicDefense, campaign: Campaign, completedStages: number): boolean {
  const initial = initialDeployment(state.mode);
  const interval = reinforcementInterval(state.mode);
  const minimumClear = (defenseCount(state.mode) - initial) * interval;
  const elapsed = stageTick(state);
  const cleared = state.enemies.length === 0 && state.remaining === 0;
  const intermission = cleared && !defenseLoss(state) && campaign.stage < STAGE_COUNT;
  if (completedStages === 0 ? campaign.startTick !== 0
    : campaign.startTick < completedStages * (minimumClear + STAGE_BREAK_TICKS)) return false;
  if (elapsed < 0 || classic.spawned > initial + Math.floor(elapsed / interval)) return false;
  if (!intermission) return campaign.advanceTicks === 0;
  const frozen = STAGE_BREAK_TICKS - campaign.advanceTicks;
  return campaign.advanceTicks > 0 && elapsed - frozen >= minimumClear;
}

export function campaignDefense(
  state: State, classic: ClassicDefense, campaign: Campaign, allowLocalCampaign: boolean,
): boolean {
  const { stage, pack, startScore, firstStage = 1 } = campaign;
  const completedStages = stage - firstStage;
  if (pack !== DEFAULT_PACK && (state.mode !== "solo" || (pack !== LEGACY_PACK && !allowLocalCampaign)
    || !hasStagePack(pack))) return false;
  if (completedStages < 0 || startScore !== completedStages * defenseCount(state.mode) * POINTS_PER_ENEMY
    || !legalTiming(state, classic, campaign, completedStages)) return false;
  const tiles = stageTiles(stage, pack);
  return classicDefense(state, classic, {
    tiles,
    startScore,
    previousLifeAwards: completedStages * CARRIER_NUMBERS.length,
    clearedPhase: stage === STAGE_COUNT ? "won" : "playing",
  }) && (stageTick(state) !== 0 || freshStage(state, classic, campaign, tiles, completedStages));
}
