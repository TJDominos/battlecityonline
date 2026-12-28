import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { gameId, host, modeProxies, startModes } from "./modes.mjs";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("../", import.meta.url));
const defaultPort = 4179;

function compile() {
  execFileSync(process.execPath, ["scripts/prepare-sdk.mjs"], { cwd: root, stdio: "inherit" });
  execFileSync(process.execPath, [
    require.resolve("typescript/bin/tsc"), "--noEmit", "false", "--outDir", ".local/host",
  ], { cwd: root, stdio: "inherit" });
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

export async function startLocalRoom({ port = 0 } = {}) {
  compile();
  const entry = await import("../.local/host/server/entry.js");
  const modes = await startModes(entry);
  const closeModes = () => Promise.all([...modes.values()].map(room => room.close()));
  let vite;
  try {
    vite = await createServer({
      root, plugins: [localMeta()],
      server: { host, port, strictPort: port !== 0, proxy: modeProxies(modes) },
    });
    await vite.listen();
  } catch (error) {
    await Promise.all([closeModes(), vite?.close()]);
    throw error;
  }
  const origin = `http://${host}:${vite.httpServer.address().port}`;
  for (const { gateway } of modes.values()) gateway.origin = origin;
  return {
    origin,
    disconnectPlayer: (player, mode = "coop") => modes.get(mode)?.gateway.disconnectPlayer(player),
    async close() {
      await Promise.all([closeModes(), vite.close()]);
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const local = await startLocalRoom({ port: Number(process.env.IRONWOOD_ROOM_PORT ?? defaultPort) });
  console.log(`Ironwood rooms: ${local.origin}`);
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => { void local.close(); });
  }
}
