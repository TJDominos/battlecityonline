import assert from "node:assert/strict";
import test from "node:test";
import { isRoomMode, isVersus, ROOM_MODES, seatsFor, teamFor } from "../.local/tests/modes.js";

test("the room mode check accepts only supported room modes", () => {
  assert.deepEqual(ROOM_MODES, ["coop", "coop4", "duel", "teams"]);
  for (const mode of ROOM_MODES) assert.equal(isRoomMode(mode), true, mode);
  for (const value of ["solo", "1v1", "unknown", "__proto__", null, undefined, 4, ["coop"]]) {
    assert.equal(isRoomMode(value), false);
  }
});

test("each mode exposes its ordered roster", () => {
  assert.deepEqual(seatsFor("solo"), ["p1"]);
  assert.deepEqual(seatsFor("coop"), ["p1", "p2"]);
  assert.deepEqual(seatsFor("coop4"), ["p1", "p2", "p3", "p4"]);
  assert.deepEqual(seatsFor("duel"), ["p1", "p2"]);
  assert.deepEqual(seatsFor("teams"), ["p1", "p2", "p3", "p4"]);
});

test("only eligible competitive seats have teams", () => {
  for (const mode of ["solo", "coop", "coop4"]) {
    assert.equal(isVersus(mode), false, mode);
    assert.deepEqual(seatsFor(mode).map(seat => teamFor(mode, seat)), seatsFor(mode).map(() => null));
  }
  for (const mode of ["duel", "teams"]) assert.equal(isVersus(mode), true, mode);
  assert.deepEqual(seatsFor("duel").map(seat => teamFor("duel", seat)), ["amber", "cyan"]);
  assert.deepEqual(seatsFor("teams").map(seat => teamFor("teams", seat)), ["amber", "cyan", "amber", "cyan"]);
  assert.equal(teamFor("duel", "p3"), null);
  assert.equal(teamFor("teams", "p5"), null);
});
