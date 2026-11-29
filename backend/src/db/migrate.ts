import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import type { Conn, Db } from "./pool.js";
import { createPool } from "./pool.js";
import { createBackups } from "../backup/index.js";
import { loadConfig } from "../config.js";
import { systemClock } from "../shared/clock.js";

const MIGRATIONS_DIR = fileURLToPath(new URL("../../migrations", import.meta.url));

/** migrations/*.sql not yet in schema_migrations, in filename order (the table must exist). */
async function pendingFiles(c: Conn, dir: string): Promise<string[]> {
  const done = new Set((await c.query<{ name: string }>("SELECT name FROM schema_migrations")).rows.map((r) => r.name));
  return (await readdir(dir)).filter((f) => f.endsWith(".sql") && !done.has(f)).sort();
}

/** True when the database already holds applied migrations and more are pending: the case worth a backup. */
export async function needsPreMigrationBackup(db: Conn, dir = MIGRATIONS_DIR): Promise<boolean> {
  const { rows } = await db.query<{ t: string | null }>("SELECT to_regclass('public.schema_migrations')::text AS t");
  if (!rows[0].t) return false;
  const { rows: n } = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM schema_migrations");
  return n[0].n > 0 && (await pendingFiles(db, dir)).length > 0;
}

/** Applies every migrations/*.sql not yet recorded, in filename order. Returns the names it applied. */
export async function migrate(db: Db, dir = MIGRATIONS_DIR): Promise<string[]> {
  const c = await db.connect();
  const applied: string[] = [];
  try {
    await c.query("SELECT pg_advisory_lock(727001)");
    await c.query("CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
    for (const f of await pendingFiles(c, dir)) {
      const sql = await readFile(path.join(dir, f), "utf8");
      await c.query("BEGIN");
      try {
        await c.query(sql);
        await c.query("INSERT INTO schema_migrations (name) VALUES ($1)", [f]);
        await c.query("COMMIT");
      } catch (err) {
        await c.query("ROLLBACK");
        throw new Error(`migration ${f} failed: ${(err as Error).message}`);
      }
      applied.push(f);
    }
  } finally {
    await c.query("SELECT pg_advisory_unlock(727001)").catch(() => {});
    c.release();
  }
  return applied;
}

// `npm run migrate` and the container start. Backs up first when applied data would be migrated.
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const config = loadConfig();
  const db = createPool(config.databaseUrl);
  if (await needsPreMigrationBackup(db)) {
    const backups = createBackups({ db, databaseUrl: config.databaseUrl, dir: config.backupDir, key: config.backupKey, labTz: config.labTz, clock: systemClock, pgBinDir: config.pgBinDir });
    try {
      const b = await backups.create("pre-migration");
      console.log(`pre-migration backup: ${b.name}`);
    } catch (err) {
      if (config.nodeEnv === "production") {
        console.error(`pre-migration backup failed, not migrating: ${(err as Error).message}`);
        await db.end();
        process.exit(1);
      }
      console.warn(`warning: pre-migration backup skipped (${(err as Error).message})`);
    }
  }
  const applied = await migrate(db);
  console.log(applied.length ? `applied: ${applied.join(", ")}` : "up to date");
  await db.end();
}
