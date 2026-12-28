import { pathToFileURL } from "node:url";
import { createGameServer } from "#server-sdk";
import type { RoomMode } from "../src/model.js";
import { isRoomMode } from "../src/modes.js";
import { roomGame } from "./game.js";

export { isBattleInput, ROOM_MODES, roomGame } from "./game.js";

function hostedMode(value: string | undefined): RoomMode {
  if (value === undefined || value === "") return "coop";
  if (isRoomMode(value)) return value;
  throw new Error("IRONWOOD_MODE must be coop, coop4, duel, or teams.");
}

export function startGameServer(port = 8080, host?: "127.0.0.1", mode?: RoomMode) {
  // The pinned SDK forwards this argument unchanged to Node's listen().
  const listen = host === undefined ? port : { port, host };
  return createGameServer(roomGame(mode ?? hostedMode(process.env.IRONWOOD_MODE)), listen as number);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startGameServer();
}
