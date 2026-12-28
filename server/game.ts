import type { GameResult, GameServer, MatchConfig, TickContext } from "#server-sdk";
import { HZ } from "../src/model.js";
import type { Input, RoomMode, Seat, State } from "../src/model.js";
import { ROOM_MODES, seatsFor, teamFor } from "../src/modes.js";
import { createCampaign, step } from "../src/simulation.js";
import { DEFAULT_PACK } from "../src/stages.js";

export { ROOM_MODES };
export const GAME_TITLE = "Battle City Online";

interface RoomState {
  battlefield: State;
  seats: Partial<Record<Seat, string>>;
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

function matchSeed({ matchId, options }: MatchConfig): number {
  const root = options?.randomSeed;
  const source = typeof root === "string" && /^[0-9a-f]{64}$/.test(root) ? `${matchId}:${root}` : matchId;
  // FNV-1a folds the server-provided match identity into the replay seed.
  let seed = 2166136261;
  for (const byte of new TextEncoder().encode(source)) seed = Math.imul(seed ^ byte, 16777619);
  return seed >>> 0;
}

function initialize(mode: RoomMode, config: MatchConfig, firstStage: number): { state: RoomState; joinable: false } {
  const roster = seatsFor(mode);
  if (config.players.length !== roster.length || new Set(config.players).size !== roster.length
    || config.players.some(player => !player)) {
    throw new Error("The match needs the configured number of distinct admitted players.");
  }
  const seats = Object.fromEntries(roster.map((seat, index) => [seat, config.players[index]]));
  const battlefield = createCampaign(mode, matchSeed(config), DEFAULT_PACK, firstStage);
  return { state: { battlefield, seats }, joinable: false };
}

function currentInputs(ctx: TickContext, state: RoomState): Record<string, Input> {
  const roster = seatsFor(state.battlefield.mode);
  const current: Record<string, Input> = {};
  for (const input of ctx.inputs) {
    const seat = roster.find(id => state.seats[id] === input.playerId);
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
  const { mode, winner, score, tick, phase, baseAlive, enemyBaseAlive } = battlefield;
  const roster = Object.entries(seats);
  const winners = roster.filter(([seat]) => winner && teamFor(mode, seat) === winner);
  return {
    over: true,
    nextMatchPolicy: { mode: "close_room", timeoutMs: 0 },
    summary: {
      durationSeconds: tick / HZ,
      scores: Object.fromEntries(roster.map(([, playerId]) => [playerId, score])),
      ...(winners.length === 1 ? { winnerPlayerId: winners[0][1] } : {}),
      extra: {
        outcome: phase,
        baseAlive,
        ...(enemyBaseAlive !== undefined ? { enemyBaseAlive, winnerTeam: winner ?? null } : {}),
      },
    },
  };
}

export function roomGame(mode: RoomMode, firstStage = 1): GameServer<RoomState> {
  const capacity = seatsFor(mode).length;
  return {
    manifest: () => ({
      title: GAME_TITLE,
      version: "0.1.0",
      minPlayers: capacity,
      maxPlayers: capacity,
      tickRateHz: HZ,
      persistentTable: false,
    }),
    init: config => initialize(mode, config, firstStage),
    tick(ctx, state) {
      if (state.battlefield.campaign && state.battlefield.campaign.pack !== DEFAULT_PACK) {
        throw new Error("The host supplied a stage pack that is unavailable in rooms.");
      }
      if (state.battlefield.mode !== mode || (state.battlefield.phase === "playing"
        && ctx.tick !== state.battlefield.tick + 1)) {
        throw new Error("The host supplied state for a different mode or a non-contiguous simulation tick.");
      }
      const battlefield = step(state.battlefield, currentInputs(ctx, state));
      return {
        state: { ...state, battlefield },
        persist: battlefield.phase !== "playing" || ctx.tick % checkpointInterval === 0
          || battlefield.campaign?.startTick === battlefield.tick,
        joinable: false,
      };
    },
    onPlayerJoin: (_player, state) => ({ state, joinable: false }),
    onPlayerLeave: (_player, state) => ({ state, joinable: false }),
    isGameOver: gameOver,
  };
}
