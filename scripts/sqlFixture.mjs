import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

const ROOM_SQL_URL = "http://platform.db/sql";

export function createSqlFixture({ database = new DatabaseSync(":memory:"), beforeQuery, afterQuery } = {}) {
  const requests = [];

  async function fetch(url, init) {
    assert.equal(String(url), ROOM_SQL_URL);
    assert.equal(init.method, "POST");
    const { sql, params } = JSON.parse(init.body);
    assert.equal(typeof sql, "string");
    assert.ok(Array.isArray(params));
    const request = { sql, params };
    requests.push(request);
    const override = await beforeQuery?.(request);
    if (override) return override;
    const rows = database.prepare(sql).all(...params);
    return (await afterQuery?.(request, rows)) ?? Response.json({ rows });
  }

  return { database, fetch, requests };
}
