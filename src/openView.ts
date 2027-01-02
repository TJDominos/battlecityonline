import { element, ROOM_TITLES, seatName, text } from "./hud.js";
import type { LobbyTableView, LobbyView } from "./lobbyContract.js";
import { HZ } from "./model.js";
import type { RoomMode } from "./model.js";
import { isVersus, ROOM_MODES, seatsFor } from "./modes.js";
import type { PilotNames } from "./openClient.js";
import { aliasName, renderPilotList, renderPresence, toggleText } from "./presence.js";
import { MODE_COLOR, renderActiveTables, renderWaitingRooms, roomName, stageSuffix } from "./waitingRooms.js";

type LobbySurface = "directory" | "room" | "demo";

const CONNECTIONS: Record<string, string> = {
  connecting: "Connecting…",
  matching: "Joining the Open Room…",
  connected: "Connected",
  reconnecting: "Connection interrupted. Reconnecting…",
  closed: "Connection closed",
  offline: "Offline",
  available: "Disconnected",
};

export function setupModeTiles(choose: (mode: RoomMode) => void) {
  const root = element("lobby-modes");
  return ROOM_MODES.map(mode => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "mode lobby-mode";
    button.dataset.queueMode = mode;
    const title = document.createElement("b");
    title.dataset.color = MODE_COLOR[mode];
    const info = document.createElement("small");
    title.textContent = isVersus(mode) ? ROOM_TITLES[mode] : `Create ${seatsFor(mode).length}P co‑op`;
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
    button.addEventListener("click", () => choose(mode));
    root.append(button);
    return { mode, button, info };
  });
}

function seconds(ticks: number): string {
  return Math.ceil(ticks / HZ) + "s";
}

export function renderLobby(
  tiles: ReturnType<typeof setupModeTiles>,
  view: LobbyView | undefined,
  names: PilotNames,
  status: string,
  pending: boolean,
  feedback: string,
  surface: LobbySurface,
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
  const idle = view?.self.status === "idle";
  const canChooseMode = available || idle;
  element("open-lobby").hidden = !available;
  const disconnect = element<HTMLButtonElement>("lobby-back");
  disconnect.hidden = available || offline;
  disconnect.disabled = queued || pending;
  element<HTMLFieldSetElement>("online-stage-choice").disabled = !canChooseMode || pending;
  const cancel = element<HTMLButtonElement>("lobby-cancel");
  cancel.hidden = !queued;
  cancel.disabled = pending;
  toggleText("lobby-queue", view?.self.queuedMode && view.self.waitingTableId && view.self.queueTicks !== undefined
    ? `${ROOM_TITLES[view.self.queuedMode]}${stageSuffix(view.self.queuedStage)} · ${roomName(view.self.waitingTableId)} · ${seconds(view.self.queueTicks)} remaining`
    : "");
  for (const { mode, button, info } of tiles) {
    button.disabled = !canChooseMode || pending;
    button.dataset.queued = String(view?.self.queuedMode === mode);
    const seats = seatsFor(mode).length;
    text(info, isVersus(mode) ? `${seats} pilots · Base battle` : `${seats} pilots · Defense`);
  }
  const directory = surface === "directory";
  element("public-directory").hidden = !directory;
  element("open-tables").hidden = directory;
  text(element("lobby-rooms-title"), directory ? "Public matches" : "Waiting rooms");
  if (!directory) renderPresence(view, names, surface === "demo");
  renderWaitingRooms(view, names, pending);
  renderActiveTables(view);
}

export function renderMatchRoom(view: LobbyView, table: LobbyTableView, names: PilotNames, connected: boolean): void {
  const state = !connected ? "Connection interrupted" : table.result ? "Result" : table.paused ? "Paused" : "In match";
  const online = connected ? table.participants.filter(pilot => pilot.online).length : "—";
  text(element("open-match-title"), `${roomName(table.id)} · ${state} · ${online}/${table.participants.length}`);
  renderPilotList("open-match-pilots", table.participants.map(pilot => {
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
