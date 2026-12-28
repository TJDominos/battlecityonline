import type { MatchConfig, TickInput } from "#server-sdk";
import { QUEUE_TIMEOUT_TICKS } from "../src/lobbyContract.js";
import type { LobbyInput, LobbyResult } from "../src/lobbyContract.js";
import type { RoomMode } from "../src/model.js";
import { HZ } from "../src/model.js";
import { isVersus, ROOM_MODES, seatsFor } from "../src/modes.js";
import { roomGame } from "./game.js";

export type Activity =
  | { status: "idle" }
  | { status: "queued"; tableId: string; deadline: number }
  | { status: "playing" | "result"; tableId: string };

export interface Member {
  id: string;
  alias: string;
  online: boolean;
  revision: number;
  activity: Activity;
  reconnectBy: number | null;
}

type TableState = Awaited<ReturnType<ReturnType<typeof roomGame>["init"]>>["state"];

interface WaitingTable {
  id: string;
  mode: RoomMode;
  status: "waiting";
  players: string[];
  stage?: number;
}

type MatchStatus = { status: "playing" } | { status: "result"; result: LobbyResult };

export type MatchTable = MatchStatus & {
  id: string;
  mode: RoomMode;
  round: TableState;
};

export type Table = WaitingTable | MatchTable;

export interface OpenState {
  tick: number;
  room: Pick<MatchConfig, "gameId" | "matchId" | "options">;
  members: Member[];
  tables: Table[];
  nextTable: number;
}

export interface BattleFrame {
  member: Member;
  data: Extract<LobbyInput, { type: "battle" }>;
}

const games = new Map(ROOM_MODES.map(mode => [mode, roomGame(mode)]));

export function setActivity(member: Member, activity: Activity): void {
  member.activity = activity;
  member.revision += 1;
  member.reconnectBy = null;
}

export function tableOf(state: OpenState, member: Member): Table | undefined {
  const activity = member.activity;
  return activity.status === "idle" ? undefined : state.tables.find(table => table.id === activity.tableId);
}

export function memberById(state: OpenState, id: string): Member {
  const member = state.members.find(candidate => candidate.id === id);
  if (!member) throw new Error("The table participant is missing from the lobby.");
  return member;
}

export function tableMembers(state: OpenState, table: MatchTable): Member[] {
  return state.members.filter(({ activity }) => activity.status !== "idle" && activity.tableId === table.id);
}

export function reconnectTicks(state: OpenState, table: MatchTable): number | undefined {
  if (table.status === "result") return;
  const deadlines = tableMembers(state, table).flatMap(member => member.reconnectBy ?? []);
  if (deadlines.length > 0) return Math.max(0, Math.min(...deadlines) - state.tick);
}

export function initialStage(table: Table): number | undefined {
  if (isVersus(table.mode)) return;
  if (table.status === "waiting") return table.stage ?? 1;
  return table.round.battlefield.campaign?.firstStage ?? 1;
}

export function joinQueue(state: OpenState, member: Member, mode: RoomMode, stage?: number): void {
  const capacity = seatsFor(mode).length;
  let table = state.tables.find(
    (candidate): candidate is WaitingTable => candidate.status === "waiting"
      && candidate.mode === mode && candidate.players.length < capacity
      && (stage === undefined || initialStage(candidate) === stage),
  );
  if (!table) {
    table = { id: `table-${state.nextTable++}`, mode, status: "waiting", players: [],
      ...(stage !== undefined ? { stage } : {}),
    };
    state.tables.push(table);
  }
  table.players.push(member.id);
  setActivity(member, { status: "queued", tableId: table.id, deadline: state.tick + QUEUE_TIMEOUT_TICKS });
}

export function leaveQueue(state: OpenState, member: Member): void {
  const table = tableOf(state, member);
  if (table?.status !== "waiting") throw new Error("The player has no waiting room.");
  table.players = table.players.filter(id => id !== member.id);
  setActivity(member, { status: "idle" });
  if (table.players.length === 0) state.tables = state.tables.filter(candidate => candidate !== table);
}

export function finishTable(state: OpenState, table: MatchTable, reason: LobbyResult["reason"]): void {
  const { phase, score, winner } = table.round.battlefield;
  const result: LobbyResult = {
    reason,
    score,
    outcome: reason === "completed" && phase !== "playing" ? phase : null,
    winner: reason === "completed" ? winner ?? null : null,
  };
  const index = state.tables.indexOf(table);
  state.tables[index] = { ...table, status: "result", result };
  for (const member of tableMembers(state, table)) setActivity(member, { status: "result", tableId: table.id });
}

function battleInputs(table: MatchTable, frames: readonly BattleFrame[]): TickInput[] {
  return frames.flatMap(({ member, data }) => {
    if (data.tableId !== table.id || data.mode !== table.mode || data.revision !== member.revision
      || member.activity.status !== "playing" || member.activity.tableId !== table.id) return [];
    const seat = seatsFor(table.mode).find(seat => table.round.seats[seat] === member.id);
    const tank = table.round.battlefield.players.find(tank => tank.id === seat);
    if (!tank || data.input.seq <= tank.lastSeq || data.input.fireSeq < tank.lastFireSeq) return [];
    return [{ playerId: member.id, data: data.input }];
  });
}

export async function advanceTables(state: OpenState, frames: readonly BattleFrame[]): Promise<void> {
  for (const table of state.tables) {
    if (table.status !== "playing") continue;
    const grace = reconnectTicks(state, table);
    if (grace === 0) finishTable(state, table, "timeout");
    if (grace !== undefined) continue;
    const game = games.get(table.mode)!;
    const tick = table.round.battlefield.tick + 1;
    const ctx = { tick, elapsedSeconds: tick / HZ, inputs: battleInputs(table, frames) };
    table.round = (await game.tick(ctx, table.round)).state;
    if ((await game.isGameOver(table.round)).over) finishTable(state, table, "completed");
  }
}

async function startTable(state: OpenState, table: WaitingTable): Promise<MatchTable> {
  const { id, mode, players } = table;
  const config = {
    ...state.room,
    matchId: `${state.room.matchId}/${id}`,
    matchSeq: Number(id.slice("table-".length)),
    players,
    tickRateHz: HZ,
  };
  const { state: round } = await roomGame(mode, initialStage(table)).init(config);
  for (const id of players) setActivity(memberById(state, id), { status: "playing", tableId: table.id });
  return { id, mode, status: "playing", round };
}

export async function startQueuedTables(state: OpenState): Promise<void> {
  for (const [index, table] of state.tables.entries()) {
    if (table.status === "waiting" && table.players.length === seatsFor(table.mode).length) {
      state.tables[index] = await startTable(state, table);
    }
  }
}

export function pruneTables(state: OpenState): void {
  const retained = new Set(state.members.map(member => tableOf(state, member)));
  state.tables = state.tables.filter(table => retained.has(table));
}
