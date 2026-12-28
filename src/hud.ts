import { classicLoadoutText, classicTimers, renderUpgradeHelp, secondsRemaining } from "./defenseHud.js";
import { HZ } from "./model.js";
import type { Mode, RoomMode, Seat, State, Tank } from "./model.js";
import { STARTING_LIVES, defenseLives, defenseLoss } from "./defense.js";
import { isVersus, seatsFor, teamFor } from "./modes.js";
import { renderCoopScores, seatName } from "./scoreHud.js";
import { STAGE_COUNT } from "./stages.js";

export { seatName } from "./scoreHud.js";

export const ROOM_TITLES: Record<RoomMode, string> = {
  coop: "Room co-op",
  coop4: "4-player co-op",
  duel: "1v1",
  teams: "2v2",
};

export function element<T extends HTMLElement = HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error("Missing element " + id);
  return found as T;
}

export function text(target: HTMLElement, value: string): void {
  if (target.textContent !== value) target.textContent = value;
}

function setText(id: string, value: string): void {
  text(element(id), value);
}

export function roomStatusText(mode: RoomMode, status: string, seat?: Seat): string {
  if (status === "connected" && seat) return `Room connected. You are ${seatName(mode, seat)}.`;
  if (status === "matching" && mode === "duel") return "Waiting for an opponent…";
  if (status === "matching" && seatsFor(mode).length === 2) return "Waiting for a teammate…";
  if (status === "matching") return `Waiting for ${seatsFor(mode).length} players…`;
  if (status === "connecting") return "Connecting to the room…";
  if (status === "reconnecting") return "Connection interrupted. Reconnecting…";
  if (status === "closed") return "The room has closed.";
  return status.replace(/^error: /, "");
}

function defenseLossMessage(state: State): string {
  const reason = defenseLoss(state);
  const outOfLives = state.mode === "solo" ? "You ran out of lives." : "Your team ran out of lives.";
  const baseLost = "Enemy fire destroyed your base.";
  if (reason === "both") return `${baseLost} ${outOfLives}`;
  if (reason === "base") return baseLost;
  if (reason === "lives") return outOfLives;
  return "Your defense line has fallen.";
}

function campaignVictory(firstStage = 1): string {
  if (firstStage === 1) return `All ${STAGE_COUNT} stages cleared.`;
  if (firstStage === STAGE_COUNT) return `Stage ${STAGE_COUNT} cleared.`;
  return `Stages ${String(firstStage).padStart(2, "0")}–${STAGE_COUNT} cleared.`;
}

function battleMessage(state: State, mode: RoomMode | undefined, seat?: Seat): readonly [string, string] {
  if (state.phase === "draw") return ["Draw", "Both bases were destroyed."];
  if (state.phase !== "playing") {
    if (mode && isVersus(mode)) {
      const won = seat && teamFor(mode, seat) === state.winner;
      return won
        ? ["Victory", "Your team destroyed the opposing base."]
        : ["Defeat", "The opposing team destroyed your base."];
    }
    if (state.phase === "won" && state.campaign?.stage === STAGE_COUNT) {
      return ["Campaign won", campaignVictory(state.campaign.firstStage)];
    }
    return state.phase === "won"
      ? ["Depot defended", "Enemy armor cleared."]
      : ["Mission lost", defenseLossMessage(state)];
  }
  const title = mode ? ROOM_TITLES[mode] : "Defend the depot";
  return [title, mode && isVersus(mode)
    ? "Defend your base and destroy the opposing base."
    : "Keep your base intact and clear the enemy armor."];
}

export function renderBriefing(state: State, mode?: RoomMode, seat?: Seat): void {
  const [title, message] = battleMessage(state, mode, seat);
  setText("mission-title", title);
  setText("mission-text", message);
}

function lifeCount(state: State, seat: Seat): string {
  const player = state.players.find(tank => tank.id === seat);
  if (!player) return "—";
  if (state.classic && player.lives > STARTING_LIVES) return String(player.lives);
  return `${player.lives}/${STARTING_LIVES}`;
}

function renderCoopHud(state: State, mode: Mode, localCoop: boolean, seat?: Seat): void {
  const personalSeat = seat ?? (mode === "solo" || localCoop ? "p1" : undefined);
  const team = mode !== "solo" && !localCoop;
  element("p1-card").hidden = !personalSeat;
  element("p2-card").hidden = !localCoop;
  element("team-lives-card").hidden = !team;
  if (personalSeat) {
    element("p1-card").dataset.color = seatName(mode, personalSeat).toLowerCase();
    setText("p1-lives-label", mode === "solo" ? "Lives" : localCoop ? "P1 lives" : "Your lives");
    setText("p1-lives", lifeCount(state, personalSeat));
  }
  if (localCoop) setText("p2-lives", lifeCount(state, "p2"));
  if (team) setText("team-lives", state.mode === mode ? String(defenseLives(state)) : "—");
  setText("score-label", mode === "solo" ? "Score" : "Team score");
  setText("score", String(state.score).padStart(4, "0"));
  setText("enemies", String(state.enemies.length + state.remaining).padStart(2, "0"));
  setText("base-status", state.baseAlive ? "Base secure" : "Base lost");
  element("base-status").dataset.lost = String(!state.baseAlive);
}

function renderScoreHud(state: State, mode: Mode, localCoop: boolean, ended: boolean, seat?: Seat): void {
  const view = localCoop ? "local" : seat;
  const ledger = state.mode === mode ? state.coopScores : undefined;
  const playing = state.phase === "playing" && !ended;
  renderCoopScores(element("coop-scores"), mode, playing && view ? ledger : undefined, view);
  renderCoopScores(element("coop-final-scores"), mode, playing ? undefined : ledger);
}

function setBase(team: "amber" | "cyan", alive: boolean | undefined, ownTeam: string | null): void {
  const base = element(team + "-base");
  text(base, alive === undefined ? "—" : alive ? "Secure" : "Lost");
  base.dataset.lost = String(alive === false);
  const name = team === "amber" ? "Amber" : "Cyan";
  setText(team + "-base-label", ownTeam === team ? `Your base · ${name}` : `${name} base`);
}

function tankStatus(state: State, seat?: Seat): string {
  const tank = state.players.find(player => player.id === seat);
  if (!tank) return "—";
  if (tank.lives <= 0) {
    const ticks = tank.respawnTicks ?? 0;
    return ticks > 0 ? `Respawn ${(ticks / HZ).toFixed(1)}s` : "Spawn blocked";
  }
  return "Ready";
}

function loadoutText(tank: Tank, name: string): string {
  if (tank.lives === 0) return `${name} · Tank down`;
  const traits = [name + " Lv " + (tank.level ?? 1), tank.armor ? "Armor ready" : "Armor off"];
  if (tank.starShieldTicks) traits.push("Star shield " + secondsRemaining(tank.starShieldTicks));
  if (tank.shieldTicks) traits.push("Spawn shield " + secondsRemaining(tank.shieldTicks));
  if (tank.rapidTicks) traits.push("Rapid " + (tank.rapidTicks / HZ).toFixed(1) + "s");
  return traits.join(" · ");
}

function renderLoadout(state: State, mode: Mode, active: boolean, localCoop: boolean, seat?: Seat): void {
  const id = seat ?? "p1";
  const primary = state.players.find(tank => tank.id === id);
  const secondary = localCoop ? state.players.find(tank => tank.id === "p2") : undefined;
  const loadout = element("loadout");
  loadout.hidden = !active || state.phase !== "playing" || !primary;
  const secondaryLine = element("loadout-secondary");
  const timerLine = element("defense-timers");
  const timers = !loadout.hidden && state.classic ? classicTimers(state.classic) : "";
  secondaryLine.hidden = !secondary;
  timerLine.hidden = !timers;
  text(timerLine, timers);
  if (loadout.hidden || !primary) return;
  const name = seatName(mode, id);
  const primaryLine = element("loadout-primary");
  primaryLine.dataset.color = name.split(" ")[0].toLowerCase();
  const describe = state.classic ? classicLoadoutText : loadoutText;
  text(primaryLine, describe(primary, name));
  if (secondary) text(secondaryLine, describe(secondary, "Cyan"));
}

export function renderHelp(localCoop: boolean, active: boolean): void {
  element("keyboard-help").hidden = !active;
  element("touch-help").hidden = !active;
  setText("first-keys", localCoop ? "Amber" : "Move");
  setText("second-keys", localCoop ? "Cyan" : "or");
  setText("touch-help", localCoop ? "Amber above, Cyan below. Hold to move and fire." : "Hold arrows to move and Fire to shoot.");
}

export function renderHud(state: State, mode: Mode, seat?: Seat, active = false, localCoop = false, ended = false): void {
  renderScoreHud(state, mode, localCoop, ended, seat);
  renderLoadout(state, mode, active, localCoop, seat);
  renderUpgradeHelp(element<HTMLButtonElement>("classic-help"), element("classic-guide"), element("upgrade-help"),
    active && state.phase === "playing", state.classic !== undefined);
  const versus = isVersus(mode);
  const visibility = {
    "score-card": !versus, "enemies-card": !versus,
    "amber-base-card": versus, "cyan-base-card": versus, "tank-card": versus,
  };
  for (const [id, shown] of Object.entries(visibility)) element(id).hidden = !shown;
  element("base-status").hidden = versus;
  if (!versus) {
    renderCoopHud(state, mode, localCoop, seat);
    return;
  }
  for (const id of ["p1-card", "p2-card", "team-lives-card"]) element(id).hidden = true;
  const ownTeam = seat ? teamFor(mode, seat) : null;
  const currentMode = mode === state.mode;
  setBase("amber", currentMode ? state.baseAlive : undefined, ownTeam);
  setBase("cyan", currentMode ? state.enemyBaseAlive : undefined, ownTeam);
  setText("tank-status", currentMode ? tankStatus(state, seat) : "—");
}
