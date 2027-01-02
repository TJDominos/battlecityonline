import { createHash } from "node:crypto";
import { isCoop } from "../src/coopScore.js";
import type { RoomMode, Seat } from "../src/model.js";
import { isRoomMode, seatsFor, teamFor } from "../src/modes.js";
import { STAGE_COUNT } from "../src/stages.js";
import { isBattlefield, isCoopScores, isInteger, isRecord } from "../src/stateValidation.js";
import { SETTLEMENT_SCHEMA } from "./settlementContract.js";
import type { Settlement, SettlementValue } from "./settlementContract.js";
import type { OpenState, Table } from "./tables.js";

const ROUND_DOMAIN = "tank-round-v1";
const SUBJECT_DOMAIN = "tank-round-subject-v1";
const DIGEST = /^[0-9a-f]{64}$/;
const WIN_POINTS = 10;
const VALUE_FIELDS = Object.keys(SETTLEMENT_SCHEMA.fields) as (keyof SettlementValue)[];
const SLOTS = [
  { subject: "subject1", score: "score1", points: "points1" },
  { subject: "subject2", score: "score2", points: "points2" },
  { subject: "subject3", score: "score3", points: "points3" },
  { subject: "subject4", score: "score4", points: "points4" },
] as const;

function digest(domain: string, ...fields: string[]): string {
  return createHash("sha256").update(JSON.stringify([domain, ...fields])).digest("hex");
}

function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function exactFields(value: object, fields: readonly string[]): boolean {
  return Reflect.ownKeys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
}

function invalidSettlement(): never {
  throw new Error("Invalid completed table settlement.");
}

function pointsFor(mode: RoomMode, seat: Seat, winner: SettlementValue["winner"]): number {
  return teamFor(mode, seat) === winner ? WIN_POINTS : 0;
}

/** Derives a round-specific token from an admitted game subject. */
export function settlementSubject(roundId: string, playerId: string): string {
  return digest(SUBJECT_DOMAIN, roundId, playerId);
}

function admittedPlayers(state: OpenState, seats: unknown, roster: readonly Seat[]): string[] {
  if (!isRecord(seats) || !exactFields(seats, roster)) invalidSettlement();
  const players = roster.map(seat => seats[seat]);
  if (!players.every(nonempty) || new Set(players).size !== roster.length
    || !players.every(id => state.members.some(member => member.id === id))) invalidSettlement();
  return players;
}

export function completedSettlement(state: OpenState, table: Table): Settlement | undefined {
  if (table.status !== "result" || table.result?.reason === "left" || table.result?.reason === "timeout") return;
  const { id: tableId, mode, result } = table;
  const { gameId, matchId } = state.room;
  const { battlefield, seats } = table.round ?? {};
  if (result?.reason !== "completed" || !nonempty(gameId) || !nonempty(matchId) || !nonempty(tableId)
    || !state.tables.includes(table) || !isRoomMode(mode) || !isBattlefield(battlefield, mode)
    || battlefield.phase === "playing" || result.outcome !== battlefield.phase
    || result.winner !== (battlefield.winner ?? null) || result.score !== battlefield.score) invalidSettlement();

  const roster = seatsFor(mode);
  const players = admittedPlayers(state, seats, roster);
  const id = digest(ROUND_DOMAIN, gameId, matchId, tableId);
  const { campaign, coopScores } = battlefield;
  const value: SettlementValue = {
    version: 1, mode, outcome: battlefield.phase, winner: battlefield.winner ?? "none",
    firstStage: campaign ? campaign.firstStage ?? 1 : 0, finalStage: campaign?.stage ?? 0,
    ticks: battlefield.tick, teamScore: battlefield.score, unassigned: coopScores?.unassigned ?? 0,
    subject1: "", subject2: "", subject3: "", subject4: "",
    score1: 0, score2: 0, score3: 0, score4: 0,
    points1: 0, points2: 0, points3: 0, points4: 0,
  };
  for (const [index, seat] of roster.entries()) {
    const { subject, score, points } = SLOTS[index];
    value[subject] = settlementSubject(id, players[index]);
    value[score] = coopScores?.bySeat[seat] ?? 0;
    value[points] = pointsFor(mode, seat, value.winner);
  }
  const settlement = { id, value };
  if (!isSettlement(settlement)) invalidSettlement();
  return settlement;
}

function validSeats(value: SettlementValue, roster: readonly Seat[]): boolean {
  const subjects = new Set<string>();
  for (const [index, { subject, score, points }] of SLOTS.entries()) {
    const seat = roster[index];
    const token = value[subject];
    if (seat === undefined) {
      if (token !== "" || value[score] !== 0 || value[points] !== 0) return false;
    } else {
      if (!DIGEST.test(token) || subjects.has(token) || value[points] !== pointsFor(value.mode, seat, value.winner)) return false;
      subjects.add(token);
    }
  }
  return true;
}

function validResult(value: SettlementValue, roster: readonly Seat[]): boolean {
  const { mode, outcome, winner, firstStage, finalStage, teamScore, unassigned } = value;
  if (!isCoop(mode)) {
    const versusOutcome = outcome === "won" ? winner === "amber" || winner === "cyan"
      : outcome === "draw" && winner === "none";
    return versusOutcome && firstStage === 0 && finalStage === 0 && teamScore === 0 && unassigned === 0
      && SLOTS.every(({ score }) => value[score] === 0);
  }
  const bySeat = Object.fromEntries(roster.map((seat, index) => [seat, value[SLOTS[index].score]]));
  return winner === "none" && (outcome === "lost" || (outcome === "won" && finalStage === STAGE_COUNT))
    && firstStage >= 1 && finalStage >= firstStage && finalStage <= STAGE_COUNT
    && isCoopScores({ bySeat, unassigned }, mode, teamScore);
}

export function isSettlement(candidate: unknown): candidate is Settlement {
  if (!isRecord(candidate) || !exactFields(candidate, ["id", "value"])
    || typeof candidate.id !== "string" || !DIGEST.test(candidate.id)) return false;
  const { value } = candidate;
  if (!isRecord(value) || !exactFields(value, VALUE_FIELDS) || value.version !== SETTLEMENT_SCHEMA.version
    || !isRoomMode(value.mode) || !isInteger(value.ticks, 1)) return false;
  const validTypes = VALUE_FIELDS.every(field => {
    const fieldValue = value[field];
    return typeof fieldValue === SETTLEMENT_SCHEMA.fields[field]
      && (typeof fieldValue !== "number" || isInteger(fieldValue));
  });
  const roster = seatsFor(value.mode);
  return validTypes && validSeats(value as SettlementValue, roster) && validResult(value as SettlementValue, roster);
}

export function summarizeSettlements(rounds: readonly Settlement[], playerId: string) {
  const seen = new Map<string, SettlementValue>();
  const totals = { duel: 0, teams: 0, overall: 0 };
  for (const round of rounds) {
    if (!isSettlement(round)) invalidSettlement();
    const { id, value } = round;
    const existing = seen.get(id);
    if (existing) {
      if (VALUE_FIELDS.some(field => value[field] !== existing[field])) throw new Error("Conflicting round settlements.");
      continue;
    }
    seen.set(id, value);
    const { mode } = value;
    if (isCoop(mode)) continue;
    const token = settlementSubject(id, playerId);
    const slot = SLOTS.find(({ subject }) => value[subject] === token);
    if (slot) totals[mode] += value[slot.points];
  }
  totals.overall = totals.duel + totals.teams;
  return totals;
}
