import { openReplayChunk, readReplaySummary } from "./replay.js";
import type { ReplayPlaybackChunk, ReplaySummary } from "./replayTypes.js";
import { isRecord } from "./stateValidation.js";

const RECORDS_PATH = "/__local/records";
const PAGE_SIZE = 10;
type Failure = "unavailable" | "missing" | "version" | "invalid";

export interface ReplayPage {
  records: readonly ReplaySummary[];
  nextCursor: string | null;
}

class ReplayRequestError extends Error {
  constructor(kind: Failure) {
    super({
      unavailable: "Records are temporarily unavailable.",
      missing: "This replay is no longer available.",
      version: "This replay uses a different version of the game. Update the game to watch it.",
      invalid: "The record could not be verified.",
    }[kind]);
  }
}

export function replayMessage(error: unknown): string {
  return error instanceof ReplayRequestError ? error.message : "Records are temporarily unavailable.";
}

async function readJson(path: string, signal: AbortSignal, chunk = false): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(path, { method: "GET", credentials: "omit", redirect: "error", signal });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new ReplayRequestError("unavailable");
  }
  if (!response.ok) throw new ReplayRequestError(chunk && response.status === 404 ? "missing" : "unavailable");
  try {
    return await response.json() as unknown;
  } catch (error) {
    if (signal.aborted) throw error;
    throw new ReplayRequestError("invalid");
  }
}

function checked<T>(read: () => T): T {
  try {
    return read();
  } catch (error) {
    const versionMismatch = error instanceof Error && error.message === "Unsupported replay version.";
    throw new ReplayRequestError(versionMismatch ? "version" : "invalid");
  }
}

export async function readReplayPage(cursor: string | null, signal: AbortSignal): Promise<ReplayPage> {
  const query = cursor === null ? "" : "?" + new URLSearchParams({ cursor });
  const page = await readJson(RECORDS_PATH + query, signal);
  if (!isRecord(page)) throw new ReplayRequestError("invalid");
  const { records, nextCursor } = page;
  if (!Array.isArray(records) || records.length > PAGE_SIZE
    || (nextCursor !== null && (typeof nextCursor !== "string" || !nextCursor
      || !records.length || nextCursor === cursor))) throw new ReplayRequestError("invalid");
  return { records: checked(() => records.map(readReplaySummary)), nextCursor };
}

export async function loadReplayChunk(
  summary: ReplaySummary, index: number, signal: AbortSignal,
): Promise<ReplayPlaybackChunk> {
  const raw = await readJson(`${RECORDS_PATH}/${summary.id}/chunks/${index}`, signal, true);
  return checked(() => openReplayChunk(summary, raw, index));
}
