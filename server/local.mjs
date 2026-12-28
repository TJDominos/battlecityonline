import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { gameId, host, modeProxies, startModes, startOpenMode } from "./modes.mjs";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("../", import.meta.url));
const defaultPort = 4179;

function compile() {
  execFileSync(process.execPath, ["scripts/prepare-sdk.mjs"], { cwd: root, stdio: "inherit" });
  execFileSync(process.execPath, [
    require.resolve("typescript/bin/tsc"), "--noEmit", "false", "--outDir", ".local/host",
  ], { cwd: root, stdio: "inherit" });
}

function localMeta(open) {
  return {
    name: "ironwood-local-room",
    transformIndexHtml(html) {
      return html.replace("<head>", `<head>
    <meta name="randseed-game-id" content="${gameId}" />
    <meta name="ironwood-local-room" content="enabled" />${open
        ? '\n    <meta name="ironwood-open-room" content="enabled" />' : ""}`);
    },
  };
}

async function startHost(port, open) {
  compile();
  const entry = await import("../.local/host/server/entry.js");
  const rooms = open ? new Map([["open", await startOpenMode(entry)]]) : await startModes(entry);
  const closeRooms = () => Promise.all([...rooms.values()].map(room => room.close()));
  let vite;
  try {
    vite = await createServer({
      root, plugins: [localMeta(open)],
      server: { host, port, strictPort: port !== 0, proxy: modeProxies(rooms) },
    });
    if (port === 0) {
      // Vite's public listen() falls back to 5173 for port zero.
      const listening = once(vite.httpServer, "listening");
      vite.httpServer.listen(0, host);
      await listening;
    } else {
      await vite.listen();
    }
  } catch (error) {
    await Promise.all([closeRooms(), vite?.close()]);
    throw error;
  }
  const origin = `http://${host}:${vite.httpServer.address().port}`;
  for (const { gateway } of rooms.values()) gateway.origin = origin;
  return {
    origin,
    disconnectPlayer: (player, mode = "coop") => rooms.get(open ? "open" : mode)?.gateway.disconnectPlayer(player),
    async close() {
      await Promise.all([closeRooms(), vite.close()]);
    },
  };
}

export function startLocalRoom({ port = 0 } = {}) {
  return startHost(port, false);
}

export function startOpenRoom({ port = 0 } = {}) {
  return startHost(port, true);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const local = await startOpenRoom({ port: Number(process.env.IRONWOOD_ROOM_PORT ?? defaultPort) });
  console.log(`Tank Battle Online Open Room: ${local.origin}`);
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => { void local.close(); });
  }
}
