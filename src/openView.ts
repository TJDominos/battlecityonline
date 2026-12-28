import { element, ROOM_TITLES, seatName, text } from "./hud.js";
import type { LobbyStatus, LobbyTableView, LobbyView } from "./lobbyContract.js";
import { HZ } from "./model.js";
import type { RoomMode } from "./model.js";
import { ROOM_MODES, seatsFor } from "./modes.js";
import type { PilotNames } from "./openClient.js";

const ACTIVITIES: Record<LobbyStatus, string> = {
  idle: "In lobby",
  queued: "Waiting",
  playing: "In match",
  result: "Viewing result",
};
const CONNECTIONS: Record<string, string> = {
  connecting: "Connecting…",
  matching: "Joining the Open Room…",
  connected: "Connected",
  reconnecting: "Connection interrupted. Reconnecting…",
  closed: "Connection closed",
  offline: "Offline",
  available: "Disconnected",
};
const MODE_COLOR: Record<RoomMode, string> = { coop: "amber", coop4: "jade", duel: "cyan", teams: "violet" };
const LIST_CONTENT = new WeakMap<HTMLElement, string>();

interface Row {
  label: string;
  status: string;
  detail?: string;
  own?: boolean;
  color?: string;
  table?: string;
}

function list(id: string, rows: Row[]): void {
  const target = element(id);
  const content = JSON.stringify(rows);
  if (LIST_CONTENT.get(target) === content) return;
  LIST_CONTENT.set(target, content);
  target.replaceChildren(...rows.map(row => {
    const item = document.createElement("li");
    if (row.table) item.dataset.table = row.table;
    const label = document.createElement("b");
    const status = document.createElement("span");
    label.textContent = row.label + (row.own ? " · You" : "");
    if (row.color) label.dataset.color = row.color;
    status.textContent = row.status;
    item.append(label, status);
    if (row.detail) {
      const detail = document.createElement("small");
      detail.textContent = row.detail;
      item.append(detail);
    }
    return item;
  }));
}

function aliasName(alias: string, view: LobbyView, names: PilotNames): string {
  const id = view.roster.find(pilot => pilot.alias === alias)?.playerId;
  return id && names.get(id) || alias;
}

export function setupModeTiles(queue: (mode: RoomMode) => void) {
  const root = element("lobby-modes");
  return ROOM_MODES.map(mode => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "mode lobby-mode";
    button.dataset.queueMode = mode;
    const title = document.createElement("b");
    title.dataset.color = MODE_COLOR[mode];
    const info = document.createElement("small");
    title.textContent = ROOM_TITLES[mode];
    const formation = document.createElement("span");
    formation.className = "lobby-formation";
    formation.dataset.mode = mode;
    formation.setAttribute("aria-hidden", "true");
    formation.append(...seatsFor(mode).map(seat => {
      const mark = document.createElement("i");
      mark.dataset.color = seatName(mode, seat).split(" ")[0].toLowerCase();
      return mark;
    }));
    button.append(formation, title, info);
    button.addEventListener("click", () => queue(mode));
    root.append(button);
    return { mode, button, info };
  });
}

function toggleText(id: string, message: string): void {
  const node = element(id);
  node.hidden = !message;
  text(node, message);
}

function roomName(id: string): string {
  return "Room " + id.slice("table-".length).padStart(2, "0");
}

function stageSuffix(stage?: number): string {
  return stage === undefined ? "" : ` · Stage ${String(stage).padStart(2, "0")}`;
}

function seconds(ticks: number): string {
  return Math.ceil(ticks / HZ) + "s";
}

function renderListings(view: LobbyView | undefined, names: PilotNames, unavailable: string): void {
  text(element("lobby-online"), String(view?.onlineCount ?? "—"));
  list("lobby-roster", view?.roster.filter(pilot => pilot.online).map(pilot => ({
    label: names.get(pilot.playerId) ?? pilot.alias,
    own: pilot.playerId === view.self.playerId,
    status: pilot.queuedMode ? "Waiting · " + ROOM_TITLES[pilot.queuedMode] : ACTIVITIES[pilot.status],
  })) ?? []);
  list("lobby-waiting", view?.waitingRooms.map(room => ({
    label: ROOM_TITLES[room.mode] + stageSuffix(room.stage) + " · " + roomName(room.id),
    table: room.id,
    status: `${room.participants.length}/${room.capacity} · Waiting`,
    color: MODE_COLOR[room.mode],
    detail: room.participants.map(pilot => aliasName(pilot.alias, view, names)
      + (pilot.alias === view.self.alias ? " (you)" : "")).join(", "),
  })) ?? []);
  toggleText("lobby-empty-rooms", view ? (view.waitingRooms.length ? "" : "No rooms waiting.") : unavailable);
  toggleText("lobby-empty-pilots", view?.onlineCount ? "" : view ? "No pilots online." : unavailable);
}

export function renderLobby(
  tiles: ReturnType<typeof setupModeTiles>,
  view: LobbyView | undefined,
  names: PilotNames,
  status: string,
  pending: boolean,
  feedback: string,
): void {
  const connection = element("lobby-connection");
  const failed = status.startsWith("error:");
  const offline = status === "offline";
  const available = status === "available";
  connection.dataset.connection = failed ? "error" : status;
  text(connection, failed ? "Connection failed" : CONNECTIONS[status] ?? status);
  const notice = offline ? "Connect through an Open Room host to play online." : status.replace(/^error: /, "");
  toggleText("lobby-feedback", offline || failed ? notice : feedback || (pending ? "Sending request…" : ""));
  element("lobby-retry").hidden = !failed && status !== "closed";
  const queued = view?.self.status === "queued";
  element("open-lobby").hidden = !available;
  const disconnect = element<HTMLButtonElement>("lobby-back");
  disconnect.hidden = available || offline;
  disconnect.disabled = queued || pending;
  element("online-stage-choice").hidden = !view || pending || queued;
  const cancel = element<HTMLButtonElement>("lobby-cancel");
  cancel.hidden = !queued;
  cancel.disabled = pending;
  toggleText("lobby-queue", view?.self.queuedMode && view.self.waitingTableId && view.self.queueTicks !== undefined
    ? `${ROOM_TITLES[view.self.queuedMode]}${stageSuffix(view.self.queuedStage)} · ${roomName(view.self.waitingTableId)} · ${seconds(view.self.queueTicks)} remaining`
    : "");
  for (const { mode, button, info } of tiles) {
    button.disabled = pending || view?.self.status !== "idle";
    button.dataset.queued = String(view?.self.queuedMode === mode);
    const seats = seatsFor(mode).length;
    const versus = mode === "duel" || mode === "teams";
    text(info, versus ? `${seats} pilots · PvP` : `${seats} pilots · Defense`);
  }
  const unavailable = available || offline ? "Available when connected." : "Awaiting connection.";
  renderListings(view, names, unavailable);
}

export function renderMatchRoom(view: LobbyView, table: LobbyTableView, names: PilotNames, connected: boolean): void {
  const state = !connected ? "Connection interrupted" : table.result ? "Result" : table.paused ? "Paused" : "In match";
  const online = connected ? table.participants.filter(pilot => pilot.online).length : "—";
  text(element("open-match-title"), `${roomName(table.id)} · ${state} · ${online}/${table.participants.length}`);
  list("open-match-pilots", table.participants.map(pilot => {
    const seat = seatName(table.mode, pilot.seat);
    return {
      label: aliasName(pilot.alias, view, names),
      status: `${seat} · ${!connected ? "Presence unknown" : pilot.online ? "Online" : "Disconnected"}`,
      own: pilot.seat === table.seat,
      color: seat.split(" ")[0].toLowerCase(),
    };
  }));
}

export function matchNotice(table: LobbyTableView): string {
  if (table.paused) return `Waiting for a pilot to reconnect · ${seconds(table.reconnectTicks ?? 0)}`;
  if (table.result?.reason === "left") return "A pilot left the match.";
  if (table.result?.reason === "timeout") return "A pilot did not reconnect in time.";
  return "";
}
