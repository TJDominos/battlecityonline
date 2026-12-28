import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { LocalRoomGateway } from "./gateway.mjs";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("../", import.meta.url));
const host = "127.0.0.1";
const gameId = "ironwood-local";
const defaultPort = 4179;

function compile() {
  execFileSync(process.execPath, ["scripts/prepare-sdk.mjs"], { cwd: root, stdio: "inherit" });
  execFileSync(process.execPath, [
    require.resolve("typescript/bin/tsc"), "--noEmit", "false", "--outDir", ".local/host",
  ], { cwd: root, stdio: "inherit" });
}

async function backendForLocalRoom(entry) {
  const previous = process.env.RANDSEED_GAME_ID;
  if (previous && previous !== gameId) throw new Error("Clear RANDSEED_GAME_ID before starting the local fixture.");
  try {
    process.env.RANDSEED_GAME_ID = gameId;
    const server = entry.startGameServer(0, host);
    await once(server, "listening");
    if (server.address().address !== host) {
      server.close();
      throw new Error("The local SDK must listen on loopback.");
    }
    return server;
  } finally {
    if (previous === undefined) delete process.env.RANDSEED_GAME_ID;
    else process.env.RANDSEED_GAME_ID = previous;
  }
}

function localMeta() {
  return {
    name: "ironwood-local-room",
    transformIndexHtml(html) {
      return html.replace("<head>", `<head>
    <meta name="randseed-game-id" content="${gameId}" />
    <meta name="ironwood-local-room" content="enabled" />`);
    },
  };
}

function tickClock(gateway) {
  let work;
  const timer = setInterval(() => {
    if (work) return;
    work = gateway.advance().catch(error => {
      console.error("Local room simulation failed.", error.message);
      gateway.fail();
    }).finally(() => { work = undefined; });
  }, 1000 / gateway.tickRateHz);
  return async () => {
    clearInterval(timer);
    await work;
  };
}

export async function startLocalRoom({ port = 0 } = {}) {
  compile();
  const entry = await import("../.local/host/server/entry.js");
  const { maxPlayers: capacity, tickRateHz } = await entry.game.manifest();
  const backend = await backendForLocalRoom(entry);
  const backendOrigin = `http://${host}:${backend.address().port}`;
  const gateway = new LocalRoomGateway({
    gameId, capacity, tickRateHz, validateInput: entry.isBattleInput,
    async invoke(path, body) {
      const response = await fetch(backendOrigin + path, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error(`RandSeed Server SDK rejected ${path} with HTTP ${response.status}.`);
      return response.json();
    },
  });
  const closeBackend = () => new Promise(resolve => backend.close(resolve));
  let vite;
  try {
    gateway.server.listen(0, host);
    await once(gateway.server, "listening");
    const target = `http://${host}:${gateway.server.address().port}`;
    vite = await createServer({
      root, plugins: [localMeta()],
      server: { host, port, strictPort: port !== 0, proxy: {
        "/api": { target }, "/ws": { target, ws: true }, "/__local": { target },
      } },
    });
    await vite.listen();
    gateway.origin = `http://${host}:${vite.httpServer.address().port}`;
  } catch (error) {
    await Promise.all([gateway.close(), closeBackend(), vite?.close()]);
    throw error;
  }

  const stop = tickClock(gateway);
  return {
    origin: gateway.origin,
    disconnectPlayer: player => gateway.disconnectPlayer(player),
    async close() {
      await stop();
      await Promise.all([gateway.close(), closeBackend(), vite.close()]);
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const local = await startLocalRoom({ port: Number(process.env.IRONWOOD_ROOM_PORT ?? defaultPort) });
  console.log(`Ironwood room co-op: ${local.origin}`);
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => { void local.close(); });
  }
}
