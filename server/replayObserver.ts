import { createHash } from "node:crypto";
import type { TickInput } from "#server-sdk";
import type { ReplayChunk, ReplaySummary } from "../src/replayTypes.js";
import { currentInputs } from "./game.js";
import { isLobbyInput } from "./openRoom.js";
import { ReplayEncoder } from "./replayEncoder.js";
import { battleInputs } from "./tables.js";
import type { BattleFrame, MatchTable, OpenState } from "./tables.js";

interface ReplaySpool {
  readonly failed: boolean;
  append(chunk: ReplayChunk): void;
  complete(summary: ReplaySummary): void;
  discard(): void;
}

interface Capture {
  id: string;
  encoder: ReplayEncoder;
  spool: ReplaySpool;
}

function receivedFrames(state: OpenState, inputs: readonly TickInput[]): BattleFrame[] {
  const frames: BattleFrame[] = [];
  for (const { playerId, actionId, data } of inputs) {
    if (actionId !== undefined || !isLobbyInput(data) || data.type !== "battle") continue;
    const member = state.members.find(candidate => candidate.id === playerId);
    if (member?.online) frames.push({ member, data });
  }
  return frames;
}

/** Observes the authoritative SDK transition after each successful local Open Room tick. */
export class ReplayObserver {
  #captures = new Map<string, Capture>();
  #lastTick = 0;

  constructor(private readonly store: { begin(id: string): ReplaySpool }) {}

  observe(previous: OpenState, next: OpenState, inputs: readonly TickInput[], now: number): void {
    if (previous.room.matchId !== next.room.matchId || next.tick !== previous.tick + 1 || next.tick <= this.#lastTick) return;
    this.#lastTick = next.tick;
    const before = new Map(previous.tables.map(table => [table.id, table]));
    const after = new Map(next.tables.map(table => [table.id, table]));
    const frames = receivedFrames(previous, inputs);
    for (const [id, capture] of this.#captures) {
      const source = before.get(id);
      const target = after.get(id);
      try {
        if (capture.spool.failed || source?.status !== "playing" || !target || target.status === "waiting"
          || (target.status === "result" && target.result.reason !== "completed")) this.#discard(id, capture);
        else this.#record(capture, source, target, frames, now);
      } catch {
        this.#discard(id, capture);
        console.warn("Could not record the authoritative battle transition.");
      }
    }
    for (const table of next.tables) {
      const prior = before.get(table.id);
      if (table.status === "playing" && table.round.battlefield.tick === 0
        && (!prior || prior.status === "waiting")) this.#start(next.room.matchId, table);
    }
  }

  reset(): void {
    for (const [id, capture] of this.#captures) this.#discard(id, capture);
    this.#lastTick = 0;
  }

  #start(matchId: string, table: MatchTable): void {
    try {
      const id = createHash("sha256").update(JSON.stringify([matchId, table.id])).digest("hex");
      const encoder = new ReplayEncoder(table.round.battlefield);
      this.#captures.set(table.id, { id, encoder, spool: this.store.begin(id) });
    } catch {
      console.warn("Could not start recording the authoritative battle.");
    }
  }

  #discard(tableId: string, capture: Capture): void {
    this.#captures.delete(tableId);
    capture.spool.discard();
  }

  #record(capture: Capture, previous: MatchTable, next: MatchTable, frames: readonly BattleFrame[], endedAt: number): void {
    const state = next.round.battlefield;
    const { encoder, id, spool } = capture;
    if (state.tick === previous.round.battlefield.tick && next.status === "playing") {
      encoder.recordPause();
    } else {
      // An advancing table retains its line-up and input revisions until a possible terminal transition.
      const inputs = currentInputs(battleInputs(previous, frames), previous.round);
      encoder.recordTick(inputs, state);
    }
    for (const chunk of encoder.drainChunks()) spool.append(chunk);
    if (next.status === "result") {
      const { chunks, summary } = encoder.finish(id, endedAt);
      for (const chunk of chunks) spool.append(chunk);
      spool.complete(summary);
      this.#captures.delete(next.id);
    }
  }
}
