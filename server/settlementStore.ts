import { PlatformDataError, type GameDataRecord, type PlatformDataClient } from "#server-sdk";
import { isRecord } from "../src/stateValidation.js";
import { SETTLEMENT_COLLECTION, SETTLEMENT_SCHEMA } from "./settlementContract.js";
import type { Delivery, Settlement, SettlementValue } from "./settlementContract.js";

const PAGE_SIZE = 100;
const BUDGET_WINDOW_MS = 60_000;
const REQUEST_BUDGET = 96; // Leave headroom below the host's 120 calls per room per minute.
const REQUEST_TIMEOUT_MS = 6_000; // The host allows five seconds for its Archive call.
const SETTLEMENT_ID = /^[a-f0-9]{64}$/;
const FIELDS = Object.keys(SETTLEMENT_SCHEMA.fields) as (keyof SettlementValue)[];

type Data = Pick<PlatformDataClient, "registerSchema" | "get" | "put" | "query">;
type Failure = Exclude<Delivery, "stored">;
type Indeterminate = "retry" | "uncertain";

class SettlementAccessError extends Error {
  constructor(readonly code: Failure) {
    super(`Settlement data request failed (${code}).`);
  }
}

function failureCode(error: unknown, fallback: Indeterminate): Failure {
  if (error instanceof SettlementAccessError) return error.code;
  if (!(error instanceof PlatformDataError)) return fallback;

  switch (error.code) {
    case "GAME_DATA_DISABLED":
    case "GAME_DATA_SCOPE_UNAVAILABLE":
    case "DATA_SCOPE_UNAVAILABLE":
    case "INVALID_SCOPE":
    case "GAME_DATA_RETIRED":
      return "disabled";
    case "DATA_CAPACITY_REACHED":
      return "capacity";
    case "DATA_REVISION_CONFLICT":
      return "conflict";
    case "DATA_SCHEMA_CONFLICT":
      return "invalid";
    case "DATA_RATE_LIMITED":
      return "retry";
  }
  if ([401, 403, 404, 405, 410, 501].includes(error.status)) return "disabled";
  if ([400, 413, 422].includes(error.status)) return "invalid";
  if (error.status === 429) return "retry";
  return fallback;
}

function receiptMatches(receipt: unknown, key: string, id: string): boolean {
  if (!isRecord(receipt) || receipt.idempotencyKey !== key ||
      !Array.isArray(receipt.items) || receipt.items.length !== 1) return false;

  const [item] = receipt.items;
  return isRecord(item) && item.collection === SETTLEMENT_COLLECTION &&
    item.id === id && item.revision === 1 && item.deleted === false;
}

function canonicalValue(value: SettlementValue): SettlementValue {
  return Object.fromEntries(FIELDS.map(field => [field, value[field]])) as SettlementValue;
}

function equivalent(a: SettlementValue, b: SettlementValue): boolean {
  return FIELDS.every(field => Object.is(a[field], b[field]));
}

export class SettlementStore {
  private registration?: Promise<void>;
  private requestTimes: number[] = [];

  constructor(
    private readonly data: Data,
    private readonly validate: (item: unknown) => item is Settlement,
  ) {}

  async deliver(item: Settlement, reconcileOnly = false): Promise<Delivery> {
    if (!this.validate(item) || !SETTLEMENT_ID.test(item.id)) return "invalid";
    const { id } = item;
    const value = canonicalValue(item.value);
    if (reconcileOnly) return this.reconcile({ id, value }, "conflict");

    try {
      await this.ensureSchema();
      await this.create(id, value);
    } catch (error) {
      const code = failureCode(error, "uncertain");
      if (code === "conflict") return this.reconcile({ id, value }, "conflict");
      return code;
    }
    return this.reconcile({ id, value }, "uncertain");
  }

  async read(id: string): Promise<Settlement | null> {
    if (!SETTLEMENT_ID.test(id)) throw new SettlementAccessError("invalid");
    await this.ensureSchema();
    return this.get(id, "retry");
  }

  async page(cursor?: string): Promise<{ items: Settlement[]; nextCursor?: string }> {
    if (cursor !== undefined && (typeof cursor !== "string" || !cursor)) {
      throw new SettlementAccessError("invalid");
    }
    await this.ensureSchema();
    const page = await this.request(() => this.data.query<unknown>({
      collection: SETTLEMENT_COLLECTION,
      limit: PAGE_SIZE,
      ...(cursor === undefined ? {} : { cursor }),
    }), "retry");
    if (!isRecord(page) || !Array.isArray(page.items) || page.items.length > PAGE_SIZE ||
        !(page.nextCursor === null ||
          (page.items.length === PAGE_SIZE && typeof page.nextCursor === "string" &&
            page.nextCursor.length > 0 && page.nextCursor !== cursor))) {
      throw new SettlementAccessError("uncertain");
    }

    const items: Settlement[] = [];
    for (const record of page.items) {
      const settlement = this.decodeRecord(record);
      const previous = items.at(-1);
      if (previous && previous.id >= settlement.id) throw new SettlementAccessError("uncertain");
      items.push(settlement);
    }
    return page.nextCursor === null ? { items } : { items, nextCursor: page.nextCursor };
  }

  private async create(id: string, value: SettlementValue): Promise<void> {
    const idempotencyKey = `settlement:${id}`;
    const receipt = await this.request(() => this.data.put({
      collection: SETTLEMENT_COLLECTION,
      id,
      idempotencyKey,
      expectedRevision: 0,
      value,
    }), "uncertain");
    if (!receiptMatches(receipt, idempotencyKey, id)) throw new SettlementAccessError("uncertain");
  }

  private async reconcile(item: Settlement, ifMissing: "conflict" | "uncertain"): Promise<Delivery> {
    try {
      const actual = await this.get(item.id, "uncertain");
      if (actual === null) return ifMissing;
      return equivalent(actual.value, item.value) ? "stored" : "conflict";
    } catch (error) {
      return failureCode(error, "uncertain");
    }
  }

  private async get(id: string, fallback: Indeterminate): Promise<Settlement | null> {
    const record = await this.request(() => this.data.get<unknown>(SETTLEMENT_COLLECTION, id), fallback);
    return record === null ? null : this.decodeRecord(record, id);
  }

  private decodeRecord(record: GameDataRecord<unknown>, expectedId?: string): Settlement {
    if (!isRecord(record) || typeof record.id !== "string" || !SETTLEMENT_ID.test(record.id) ||
        (expectedId !== undefined && record.id !== expectedId) ||
        typeof record.deleted !== "boolean" || !Number.isSafeInteger(record.revision)) {
      throw new SettlementAccessError("uncertain");
    }
    const candidate = { id: record.id, value: record.value };
    if (record.deleted || record.revision !== 1 || !this.validate(candidate)) {
      throw new SettlementAccessError("conflict");
    }
    return candidate;
  }

  private ensureSchema(): Promise<void> {
    this.registration ??= this.request(
      () => this.data.registerSchema(SETTLEMENT_COLLECTION, SETTLEMENT_SCHEMA), "retry",
    ).catch(error => {
      this.registration = undefined;
      throw error;
    });
    return this.registration;
  }

  private async request<T>(send: () => Promise<T>, fallback: Indeterminate): Promise<T> {
    const now = performance.now();
    this.requestTimes = this.requestTimes.filter(time => now - time < BUDGET_WINDOW_MS);
    if (this.requestTimes.length >= REQUEST_BUDGET) throw new SettlementAccessError("retry");
    this.requestTimes.push(now);

    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new SettlementAccessError(fallback)), REQUEST_TIMEOUT_MS);
    });
    try {
      return await Promise.race([deadline, send()]);
    } catch (error) {
      if (error instanceof PlatformDataError && error.code === "DATA_SCHEMA_REQUIRED") {
        this.registration = undefined;
      }
      throw new SettlementAccessError(failureCode(error, fallback));
    } finally {
      clearTimeout(timer);
    }
  }
}
