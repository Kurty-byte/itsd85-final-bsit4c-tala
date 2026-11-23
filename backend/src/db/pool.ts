import pg from "pg";

export type Db = pg.Pool;
export type Conn = pg.PoolClient | pg.Pool;

// NUMERIC columns stay strings by default; lat/lng/distance are read with ::float8 where needed.
export function createPool(databaseUrl: string): Db {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 10,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    statement_timeout: 15_000,
    idle_in_transaction_session_timeout: 30_000,
  });
  pool.on("error", () => {
    // Idle client errors are handled by pg's pool eviction; listener prevents uncaught EventEmitter crash.
  });
  return pool;
}
