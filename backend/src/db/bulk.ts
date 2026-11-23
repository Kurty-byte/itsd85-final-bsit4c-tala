import type pg from "pg";
import { fail, ok, type Failure, type Result } from "../shared/result.js";
import type { Db } from "./pool.js";
import { tx } from "./tx.js";

export interface BulkError {
  id: string;
  code: string;
  message: string;
}

class BulkAbort extends Error {
  constructor(readonly errors: BulkError[]) {
    super("bulk aborted");
  }
}

/**
 * All-or-nothing: runs `fn` for every id in one transaction (ids sorted, so concurrent bulks lock in one order).
 * Each id gets a savepoint so one failure leaves the transaction usable and every failure is reported;
 * if any id failed the whole transaction rolls back and the result is `BULK_FAILED` with per-id errors.
 */
export async function bulk<T>(db: Db, ids: string[], fn: (c: pg.PoolClient, id: string) => Promise<Result<T, Failure>>): Promise<Result<T[], Failure>> {
  try {
    const values = await tx(db, async (c) => {
      const errors: BulkError[] = [];
      const out: T[] = [];
      for (const id of [...ids].sort()) {
        await c.query("SAVEPOINT bulk_item");
        const r = await fn(c, id);
        // A failed item may have left the transaction in an aborted state; rolling back to the savepoint clears it.
        if (!r.ok) await c.query("ROLLBACK TO SAVEPOINT bulk_item");
        await c.query("RELEASE SAVEPOINT bulk_item");
        if (r.ok) out.push(r.value);
        else errors.push({ id, code: r.error.code, message: r.error.message });
      }
      if (errors.length) throw new BulkAbort(errors);
      return out;
    });
    return ok(values);
  } catch (err) {
    if (err instanceof BulkAbort) return fail("BULK_FAILED", `${err.errors.length} of ${ids.length} failed, nothing was changed`, { errors: err.errors });
    throw err;
  }
}
