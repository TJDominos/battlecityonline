import { requestPath, send } from "./gateway.mjs";
import { isRecordId } from "./replayStore.mjs";

export const recordsPath = "/__local/records";
const pageSize = 10;
const maxCursorLength = 108;

export function isRecordsPath(path) {
  return path === recordsPath || path.startsWith(recordsPath + "/");
}

function incorrectMethod(response) {
  response.setHeader("Allow", "GET");
  return send(response, 405, "Use GET to read records.", "METHOD_NOT_ALLOWED");
}

export function guardRecordMethods(request, response, next) {
  if (request.method !== "GET" && isRecordsPath(requestPath(request))) return incorrectMethod(response);
  next();
}

function encodeCursor({ endedAt, id }) {
  return Buffer.from(`${endedAt}:${id}`).toString("base64url");
}

function decodeCursor(value) {
  if (!value || value.length > maxCursorLength) return null;
  const [timestamp, id] = Buffer.from(value, "base64url").toString("utf8").split(":");
  const endedAt = Number(timestamp);
  if (!isRecordId(id) || !Number.isSafeInteger(endedAt) || endedAt < 0) return null;
  const cursor = { endedAt, id };
  return encodeCursor(cursor) === value ? cursor : null;
}

function invalid(response) {
  send(response, 400, "Invalid record request.", "INVALID_RECORD_REQUEST");
}

function missing(response) {
  send(response, 404, "Record unavailable.", "RECORD_NOT_FOUND");
}

async function catalog(response, store, query) {
  const parameters = [...query];
  if (parameters.length > 1 || (parameters.length === 1 && !query.has("cursor"))) return invalid(response);
  const cursor = query.has("cursor") ? decodeCursor(query.get("cursor")) : undefined;
  if (cursor === null) return invalid(response);
  if (cursor && (await store.summary(cursor.id))?.endedAt !== cursor.endedAt) return missing(response);
  const page = await store.page(cursor, pageSize + 1);
  const records = page.slice(0, pageSize);
  const nextCursor = page.length > pageSize ? encodeCursor(records.at(-1)) : null;
  response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  response.end(JSON.stringify({ records, nextCursor }));
}

async function chunk(response, store, url) {
  const [id, resource, index, extra] = url.pathname.slice(recordsPath.length + 1).split("/");
  if (resource !== "chunks" || index === undefined || extra !== undefined) return missing(response);
  if (url.search || !isRecordId(id) || !/^(?:0|[1-9][0-9]{0,15})$/.test(index)
    || !Number.isSafeInteger(Number(index))) return invalid(response);
  const data = await store.chunk(id, Number(index));
  if (!data) return missing(response);
  response.writeHead(200, {
    "Content-Type": "application/json", "Content-Encoding": "gzip", "Content-Length": data.length,
    "Cache-Control": "public, max-age=31536000, immutable",
  });
  response.end(data);
}

export async function serveRecords(request, response, store) {
  if (request.method !== "GET") return incorrectMethod(response);
  const url = new URL(request.url, "http://127.0.0.1");
  try {
    if (url.pathname === recordsPath) await catalog(response, store, url.searchParams);
    else await chunk(response, store, url);
  } catch {
    console.warn("Could not read the local replay archive.");
    if (response.headersSent) response.destroy();
    else send(response, 503, "The local replay archive is unavailable.", "RECORDS_UNAVAILABLE");
  }
}
