import { getRandseedGameId, RoomClient } from "#browser-sdk";
import type { RoomPlayer, RoomSnapshot } from "#browser-sdk";
import {
  cleanLobbyLabel, isLobbyActiveTables, OPEN_CAPACITY, QUEUE_TIMEOUT_TICKS, RECONNECT_GRACE_TICKS,
} from "./lobbyContract.js";
import type { LobbyInput, LobbyMember, LobbyTableView, LobbyView, LobbyWaitingRoom } from "./lobbyContract.js";
import { isRoomMode, isVersus, ROOM_MODES, seatsFor } from "./modes.js";
import type { RoomMode } from "./model.js";
import { joinLocalSession } from "./room.js";
import type { AuthorizeRoom } from "./roomSession.js";
import { isRoomBattlefield } from "./roomSnapshot.js";
import { STAGE_COUNT } from "./stages.js";
import { isInteger, isRecord } from "./stateValidation.js";

export type OpenTarget = "local" | "hosted";
export type PilotNames = ReadonlyMap<string, string>;

export function openTarget(): OpenTarget | undefined {
  if (import.meta.env.DEV && document.querySelector('meta[name="ironwood-open-room"][content="enabled"]')) return "local";
  if (import.meta.env.VITE_IRONWOOD_MODE
    || document.querySelector('meta[name="ironwood-local-room"]')) return;
  try {
    if (getRandseedGameId()) return "hosted";
  } catch {
    // The legacy connection reports invalid platform configuration on request.
  }
}

function tableId(value: unknown): value is string {
  return typeof value === "string" && /^table-[1-9][0-9]{0,15}$/.test(value);
}

function participant(value: unknown): value is Record<string, unknown> & Pick<LobbyMember, "alias" | "online"> {
  return isRecord(value) && typeof value.alias === "string" && /^Pilot [0-9]{2}$/.test(value.alias)
    && typeof value.online === "boolean";
}

function member(value: unknown): value is LobbyMember {
  return participant(value) && typeof value.playerId === "string" && value.playerId.length > 0
    && (value.status === "queued" ? isRoomMode(value.queuedMode)
      : (value.status === "idle" || value.status === "playing" || value.status === "result") && value.queuedMode === undefined);
}

function optionalStage(stage: unknown, mode?: RoomMode): boolean {
  return stage === undefined || (!!mode && !isVersus(mode) && isInteger(stage, 1, STAGE_COUNT));
}

function waitingRoom(value: unknown): value is LobbyWaitingRoom {
  return isRecord(value) && tableId(value.id) && isRoomMode(value.mode)
    && (isVersus(value.mode) ? value.stage === undefined : isInteger(value.stage, 1, STAGE_COUNT))
    && value.capacity === seatsFor(value.mode).length && Array.isArray(value.participants)
    && value.participants.length > 0 && value.participants.length < value.capacity && value.participants.every(participant);
}

function resultMatches(value: unknown, phase: string, score: number, winner?: string | null): boolean {
  if (!isRecord(value) || value.score !== score) return false;
  if (value.reason === "completed") {
    return phase !== "playing" && value.outcome === phase && value.winner === (winner ?? null);
  }
  return (value.reason === "left" || value.reason === "timeout") && value.outcome === null && value.winner === null;
}

function matchTable(value: unknown, self: LobbyMember): value is LobbyTableView {
  if (!isRecord(value) || !tableId(value.id) || !isRoomMode(value.mode)
    || !optionalStage(value.stage, value.mode) || !isRoomBattlefield(value.battlefield, value.mode) || !Array.isArray(value.participants)) return false;
  const { battlefield, participants, paused } = value;
  if (value.stage !== undefined && value.stage !== (battlefield.campaign?.firstStage ?? 1)) return false;
  const seats = seatsFor(value.mode);
  const validSeats = participants.length === seats.length && participants.every((pilot: unknown, index) =>
    participant(pilot) && pilot.seat === seats[index]);
  const own = participants.find(pilot => pilot?.seat === value.seat);
  if (!validSeats || own?.alias !== self.alias || own?.online !== self.online) return false;
  if (self.status === "result") {
    return paused === false && resultMatches(value.result, battlefield.phase, battlefield.score, battlefield.winner);
  }
  return battlefield.phase === "playing" && value.result === undefined && (paused === false
    ? value.reconnectTicks === undefined
    : paused === true && isInteger(value.reconnectTicks, 0, RECONNECT_GRACE_TICKS));
}

function selfView(value: unknown, ownId: string | undefined): value is LobbyView["self"] {
  if (!ownId || !member(value) || !isRecord(value) || value.playerId !== ownId || !value.online
    || !isInteger(value.revision)) return false;
  if (value.status === "queued") {
    return optionalStage(value.queuedStage, value.queuedMode) && tableId(value.waitingTableId)
      && isInteger(value.queueTicks, 0, QUEUE_TIMEOUT_TICKS);
  }
  return value.waitingTableId === undefined && value.queueTicks === undefined && value.queuedStage === undefined;
}

function privateView(view: unknown, ownId: string | undefined): LobbyView | undefined {
  if (!isRecord(view) || view.version !== 1 || !selfView(view.self, ownId)
    || !Array.isArray(view.roster) || view.roster.length > OPEN_CAPACITY || !view.roster.every(member)
    || view.onlineCount !== view.roster.filter(pilot => pilot.online).length
    || !Array.isArray(view.waitingRooms) || view.waitingRooms.length > OPEN_CAPACITY
    || !view.waitingRooms.every(waitingRoom) || !isLobbyActiveTables(view.activeTables)
    || !isRecord(view.queueCounts)) return;
  const { queueCounts, self } = view;
  if (!view.roster.some(pilot => pilot.playerId === ownId && pilot.alias === self.alias)
    || ROOM_MODES.some(mode => !isInteger(queueCounts[mode], 0, OPEN_CAPACITY))) return;
  const hasTable = self.status === "playing" || self.status === "result";
  if (hasTable ? !matchTable(view.table, self) : view.table !== undefined) return;
  return view as unknown as LobbyView;
}

function namesFor(players: readonly RoomPlayer[]): PilotNames {
  const entries = new Map<string, string>();
  for (const player of players) {
    const name = cleanLobbyLabel(player.displayName);
    if (name && name !== player.playerId) entries.set(player.playerId, name.slice(0, 48));
  }
  return entries;
}

export class OpenClient {
  private readonly session = new AbortController();
  private room?: RoomClient;
  private view?: LobbyView;
  private names: PilotNames = new Map();
  private status = "";

  constructor(
    target: OpenTarget,
    authorizeRoom: AuthorizeRoom,
    private readonly onView: (view: LobbyView, names: PilotNames) => void,
    private readonly onStatus: (status: string) => void,
  ) {
    this.report("connecting");
    void this.connect(target, authorizeRoom).catch((error: unknown) => {
      this.report(`error: ${error instanceof Error ? error.message : "Room connection failed."}`);
    });
  }

  private report(message: string): void {
    if (this.session.signal.aborted || this.status === message) return;
    this.status = message;
    this.onStatus(message);
  }

  private publish(): void {
    if (this.session.signal.aborted || !this.view || this.room?.status !== "connected") return;
    this.report("connected");
    this.onView(this.view, this.names);
  }

  private snapshotReceived(snapshot: RoomSnapshot): void {
    if (this.session.signal.aborted) return;
    this.view = privateView(snapshot.state, this.room?.allocation?.playerId);
    if (!this.view) {
      this.report("error: The room returned an invalid lobby view.");
      this.close();
      return;
    }
    this.publish();
  }

  private playersChanged(players: RoomPlayer[]): void {
    this.names = namesFor(players);
    this.publish();
  }

  private statusChanged(next: string): void {
    if (next === "connected") {
      this.publish();
    } else if (next !== "error" && next !== "idle") {
      this.view = undefined;
      this.report(next);
    }
  }

  private async connect(target: OpenTarget, authorizeRoom: AuthorizeRoom): Promise<void> {
    if (target === "local") await joinLocalSession("/", this.session.signal);
    else await authorizeRoom(this.session.signal);
    if (this.session.signal.aborted) return;
    this.room = new RoomClient({
      ...(target === "local" ? { baseUrl: "/" } : { baseUrl: "./", observationProtocol: 2 }),
      cloneSnapshots: false,
      onSnapshot: snapshot => this.snapshotReceived(snapshot),
      onPlayersChanged: players => this.playersChanged(players),
      onStatusChange: status => this.statusChanged(status),
      onError: error => this.report(target === "local" && error.code === "LOCAL_CAPACITY"
        ? `error: The local Open Room is full. ${error.message}`
        : `error: ${error.message}`),
    });
    await this.room.connect();
    this.playersChanged(this.room.getPlayers?.() ?? []);
  }

  send(input: LobbyInput, immediate = false): boolean {
    if (this.session.signal.aborted || this.room?.status !== "connected" || !this.view) return false;
    return this.room.sendLatestSocketInput(input.type === "battle" ? { ...input, input: { ...input.input } } : input,
      { force: immediate });
  }

  close(): void {
    this.session.abort();
    this.room?.disconnect();
  }
}
