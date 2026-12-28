import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { WebSocketServer } from "ws";

const reservationMs = 30_000;
const abandonedMatchMs = 120_000;
const cookieLifetimeMs = 600_000;
const maxLocalSessions = 128;
const wireLimit = 64 * 1024;
const socketTickWindow = 120;

export function send(response, status, data, code) {
  response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  response.end(JSON.stringify(code ? { success: false, code, error: data } : { success: true, data }));
}

async function read(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > wireLimit) throw new RangeError("Request exceeds the local room limit.");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export async function emptyMatchRequest(request) {
  const body = await read(request);
  return body && typeof body === "object" && !Array.isArray(body) && !Object.keys(body).length;
}

export function cookieValue(request, name) {
  return request.headers.cookie?.split(";").map(cookie => cookie.trim())
    .find(cookie => cookie.startsWith(`${name}=`))?.slice(name.length + 1);
}

export function allowedOrigin(expected, actual) {
  return Boolean(expected) && (actual === expected || actual === expected.replace("127.0.0.1", "localhost"));
}

export function requestPath(request) {
  try {
    return new URL(request.url, "http://127.0.0.1").pathname;
  } catch {
    return "";
  }
}

export function createRoomTransport(gateway) {
  const ws = new WebSocketServer({ noServer: true, maxPayload: wireLimit });
  const server = createServer((request, response) => {
    void gateway.handle(request, response).catch(error => {
      if (response.headersSent) response.destroy();
      else if (error instanceof SyntaxError || error instanceof RangeError) {
        send(response, 400, "Send bounded JSON.", "INVALID_INPUT");
      } else {
        send(response, 503, "The local room host could not process the request.", "ROOM_UNAVAILABLE");
      }
    });
  });
  server.on("upgrade", (request, socket, head) => gateway.upgrade(request, socket, head));
  return { ws, server };
}

export async function closeRoomTransport({ ws, server }) {
  for (const socket of ws.clients) socket.terminate();
  await Promise.all([
    new Promise(resolve => ws.close(resolve)),
    new Promise(resolve => server.close(resolve)),
  ]);
}

export const ROOM_PING = Symbol("room ping");

export function readInputFrame(socket, raw, binary) {
  let frame;
  try {
    if (!binary) frame = JSON.parse(raw.toString());
  } catch {
    // Invalid input is reported without changing simulation state.
  }
  if (frame?.type !== "ping") return frame;
  socket.send(JSON.stringify({ type: "pong" }));
  return ROOM_PING;
}

export function validInputTick(expectedTick, tick) {
  return Number.isSafeInteger(expectedTick)
    && expectedTick >= Math.max(0, tick - socketTickWindow) && expectedTick <= tick;
}

export class LocalRoomGateway {
  sessions = new Map();
  reservations = new Map();
  nextPlayer = 1;
  lastActivity = Date.now();
  eligible = new Set();
  admitted = new Set();
  sockets = new Map();
  pending = new Map();
  roomId = randomUUID();
  matchId = randomUUID();
  origin = "";
  tick = 0;
  state;
  broadcasts = [];
  gameResult = { over: false };
  activated = false;
  failed = false;
  initialization;

  constructor({ gameId, capacity, tickRateHz, invoke, validateInput, mode = "coop", cookiePath = "/" }) {
    this.sessionName = mode === "coop" ? "ironwood-session" : `ironwood-session-${mode}`;
    this.playerPrefix = mode === "coop" ? "local-player" : `local-${mode}-player`;
    this.cookiePath = cookiePath;
    const versionId = mode === "coop" ? "local-v1" : `local-v1-${mode}`;
    this.scope = { gameId, environment: "local.public", versionId };
    Object.assign(this, { capacity, tickRateHz, invoke, validateInput });
    Object.assign(this, createRoomTransport(this));
  }

  allowed(origin) {
    return allowedOrigin(this.origin, origin);
  }

  identify(request) {
    const value = cookieValue(request, this.sessionName);
    const session = this.sessions.get(value);
    if (session) session.lastUsed = Date.now();
    return session?.player;
  }

  reserve(player, now) {
    this.reservations.set(player, now + reservationMs);
  }

  expire(now) {
    if (this.initialization) return;
    if (this.activated && !this.gameResult.over) {
      if (!this.sockets.size && now - this.lastActivity >= abandonedMatchMs) this.resetMatch();
      else return;
    }
    for (const [token, { player, lastUsed }] of this.sessions) {
      if (!this.eligible.has(player) && now - lastUsed >= cookieLifetimeMs) this.sessions.delete(token);
    }
    if (this.gameResult.over) return;
    const expired = this.releaseReservations(now);
    if (expired && this.state) this.retireUnstartedMatch();
  }

  releaseReservations(now) {
    let expired = false;
    for (const [player, until] of this.reservations) {
      if (until > now || this.sockets.has(player)) continue;
      this.reservations.delete(player);
      this.eligible.delete(player);
      this.admitted.delete(player);
      expired = true;
    }
    return expired;
  }

  retireUnstartedMatch() {
    const surviving = [...this.eligible];
    for (const socket of this.sockets.values()) socket.terminate();
    this.resetMatch();
    for (const player of surviving) {
      this.eligible.add(player);
      this.reserve(player, Date.now());
    }
  }

  resetMatch() {
    this.admitted.clear();
    this.eligible.clear();
    this.reservations.clear();
    this.sockets.clear();
    this.pending.clear();
    this.roomId = randomUUID();
    this.matchId = randomUUID();
    this.state = undefined;
    this.tick = 0;
    this.broadcasts = [];
    this.gameResult = { over: false };
    this.activated = false;
    this.lastActivity = Date.now();
  }

  createSession(response, player) {
    const now = Date.now();
    this.expire(now);
    if (this.gameResult.over) this.resetMatch();
    if (!this.eligible.has(player) && this.eligible.size >= this.capacity) {
      return send(response, 409, "The practice room is full.", "LOCAL_CAPACITY");
    }
    if (!player) {
      if (this.sessions.size >= maxLocalSessions) {
        return send(response, 429, "Too many local sessions. Try later.", "LOCAL_SESSION_LIMIT");
      }
      const cookie = randomUUID();
      player = `${this.playerPrefix}-${this.nextPlayer++}`;
      this.sessions.set(cookie, { player, lastUsed: now });
      response.setHeader("Set-Cookie", `${this.sessionName}=${cookie}; Path=${this.cookiePath}; HttpOnly; SameSite=Strict`);
    }
    this.eligible.add(player);
    this.reserve(player, now);
    return send(response, 200, { authenticated: true });
  }

  async handle(request, response) {
    const path = requestPath(request);
    if ((request.method === "POST" || request.headers.origin) && !this.allowed(request.headers.origin)) {
      return send(response, 403, "Use the local game page.", "FORBIDDEN");
    }
    if (this.failed) return send(response, 503, "Restart the local room host.", "ROOM_UNAVAILABLE");
    this.expire(Date.now());
    const player = this.identify(request);
    if (path === "/__local/session" && request.method === "POST") return this.createSession(response, player);
    if (!player || !this.eligible.has(player)) return send(response, 401, "Start a local room session first.", "UNAUTHORIZED");
    if (path === "/api/match" && request.method === "POST") return this.match(request, response, player);
    if (path === `/api/room/${this.roomId}/state` && request.method === "GET" && this.admitted.has(player)) {
      if (this.state) return send(response, 200, this.snapshot());
      return send(response, 404, `The room is waiting for ${this.capacity} players.`, "ROOM_NOT_STARTED");
    }
    return send(response, 404, "Room route unavailable.", "NOT_FOUND");
  }

  async match(request, response, player) {
    if (!await emptyMatchRequest(request)) {
      return send(response, 400, "The local room uses its fixed game configuration.", "INVALID_INPUT");
    }
    if (!this.eligible.has(player)) return send(response, 401, "Start a local room session first.", "UNAUTHORIZED");
    this.reserve(player, Date.now());
    this.admitted.add(player);
    if (this.admitted.size === this.capacity && !this.state) {
      this.initialization ??= this.initialize().finally(() => { this.initialization = undefined; });
      await this.initialization;
    }
    const ready = Boolean(this.state);
    return send(response, ready ? 200 : 202, {
      roomId: this.roomId, scope: this.scope, playerId: player, ready, status: ready ? "ready" : "waiting",
      serverEndpoint: `${this.cookiePath}ws/room/${this.roomId}`,
    });
  }

  async initialize() {
    const result = await this.invoke("/init", {
      gameId: this.scope.gameId, matchId: this.matchId, matchSeq: 1,
      players: [...this.admitted], options: { seed: 1 }, tickRateHz: this.tickRateHz,
    });
    this.state = result.state;
  }

  snapshot() {
    return {
      type: "snapshot", scope: this.scope, matchId: this.matchId, matchSeq: 1,
      tick: this.tick, state: this.state, broadcasts: this.broadcasts, gameResult: this.gameResult,
    };
  }

  upgrade(request, socket, head) {
    const player = this.identify(request);
    const path = requestPath(request);
    if (this.failed || !player || !this.state || !this.admitted.has(player)
      || path !== `/ws/room/${this.roomId}` || !this.allowed(request.headers.origin)) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    this.ws.handleUpgrade(request, socket, head, client => this.connectSocket(player, client));
  }

  connectSocket(player, socket) {
    const previous = this.sockets.get(player);
    this.sockets.set(player, socket);
    this.lastActivity = Date.now();
    this.pending.delete(player);
    if (previous?.readyState === 1) previous.close(1000, "Seat reconnected");
    if (this.sockets.size === this.capacity) this.activated = true;
    socket.on("message", (raw, binary) => this.receive(player, socket, raw, binary));
    socket.on("error", () => socket.terminate());
    socket.on("close", () => {
      if (this.sockets.get(player) === socket) {
        this.sockets.delete(player);
        this.pending.delete(player);
        this.lastActivity = Date.now();
        this.reserve(player, this.lastActivity);
      }
    });
    socket.send(JSON.stringify(this.snapshot()));
  }

  receive(player, socket, raw, binary) {
    if (this.sockets.get(player) !== socket) return;
    const frame = readInputFrame(socket, raw, binary);
    if (frame === ROOM_PING) return;
    if (frame?.type !== "input" || !this.validateInput(frame.data)) {
      socket.send(JSON.stringify({ type: "error", code: "INVALID_INPUT" }));
      return;
    }
    const { expectedTick, matchId, data } = frame;
    if (this.gameResult.over || matchId !== this.matchId || !validInputTick(expectedTick, this.tick)) {
      socket.send(JSON.stringify({ type: "error", code: "ROOM_CONFLICT" }));
      return;
    }
    const previous = this.pending.get(player);
    if (!previous || data.seq > previous.seq) this.pending.set(player, data);
    if (frame.ack !== false) socket.send(JSON.stringify({ type: "inputAccepted", applied: false }));
  }

  async advance() {
    this.expire(Date.now());
    if (this.failed || !this.activated || !this.sockets.size || this.gameResult.over) return;
    const tick = this.tick + 1;
    const inputs = [...this.pending].map(([playerId, data]) => ({ playerId, data }));
    this.pending.clear();
    const result = await this.invoke("/tick", {
      ctx: { tick, elapsedSeconds: tick / this.tickRateHz, inputs, commands: [] },
      state: this.state,
    });
    const gameResult = await this.invoke("/isGameOver", { state: result.state });
    Object.assign(this, { tick, state: result.state, broadcasts: result.broadcasts ?? [], gameResult });
    const frame = JSON.stringify(this.snapshot());
    for (const socket of this.sockets.values()) {
      if (socket.readyState === 1) socket.send(frame);
    }
  }

  fail() {
    this.failed = true;
    for (const socket of this.sockets.values()) socket.close(1011, "The local host failed");
  }

  disconnectPlayer(player) {
    this.sockets.get(player)?.terminate();
  }

  close() {
    return closeRoomTransport(this);
  }
}
