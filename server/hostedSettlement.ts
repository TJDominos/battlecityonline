import { PlatformClient, type GameServer, type TickResult } from "#server-sdk";
import { HZ } from "../src/model.js";
import { openGame } from "./openRoom.js";
import { completedSettlement, isSettlement } from "./settlement.js";
import type { Settlement } from "./settlementContract.js";
import { SettlementQueue } from "./settlementQueue.js";
import { SettlementStore } from "./settlementStore.js";
import type { OpenState } from "./tables.js";

const RECENT_LIMIT = 32;
const PLATFORM_REQUEST_TIMEOUT_MS = 6_000; // The Archive host allows five seconds for the call.

function hostedPlatform(): PlatformClient {
  const fetch = globalThis.fetch.bind(globalThis);
  return new PlatformClient({
    fetch: (input, init) => {
      const timeout = AbortSignal.timeout(PLATFORM_REQUEST_TIMEOUT_MS);
      const caller = init?.signal === undefined && input instanceof Request ? input.signal : init?.signal;
      const signal = caller ? AbortSignal.any([caller, timeout]) : timeout;
      return fetch(input, { ...init, signal });
    },
  });
}

function recentSettlements(state: OpenState): readonly Settlement[] {
  const tail = state.recentSettlements;
  if (!Array.isArray(tail)) return [];
  return tail.length <= RECENT_LIMIT ? tail : tail.slice(-RECENT_LIMIT);
}

function captureCompleted(prior: OpenState, result: TickResult<OpenState>): TickResult<OpenState> {
  // Open Room requests a checkpoint on result because participants' revisions change.
  if (!result.persist) return result;
  const playing = new Set(prior.tables.flatMap(table => table.status === "playing" ? [table.id] : []));
  if (playing.size === 0) return result;

  const { state } = result;
  const completed: Settlement[] = [];
  for (const table of state.tables) {
    if (table.status !== "result" || !playing.has(table.id)) continue;
    try {
      const item = completedSettlement(state, table);
      if (item) {
        Object.freeze(item.value);
        completed.push(Object.freeze(item));
      }
    } catch {
      console.warn("settlement_invalid_completion");
    }
  }
  if (completed.length === 0) return result;
  const tail = Object.freeze([...recentSettlements(prior), ...completed].slice(-RECENT_LIMIT));
  return { ...result, state: { ...state, recentSettlements: tail } };
}

function observeCheckpoints(queue: SettlementQueue) {
  let lastOfferedId: string | undefined;
  let lastOfferTick = Number.NEGATIVE_INFINITY;

  return (state: OpenState, finalLeave = false): void => {
    const tail = recentSettlements(state);
    const latestId = tail.at(-1)?.id;
    // Reoffer periodically so a full in-memory staging queue can recover the checkpoint tail.
    if (latestId !== lastOfferedId || state.tick >= lastOfferTick + HZ || finalLeave) {
      queue.offer(tail);
      lastOfferedId = latestId;
      lastOfferTick = state.tick;
      return;
    }
    queue.offer([]);
  };
}

export function createHostedOpenGame(platform = hostedPlatform()): {
  game: GameServer<OpenState>;
  idle: () => Promise<void>;
} {
  const open = openGame();
  const store = new SettlementStore(platform.data, isSettlement);
  const queue = new SettlementQueue(platform, store, isSettlement);
  const observe = observeCheckpoints(queue);

  const game: GameServer<OpenState> = {
    ...open,
    async tick(ctx, state, players) {
      const result = captureCompleted(state, await open.tick(ctx, state, players));
      observe(state);
      return result;
    },
    async onPlayerJoin(id, state, players) {
      const result = await open.onPlayerJoin(id, state, players);
      observe(state);
      return result;
    },
    async onPlayerLeave(id, state, players) {
      const result = await open.onPlayerLeave(id, state, players);
      observe(state, players?.length === 0);
      return result;
    },
  };
  return { game, idle: () => queue.idle() };
}
