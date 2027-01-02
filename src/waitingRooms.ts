import { drawMap } from "./homeArt.js";
import { element, ROOM_TITLES, text } from "./hud.js";
import type { LobbyView, LobbyWaitingRoom } from "./lobbyContract.js";
import type { RoomMode } from "./model.js";
import type { PilotNames } from "./openClient.js";
import { aliasName, renderPilotList, toggleText } from "./presence.js";
import { DEFAULT_PACK, stageName, stageTiles } from "./stages.js";

export const MODE_COLOR: Record<RoomMode, string> = { coop: "amber", coop4: "jade", duel: "cyan", teams: "violet" };

interface WaitingRow {
  item: HTMLLIElement;
  occupancy: HTMLElement;
  pilots: HTMLElement;
  join?: HTMLButtonElement;
}

const rows = new Map<string, WaitingRow>();

export function roomName(id: string): string {
  return "Room " + id.slice("table-".length).padStart(2, "0");
}

export function stageSuffix(stage?: number): string {
  return stage === undefined ? "" : ` · Stage ${String(stage).padStart(2, "0")}`;
}

function mapPreview(stage: number): HTMLCanvasElement {
  const preview = document.createElement("canvas");
  preview.width = 156;
  preview.height = 156;
  preview.className = "waiting-map";
  preview.setAttribute("aria-hidden", "true");
  drawMap(preview, stageTiles(stage, DEFAULT_PACK));
  return preview;
}

function makeRow(room: LobbyWaitingRoom, own: boolean): WaitingRow {
  const { id, mode, stage } = room;
  const item = document.createElement("li");
  item.dataset.table = id;
  const content = document.createElement("div");
  content.className = "waiting-details";
  const title = document.createElement("b");
  title.dataset.color = MODE_COLOR[mode];
  title.textContent = ROOM_TITLES[mode] + " · " + roomName(id);
  const occupancy = document.createElement("span");
  const pilots = document.createElement("small");
  content.append(title);
  if (stage !== undefined) {
    const map = document.createElement("span");
    const name = stageName(stage, DEFAULT_PACK);
    map.textContent = `Stage ${String(stage).padStart(2, "0")} · ${name}`;
    content.append(map);
    item.append(mapPreview(stage));
  }
  content.append(occupancy, pilots);
  item.append(content);
  const join = stage !== undefined && !own ? document.createElement("button") : undefined;
  if (join) {
    join.type = "button";
    join.className = "mode waiting-join";
    join.dataset.joinTable = id;
    join.textContent = "Join";
    join.setAttribute("aria-label", `Join ${roomName(id)} · Stage ${stage}`);
    item.append(join);
  }
  return { item, occupancy, pilots, join };
}

function renderRow(room: LobbyWaitingRoom, view: LobbyView, names: PilotNames, canJoin: boolean): WaitingRow {
  let row = rows.get(room.id);
  const own = room.id === view.self.waitingTableId;
  const hasJoin = room.stage !== undefined && !own;
  if (!row || !!row.join !== hasJoin) {
    const next = makeRow(room, own);
    row?.item.replaceWith(next.item);
    row = next;
    rows.set(room.id, row);
  }
  text(row.occupancy, `${room.participants.length}/${room.capacity} · Waiting${own ? " · Your room" : ""}`);
  text(row.pilots, room.participants.map(pilot => aliasName(pilot.alias, view, names)
    + (pilot.alias === view.self.alias ? " (you)" : "")).join(", "));
  if (row.join) row.join.disabled = !canJoin || room.participants.length >= room.capacity;
  return row;
}

export function renderWaitingRooms(view: LobbyView | undefined, names: PilotNames, pending: boolean): void {
  const root = element("lobby-waiting");
  const current = view?.waitingRooms ?? [];
  const active = new Set(current.map(room => room.id));
  for (const [id, row] of rows) {
    if (active.has(id)) continue;
    row.item.remove();
    rows.delete(id);
  }
  if (view) {
    const canJoin = view.self.status === "idle" && !pending;
    current.forEach((room, index) => {
      const { item } = renderRow(room, view, names, canJoin);
      const mounted = root.children[index];
      if (item !== mounted) root.insertBefore(item, mounted ?? null);
    });
  }
  toggleText("lobby-empty-rooms", current.length ? "" : view ? "No rooms waiting." : "Available when connected.");
}

export function renderActiveTables(view: LobbyView | undefined): void {
  const tables = view?.activeTables;
  element("active-table-section").hidden = !view;
  renderPilotList("active-tables", (tables ?? []).map(({ mode, participants }) => ({
    label: ROOM_TITLES[mode], status: `${participants} pilots`, color: MODE_COLOR[mode],
  })));
  toggleText("active-table-status", !tables ? "In-progress tables are unavailable."
    : tables.length ? "" : "No tables in progress.");
}
