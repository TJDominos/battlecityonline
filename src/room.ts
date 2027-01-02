import { getRandseedGameId, RoomClient } from "#browser-sdk";
import type { RoomSnapshot } from "#browser-sdk";
import type { Input, RoomMode, Seat, State } from "./model.js";
import { isRoomMode } from "./modes.js";
import type { AuthorizeRoom } from "./roomSession.js";
import { ownBattlefield } from "./roomSnapshot.js";

type StateListener = (state: State, seat: Seat) => void;

export async function joinLocalSession(baseUrl: string, signal: AbortSignal): Promise<void> {
  const response = await fetch(baseUrl + "__local/session", {
    method: "POST", credentials: "same-origin", signal,
  });
  if (response.status === 409) throw new Error("This mode's local room is full. Wait for a seat or reuse a joined profile.");
  if (!response.ok) throw new Error("Could not establish a local room session.");
}

function hostedMode(): RoomMode {
  const value: unknown = import.meta.env.VITE_IRONWOOD_MODE;
  if (value === undefined || value === "") return "coop";
  if (isRoomMode(value)) return value;
  throw new Error("This deployment has an invalid room mode.");
}

function reportStatus(signal: AbortSignal, change: (status: string) => void) {
  let lastStatus: string | undefined;
  return (message: string) => {
    if (signal.aborted || message === lastStatus) return;
    lastStatus = message;
    change(message);
  };
}

async function authorizeConnection(
  mode: RoomMode, local: boolean, baseUrl: string, signal: AbortSignal, authorizeRoom?: AuthorizeRoom,
): Promise<void> {
  if (!local && mode !== hostedMode()) throw new Error("This deployment hosts a different room mode.");
  if (!getRandseedGameId()) throw new Error("Open the RandSeed game page or start the local room server.");
  if (local) await joinLocalSession(baseUrl, signal);
  else if (authorizeRoom) await authorizeRoom(signal);
  else throw new Error("Online play is unavailable for this release.");
}

export function joinRoom(
  onState: StateListener,
  onStatus: (status: string) => void,
  mode: RoomMode = "coop",
  authorizeRoom?: AuthorizeRoom,
): { send(input: Input, immediate?: boolean): void; close(): void } {
  const session = new AbortController();
  const local = import.meta.env.DEV
    && Boolean(document.querySelector('meta[name="ironwood-local-room"]'));
  const baseUrl = mode === "coop" ? "/" : `/rooms/${mode}/`;
  let room: RoomClient | undefined;
  let received = false;
  const report = reportStatus(session.signal, onStatus);
  const publish = (snapshot: RoomSnapshot) => {
    if (session.signal.aborted) return;
    const frame = ownBattlefield(snapshot, room?.allocation?.playerId, mode);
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
    await authorizeConnection(mode, local, baseUrl, session.signal, authorizeRoom);
    if (session.signal.aborted) return;
    room = new RoomClient({
      ...(local ? { baseUrl } : { baseUrl: "./", observationProtocol: 2 }),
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
    send(input, immediate = false) {
      if (received && room?.status === "connected" && !session.signal.aborted) {
        room.sendLatestSocketInput({ ...input }, { force: immediate });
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
