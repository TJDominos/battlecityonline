import { pathToFileURL } from "node:url";
import { createGameServer } from "#server-sdk";
import { game } from "./game.js";

export { game, isBattleInput } from "./game.js";

export function startGameServer(port = 8080, host?: "127.0.0.1") {
  // The pinned SDK forwards this argument unchanged to Node's listen().
  const listen = host === undefined ? port : { port, host };
  return createGameServer(game, listen as number);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startGameServer();
}
