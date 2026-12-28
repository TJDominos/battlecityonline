import { getRandseedGameId, RoomClient } from "#browser-sdk";
import type { RoomSnapshot } from "#browser-sdk";
import { COLS, ROWS } from "./model.js";
import type { Input, RoomMode, Seat, State } from "./model.js";

type StateListener = (state: State, seat: Seat) => void;

function object(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function point(value: Record<string, unknown>): boolean {
  return finite(value.x) && finite(value.y);
}

function tank(value: unknown): boolean {
  return object(value) && point(value) && typeof value.id === "string"
    && ["up", "down", "left", "right"].includes(String(value.dir))
    && finite(value.lives) && finite(value.cooldown) && finite(value.lastSeq) && finite(value.lastFireSeq);
}

function bullet(value: unknown): boolean {
  return object(value) && point(value) && typeof value.owner === "string"
    && ["up", "down", "left", "right"].includes(String(value.dir));
}

function battlefield(value: unknown): value is State {
  return object(value) && Number.isSafeInteger(value.tick) && value.mode === "coop"
    && (value.phase === "playing" || value.phase === "won" || value.phase === "lost")
    && finite(value.score) && finite(value.remaining) && typeof value.baseAlive === "boolean"
    && Array.isArray(value.tiles) && value.tiles.length === ROWS
    && value.tiles.every(row => typeof row === "string" && row.length === COLS && /^[.#X~*B]+$/.test(row))
    && Array.isArray(value.players) && value.players.length === 2 && value.players.every(tank)
    && Array.isArray(value.enemies) && value.enemies.every(tank)
    && Array.isArray(value.bullets) && value.bullets.every(bullet)
    && Array.isArray(value.effects)
    && value.effects.every(effect => object(effect) && point(effect) && finite(effect.ttl));
}

function ownBattlefield(snapshot: RoomSnapshot, player: string | undefined) {
  const payload = snapshot.state;
  if (!player || !object(payload) || !object(payload.seats) || !battlefield(payload.battlefield)) return;
  const seat = payload.seats.p1 === player ? "p1" : payload.seats.p2 === player ? "p2" : undefined;
  if (!seat || payload.battlefield.tick !== snapshot.tick) return;
  return { state: payload.battlefield, seat } as const;
}

async function joinLocalSession(signal: AbortSignal): Promise<void> {
  const response = await fetch("/__local/session", { method: "POST", credentials: "same-origin", signal });
  if (response.status === 409) throw new Error("Both local seats are occupied. Use the same two browser profiles.");
  if (!response.ok) throw new Error("Could not establish a local room session.");
}

function reportStatus(signal: AbortSignal, change: (status: string) => void) {
  let lastStatus: string | undefined;
  return (message: string) => {
    if (signal.aborted || message === lastStatus) return;
    lastStatus = message;
    change(message);
  };
}

export function joinRoom(
  onState: StateListener,
  onStatus: (status: string) => void,
  mode: RoomMode = "coop",
): { send(input: Input): void; close(): void } {
  const session = new AbortController();
  const local = import.meta.env.DEV
    && Boolean(document.querySelector('meta[name="ironwood-local-room"]'));
  let room: RoomClient | undefined;
  let received = false;
  const report = reportStatus(session.signal, onStatus);
  const publish = (snapshot: RoomSnapshot) => {
    if (session.signal.aborted) return;
    const frame = ownBattlefield(snapshot, room?.allocation?.playerId);
    if (!frame) {
      room?.disconnect();
      report("error: The room returned an invalid battlefield.");
      return;
    }
    received = true;
    onState(frame.state, frame.seat);
    if (room?.status === "connected") report("connected");
  };
  const connect = async () => {
    if (mode !== "coop") throw new Error("This room mode is not available yet.");
    if (!getRandseedGameId()) throw new Error("Open the RandSeed game page or start the local room server.");
    if (local) await joinLocalSession(session.signal);
    if (session.signal.aborted) return;
    room = new RoomClient({
      ...(local ? {} : { observationProtocol: 2 }),
      onSnapshot: publish,
      onStatusChange(status) {
        if (status === "reconnecting") received = false;
        if (status === "error" || status === "idle" || (status === "connected" && !received)) return;
        report(status);
      },
      onError(error) { report(`error: ${error.message}`); },
    });
    await room.connect();
  };
  report("connecting");
  void connect().catch((error: unknown) => {
    report(`error: ${error instanceof Error ? error.message : "Room connection failed."}`);
  });

  return {
    send(input) {
      if (received && room?.status === "connected" && !session.signal.aborted) {
        room.sendLatestSocketInput({ ...input });
      }
    },
    close() {
      if (session.signal.aborted) return;
      session.abort();
      room?.disconnect();
      onStatus("closed");
    },
  };
}
