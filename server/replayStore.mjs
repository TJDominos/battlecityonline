import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, open, opendir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { gzip } from "node:zlib";

const compress = promisify(gzip);
const summaryBytes = 4096;
const maxPendingChunks = 4;
const summaryFile = "summary.json";
const chunkFile = index => `${index}.json.gz`;

class OversizedReplayFile extends Error {}
class UnreadableReplaySummary extends Error {}

export function isRecordId(id) {
  return typeof id === "string" && id.length === 64 && /^[0-9a-f]+$/.test(id);
}

function reportFailure(error) {
  const code = typeof error?.code === "string" ? ` (${error.code})` : "";
  console.warn(`Local replay storage operation failed${code}.`);
}

async function readBounded(path, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of createReadStream(path, { end: limit })) {
    size += chunk.length;
    if (size > limit) throw new OversizedReplayFile("Replay file exceeds its size limit.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

async function syncDirectory(path) {
  const directory = await open(path, "r");
  try {
    await directory.sync();
  } finally {
    await directory.close();
  }
}

function compareNewest(first, second) {
  return second.endedAt - first.endedAt || (first.id < second.id ? 1 : first.id === second.id ? 0 : -1);
}

class ReplaySpool {
  #directory;
  #work = Promise.resolve();
  #count = 0;
  #pending = 0;
  #ended = false;
  #discarded = false;
  failed = false;

  constructor(root, id, maxChunkBytes, release) {
    Object.assign(this, { root, id, maxChunkBytes, release });
  }

  append(chunk) {
    if (this.#ended) return;
    if (this.#pending >= maxPendingChunks || chunk.index !== this.#count) {
      this.#fail(new Error("Replay chunk queue is invalid or too far behind."));
      this.discard();
      return;
    }
    this.#count++;
    this.#pending++;
    this.#schedule(() => this.#writeChunk(chunk));
    this.#work = this.#work.finally(() => { this.#pending--; });
  }

  complete(summary) {
    if (this.#ended) return;
    if (summary.id !== this.id || summary.chunkCount !== this.#count) {
      this.#fail(new Error("Replay spool is incomplete."));
      this.discard();
      return;
    }
    this.#schedule(() => this.#publish(summary));
    this.#finish();
  }

  discard() {
    if (this.#ended) return;
    this.#discarded = true;
    this.#finish();
  }

  close() {
    this.discard();
    return this.#work;
  }

  #fail(error) {
    this.failed = true;
    reportFailure(error);
  }

  #schedule(operation) {
    this.#work = this.#work.then(() => {
      if (!this.failed && !this.#discarded) return operation();
    }).catch(error => this.#fail(error));
  }

  #finish() {
    this.#ended = true;
    this.#work = this.#work.then(() => {
      if (this.#directory) return rm(this.#directory, { recursive: true, force: true });
    }).catch(reportFailure).finally(this.release);
  }

  async #writeChunk(chunk) {
    const data = Buffer.from(JSON.stringify(chunk));
    if (data.length > this.maxChunkBytes) throw new Error("Replay chunk exceeds its size limit.");
    if (!this.#directory) {
      await mkdir(this.root, { recursive: true, mode: 0o700 });
      this.#directory = await mkdtemp(join(this.root, ".pending-"));
    }
    await writeFile(join(this.#directory, chunkFile(chunk.index)), await compress(data), { flag: "wx", flush: true });
  }

  async #publish(summary) {
    await writeFile(join(this.#directory, summaryFile), JSON.stringify(summary), { flag: "wx", flush: true });
    await syncDirectory(this.#directory);
    try {
      await rename(this.#directory, join(this.root, this.id));
    } catch (error) {
      // An already published canonical ID wins over a concurrent duplicate.
      if (error.code === "EEXIST" || error.code === "ENOTEMPTY") return;
      throw error;
    }
    this.#directory = undefined;
    await syncDirectory(this.root);
  }
}

export class ReplayStore {
  #spools = new Set();

  constructor(directory, { REPLAY_MAX_CHUNK_BYTES, readReplaySummary }) {
    Object.assign(this, { directory, maxChunkBytes: REPLAY_MAX_CHUNK_BYTES, readReplaySummary });
  }

  begin(id) {
    if (!isRecordId(id)) throw new Error("Invalid replay ID.");
    const spool = new ReplaySpool(this.directory, id, this.maxChunkBytes, () => this.#spools.delete(spool));
    this.#spools.add(spool);
    return spool;
  }

  async close() {
    await Promise.all([...this.#spools].map(spool => spool.close()));
  }

  async summary(id) {
    if (!isRecordId(id)) return null;
    let data;
    try {
      data = await readBounded(join(this.directory, id, summaryFile), summaryBytes);
    } catch (error) {
      if (error.code === "ENOENT") return null;
      if (error instanceof OversizedReplayFile) throw new UnreadableReplaySummary();
      throw error;
    }
    try {
      const summary = this.readReplaySummary(JSON.parse(data.toString("utf8")));
      if (summary.id !== id) throw new Error("Replay summary does not match its stored ID.");
      return summary;
    } catch {
      throw new UnreadableReplaySummary();
    }
  }

  async page(before, limit) {
    let directory;
    try {
      directory = await opendir(this.directory);
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
    const records = [];
    for await (const entry of directory) {
      if (!entry.isDirectory() || !isRecordId(entry.name)) continue;
      const summary = await this.summary(entry.name).catch(error => {
        if (!(error instanceof UnreadableReplaySummary)) throw error;
        console.warn("Skipping an invalid or unsupported local replay summary.");
        return null;
      });
      if (!summary || (before && compareNewest(summary, before) <= 0)) continue;
      records.push(summary);
      records.sort(compareNewest);
      if (records.length > limit) records.pop();
    }
    return records;
  }

  async chunk(id, index) {
    if (!Number.isSafeInteger(index) || index < 0) return null;
    const summary = await this.summary(id);
    if (!summary || index >= summary.chunkCount) return null;
    return readBounded(join(this.directory, id, chunkFile(index)), this.maxChunkBytes * 2);
  }
}
