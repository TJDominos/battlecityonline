import { lockLocalLaunch } from "./home.js";
import { element } from "./hud.js";
import type { LobbyInput, LobbyTableView, LobbyView } from "./lobbyContract.js";
import type { Input, RoomMode } from "./model.js";
import { OpenClient } from "./openClient.js";
import type { OpenTarget, PilotNames } from "./openClient.js";
import { renderLobby, renderMatchRoom, setupModeTiles } from "./openView.js";

const COMMAND_WAIT_MS = 2500;
type Command = Exclude<LobbyInput, { type: "battle" }>;
type TableCommand = "leave-match" | "return" | "rematch";

export interface OpenMatch {
  table: LobbyTableView;
  status: string;
  pending: boolean;
  feedback: string;
}

export class Lobby {
  private readonly tiles = setupModeTiles(mode => this.queue(mode));
  private connection?: OpenClient;
  private view?: LobbyView;
  private names: PilotNames = new Map();
  private status = "available";
  private pending?: { revision: number; type: Command["type"]; timer: number };
  private feedback = "";
  private generation = 0;

  constructor(
    private readonly target: OpenTarget,
    private readonly onMatch: (match?: OpenMatch) => void,
    private readonly onExit: () => void,
    private readonly onlineStage: () => number | undefined,
  ) {
    element("open-lobby").addEventListener("click", () => this.open());
    element("lobby-back").addEventListener("click", () => this.close());
    element("lobby-cancel").addEventListener("click", () => this.cancel());
    element("lobby-retry").addEventListener("click", () => this.open());
    element("open-rematch").addEventListener("click", () => this.tableCommand("rematch"));
  }

  private render(): void {
    const table = this.view?.table;
    lockLocalLaunch(this.blocksLocal());
    if (this.view && table) {
      renderMatchRoom(this.view, table, this.names, this.status === "connected");
    } else {
      renderLobby(this.tiles, this.status === "connected" ? this.view : undefined, this.names,
        this.status, !!this.pending, this.feedback);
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
      this.feedback = this.pending?.type === "cancel" ? "Queue canceled."
        : "Waiting room expired. Choose a mode to try again.";
    }
    if (this.pending && next.self.revision !== this.pending.revision) this.clearPending();
    this.view = next;
    this.names = players;
    this.status = "connected";
    this.render();
  }

  private connectionChanged(next: string): void {
    if (next === "connected") return;
    this.status = next;
    if (this.pending) {
      this.clearPending();
      this.feedback = "Connection changed. Check the room before trying again.";
    }
    this.render();
  }

  close(): void {
    this.generation++;
    this.clearPending();
    this.connection?.close();
    this.connection = undefined;
    this.view = undefined;
    this.names = new Map();
    this.feedback = "";
    this.status = "available";
    this.render();
  }

  private open(): void {
    this.close();
    const attempt = this.generation;
    this.status = "connecting";
    this.render();
    this.connection = new OpenClient(this.target, (next, players) => {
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
      this.feedback = "The room did not confirm the request. Try again.";
      this.render();
    }, COMMAND_WAIT_MS);
    this.pending = { revision: command.revision, type: command.type, timer };
    if (!this.connection.send(command, true)) {
      this.clearPending();
      this.feedback = "The request could not be sent. Try again.";
    }
    this.render();
  }

  blocksLocal(): boolean {
    return this.status === "connected" && (this.view?.self.status === "queued" || this.pending?.type === "queue");
  }

  private queue(mode: RoomMode): void {
    if (this.view?.self.status !== "idle") return;
    const stage = mode === "coop" || mode === "coop4" ? this.onlineStage() : undefined;
    this.send({ type: "queue", mode, revision: this.view.self.revision, ...(stage === undefined ? {} : { stage }) });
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
