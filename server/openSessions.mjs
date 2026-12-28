import { randomUUID } from "node:crypto";
import { cookieValue } from "./gateway.mjs";

const cookieName = "ironwood-open-session";
const cookieLifetimeMs = 600_000;
const reservationMs = 15_000;
const maxSessions = 128;
const maxWindows = 4;

export class OpenSessions {
  #tokens = new Map();
  #assignments = new Map();

  constructor(capacity) {
    this.capacity = capacity;
  }

  identify(request) {
    const session = this.#tokens.get(cookieValue(request, cookieName));
    if (session) session.lastUsed = Date.now();
    return session;
  }

  create(response) {
    if (this.#tokens.size >= maxSessions) return false;
    const token = randomUUID();
    this.#tokens.set(token, { playerId: randomUUID(), lastUsed: Date.now() });
    response.setHeader("Set-Cookie", `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict`);
    return true;
  }

  reserve(session, now) {
    if (!this.#assignments.has(session.playerId)) {
      if (this.#assignments.size >= this.capacity) return false;
      this.#assignments.set(session.playerId, { session, sockets: new Set() });
    }
    this.#assignments.get(session.playerId).reservedUntil = now + reservationMs;
    return true;
  }

  canConnect(playerId, now) {
    const assignment = this.#assignments.get(playerId);
    return Boolean(assignment && (assignment.joinedAt !== undefined || now < assignment.reservedUntil));
  }

  attach(playerId, socket, now) {
    const assignment = this.#assignments.get(playerId);
    const { sockets } = assignment;
    const first = sockets.size === 0;
    if (sockets.size === maxWindows) {
      const oldest = sockets.values().next().value;
      sockets.delete(oldest);
      oldest.terminate();
    }
    sockets.add(socket);
    assignment.joinedAt ??= now;
    return first;
  }

  detach(playerId, socket, now) {
    const assignment = this.#assignments.get(playerId);
    if (!assignment?.sockets.delete(socket) || assignment.sockets.size) return false;
    assignment.session.lastUsed = now;
    return true;
  }

  isConnected(playerId, socket) {
    const sockets = this.#assignments.get(playerId)?.sockets;
    return socket ? Boolean(sockets?.has(socket)) : Boolean(sockets?.size);
  }

  players() {
    return [...this.#assignments].flatMap(([playerId, { joinedAt, sockets }]) =>
      sockets.size ? [{ playerId, joinedAt }] : []);
  }

  sockets(playerId) {
    return this.#assignments.get(playerId)?.sockets ?? [];
  }

  sweep(now) {
    for (const [id, { joinedAt, reservedUntil }] of this.#assignments) {
      if (joinedAt === undefined && reservedUntil <= now) this.#assignments.delete(id);
    }
    for (const [token, { playerId, lastUsed }] of this.#tokens) {
      if (!this.#assignments.has(playerId) && now - lastUsed >= cookieLifetimeMs) this.#tokens.delete(token);
    }
  }

  reset() {
    this.#assignments.clear();
  }
}
