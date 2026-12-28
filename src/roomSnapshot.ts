import type { RoomSnapshot } from "#browser-sdk";
import type { RoomMode } from "./model.js";
import { seatsFor } from "./modes.js";
import { isBattlefield, isRecord } from "./stateValidation.js";

export function ownBattlefield(snapshot: RoomSnapshot, player: string | undefined, mode: RoomMode) {
  const payload = snapshot.state;
  if (!player || !isRecord(payload) || !isRecord(payload.seats) || !isBattlefield(payload.battlefield, mode)) return;
  const { battlefield: state, seats } = payload;
  const roster = seatsFor(mode);
  const ids = roster.map(seat => seats[seat]);
  if (Object.keys(seats).length !== roster.length || new Set(ids).size !== roster.length
    || ids.some(id => typeof id !== "string" || !id)) return;
  const seat = roster[ids.indexOf(player)];
  if (!seat || state.tick !== snapshot.tick || !isRecord(snapshot.gameResult)
    || snapshot.gameResult.over !== (state.phase !== "playing")) return;
  return { state, seat };
}
