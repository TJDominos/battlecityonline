import type { GameDataSchema } from "#server-sdk";
import type { RoomMode } from "../src/model.js";

export const SETTLEMENT_COLLECTION = "tankRoundsV1";

export const SETTLEMENT_SCHEMA: GameDataSchema = {
  version: 1,
  fields: {
    version: "number",
    mode: "string",
    outcome: "string",
    winner: "string",
    firstStage: "number",
    finalStage: "number",
    ticks: "number",
    teamScore: "number",
    unassigned: "number",
    subject1: "string",
    subject2: "string",
    subject3: "string",
    subject4: "string",
    score1: "number",
    score2: "number",
    score3: "number",
    score4: "number",
    points1: "number",
    points2: "number",
    points3: "number",
    points4: "number",
  },
};

export type SettlementValue = {
  version: 1;
  mode: RoomMode;
  outcome: "won" | "lost" | "draw";
  winner: "amber" | "cyan" | "none";
  firstStage: number;
  finalStage: number;
  ticks: number;
  teamScore: number;
  unassigned: number;
  subject1: string;
  subject2: string;
  subject3: string;
  subject4: string;
  score1: number;
  score2: number;
  score3: number;
  score4: number;
  points1: number;
  points2: number;
  points3: number;
  points4: number;
};

export type Settlement = { id: string; value: SettlementValue };

export type Delivery = "stored" | "retry" | "conflict" | "disabled" | "capacity" | "invalid" | "uncertain";
