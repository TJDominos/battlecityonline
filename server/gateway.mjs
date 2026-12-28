import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { WebSocketServer } from "ws";

const sessionName = "ironwood-session";
const wireLimit = 64 * 1024;
const socketTickWindow = 120;

function send(response, status, data, code) {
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

export class LocalRoomGateway {
  sessions = new Map();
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
  ws = new WebSocketServer({ noServer: true, maxPayload: wireLimit });

  constructor({ gameId, capacity, tickRateHz, invoke, validateInput }) {
    this.scope = { gameId, environment: "local.public", versionId: "local-v1" };
    Object.assign(this, { capacity, tickRateHz, invoke, validateInput });
    this.server = createServer((request, response) => {
      void this.handle(request, response).catch(error => {
        if (error instanceof SyntaxError || error instanceof RangeError) {
          send(response, 400, "Send bounded JSON.", "INVALID_INPUT");
        } else if (!response.headersSent) {
          send(response, 503, "The local room host could not process the request.", "ROOM_UNAVAILABLE");
        } else {
          response.destroy();
        }
      });
    });
    this.server.on("upgrade", (request, socket, head) => this.upgrade(request, socket, head));
  }

  allowed(origin) {
    return Boolean(this.origin) && (origin === this.origin || origin === this.origin.replace("127.0.0.1", "localhost"));
  }

  identify(request) {
    const value = request.headers.cookie?.split(";").map(cookie => cookie.trim())
      .find(cookie => cookie.startsWith(`${sessionName}=`))?.slice(sessionName.length + 1);
    return this.sessions.get(value);
  }

  resetMatch() {
    this.admitted.clear();
    this.eligible.clear();
    this.sockets.clear();
    this.pending.clear();
    this.roomId = randomUUID();
    this.matchId = randomUUID();
    this.state = undefined;
    this.tick = 0;
    this.broadcasts = [];
    this.gameResult = { over: false };
    this.activated = false;
  }

  createSession(response, player) {
    if (!player) {
      if (this.sessions.size >= this.capacity) return send(response, 409, "The practice room is full.", "LOCAL_CAPACITY");
      const cookie = randomUUID();
      player = `local-player-${this.sessions.size + 1}`;
      this.sessions.set(cookie, player);
      response.setHeader("Set-Cookie", `${sessionName}=${cookie}; Path=/; HttpOnly; SameSite=Strict`);
    }
    if (this.gameResult.over) this.resetMatch();
    this.eligible.add(player);
    return send(response, 200, { authenticated: true });
  }

  async handle(request, response) {
    const path = new URL(request.url, "http://127.0.0.1").pathname;
    if ((request.method === "POST" || request.headers.origin) && !this.allowed(request.headers.origin)) {
      return send(response, 403, "Use the local game page.", "FORBIDDEN");
    }
    if (this.failed) return send(response, 503, "Restart the local room host.", "ROOM_UNAVAILABLE");
    const player = this.identify(request);
    if (path === "/__local/session" && request.method === "POST") return this.createSession(response, player);
    if (!player || !this.eligible.has(player)) return send(response, 401, "Start a local room session first.", "UNAUTHORIZED");
    if (path === "/api/match" && request.method === "POST") return this.match(request, response, player);
    if (path === `/api/room/${this.roomId}/state` && request.method === "GET" && this.admitted.has(player)) {
      if (this.state) return send(response, 200, this.snapshot());
      return send(response, 404, "The room is waiting for two players.", "ROOM_NOT_STARTED");
    }
    return send(response, 404, "Room route unavailable.", "NOT_FOUND");
  }

  async match(request, response, player) {
    const body = await read(request);
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length) {
      return send(response, 400, "The local room uses its fixed game configuration.", "INVALID_INPUT");
    }
    if (!this.eligible.has(player)) return send(response, 401, "Start a local room session first.", "UNAUTHORIZED");
    this.admitted.add(player);
    if (this.admitted.size === this.capacity && !this.state) {
      this.initialization ??= this.initialize().finally(() => { this.initialization = undefined; });
      await this.initialization;
    }
    const ready = Boolean(this.state);
    return send(response, ready ? 200 : 202, {
      roomId: this.roomId, scope: this.scope, playerId: player, ready, status: ready ? "ready" : "waiting",
      serverEndpoint: `/ws/room/${this.roomId}`,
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
    const path = new URL(request.url, "http://127.0.0.1").pathname;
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
    this.pending.delete(player);
    if (previous?.readyState === 1) previous.close(1000, "Seat reconnected");
    if (this.sockets.size === this.capacity) this.activated = true;
    socket.on("message", (raw, binary) => this.receive(player, socket, raw, binary));
    socket.on("error", () => socket.terminate());
    socket.on("close", () => {
      if (this.sockets.get(player) === socket) {
        this.sockets.delete(player);
        this.pending.delete(player);
      }
    });
    socket.send(JSON.stringify(this.snapshot()));
  }

  receive(player, socket, raw, binary) {
    if (this.sockets.get(player) !== socket) return;
    let frame;
    try {
      if (!binary) frame = JSON.parse(raw.toString());
    } catch {
      // Invalid input is reported below without changing simulation state.
    }
    if (frame?.type === "ping") {
      socket.send(JSON.stringify({ type: "pong" }));
      return;
    }
    if (frame?.type !== "input" || !this.validateInput(frame.data)) {
      socket.send(JSON.stringify({ type: "error", code: "INVALID_INPUT" }));
      return;
    }
    const { expectedTick, matchId, data } = frame;
    if (this.gameResult.over || matchId !== this.matchId || !Number.isSafeInteger(expectedTick)
      || expectedTick < Math.max(0, this.tick - socketTickWindow) || expectedTick > this.tick) {
      socket.send(JSON.stringify({ type: "error", code: "ROOM_CONFLICT" }));
      return;
    }
    const previous = this.pending.get(player);
    if (!previous || data.seq > previous.seq) this.pending.set(player, data);
    if (frame.ack !== false) socket.send(JSON.stringify({ type: "inputAccepted", applied: false }));
  }

  async advance() {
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

  async close() {
    for (const socket of this.ws.clients) socket.terminate();
    await Promise.all([
      new Promise(resolve => this.ws.close(resolve)),
      new Promise(resolve => this.server.close(resolve)),
    ]);
  }
}
