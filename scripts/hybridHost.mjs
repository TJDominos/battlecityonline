const GET = "storage.getProgress";
const SAVE = "storage.saveProgress";
const FLUSH = "storage.flush";
const ACTIVITY = "lobby.getActivity";
const DIRECTORY = "lobby.listMatches";

function deferred() {
  let finish;
  const done = new Promise(resolve => { finish = resolve; });
  return { done, finish };
}

function progressForDocument(host, scope, hasRoom, RuntimeClientError) {
  const { checkpoints, events, holds, storageAllowed } = host;
  let pending = 0;
  function assertAccess() {
    if (!storageAllowed(scope)) {
      throw new RuntimeClientError("FORBIDDEN", "Fixture owner or release is no longer authorized.");
    }
    if (hasRoom()) {
      throw new RuntimeClientError("PROGRESS_DISABLED", "Solo progress is unavailable after Room startup.");
    }
  }
  return async (method, payload) => {
    events.push({ method, scope });
    assertAccess();
    if (method === GET) {
      await holds.get(GET)?.done;
      assertAccess();
      return checkpoints.get(scope) ?? null;
    }
    if (method === SAVE) {
      // The accepted write retains the owner present when access was checked.
      await holds.get(SAVE)?.done;
      const revision = (checkpoints.get(scope)?.revision ?? 0) + 1;
      checkpoints.set(scope, { ...payload, revision });
      pending = 1;
      events.push({ method: "fixture.saveCommitted", scope, revision });
      return { status: "queued" };
    }
    if (method !== FLUSH) throw new Error("Unexpected fixture storage method: " + method);
    const flushed = pending;
    pending = 0;
    if (flushed) {
      shell.notifyProgress({ slotId: "auto", status: "synced", current: checkpoints.get(scope) });
    }
    return { flushed, pending };
  };
}

function directoryForHost({ events, holds, current }, RuntimeClientError) {
  const matchPages = new Map();
  let activity = { onlineCount: 0, players: [] };
  return {
    async read(method, scope, signal, details = {}) {
      events.push({ method, scope, ...details });
      signal.addEventListener("abort", () => events.push({ method: method + ".aborted", scope }), { once: true });
      const result = await holds.get(method)?.done;
      if (!current(scope)) throw new RuntimeClientError("LOBBY_CONTEXT_DENIED", "Fixture scope changed.");
      if (result?.error) throw new RuntimeClientError(result.error, "Fixture lobby read failed.");
      if (method === ACTIVITY) return result ?? activity;
      return result ?? matchPages.get(details.cursor) ?? { matches: [] };
    },
    setActivity(value) { activity = value; },
    setMatchPage(cursor, value) { matchPages.set(cursor, value); },
  };
}

function bindDocument(host, directory, { scope, startMode, showActivity, showMatches }, RuntimeClientError) {
  let hasRoom = false;
  const log = (method, details = {}) => host.events.push({ method, scope, ...details });

  async function startRoomSession(signal) {
    log("room.startSession");
    signal.addEventListener("abort", () => log("room.startAborted"), { once: true });
    const outcome = startMode === "held" ? await host.holds.get("room.startSession")?.done : startMode;
    log("fixture.roomResolved", { outcome });
    if (outcome === "denied") throw new RuntimeClientError("ROOM_SESSION_DENIED", "Fixture refused Room startup.");
    hasRoom = true;
    if (outcome === "confirmed") return { started: true };
    if (outcome === "invalid") return { started: false };
    throw new Error("Fixture lost the Room startup acknowledgement.");
  }

  return {
    storage: progressForDocument(host, scope, () => hasRoom, RuntimeClientError),
    activity: showActivity ? {
      methods: [ACTIVITY],
      current: () => host.current(scope),
      request: (method, signal) => directory.read(method, scope, signal),
    } : undefined,
    rooms: startMode !== undefined || showMatches ? {
      current: () => true,
      startRoomSession: startMode === undefined ? undefined : startRoomSession,
      listMatches: showMatches ? (query, signal) => directory.read(DIRECTORY, scope, signal, query) : undefined,
    } : undefined,
    ready: () => log("room.matchReady"),
  };
}

export function createHybridHost(RuntimeClientError) {
  const checkpoints = new Map();
  const holds = new Map();
  const events = [];
  let authority;
  let denyStorage = false;
  const host = {
    checkpoints, holds, events,
    current: scope => authority === scope,
    storageAllowed: scope => authority === scope && !denyStorage,
  };
  const directory = directoryForHost(host, RuntimeClientError);
  return {
    events,
    setScope(scope) { authority = scope; denyStorage = false; },
    deny() { denyStorage = true; },
    hold(key) { holds.set(key, deferred()); },
    release(key, outcome) {
      const gate = holds.get(key);
      if (!gate) throw new Error("No pending fixture request: " + key);
      holds.delete(key);
      gate.finish(outcome);
    },
    setActivity: directory.setActivity,
    setMatchPage: directory.setMatchPage,
    seed(scope, envelope) { checkpoints.set(scope, envelope); },
    checkpoint(scope) { return checkpoints.get(scope) ?? null; },
    bindDocument: options => bindDocument(host, directory, options, RuntimeClientError),
  };
}

const runtimeHttp = /\/(?:api|ws|__local|game-server)(?:\/|$)/;

function matchFixture(gameId) {
  const scope = { gameId, environment: "test", versionId: "fixture-v2" };
  const participant = { playerId: "pilot-fixture", alias: "Pilot 01", online: true, status: "idle" };
  const state = {
    version: 1, onlineCount: 1, self: { ...participant, revision: 1 }, roster: [participant],
    waitingRooms: [], queueCounts: { coop: 0, coop4: 0, duel: 0, teams: 0 },
  };
  const expiry = Date.now() + 30_000;
  // Inert local token used only to exercise the SDK's observation-resume wire shape.
  const observationResumeGrant = [expiry, "a".repeat(32), "b".repeat(64)].join(".");
  return {
    allocation: {
      roomId: "fixture-room", playerId: participant.playerId, ready: true, status: "ready", scope,
      observationProtocol: 2, observationGeneration: 1, observationResumeGrant,
    },
    snapshot: {
      type: "snapshotResumeV2", roomId: "fixture-room", playerId: participant.playerId, observationGeneration: 1,
      snapshot: { type: "snapshot", scope, matchId: "fixture-match", matchSeq: 1, tick: 0, state,
        gameResult: null, broadcasts: [], players: [{ playerId: participant.playerId, joinedAt: 1 }] },
    },
  };
}

export async function guardTraffic(context, harness, enableRoom) {
  const requests = [];
  const sockets = [];
  const local = new Set([harness.shell.origin, harness.app.origin]);
  const match = matchFixture(harness.gameId);
  await context.route("**/*", route => {
    const { origin, pathname } = new URL(route.request().url());
    if (!local.has(origin) || runtimeHttp.test(pathname)) {
      requests.push({ path: pathname, method: route.request().method() });
      if (enableRoom && origin === harness.app.origin && pathname.endsWith("/api/match")) {
        return route.fulfill({ json: { success: true, data: match.allocation } });
      }
      return route.abort();
    }
    return route.continue();
  });
  await context.routeWebSocket("**/*", socket => {
    const url = new URL(socket.url());
    const origin = url.origin.replace(/^ws/, "http");
    if (local.has(origin) && !runtimeHttp.test(url.pathname)) return socket.connectToServer();
    sockets.push({ path: url.pathname, protocol: url.searchParams.get("observationProtocol") });
    if (enableRoom && origin === harness.app.origin && url.pathname === "/ws/room/fixture-room") {
      socket.send(JSON.stringify(match.snapshot));
    } else {
      socket.close();
    }
  });
  return { requests, sockets };
}
