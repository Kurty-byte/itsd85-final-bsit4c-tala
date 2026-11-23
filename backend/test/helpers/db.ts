import pg from "pg";
import { migrate } from "../../src/db/migrate.js";

const url = process.env.TEST_DATABASE_URL;

/** DB-backed tests skip (visibly, in the runner output) when TEST_DATABASE_URL is not set. */
export const dbSkip = url ? false : "TEST_DATABASE_URL is not set";

let pool: pg.Pool | undefined;

/** Shared pool for the test process; migrates once. Refuses a database that does not look like a test database. */
export async function testDb(): Promise<pg.Pool> {
  if (!url) throw new Error("TEST_DATABASE_URL is not set");
  if (!/test/i.test(new URL(url).pathname)) throw new Error("TEST_DATABASE_URL must point to a database with 'test' in its name: tests TRUNCATE every table");
  if (!pool) {
    pool = new pg.Pool({ connectionString: url, max: Number(process.env.TEST_DB_POOL_MAX ?? 5) });
    await migrate(pool);
  }
  return pool;
}

export async function resetDb(db: pg.Pool) {
  await db.query("TRUNCATE enrollment_batch_items, enrollment_batches, telemetry_logs, attendance_sessions, class_enrollments, class_schedules, section_members, subjects, sections, semesters, workstations, laboratories, kiosks, users RESTART IDENTITY CASCADE");
}

export async function closeDb() {
  await pool?.end();
  pool = undefined;
}
