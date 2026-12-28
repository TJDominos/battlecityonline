import type { GameServer, MatchConfig, TickContext } from "#server-sdk";
import { OPEN_CAPACITY, RECONNECT_GRACE_TICKS } from "../src/lobbyContract.js";
import type { LobbyInput } from "../src/lobbyContract.js";
import { HZ } from "../src/model.js";
import { isRoomMode } from "../src/modes.js";
import { STAGE_COUNT } from "../src/stages.js";
import { isInteger, isRecord } from "../src/stateValidation.js";
import { GAME_TITLE, isBattleInput } from "./game.js";
import { project } from "./projection.js";
import { isCoopMode } from "./selection.js";
import {
  advanceTables, createCoopRoom, finishTable, joinCoopRoom, joinQueue, leaveQueue, pruneTables,
  rematch, setActivity, startQueuedTables, tableMembers, tableOf,
} from "./tables.js";
import type { BattleFrame, Member, OpenState } from "./tables.js";

export function isLobbyInput(value: unknown): value is LobbyInput {
  if (!isRecord(value) || !isInteger(value.revision)) return false;
  const keys = Object.keys(value).length;
  if (value.type === "queue") return keys === 3 && (value.mode === "duel" || value.mode === "teams");
  if (value.type === "create") {
    return keys === 4 && isCoopMode(value.mode) && (value.stage === "random" || isInteger(value.stage, 1, STAGE_COUNT));
  }
  if (value.type === "cancel") return keys === 2;
  if (typeof value.tableId !== "string" || !/^table-[1-9][0-9]{0,15}$/.test(value.tableId)) return false;
  if (value.type === "battle") {
    return keys === 5 && isRoomMode(value.mode) && isBattleInput(value.input);
  }
  return keys === 3 && (value.type === "join" || value.type === "leave-match"
    || value.type === "return" || value.type === "rematch");
}

function requireRoster(players: readonly string[] | undefined): readonly string[] {
  if (!players || players.length > OPEN_CAPACITY || new Set(players).size !== players.length
    || players.some(id => typeof id !== "string" || !id)) {
    throw new Error("The host must supply a valid active lobby roster.");
  }
  return players;
}

function copy(state: OpenState): OpenState {
  return {
    ...state,
    members: state.members.map(member => ({ ...member })),
    tables: state.tables.map(table => table.status === "waiting"
      ? { ...table, players: [...table.players] } : { ...table }),
  };
}

function changePresence(state: OpenState, member: Member, online: boolean): void {
  if (member.online === online) return;
  member.online = online;
  if (!online && member.activity.status === "queued") {
    leaveQueue(state, member);
    return;
  }

  const table = tableOf(state, member);
  if (table?.status === "playing") {
    member.reconnectBy = online ? null : state.tick + RECONNECT_GRACE_TICKS;
    // Invalidate queued battle input from before any pause or resume.
    for (const participant of tableMembers(state, table)) participant.revision += 1;
  } else {
    member.revision += 1;
  }
}

function syncRoster(state: OpenState, active: readonly string[]): void {
  for (const member of state.members) changePresence(state, member, active.includes(member.id));
  for (const id of active) {
    if (state.members.some(member => member.id === id)) continue;
    if (state.members.length >= OPEN_CAPACITY) throw new Error("The host exceeded the assigned lobby capacity.");
    state.members.push({
      id,
      alias: `Pilot ${String(state.members.length + 1).padStart(2, "0")}`,
      online: true,
      revision: 0,
      activity: { status: "idle" },
      reconnectBy: null,
    });
  }
}

function transition(state: OpenState, active: readonly string[]) {
  return { state, playerViews: project(state, active), joinable: true };
}

function initialize(config: MatchConfig) {
  const active = requireRoster(config.players);
  if (active.length === 0) throw new Error("Open Room needs at least one initial player.");
  const state: OpenState = {
    room: {
      gameId: config.gameId,
      matchId: config.matchId,
      ...(typeof config.options?.randomSeed === "string"
        ? { options: { randomSeed: config.options.randomSeed } } : {}),
    },
    tick: 0, members: [], tables: [], nextTable: 1,
  };
  syncRoster(state, active);
  return transition(state, active);
}

function presence(state: OpenState, id: string, joined: boolean, players?: readonly string[]) {
  const active = requireRoster(players);
  if (active.includes(id) !== joined) throw new Error("The player event conflicts with the active lobby roster.");
  const next = copy(state);
  syncRoster(next, active);
  return transition(next, active);
}

function applyCommand(
  state: OpenState, member: Member, data: Exclude<LobbyInput, { type: "battle" }>,
): void {
  const { status } = member.activity;
  if (data.type === "queue") {
    if (status === "idle" && !isCoopMode(data.mode)) joinQueue(state, member, data.mode);
    return;
  }
  if (data.type === "create") {
    if (status === "idle") createCoopRoom(state, member, data.mode, data.stage);
    return;
  }
  if (data.type === "join") {
    if (status === "idle") joinCoopRoom(state, member, data.tableId);
    return;
  }
  if (data.type === "cancel") {
    if (status === "queued") leaveQueue(state, member);
    return;
  }
  const table = tableOf(state, member);
  if (!table || table.status === "waiting" || table.id !== data.tableId) return;
  if (data.type === "leave-match" && status === "playing") finishTable(state, table, "left");
  if (data.type === "return" && status === "result") setActivity(member, { status: "idle" });
  if (data.type === "rematch" && table.status === "result") rematch(state, member, table);
}

function currentFrames(state: OpenState, ctx: TickContext): BattleFrame[] {
  const frames: BattleFrame[] = [];
  for (const { playerId, actionId, data } of ctx.inputs) {
    if (actionId !== undefined || !isLobbyInput(data)) continue;
    const member = state.members.find(candidate => candidate.id === playerId);
    if (!member?.online || data.revision !== member.revision) continue;
    if (data.type === "battle") frames.push({ member, data });
    else applyCommand(state, member, data);
  }
  return frames;
}

function expireQueues(state: OpenState): void {
  for (const member of state.members) {
    const activity = member.activity;
    if (activity.status === "queued" && activity.deadline <= state.tick) leaveQueue(state, member);
  }
}

async function tickRoom(ctx: TickContext, state: OpenState, players?: readonly string[]) {
  if (ctx.tick !== state.tick + 1) throw new Error("The host supplied a non-contiguous lobby tick.");
  const active = requireRoster(players);
  const next = copy(state);
  next.tick = ctx.tick;
  syncRoster(next, active);
  expireQueues(next);
  const frames = currentFrames(next, ctx);
  await advanceTables(next, frames);
  await startQueuedTables(next);
  pruneTables(next);
  const changed = next.members.some((member, index) => member.revision !== state.members[index]?.revision);
  return { ...transition(next, active), persist: changed || ctx.tick % HZ === 0 };
}

export function openGame(): GameServer<OpenState> {
  return {
    manifest: () => ({
      title: GAME_TITLE,
      version: "0.1.0",
      minPlayers: 1,
      maxPlayers: OPEN_CAPACITY,
      tickRateHz: HZ,
      persistentTable: false,
      playerViewMode: "private",
      playerViewSchemaVersion: 1,
      activeRosterVersion: 1,
    }),
    init: initialize,
    tick: tickRoom,
    onPlayerJoin: (id, state, players) => presence(state, id, true, players),
    onPlayerLeave: (id, state, players) => presence(state, id, false, players),
    isGameOver: () => ({ over: false }),
  };
}
