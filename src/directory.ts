import { RuntimeClientError } from "#browser-sdk";
import type { LobbyGameActivity, LobbyMatchPage, RuntimeClient } from "#browser-sdk";
import { bindDirectoryActions, renderDirectory } from "./directoryView.js";
import { cleanLobbyLabel } from "./lobbyContract.js";

const PAGE_SIZE = 20;
const ACTIVITY_SAMPLE_LIMIT = 20;
const REFRESH_MS = 25_000;

type ReadFailure = "unavailable" | "denied" | "retry" | "changed";
export type DirectoryRead<T> = { status: "loading" | ReadFailure } | { status: "ready"; data: T };

export interface DirectoryActivity {
  onlineCount: number;
  players: string[];
}

export interface DirectoryMatch {
  label: string;
  occupancy?: number;
  joinability?: "request" | "full";
}

export interface DirectoryView {
  activity: DirectoryRead<DirectoryActivity>;
  matches: DirectoryRead<DirectoryMatch[]>;
  canRefresh: boolean;
  onLaterPage: boolean;
  hasNext: boolean;
}

function publicActivity({ onlineCount, players }: LobbyGameActivity): DirectoryActivity {
  const ids = new Set(players.map(player => player.playerId));
  return {
    onlineCount,
    players: players.slice(0, ACTIVITY_SAMPLE_LIMIT).map(player => {
      const name = cleanLobbyLabel(player.displayName);
      return name && !ids.has(name.normalize("NFKC").toLowerCase()) ? name.slice(0, 48) : "Pilot";
    }),
  };
}

function publicMatches(page: LobbyMatchPage): DirectoryMatch[] {
  return page.matches.map(({ label, reference, occupancy, joinability }) => {
    const name = cleanLobbyLabel(label);
    return {
      label: name && name.normalize("NFKC").toLowerCase() !== reference ? name.slice(0, 100) : "Public match",
      ...(occupancy !== undefined ? { occupancy } : {}),
      ...(joinability !== undefined ? { joinability } : {}),
    };
  });
}

function failure(error: unknown): ReadFailure {
  const code = error instanceof RuntimeClientError ? error.code : undefined;
  switch (code) {
    case "CAPABILITY_UNAVAILABLE": return "unavailable";
    case "LOBBY_CONTEXT_DENIED": return "denied";
    case "LOBBY_DIRECTORY_CHANGED":
    case "INVALID_ON_DEMAND_ROOM_REQUEST": return "changed";
    default: return "retry";
  }
}

export class Directory {
  private lifetime?: AbortController;
  private timer?: number;
  private runtime?: RuntimeClient;
  private ready = false;
  private retired = false;
  private activity: DirectoryView["activity"] = { status: "loading" };
  private matches: DirectoryView["matches"] = { status: "loading" };
  private cursor?: string;
  private nextCursor?: string;

  constructor(ready: Promise<{ runtime?: RuntimeClient }>) {
    bindDirectoryActions(
      () => this.refresh(),
      () => this.readPage(),
      () => { if (this.nextCursor) this.readPage(this.nextCursor); },
    );
    void ready.then(value => this.setRuntime(value.runtime), () => this.setRuntime());
  }

  setVisible(visible: boolean): void {
    if (visible === Boolean(this.lifetime)) return;
    if (visible) {
      this.lifetime = new AbortController();
      this.start();
      return;
    }
    this.cancelReads();
    this.lifetime = undefined;
    this.activity = { status: "loading" };
    this.matches = { status: "loading" };
    this.render();
  }

  retire(): void {
    this.retired = true;
    this.runtime = undefined;
    this.ready = true;
    this.setVisible(false);
  }

  private setRuntime(runtime?: RuntimeClient): void {
    if (this.retired) return;
    this.runtime = runtime;
    this.ready = true;
    if (this.lifetime) this.start();
  }

  private start(): void {
    if (this.ready && this.lifetime) {
      this.refresh();
      if (this.runtime) {
        this.timer = window.setInterval(() => this.refreshVisiblePage(), REFRESH_MS);
      }
    } else {
      this.render();
    }
  }

  private render(): void {
    renderDirectory({
      activity: this.activity,
      matches: this.matches,
      canRefresh: Boolean(this.lifetime && this.runtime) && this.activity.status !== "loading"
        && this.matches.status !== "loading",
      onLaterPage: this.cursor !== undefined,
      hasNext: this.nextCursor !== undefined,
    });
  }

  private refresh(): void {
    const signal = this.lifetime?.signal;
    if (!signal || !this.ready) return;
    void this.loadActivity(signal);
    void this.loadMatches(signal);
  }

  private refreshVisiblePage(): void {
    const signal = this.lifetime?.signal;
    if (!signal) return;
    if (this.activity.status === "ready" || this.activity.status === "retry") void this.loadActivity(signal);
    if (this.matches.status === "ready" || this.matches.status === "retry") void this.loadMatches(signal, this.cursor);
  }

  private readPage(cursor?: string): void {
    const signal = this.lifetime?.signal;
    if (!signal || this.matches.status === "loading") return;
    void this.loadMatches(signal, cursor);
  }

  private cancelReads(): void {
    this.lifetime?.abort();
    window.clearInterval(this.timer);
    this.timer = undefined;
    this.cursor = undefined;
    this.nextCursor = undefined;
  }

  private handleRetiredDocument(error: unknown): boolean {
    if (!(error instanceof RuntimeClientError)
      || (error.code !== "ROOM_ACCESS_CHANGED" && error.code !== "CLIENT_DISCONNECTED")) return false;
    this.retired = true;
    this.runtime = undefined;
    this.cancelReads();
    this.activity = { status: "denied" };
    this.matches = { status: "denied" };
    this.render();
    return true;
  }

  private async loadActivity(signal: AbortSignal): Promise<void> {
    const runtime = this.runtime;
    if (!runtime?.getCapabilities().includes("lobby.getActivity")) {
      this.activity = { status: "unavailable" };
      this.render();
      return;
    }
    this.activity = { status: "loading" };
    this.render();
    try {
      const activity = await runtime.lobby.getActivity({ signal });
      if (signal.aborted) return;
      this.activity = { status: "ready", data: publicActivity(activity) };
    } catch (error) {
      if (signal.aborted || this.handleRetiredDocument(error)) return;
      this.activity = { status: failure(error) };
    }
    this.render();
  }

  private async loadMatches(signal: AbortSignal, cursor?: string): Promise<void> {
    const runtime = this.runtime;
    this.cursor = cursor;
    if (!runtime?.getCapabilities().includes("lobby.listMatches")) {
      this.matches = { status: "unavailable" };
      this.nextCursor = undefined;
      this.render();
      return;
    }
    this.matches = { status: "loading" };
    this.render();
    try {
      const page = await runtime.lobby.listMatches({ limit: PAGE_SIZE, cursor, signal });
      if (signal.aborted) return;
      this.matches = { status: "ready", data: publicMatches(page) };
      this.nextCursor = page.nextCursor;
    } catch (error) {
      if (signal.aborted || this.handleRetiredDocument(error)) return;
      this.matches = { status: failure(error) };
      this.nextCursor = undefined;
    }
    this.render();
  }
}
