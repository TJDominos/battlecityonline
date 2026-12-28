import { stageTick } from "./campaign.js";
import { carrierCount, defenseCount } from "./classic.js";
import { classicDefense, initialDeployment } from "./classicValidation.js";
import { reinforcementInterval } from "./coopWaves.js";
import { POINTS_PER_ENEMY, defenseLoss } from "./defense.js";
import type { Campaign, ClassicDefense, Mode, State, Tank } from "./model.js";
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

function minimumClear(mode: Mode, stage: number): number {
  return (defenseCount(mode, stage) - initialDeployment(mode)) * reinforcementInterval(mode, stage);
}

function precedingStages(mode: Mode, first: number, stage: number) {
  let score = 0;
  let ticks = 0;
  let lifeAwards = 0;
  for (let previous = first; previous < stage; previous++) {
    const count = defenseCount(mode, previous);
    score += count * POINTS_PER_ENEMY;
    ticks += minimumClear(mode, previous) + STAGE_BREAK_TICKS;
    lifeAwards += carrierCount(mode, count);
  }
  return { score, ticks, lifeAwards };
}

function legalTiming(state: State, classic: ClassicDefense, campaign: Campaign, minimumStartTick: number): boolean {
  const { stage, startTick, advanceTicks } = campaign;
  const interval = reinforcementInterval(state.mode, stage);
  const elapsed = stageTick(state);
  const cleared = state.enemies.length === 0 && state.remaining === 0;
  const intermission = cleared && !defenseLoss(state) && stage < STAGE_COUNT;
  if (minimumStartTick === 0 ? startTick !== 0 : startTick < minimumStartTick) return false;
  if (elapsed < 0 || classic.spawned > initialDeployment(state.mode) + Math.floor(elapsed / interval)) return false;
  if (!intermission) return advanceTicks === 0;
  const frozen = STAGE_BREAK_TICKS - advanceTicks;
  return advanceTicks > 0 && elapsed - frozen >= minimumClear(state.mode, stage);
}

export function campaignDefense(
  state: State, classic: ClassicDefense, campaign: Campaign, allowLocalCampaign: boolean,
): boolean {
  const { stage, pack, startScore, firstStage = 1 } = campaign;
  const completedStages = stage - firstStage;
  if (pack !== DEFAULT_PACK && (state.mode !== "solo" || (pack !== LEGACY_PACK && !allowLocalCampaign)
    || !hasStagePack(pack))) return false;
  if (completedStages < 0) return false;
  const previous = precedingStages(state.mode, firstStage, stage);
  if (startScore !== previous.score || !legalTiming(state, classic, campaign, previous.ticks)) return false;
  const tiles = stageTiles(stage, pack);
  return classicDefense(state, classic, {
    tiles,
    startScore,
    previousLifeAwards: previous.lifeAwards,
    clearedPhase: stage === STAGE_COUNT ? "won" : "playing",
  }) && (stageTick(state) !== 0 || freshStage(state, classic, campaign, tiles, completedStages));
}
