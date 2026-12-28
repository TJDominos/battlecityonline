import { defenseLoss } from "./defense.js";
import type { Campaign, State } from "./model.js";
import { STAGE_BREAK_TICKS, STAGE_COUNT, stageTiles } from "./stages.js";

export function stageTick(state: State): number {
  return state.tick - (state.campaign?.startTick ?? 0);
}

export function startStage(fresh: State, stage: number, pack: string, firstStage = 1): State {
  const campaign: Campaign = { stage, pack, startTick: fresh.tick, startScore: fresh.score, advanceTicks: 0 };
  if (firstStage > 1) campaign.firstStage = firstStage;
  return {
    ...fresh,
    tiles: stageTiles(stage, pack),
    campaign,
  };
}

export function advanceStageBreak(state: State, campaign: Campaign, newBattlefield: () => State): State {
  const tick = state.tick + 1;
  if (campaign.advanceTicks > 1) {
    return { ...state, tick, campaign: { ...campaign, advanceTicks: campaign.advanceTicks - 1 } };
  }
  const fresh = newBattlefield();
  const players = fresh.players.map((tank, index) => {
    const { lives, level, lastSeq, lastFireSeq } = state.players[index];
    return { ...tank, lives, level, lastSeq, lastFireSeq };
  });
  return startStage({ ...fresh, tick, score: state.score, players }, campaign.stage + 1, campaign.pack, campaign.firstStage);
}

export function resolveDefense(state: State): void {
  if (defenseLoss(state)) {
    state.phase = "lost";
    return;
  }
  if (state.enemies.length > 0 || state.remaining > 0) return;
  if (!state.campaign || state.campaign.stage === STAGE_COUNT) {
    state.phase = "won";
    return;
  }
  state.campaign = { ...state.campaign, advanceTicks: STAGE_BREAK_TICKS };
}
