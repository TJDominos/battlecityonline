import { pathToFileURL } from "node:url";
import { createGameServer } from "#server-sdk";
import type { RoomMode } from "../src/model.js";
import { isRoomMode } from "../src/modes.js";
import { roomGame } from "./game.js";
import { createHostedOpenGame } from "./hostedSettlement.js";
import { openGame } from "./openRoom.js";

export { createHostedOpenGame } from "./hostedSettlement.js";
export { isBattleInput, ROOM_MODES, roomGame } from "./game.js";
export { isLobbyInput, openGame } from "./openRoom.js";
export { ReplayObserver } from "./replayObserver.js";
export { REPLAY_MAX_CHUNK_BYTES } from "../src/replayTypes.js";
export { readReplaySummary } from "../src/replayValidation.js";

declare const HOSTED_ROOM_PACKAGE: boolean;

function hostedMode(value: string | undefined): RoomMode {
  if (value === undefined || value === "") return "coop";
  if (isRoomMode(value)) return value;
  throw new Error("IRONWOOD_MODE must be coop, coop4, duel, or teams.");
}

export function startGameServer(port = 8080, host?: "127.0.0.1", mode?: RoomMode) {
  return createGameServer(roomGame(mode ?? hostedMode(process.env.IRONWOOD_MODE)), listenAddress(port, host));
}

function listenAddress(port: number, host?: "127.0.0.1"): number {
  // The pinned SDK forwards this argument unchanged to Node's listen().
  return (host === undefined ? port : { port, host }) as number;
}

export function startOpenGameServer(port = 8080, host?: "127.0.0.1") {
  return createGameServer(openGame(), listenAddress(port, host));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.env.IRONWOOD_MODE) startGameServer();
  else if (typeof HOSTED_ROOM_PACKAGE !== "undefined" && HOSTED_ROOM_PACKAGE && process.env.RANDSEED_RUNTIME) {
    createGameServer(createHostedOpenGame().game);
  } else startOpenGameServer();
}
