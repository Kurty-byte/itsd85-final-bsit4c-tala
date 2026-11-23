import type pg from "pg";
import type { Db } from "./pool.js";

/** Runs fn in one transaction: COMMIT on return, ROLLBACK on throw. */
export async function tx<T>(db: Db, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await db.connect();
  try {
    await c.query("BEGIN");
    const out = await fn(c);
    await c.query("COMMIT");
    return out;
  } catch (err) {
    await c.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    c.release();
  }
}

let savepointSeq = 0;
/** Nested unit inside a tx: a throw rolls back only fn's writes and rethrows. */
export async function savepoint<T>(c: pg.PoolClient, fn: () => Promise<T>): Promise<T> {
  const name = `sp_${++savepointSeq}`;
  await c.query(`SAVEPOINT ${name}`);
  try {
    const out = await fn();
    await c.query(`RELEASE SAVEPOINT ${name}`);
    return out;
  } catch (err) {
    await c.query(`ROLLBACK TO SAVEPOINT ${name}`);
    throw err;
  }
}

export const isUniqueViolation = (err: unknown): boolean => (err as { code?: string })?.code === "23505";
