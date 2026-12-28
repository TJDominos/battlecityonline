import type { CoopScores, Mode, Seat } from "./model.js";
import { seatsFor, teamFor } from "./modes.js";

const SEAT_NAMES: Record<Seat, string> = {
  p1: "Amber", p2: "Cyan", p3: "Jade", p4: "Violet",
};
const POINTS = new Intl.NumberFormat();

type ScoreView = "local" | Seat;
type ScoreRow = [seat: Seat | "unassigned", label: string, points: string];

export function seatName(mode: Mode, seat: Seat): string {
  const team = teamFor(mode, seat);
  if (!team) return SEAT_NAMES[seat];
  const name = team === "amber" ? "Amber" : "Cyan";
  return mode === "teams" ? `${name} ${seat === "p3" || seat === "p4" ? 2 : 1}` : name;
}

export function formatPoints(points: number): string {
  return POINTS.format(points);
}

function scoreRows(mode: Mode, scores: CoopScores, view?: ScoreView): ScoreRow[] {
  const seats = view && view !== "local" ? [view] : seatsFor(mode);
  const rows: ScoreRow[] = [];
  for (const seat of seats) {
    const points = scores.bySeat[seat];
    if (points === undefined) continue;
    const label = view === "local" ? `${seat.toUpperCase()} points` : view ? "Your points" : seatName(mode, seat);
    rows.push([seat, label, formatPoints(points)]);
  }
  if (scores.unassigned) rows.push(["unassigned", "Unassigned", formatPoints(scores.unassigned)]);
  return rows;
}

function scoreEntry([seat, label, points]: ScoreRow): HTMLDivElement {
  const row = document.createElement("div");
  const name = document.createElement("dt");
  const value = document.createElement("dd");
  row.dataset.seat = seat;
  name.textContent = label;
  value.textContent = points;
  row.append(name, value);
  return row;
}

export function renderCoopScores(target: HTMLElement, mode: Mode, scores?: CoopScores | null, view?: ScoreView): void {
  const rows = scores ? scoreRows(mode, scores, view) : [];
  target.hidden = rows.length === 0;
  const unchanged = target.children.length === rows.length && rows.every(([seat, label, points], index) => {
    const row = target.children[index] as HTMLElement;
    return row.dataset.seat === seat && row.firstElementChild?.textContent === label
      && row.lastElementChild?.textContent === points;
  });
  if (!unchanged) target.replaceChildren(...rows.map(scoreEntry));
}
