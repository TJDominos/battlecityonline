import { HZ } from "./model.js";
import type { Input, Phase, RoomMode, Seat, State, Team } from "./model.js";

export const OPEN_CAPACITY = 16;
export const QUEUE_TIMEOUT_TICKS = 60 * HZ;
export const RECONNECT_GRACE_TICKS = 15 * HZ;

export type CoopMode = Extract<RoomMode, "coop" | "coop4">;

export type LobbyStatus = "idle" | "queued" | "playing" | "result";

interface LobbyParticipant {
  alias: string;
  online: boolean;
}

export interface LobbyMember extends LobbyParticipant {
  playerId: string;
  status: LobbyStatus;
  queuedMode?: RoomMode;
}

export interface LobbyWaitingRoom {
  id: string;
  mode: RoomMode;
  stage?: number;
  participants: LobbyParticipant[];
  capacity: number;
}

export interface LobbyResult {
  reason: "completed" | "left" | "timeout";
  outcome: Exclude<Phase, "playing"> | null;
  winner: Team | null;
  score: number;
}

export interface LobbyTableView {
  id: string;
  mode: RoomMode;
  stage?: number;
  seat: Seat;
  participants: (LobbyParticipant & { seat: Seat })[];
  battlefield: State;
  paused: boolean;
  reconnectTicks?: number;
  result?: LobbyResult;
}

export interface LobbyView {
  version: 1;
  roster: LobbyMember[];
  onlineCount: number;
  queueCounts: Record<RoomMode, number>;
  waitingRooms: LobbyWaitingRoom[];
  self: LobbyMember & {
    revision: number;
    queueTicks?: number;
    waitingTableId?: string;
    queuedStage?: number;
  };
  table?: LobbyTableView;
}

export type LobbyInput =
  | { type: "queue"; mode: RoomMode; revision: number; stage?: number }
  | { type: "create"; mode: CoopMode; stage: number | "random"; revision: number }
  | { type: "join"; tableId: string; revision: number }
  | { type: "cancel"; revision: number }
  | { type: "leave-match" | "return" | "rematch"; tableId: string; revision: number }
  | { type: "battle"; tableId: string; mode: RoomMode; revision: number; input: Input };
