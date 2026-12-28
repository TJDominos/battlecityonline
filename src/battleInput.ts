import { DIRECTIONS } from "./arena.js";
import type { Input } from "./model.js";
import { isInteger, isRecord } from "./stateValidation.js";

const fields = ["dir", "fire", "seq", "fireSeq"];

export function isBattleInput(value: unknown): value is Input {
  return isRecord(value) && Object.keys(value).length === fields.length
    && fields.every(field => Object.hasOwn(value, field))
    && (value.dir === null || DIRECTIONS.some(direction => direction === value.dir))
    && typeof value.fire === "boolean" && isInteger(value.seq) && isInteger(value.fireSeq, -1);
}
