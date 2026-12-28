import { once } from "node:events";
import { LocalRoomGateway } from "./gateway.mjs";

export const host = "127.0.0.1";
export const gameId = "ironwood-local";

function closeServer(server) {
  return new Promise(resolve => server.close(resolve));
}

async function startBackend(entry, mode) {
  const previous = process.env.RANDSEED_GAME_ID;
  if (previous && previous !== gameId) throw new Error("Clear RANDSEED_GAME_ID before starting the local fixture.");
  const server = (() => {
    try {
      process.env.RANDSEED_GAME_ID = gameId;
      return entry.startGameServer(0, host, mode);
    } finally {
      if (previous === undefined) delete process.env.RANDSEED_GAME_ID;
      else process.env.RANDSEED_GAME_ID = previous;
    }
  })();
  await once(server, "listening");
  if (server.address().address !== host) {
    await closeServer(server);
    throw new Error("The local SDK must listen on loopback.");
  }
  return server;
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

async function startMode(entry, mode) {
  const { maxPlayers: capacity, tickRateHz } = await entry.roomGame(mode).manifest();
  const prefix = mode === "coop" ? "" : `/rooms/${mode}`;
  const backend = await startBackend(entry, mode);
  const backendOrigin = `http://${host}:${backend.address().port}`;
  const gateway = new LocalRoomGateway({
    gameId, capacity, tickRateHz, mode, cookiePath: prefix + "/", validateInput: entry.isBattleInput,
    async invoke(path, body) {
      const response = await fetch(backendOrigin + path, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error(`RandSeed Server SDK rejected ${path} with HTTP ${response.status}.`);
      return response.json();
    },
  });
  try {
    gateway.server.listen(0, host);
    await once(gateway.server, "listening");
  } catch (error) {
    await Promise.all([gateway.close(), closeServer(backend)]);
    throw error;
  }
  const stop = tickClock(gateway);
  const target = `http://${host}:${gateway.server.address().port}`;
  return { prefix, target, gateway, async close() {
    await stop();
    await Promise.all([gateway.close(), closeServer(backend)]);
  } };
}

export async function startModes(entry) {
  const modes = new Map();
  try {
    for (const mode of entry.ROOM_MODES) modes.set(mode, await startMode(entry, mode));
  } catch (error) {
    await Promise.all([...modes.values()].map(room => room.close()));
    throw error;
  }
  return modes;
}

export function modeProxies(modes) {
  const result = {};
  for (const { prefix, target } of modes.values()) {
    const rewrite = path => path.slice(prefix.length);
    for (const route of ["/api", "/ws", "/__local"]) {
      result[prefix + route] = { target, ws: route === "/ws", rewrite };
    }
  }
  return result;
}
