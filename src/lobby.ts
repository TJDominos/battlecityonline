import { lockLocalLaunch } from "./home.js";
import { element } from "./hud.js";
import type { LobbyInput, LobbyTableView, LobbyView } from "./lobbyContract.js";
import type { Input, RoomMode } from "./model.js";
import { OpenClient } from "./openClient.js";
import type { OpenTarget, PilotNames } from "./openClient.js";
import type { AuthorizeRoom } from "./roomSession.js";
import { renderLobby, renderMatchRoom, setupModeTiles } from "./openView.js";

const COMMAND_WAIT_MS = 2500;
type Command = Exclude<LobbyInput, { type: "battle" }>;
type EntryIntent =
  | Omit<Extract<Command, { type: "create" }>, "revision">
  | Omit<Extract<Command, { type: "queue" }>, "revision">;
type TableCommand = "leave-match" | "return" | "rematch";

export interface OpenMatch {
  table: LobbyTableView;
  status: string;
  pending: boolean;
  feedback: string;
}

export class Lobby {
  private readonly tiles = setupModeTiles(mode => this.chooseMode(mode));
  private connection?: OpenClient;
  private view?: LobbyView;
  private names: PilotNames = new Map();
  private status = "available";
  private intent?: EntryIntent;
  private pending?: { command: Command; timer: number };
  private feedback = "";
  private generation = 0;

  constructor(
    private readonly target: OpenTarget,
    private readonly authorizeRoom: AuthorizeRoom,
    private readonly onMatch: (match?: OpenMatch) => void,
    private readonly onExit: () => void,
    private readonly onlineStage: () => number | "random",
    private readonly onRecordsBlocked: (blocked: boolean) => void,
    private readonly onDirectoryAvailable: (available: boolean) => void,
  ) {
    element("open-lobby").addEventListener("click", () => this.open());
    element("lobby-back").addEventListener("click", () => this.close());
    element("lobby-waiting").addEventListener("click", event => {
      const button = event.target instanceof HTMLElement && event.target.closest<HTMLButtonElement>("[data-join-table]");
      if (button && !button.disabled && button.dataset.joinTable) this.join(button.dataset.joinTable);
    });
    element("lobby-cancel").addEventListener("click", () => this.cancel());
    element("lobby-retry").addEventListener("click", () => this.open());
    element("open-rematch").addEventListener("click", () => this.tableCommand("rematch"));
  }

  private render(): void {
    const table = this.view?.table;
    lockLocalLaunch(this.blocksLocal());
    const busy = ["connecting", "matching", "reconnecting"].includes(this.status);
    const directory = this.target === "hosted" && !busy && !this.view && this.status !== "connected";
    this.onDirectoryAvailable(directory);
    this.onRecordsBlocked(busy || !!table || !!this.pending || this.view?.self.status === "queued");
    if (this.view && table) {
      renderMatchRoom(this.view, table, this.names, this.status === "connected");
    } else {
      const demo = this.target === "local" && this.status === "available";
      renderLobby(this.tiles, this.status === "connected" ? this.view : undefined, this.names,
        this.status, !!this.pending, this.feedback, directory ? "directory" : demo ? "demo" : "room");
    }
    if (table || this.status === "connected") this.onMatch(table && { table, status: this.status, pending: !!this.pending, feedback: this.feedback });
  }

  private clearPending(): void {
    if (!this.pending) return;
    window.clearTimeout(this.pending.timer);
    this.pending = undefined;
  }

  private received(next: LobbyView, players: PilotNames): void {
    if (this.view?.self.status === "queued" && next.self.status === "idle") {
      this.feedback = this.pending?.command.type === "cancel" ? "Queue canceled."
        : "Waiting room expired. Choose a mode to try again.";
    }
    this.confirmPending(next);
    this.view = next;
    this.names = players;
    this.status = "connected";
    const intent = this.intent;
    this.intent = undefined;
    if (intent && next.self.status === "idle") this.send({ ...intent, revision: next.self.revision });
    else this.render();
  }

  private confirmPending(view: LobbyView): void {
    const command = this.pending?.command;
    if (!command) return;
    if (view.self.revision !== command.revision) this.clearPending();
    else if (command.type === "join" && !view.waitingRooms.some(room => room.id === command.tableId)) {
      this.clearPending();
      this.feedback = "That room is no longer available. Choose another room.";
    }
  }

  private connectionChanged(next: string): void {
    if (next === "connected") return;
    this.status = next;
    if (next !== "connecting" && next !== "matching") this.intent = undefined;
    if (this.pending) {
      this.clearPending();
      this.feedback = "Connection changed. Check the room before trying again.";
    }
    this.render();
  }

  close(): void {
    this.resetConnection();
    this.status = "available";
    this.render();
  }

  private resetConnection(): void {
    this.generation++;
    this.intent = undefined;
    this.clearPending();
    this.connection?.close();
    this.connection = undefined;
    this.view = undefined;
    this.names = new Map();
    this.feedback = "";
  }

  private open(intent?: EntryIntent): void {
    if (["connecting", "matching", "reconnecting", "connected"].includes(this.status)) return;
    this.resetConnection();
    this.intent = intent;
    const attempt = this.generation;
    this.status = "connecting";
    this.render();
    this.connection = new OpenClient(this.target, this.authorizeRoom, (next, players) => {
      if (attempt === this.generation) this.received(next, players);
    }, next => {
      if (attempt === this.generation) this.connectionChanged(next);
    });
  }

  private send(command: Command): void {
    if (this.pending || this.status !== "connected" || !this.connection) return;
    this.feedback = "";
    const timer = window.setTimeout(() => {
      this.clearPending();
      this.feedback = command.type === "join" ? "Could not join that room. Check the waiting rooms and try again."
        : "The room did not confirm the request. Try again.";
      this.render();
    }, COMMAND_WAIT_MS);
    this.pending = { command, timer };
    if (!this.connection.send(command, true)) {
      this.clearPending();
      this.feedback = "The request could not be sent. Try again.";
    }
    this.render();
  }

  blocksLocal(): boolean {
    if (this.status !== "connected") return false;
    const command = this.pending?.command.type;
    return this.view?.self.status === "queued" || command === "queue" || command === "create" || command === "join";
  }

  private chooseMode(mode: RoomMode): void {
    const intent: EntryIntent = mode === "coop" || mode === "coop4"
      ? { type: "create", mode, stage: this.onlineStage() }
      : { type: "queue", mode };
    if (this.status === "available") this.open(intent);
    else if (this.view?.self.status === "idle") this.send({ ...intent, revision: this.view.self.revision });
  }

  private join(tableId: string): void {
    const view = this.view;
    if (view?.self.status !== "idle") return;
    if (view.waitingRooms.some(room => room.id === tableId && room.stage !== undefined
      && room.participants.length < room.capacity)) {
      this.send({ type: "join", tableId, revision: view.self.revision });
    } else {
      this.feedback = "That room is no longer available. Choose another room.";
      this.render();
    }
  }

  private cancel(): void {
    if (this.view?.self.status === "queued") this.send({ type: "cancel", revision: this.view.self.revision });
  }

  private tableCommand(type: TableCommand): void {
    const view = this.view;
    if (view?.table) this.send({ type, tableId: view.table.id, revision: view.self.revision });
  }

  leaveMatch(): void {
    if (this.status === "connected") this.tableCommand(this.view?.table?.result ? "return" : "leave-match");
    else {
      this.close();
      this.onExit();
    }
  }

  battle(input: Input, immediate: boolean): void {
    const view = this.view;
    if (this.pending || this.status !== "connected" || !view?.table || view.table.result || view.table.paused) return;
    const { id, mode } = view.table;
    this.connection?.send({ type: "battle", tableId: id, mode, revision: view.self.revision, input }, immediate);
  }
}
