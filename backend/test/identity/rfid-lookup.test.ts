import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type pg from "pg";
import { closeDb, dbSkip, resetDb, testDb } from "../helpers/db.js";
import { hashUid } from "../../src/identity/rfid.js";

// NFR-02: the card lookup the tap path runs (src/attendance/tap.ts) must use the unique index and stay under 5 ms.
describe("RFID hash lookup (NFR-02)", { skip: dbSkip }, () => {
  let db: pg.Pool;
  before(async () => {
    db = await testDb();
    await resetDb(db);
    const rows: string[] = [];
    for (let i = 0; i < 5000; i++) rows.push(await hashUid(i.toString(16).padStart(8, "0").toUpperCase(), "nfr02-secret"));
    await db.query(
      `INSERT INTO users (f_name, l_name, email, password_hash, role, rfid_uid_hash)
       SELECT 'First' || n, 'Last' || n, 'u' || n || '@t.test', 'x', 'STUDENT', h FROM unnest($1::text[]) WITH ORDINALITY AS t(h, n)`,
      [rows],
    );
    await db.query("ANALYZE users");
  });
  after(closeDb);

  test("uses the index and executes in under 5 ms", async () => {
    const hash = await hashUid("000007D0", "nfr02-secret");
    const sql = "SELECT id, full_name, role, is_active, rfid_blocked_at FROM users WHERE rfid_uid_hash = $1";
    let best = Infinity;
    for (let i = 0; i < 5; i++) {
      const r = await db.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`, [hash]);
      const plan = r.rows[0]["QUERY PLAN"][0];
      assert.match(JSON.stringify(plan.Plan), /Index (Only )?Scan/);
      best = Math.min(best, plan["Execution Time"]);
    }
    assert.ok(best < 5, `lookup took ${best} ms`);
  });
});
