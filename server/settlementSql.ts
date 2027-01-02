import type { PlatformClient } from "#server-sdk";
import type { Delivery } from "./settlementContract.js";

type Row = Record<string, unknown>;
export type PendingSettlement = {
  entry: number;
  id: string;
  payload: string;
  attempts: number;
  firstAttemptAt: number | null;
  dueAt: number;
};

function timestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function pending(row: Row): PendingSettlement {
  const { entry, id, payload, attempts, first_attempt_at: firstAttemptAt, due_at: dueAt } = row;
  if (!timestamp(entry) || typeof id !== "string" || typeof payload !== "string"
    || !timestamp(attempts) || !timestamp(dueAt)
    || (firstAttemptAt !== null && !timestamp(firstAttemptAt))) {
    throw new Error("Invalid settlement SQL row.");
  }
  return { entry, id, payload, attempts, firstAttemptAt, dueAt };
}

export class SettlementSql {
  constructor(private readonly platform: Pick<PlatformClient, "sql">) {}

  async initialize(): Promise<void> {
    await this.platform.sql(`CREATE TABLE IF NOT EXISTS tank_settlement_pending (
      entry INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      payload TEXT NOT NULL,
      first_attempt_at INTEGER,
      due_at INTEGER,
      attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts >= 0),
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK(status IN ('pending', 'retry', 'conflict', 'disabled', 'capacity', 'invalid', 'uncertain'))
    )`);
    await this.platform.sql(`CREATE INDEX IF NOT EXISTS tank_settlement_due
      ON tank_settlement_pending(due_at, entry) WHERE due_at IS NOT NULL`);
    await this.platform.sql(`CREATE INDEX IF NOT EXISTS tank_settlement_disabled
      ON tank_settlement_pending(status) WHERE status = 'disabled'`);
  }

  async stage(id: string, payload: string, dueAt: number): Promise<string> {
    const [inserted] = await this.platform.sql(`INSERT INTO tank_settlement_pending(id, payload, due_at)
      VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING RETURNING payload`, [id, payload, dueAt]);
    const existing = inserted ?? (await this.platform.sql(`SELECT payload FROM tank_settlement_pending
      WHERE id = ?`, [id]))[0];
    if (typeof existing?.payload !== "string") throw new Error("Missing settlement SQL row.");
    return existing.payload;
  }

  async disabled(): Promise<boolean> {
    const rows = await this.platform.sql(`SELECT entry FROM tank_settlement_pending
      WHERE status = 'disabled' LIMIT 1`);
    return rows.length > 0;
  }

  async next(limit: number): Promise<PendingSettlement[]> {
    const rows = await this.platform.sql(`SELECT entry, id, payload, first_attempt_at, due_at, attempts
      FROM tank_settlement_pending WHERE due_at IS NOT NULL ORDER BY due_at, entry LIMIT ?`, [limit]);
    return rows.map(pending);
  }

  async claim(row: PendingSettlement, now: number, leaseUntil: number): Promise<boolean> {
    // Persist the attempt before delivery so a restart honors the receipt window.
    const rows = await this.platform.sql(`UPDATE tank_settlement_pending
      SET attempts = attempts + 1, first_attempt_at = COALESCE(first_attempt_at, ?), due_at = ?
      WHERE entry = ? AND attempts = ? AND due_at <= ? AND NOT EXISTS (
        SELECT entry FROM tank_settlement_pending WHERE status = 'disabled'
      ) RETURNING entry`, [now, leaseUntil, row.entry, row.attempts, now]);
    return rows.length > 0;
  }

  async mark(entry: number, attempts: number, status: Exclude<Delivery, "stored">, dueAt: number | null): Promise<void> {
    await this.platform.sql(`UPDATE tank_settlement_pending SET status = ?, due_at = ?
      WHERE entry = ? AND attempts = ?`, [status, dueAt, entry, attempts]);
  }

  async acknowledge(entry: number, attempts: number): Promise<void> {
    await this.platform.sql(`DELETE FROM tank_settlement_pending
      WHERE entry = ? AND attempts = ?`, [entry, attempts]);
  }
}
