import type { PlatformClient } from "#server-sdk";
import { SETTLEMENT_SCHEMA } from "./settlementContract.js";
import type { Delivery, Settlement } from "./settlementContract.js";
import { SettlementSql } from "./settlementSql.js";
import type { PendingSettlement } from "./settlementSql.js";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const RECEIPT_WINDOW = 30 * 24 * 60 * MINUTE;
const CAPACITY_BACKOFF = 5 * MINUTE;
const ATTEMPT_LEASE = MINUTE;
const STAGING_LIMIT = 64;
const RECENT_LIMIT = 128;
const PAGE_SIZE = 8;
const DELIVERIES_PER_MINUTE = 24;
const UNPLANNED = Number.POSITIVE_INFINITY;
const PAYLOAD_FIELDS = ["id", "value", ...Object.keys(SETTLEMENT_SCHEMA.fields)];

type QueueOptions = { now?: () => number; log?: (code: string) => void };
type Store = { deliver(item: Settlement, reconcileOnly?: boolean): Promise<Delivery> };
type Issue = "invalid_offer" | "conflicting_offer" | "staging_full" | "sql_unavailable"
  | Exclude<Delivery, "stored">;

function payloadOf(item: Settlement): string {
  return JSON.stringify(item, PAYLOAD_FIELDS);
}

function decode(payload: string, id: string, validate: (item: unknown) => item is Settlement): Settlement | undefined {
  let item: unknown;
  try {
    item = JSON.parse(payload) as unknown;
  } catch {
    return undefined;
  }
  return validate(item) && item.id === id ? item : undefined;
}

function retryAt(status: Exclude<Delivery, "stored">, attempts: number, now: number): number | null {
  if (status === "capacity") return now + CAPACITY_BACKOFF;
  if (status !== "retry" && status !== "uncertain") return null;
  return now + Math.min(MINUTE, SECOND * 2 ** Math.min(attempts - 1, 6));
}

export class SettlementQueue {
  private readonly sql: SettlementSql;
  private readonly now: () => number;
  private readonly log: (code: string) => void;
  private readonly staging = new Map<string, string>();
  private readonly recent = new Map<string, string>();
  private readonly issueTimes = new Map<Issue, number>();
  private deliveryTimes: number[] = [];
  private running?: Promise<void>;
  private initialized = false;
  private halted = false;
  private sqlRetryAt = 0;
  private nextDue = 0;

  constructor(
    platform: Pick<PlatformClient, "sql">,
    private readonly store: Store,
    private readonly validate: (item: unknown) => item is Settlement,
    options: QueueOptions = {},
  ) {
    this.sql = new SettlementSql(platform);
    this.now = options.now ?? Date.now;
    this.log = options.log ?? (code => console.warn(code));
  }

  offer(items: readonly Settlement[]): void {
    for (const item of items) this.offerItem(item);
    this.wake();
  }

  async idle(): Promise<void> {
    while (this.running) await this.running;
  }

  private offerItem(item: Settlement): void {
    if (!this.validate(item)) {
      this.report("invalid_offer");
      return;
    }
    const payload = payloadOf(item);
    const known = this.staging.get(item.id) ?? this.recent.get(item.id);
    if (known !== undefined) {
      if (known !== payload) this.report("conflicting_offer");
      return;
    }
    if (this.staging.size >= STAGING_LIMIT) {
      this.report("staging_full");
      return;
    }
    this.staging.set(item.id, payload);
  }

  private report(issue: Issue): void {
    const now = this.now();
    if (now < (this.issueTimes.get(issue) ?? -MINUTE) + MINUTE) return;
    this.issueTimes.set(issue, now);
    this.log(`settlement_${issue}`);
  }

  private wake(): void {
    const now = this.now();
    if (this.running || now < this.sqlRetryAt || (!this.staging.size && now < this.nextDue)) return;
    this.running = Promise.resolve()
      .then(() => this.drain())
      .catch(() => {
        this.sqlRetryAt = this.now() + SECOND;
        this.nextDue = this.sqlRetryAt;
        this.report("sql_unavailable");
      })
      .finally(() => {
        this.running = undefined;
        if (this.staging.size) this.wake();
      });
  }

  private async drain(): Promise<void> {
    if (!this.initialized) {
      await this.sql.initialize();
      this.initialized = true;
    }
    await this.stageOffers();
    const now = this.now();
    if (now < this.nextDue) return;
    if (this.halted || await this.sql.disabled()) {
      this.halted = true;
      this.nextDue = UNPLANNED;
      this.report("disabled");
      return;
    }
    this.deliveryTimes = this.deliveryTimes.filter(at => at > now - MINUTE);
    const slots = DELIVERIES_PER_MINUTE - this.deliveryTimes.length;
    if (!slots) {
      this.nextDue = this.deliveryTimes[0] + MINUTE;
      return;
    }
    await this.deliverPage(Math.min(PAGE_SIZE, slots));
  }

  private async stageOffers(): Promise<void> {
    for (const [id, payload] of Array.from(this.staging)) {
      const now = this.now();
      const storedPayload = await this.sql.stage(id, payload, now);
      // SQL owns the item from here, including any conflict with the first offer.
      const storedItem = decode(storedPayload, id, this.validate);
      const rememberedPayload = storedItem ? payloadOf(storedItem) : storedPayload;
      if (rememberedPayload !== payload) this.report("conflicting_offer");
      this.remember(id, rememberedPayload);
      this.staging.delete(id);
      if (!this.halted) this.nextDue = Math.min(this.nextDue, now);
    }
  }

  private remember(id: string, payload: string): void {
    this.recent.set(id, payload);
    if (this.recent.size > RECENT_LIMIT) {
      const oldest = this.recent.keys().next().value;
      if (oldest !== undefined) this.recent.delete(oldest);
    }
  }

  private async deliverPage(limit: number): Promise<void> {
    const rows = await this.sql.next(limit);
    this.nextDue = UNPLANNED;
    for (const row of rows) {
      if (this.halted) return;
      const now = this.now();
      if (row.dueAt > now) {
        this.nextDue = Math.min(this.nextDue, row.dueAt);
        return;
      }
      await this.deliverRow(row, now);
    }
    if (!this.halted && rows.length === limit) this.nextDue = Math.min(this.nextDue, this.now() + SECOND);
  }

  private async deliverRow(row: PendingSettlement, now: number): Promise<void> {
    const item = decode(row.payload, row.id, this.validate);
    if (!item) {
      await this.sql.mark(row.entry, row.attempts, "invalid", null);
      this.report("invalid");
      return;
    }
    this.remember(row.id, payloadOf(item));
    const leaseUntil = now + ATTEMPT_LEASE;
    if (!await this.sql.claim(row, now, leaseUntil)) {
      // A different drain may own this row or have disabled delivery.
      this.nextDue = Math.min(this.nextDue, now + SECOND);
      return;
    }
    const attempts = row.attempts + 1;
    const deliveryAt = this.now();
    this.deliveryTimes.push(deliveryAt);
    // Leave a lease interval for the store's requests to finish inside the receipt window.
    const reconcileOnly = deliveryAt - (row.firstAttemptAt ?? now) >= RECEIPT_WINDOW - ATTEMPT_LEASE;
    const status = await this.deliver(item, reconcileOnly);
    if (status === "stored") {
      await this.sql.acknowledge(row.entry, attempts);
      return;
    }
    const dueAt = retryAt(status, attempts, this.now());
    await this.sql.mark(row.entry, attempts, status, dueAt);
    if (dueAt !== null) this.nextDue = Math.min(this.nextDue, dueAt);
    if (status === "disabled") {
      // After restoring platform access, the owner can set disabled rows back to pending
      // with a due timestamp and recreate the queue. Preserve first_attempt_at for reconciliation.
      this.halted = true;
      this.nextDue = UNPLANNED;
    }
    this.report(status);
  }

  private async deliver(item: Settlement, reconcileOnly: boolean): Promise<Delivery> {
    try {
      return await this.store.deliver(item, reconcileOnly);
    } catch {
      return "uncertain";
    }
  }
}
