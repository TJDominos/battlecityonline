import { once } from "node:events";
import { LocalRoomGateway } from "./gateway.mjs";
import { OpenRoomGateway } from "./openGateway.mjs";
import { ReplayStore } from "./replayStore.mjs";

export const host = "127.0.0.1";
export const gameId = "ironwood-local";
const openIdleGraceMs = 20_000;

function closeServer(server) {
  return new Promise(resolve => server.close(resolve));
}

async function startBackend(start) {
  const previous = process.env.RANDSEED_GAME_ID;
  if (previous && previous !== gameId) throw new Error("Clear RANDSEED_GAME_ID before starting the local fixture.");
  const server = (() => {
    try {
      process.env.RANDSEED_GAME_ID = gameId;
      return start(0, host);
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

async function startGateway(start, createGateway, prefix) {
  const backend = await startBackend(start);
  const backendOrigin = `http://${host}:${backend.address().port}`;
  const gateway = createGateway(async (path, body) => {
    const response = await fetch(backendOrigin + path, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`RandSeed Server SDK rejected ${path} with HTTP ${response.status}.`);
    return response.json();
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
    try {
      await gateway.close();
    } finally {
      await closeServer(backend);
    }
  } };
}

async function startMode(entry, mode) {
  const { maxPlayers: capacity, tickRateHz } = await entry.roomGame(mode).manifest();
  const prefix = mode === "coop" ? "" : `/rooms/${mode}`;
  return startGateway((port, host) => entry.startGameServer(port, host, mode),
    invoke => new LocalRoomGateway({
      gameId, capacity, tickRateHz, invoke, mode, cookiePath: prefix + "/", validateInput: entry.isBattleInput,
    }), prefix);
}

export async function startOpenMode(entry, replayDirectory) {
  const { maxPlayers: capacity, tickRateHz } = await entry.openGame().manifest();
  const replayStore = new ReplayStore(replayDirectory, entry);
  const replayObserver = new entry.ReplayObserver(replayStore);
  return startGateway(entry.startOpenGameServer, invoke => new OpenRoomGateway({
    gameId, capacity, tickRateHz, invoke, idleGraceMs: openIdleGraceMs, validateInput: entry.isLobbyInput,
    replayStore, replayObserver,
  }), "");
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
