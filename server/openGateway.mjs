import { randomUUID } from "node:crypto";
import {
  allowedOrigin, closeRoomTransport, createRoomTransport, emptyMatchRequest,
  readInputFrame, requestPath, ROOM_PING, send, validInputTick,
} from "./gateway.mjs";
import { OpenSessions } from "./openSessions.mjs";
import { isRecordsPath, serveRecords } from "./replayHttp.mjs";

const heartbeatMs = 5_000;
const maxSnapshotBacklog = 256 * 1024;
const matchSeq = 1;

function sendFrame(socket, frame) {
  if (socket.readyState !== 1) return;
  if (socket.bufferedAmount >= maxSnapshotBacklog) socket.terminate();
  else socket.send(JSON.stringify(frame));
}

export class OpenRoomGateway {
  #work = Promise.resolve();
  #current;
  #pending = new Map();
  #idleSince;
  #tick = 0;
  #heartbeatAt = 0;
  #awaitingPong = new WeakSet();
  #closed = false;
  failed = false;
  origin = "";
  roomId = randomUUID();
  matchId = randomUUID();

  constructor({ gameId, capacity, tickRateHz, idleGraceMs, invoke, validateInput, replayStore, replayObserver }) {
    this.scope = { gameId, environment: "local.public", versionId: "local-open-v1" };
    Object.assign(this, { invoke, tickRateHz, idleGraceMs, validateInput, replayStore, replayObserver });
    this.sessions = new OpenSessions(capacity);
    Object.assign(this, createRoomTransport(this));
  }

  serialize(operation) {
    const next = this.#work.then(operation);
    this.#work = next.catch(() => {});
    return next;
  }

  expire(now) {
    this.sessions.sweep(now);
    if (this.#idleSince === undefined || now - this.#idleSince < this.idleGraceMs) return;
    this.sessions.reset();
    this.replayObserver.reset();
    this.#current = undefined;
    this.#idleSince = undefined;
    this.#tick = 0;
    this.roomId = randomUUID();
    this.matchId = randomUUID();
  }

  async handle(request, response) {
    const path = requestPath(request);
    if (isRecordsPath(path)) {
      return serveRecords(request, response, this.replayStore);
    }
    const { method, headers } = request;
    if ((method === "POST" || headers.origin) && !allowedOrigin(this.origin, headers.origin)) {
      return send(response, 403, "Use the local game page.", "FORBIDDEN");
    }
    const match = path === "/api/match" && method === "POST";
    if (match && !await emptyMatchRequest(request)) {
      return send(response, 400, "Open Room uses its fixed game configuration.", "INVALID_INPUT");
    }
    return this.serialize(() => this.respond(request, response, path, match));
  }

  respond(request, response, path, match) {
    if (this.failed || this.#closed) return send(response, 503, "Restart the local room host.", "ROOM_UNAVAILABLE");
    const now = Date.now();
    this.expire(now);
    const session = this.sessions.identify(request);
    if (request.method === "POST" && path === "/__local/session") {
      return session || this.sessions.create(response)
        ? send(response, 200, { authenticated: true })
        : send(response, 429, "Too many local sessions. Try later.", "LOCAL_SESSION_LIMIT");
    }
    if (!session) return send(response, 401, "Start a local room session first.", "UNAUTHORIZED");
    const { playerId } = session;
    if (match) return this.allocate(response, session, now);
    if (request.method === "GET" && path === `/api/room/${this.roomId}/state`
      && this.sessions.isConnected(playerId)) {
      return send(response, 200, this.snapshot(playerId));
    }
    return send(response, 404, "Room route unavailable.", "NOT_FOUND");
  }

  allocate(response, session, now) {
    if (!this.sessions.reserve(session, now)) {
      return send(response, 409,
        `All ${this.sessions.capacity} seats are reserved. Rejoin with a previous profile or wait ${this.idleGraceMs / 1000} seconds after everyone leaves.`,
        "LOCAL_CAPACITY");
    }
    return send(response, 200, {
      roomId: this.roomId, scope: this.scope, playerId: session.playerId,
      ready: true, status: "ready", serverEndpoint: `/ws/room/${this.roomId}`,
    });
  }

  upgrade(request, socket, head) {
    const roomId = this.roomId;
    const originAllowed = allowedOrigin(this.origin, request.headers.origin);
    const playerId = originAllowed ? this.sessions.identify(request)?.playerId : undefined;
    if (this.failed || this.#closed || !this.sessions.canConnect(playerId, Date.now())
      || requestPath(request) !== `/ws/room/${roomId}`) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    this.ws.handleUpgrade(request, socket, head, client => this.connect(playerId, roomId, client));
  }

  connect(playerId, roomId, socket) {
    socket.on("message", (raw, binary) => this.receive(playerId, socket, raw, binary));
    socket.on("error", () => socket.terminate());
    socket.on("pong", () => this.#awaitingPong.delete(socket));
    socket.on("close", () => {
      void this.serialize(() => this.leave(playerId, roomId, socket)).catch(() => this.fail());
    });
    void this.serialize(() => this.join(playerId, roomId, socket)).catch(() => this.fail());
  }

  async join(playerId, roomId, socket) {
    const now = Date.now();
    this.expire(now);
    if (this.#closed || this.failed || roomId !== this.roomId || socket.readyState !== 1
      || !this.sessions.canConnect(playerId, now)) {
      socket.terminate();
      return;
    }
    this.#idleSince = undefined;
    const firstWindow = this.sessions.attach(playerId, socket, now);
    if (!firstWindow) return sendFrame(socket, this.snapshot(playerId));
    const players = this.sessions.players().map(player => player.playerId);
    if (!this.#current) {
      this.#current = await this.invoke("/init", {
        gameId: this.scope.gameId, matchId: this.matchId, matchSeq, players, tickRateHz: this.tickRateHz,
      });
    } else {
      await this.presence("/onPlayerJoin", playerId, players);
    }
    this.publish();
  }

  async leave(playerId, roomId, socket) {
    if (this.#closed || this.failed || roomId !== this.roomId) return;
    const now = Date.now();
    if (!this.sessions.detach(playerId, socket, now)) return;
    this.#pending.delete(playerId);
    const players = this.sessions.players().map(player => player.playerId);
    if (!players.length) this.#idleSince = now;
    await this.presence("/onPlayerLeave", playerId, players);
    this.publish();
  }

  async presence(path, playerId, players) {
    this.#current = await this.invoke(path, { playerId, players, state: this.#current.state });
  }

  snapshot(playerId, players = this.snapshotPlayers()) {
    const state = this.#current.playerViews[playerId];
    if (!state) throw new Error("The SDK did not return a private view for the connected player.");
    return {
      type: "snapshot", scope: this.scope, matchId: this.matchId, matchSeq,
      tick: this.#tick, state, players, broadcasts: [], gameResult: { over: false },
    };
  }

  snapshotPlayers() {
    return this.sessions.players().map(player => ({
      ...player, displayName: this.#current.playerViews[player.playerId].self.alias,
    }));
  }

  publish() {
    const players = this.snapshotPlayers();
    for (const { playerId } of players) {
      const frame = this.snapshot(playerId, players);
      for (const socket of this.sessions.sockets(playerId)) sendFrame(socket, frame);
    }
  }

  receive(playerId, socket, raw, binary) {
    if (this.#closed || this.failed || !this.sessions.isConnected(playerId, socket)) return;
    const frame = readInputFrame(socket, raw, binary);
    if (frame === ROOM_PING) return;
    if (frame?.type !== "input" || !this.validateInput(frame.data)) {
      return sendFrame(socket, { type: "error", code: "INVALID_INPUT" });
    }
    const { expectedTick, matchId, data } = frame;
    if (matchId !== this.matchId || !validInputTick(expectedTick, this.#tick)) {
      return sendFrame(socket, { type: "error", code: "ROOM_CONFLICT" });
    }
    const view = this.#current?.playerViews[playerId];
    if (view?.self.revision === data.revision) this.queueInput(playerId, view, data);
    if (frame.ack !== false) sendFrame(socket, { type: "inputAccepted", applied: false });
  }

  queueInput(playerId, view, data) {
    const previous = this.#pending.get(playerId);
    const pending = previous?.revision === data.revision ? previous : { revision: data.revision };
    if (data.type === "battle") {
      if (data.tableId !== view.table?.id || data.mode !== view.table.mode || view.table.paused) return;
      if (!pending.battle || pending.battle.input.seq < data.input.seq) pending.battle = data;
    } else {
      pending.command ??= data;
    }
    this.#pending.set(playerId, pending);
  }

  heartbeat(now) {
    if (now < this.#heartbeatAt) return;
    this.#heartbeatAt = now + heartbeatMs;
    for (const socket of this.ws.clients) {
      if (socket.readyState !== 1) continue;
      if (this.#awaitingPong.has(socket)) socket.terminate();
      else {
        this.#awaitingPong.add(socket);
        socket.ping();
      }
    }
  }

  advance() {
    return this.serialize(async () => {
      if (this.#closed || this.failed) return;
      const now = Date.now();
      this.expire(now);
      this.heartbeat(now);
      if (!this.#current) return;
      const players = this.sessions.players().map(player => player.playerId);
      const tick = this.#tick + 1;
      const inputs = [...this.#pending].flatMap(([playerId, { command, battle }]) =>
        [command, battle].filter(Boolean).map(data => ({ playerId, data })));
      this.#pending.clear();
      const previous = this.#current.state;
      this.#current = await this.invoke("/tick", {
        players, state: previous,
        ctx: { tick, inputs, elapsedSeconds: tick / this.tickRateHz, commands: [] },
      });
      this.#tick = tick;
      this.publish();
      try {
        this.replayObserver.observe(previous, this.#current.state, inputs, Date.now());
      } catch {
        this.replayObserver.reset();
        console.warn("Could not observe the local Open Room replay tick.");
      }
    });
  }

  disconnectPlayer(playerId) {
    for (const socket of this.sessions.sockets(playerId)) socket.terminate();
  }

  fail() {
    this.failed = true;
    this.replayObserver.reset();
    for (const socket of this.ws.clients) socket.terminate();
  }

  async close() {
    this.#closed = true;
    await Promise.all([this.#work, closeRoomTransport(this)]);
    this.replayObserver.reset();
    await this.replayStore.close();
  }
}
