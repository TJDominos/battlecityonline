import type { JsonValue } from "#server-sdk";
import type { LobbyActiveTable, LobbyMember, LobbyTableView, LobbyView, LobbyWaitingRoom } from "../src/lobbyContract.js";
import { seatsFor } from "../src/modes.js";
import type { MatchTable, Member, OpenState } from "./tables.js";
import { initialStage, memberById, reconnectTicks, tableOf } from "./tables.js";

function participant({ alias, online }: Member) {
  return { alias, online };
}

function lobbyMember(state: OpenState, member: Member): LobbyMember {
  const { activity } = member;
  const table = tableOf(state, member);
  return {
    ...participant(member), playerId: member.id, status: activity.status,
    ...(table?.status === "waiting" ? { queuedMode: table.mode } : {}),
  };
}

function tableView(state: OpenState, member: Member, table: MatchTable): LobbyTableView {
  const seat = seatsFor(table.mode).find(seat => table.round.seats[seat] === member.id);
  if (!seat) throw new Error("The lobby member's table has no matching seat.");
  const grace = reconnectTicks(state, table);
  const stage = initialStage(table);
  return {
    id: table.id,
    mode: table.mode,
    ...(stage !== undefined ? { stage } : {}),
    seat,
    participants: seatsFor(table.mode).map(seat => {
      const id = table.round.seats[seat];
      if (!id) throw new Error("The table has an empty seat.");
      return { ...participant(memberById(state, id)), seat };
    }),
    battlefield: { ...table.round.battlefield, seed: 0 },
    paused: grace !== undefined,
    ...(grace !== undefined ? { reconnectTicks: grace } : {}),
    ...(table.status === "result" ? { result: table.result } : {}),
  };
}

function waitingRooms(state: OpenState): LobbyWaitingRoom[] {
  return state.tables.flatMap(table => {
    if (table.status !== "waiting") return [];
    const stage = initialStage(table);
    return [{
      id: table.id,
      mode: table.mode,
      ...(stage !== undefined ? { stage } : {}),
      participants: table.players.map(id => participant(memberById(state, id))),
      capacity: seatsFor(table.mode).length,
    }];
  });
}

function activeTables(state: OpenState): LobbyActiveTable[] {
  return state.tables.flatMap(table => table.status === "playing" ? [{
    mode: table.mode,
    participants: Object.values(table.round.seats).filter(id => id !== undefined).length,
  }] : []);
}

export function project(state: OpenState, active: readonly string[]): Record<string, JsonValue> {
  const members = active.map(id => memberById(state, id));
  const roster = members.map(member => lobbyMember(state, member));
  const queueCounts = { coop: 0, coop4: 0, duel: 0, teams: 0 };
  for (const member of roster) if (member.queuedMode) queueCounts[member.queuedMode] += 1;
  const waiting = waitingRooms(state);
  const playing = activeTables(state);
  return Object.fromEntries(members.map((member, index) => {
    const table = tableOf(state, member);
    const { activity, revision } = member;
    const queuedStage = table?.status === "waiting" ? initialStage(table) : undefined;
    const view: LobbyView = {
      version: 1,
      roster,
      onlineCount: roster.length,
      queueCounts,
      waitingRooms: waiting,
      activeTables: playing,
      self: {
        ...roster[index], revision,
        ...(activity.status === "queued" ? {
          queueTicks: activity.deadline - state.tick, waitingTableId: activity.tableId,
          ...(queuedStage !== undefined ? { queuedStage } : {}),
        } : {}),
      },
      ...(table && table.status !== "waiting" ? { table: tableView(state, member, table) } : {}),
    };
    // The SDK's recursive JsonValue uses index signatures for object types.
    return [member.id, view as unknown as JsonValue];
  }));
}
