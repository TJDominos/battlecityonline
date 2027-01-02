import { element, ROOM_TITLES, text } from "./hud.js";
import type { LobbyStatus, LobbyView } from "./lobbyContract.js";
import type { PilotNames } from "./openClient.js";

const ACTIVITIES: Record<LobbyStatus, string> = {
  idle: "In lobby",
  queued: "Waiting",
  playing: "In match",
  result: "Viewing result",
};
const LIST_CONTENT = new WeakMap<HTMLElement, string>();

export interface PilotRow {
  label: string;
  status?: string;
  own?: boolean;
  color?: string;
}

export type DemoPresenceProvider = () => readonly PilotRow[];

export const demoPresence: DemoPresenceProvider = () => [
  { label: "Copper Comet", status: "In lobby" },
  { label: "Moss Scout", status: "Waiting" },
  { label: "Blue Lantern", status: "In match" },
];

export function toggleText(id: string, message: string): void {
  const node = element(id);
  node.hidden = !message;
  text(node, message);
}

export function renderPilotList(id: string, rows: readonly PilotRow[]): void {
  const target = element(id);
  const content = JSON.stringify(rows);
  if (LIST_CONTENT.get(target) === content) return;
  LIST_CONTENT.set(target, content);
  target.replaceChildren(...rows.map(row => {
    const item = document.createElement("li");
    const label = document.createElement("b");
    label.textContent = row.label + (row.own ? " · You" : "");
    if (row.color) label.dataset.color = row.color;
    item.append(label);
    if (row.status) {
      const status = document.createElement("span");
      status.textContent = row.status;
      item.append(status);
    }
    return item;
  }));
}

export function aliasName(alias: string, view: LobbyView, names: PilotNames): string {
  const id = view.roster.find(pilot => pilot.alias === alias)?.playerId;
  return (id && names.get(id)) || alias;
}

export function renderPresence(view: LobbyView | undefined, names: PilotNames, demo: boolean): void {
  const rows = view ? view.roster.filter(pilot => pilot.online).map(pilot => ({
    label: names.get(pilot.playerId) ?? pilot.alias,
    own: pilot.playerId === view.self.playerId,
    status: pilot.queuedMode ? "Waiting · " + ROOM_TITLES[pilot.queuedMode] : ACTIVITIES[pilot.status],
  })) : demo ? demoPresence() : [];
  const title = demo ? "Online players" : "Room players";
  const count = element("lobby-online");
  text(element("lobby-pilots-title"), title);
  count.setAttribute("aria-label", demo ? "Demo player count" : "Room player count");
  text(count, String(view?.onlineCount ?? (demo ? rows.length : "—")));
  toggleText("lobby-empty-pilots", demo ? "Demo · Fictional roster" : rows.length ? ""
    : view ? "No pilots online." : "Open Room presence unavailable.");
  renderPilotList("lobby-roster", rows);
}
