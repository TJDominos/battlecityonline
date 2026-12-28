import type { GameResult, GameServer, MatchConfig, TickContext } from "#server-sdk";
import { HZ } from "../src/model.js";
import type { Input, State } from "../src/model.js";
import { createState, step } from "../src/simulation.js";

type Seat = "p1" | "p2";

interface RoomState {
  battlefield: State;
  seats: Record<Seat, string>;
}

const directions = ["up", "down", "left", "right"];
const checkpointInterval = HZ;

export function isBattleInput(data: unknown): data is Input {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  const { dir, fire, seq, fireSeq } = data as Record<string, unknown>;
  return Object.keys(data).length === 4
    && (dir === null || (typeof dir === "string" && directions.includes(dir)))
    && typeof fire === "boolean"
    && typeof seq === "number" && Number.isSafeInteger(seq) && seq >= 0
    && typeof fireSeq === "number" && Number.isSafeInteger(fireSeq) && fireSeq >= -1;
}

function initialize(config: MatchConfig): { state: RoomState; joinable: false } {
  const [first, second] = config.players;
  if (config.players.length !== 2 || !first || !second || first === second) {
    throw new Error("A co-op match needs two distinct admitted players.");
  }
  return { state: { battlefield: createState("coop"), seats: { p1: first, p2: second } }, joinable: false };
}

function currentInputs(ctx: TickContext, state: RoomState): Record<string, Input> {
  const current: Record<string, Input> = {};
  for (const input of ctx.inputs) {
    const seat = input.playerId === state.seats.p1 ? "p1" : input.playerId === state.seats.p2 ? "p2" : undefined;
    if (!seat || input.actionId || !isBattleInput(input.data)) continue;
    const tank = state.battlefield.players.find(player => player.id === seat);
    const data = input.data;
    if (!tank || data.seq <= Math.max(tank.lastSeq, current[seat]?.seq ?? -1)) continue;
    current[seat] = { ...data, fireSeq: Math.max(data.fireSeq, current[seat]?.fireSeq ?? -1) };
  }
  return current;
}

function gameOver({ battlefield, seats }: RoomState): GameResult {
  if (battlefield.phase === "playing") return { over: false };
  return {
    over: true,
    nextMatchPolicy: { mode: "close_room", timeoutMs: 0 },
    summary: {
      durationSeconds: battlefield.tick / HZ,
      scores: { [seats.p1]: battlefield.score, [seats.p2]: battlefield.score },
      extra: { outcome: battlefield.phase, baseAlive: battlefield.baseAlive },
    },
  };
}

export const game: GameServer<RoomState> = {
  manifest: () => ({
    title: "Ironwood",
    version: "0.1.0",
    minPlayers: 2,
    maxPlayers: 2,
    tickRateHz: HZ,
    persistentTable: false,
  }),
  init: initialize,
  tick(ctx, state) {
    if (state.battlefield.phase === "playing" && ctx.tick !== state.battlefield.tick + 1) {
      throw new Error("The host supplied a non-contiguous simulation tick.");
    }
    const battlefield = step(state.battlefield, currentInputs(ctx, state));
    return {
      state: { ...state, battlefield },
      persist: battlefield.phase !== "playing" || ctx.tick % checkpointInterval === 0,
      joinable: false,
    };
  },
  onPlayerJoin: (_player, state) => ({ state, joinable: false }),
  onPlayerLeave: (_player, state) => ({ state, joinable: false }),
  isGameOver: gameOver,
};
