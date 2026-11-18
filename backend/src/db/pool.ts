import pg from "pg";

export type Db = pg.Pool;
export type Conn = pg.PoolClient | pg.Pool;

// NUMERIC columns stay strings by default; lat/lng/distance are read with ::float8 where needed.
export const createPool = (databaseUrl: string): Db => new pg.Pool({ connectionString: databaseUrl, max: 10 });
