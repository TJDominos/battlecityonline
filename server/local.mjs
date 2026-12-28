import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { gameId, host, modeProxies, startModes, startOpenMode } from "./modes.mjs";
import { guardRecordMethods } from "./replayHttp.mjs";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("../", import.meta.url));
const defaultPort = 4179;
const privateArchive = resolve(root, "private/records");

function compile() {
  execFileSync(process.execPath, ["scripts/prepare-sdk.mjs"], { cwd: root, stdio: "inherit" });
  execFileSync(process.execPath, [
    require.resolve("typescript/bin/tsc"), "--noEmit", "false", "--outDir", ".local/host",
  ], { cwd: root, stdio: "inherit" });
}

function localMeta(open) {
  return {
    name: "ironwood-local-room",
    configureServer(server) {
      if (open) server.middlewares.use(guardRecordMethods);
    },
    transformIndexHtml(html) {
      return html.replace("<head>", `<head>
    <meta name="randseed-game-id" content="${gameId}" />
    <meta name="ironwood-local-room" content="enabled" />${open
        ? '\n    <meta name="ironwood-open-room" content="enabled" />' : ""}`);
    },
  };
}

async function startHost(port, replayDirectory) {
  compile();
  const entry = await import("../.local/host/server/entry.js");
  const open = replayDirectory !== undefined;
  const rooms = open ? new Map([["open", await startOpenMode(entry, replayDirectory)]]) : await startModes(entry);
  const closeRooms = () => Promise.all([...rooms.values()].map(room => room.close()));
  let vite;
  try {
    vite = await createServer({
      root, plugins: [localMeta(open)],
      server: {
        host, port, strictPort: port !== 0, proxy: modeProxies(rooms),
        ...(open ? { fs: { allow: [root] } } : {}),
      },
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
  return startHost(port);
}

export async function startOpenRoom({ port = 0, replayDirectory } = {}) {
  if (port !== 0 || replayDirectory !== undefined) {
    const archive = resolve(replayDirectory ?? privateArchive);
    const inside = relative(root, archive);
    if (!isAbsolute(inside) && !inside.startsWith(".." + sep) && !inside.startsWith("private" + sep)) {
      throw new Error("Place the replay archive outside the game root or under its private directory.");
    }
    return startHost(port, archive);
  }
  const archive = await mkdtemp(join(tmpdir(), "tank-battle-records-"));
  const remove = () => rm(archive, { recursive: true, force: true });
  try {
    const local = await startHost(port, archive);
    return { ...local, async close() {
      try {
        await local.close();
      } finally {
        await remove();
      }
    } };
  } catch (error) {
    await remove();
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const local = await startOpenRoom({ port: Number(process.env.IRONWOOD_ROOM_PORT ?? defaultPort) });
  console.log(`Tank Battle Online Open Room: ${local.origin}`);
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => { void local.close(); });
  }
}
