import { fileURLToPath } from "node:url";
import path from "node:path";
import { loadConfig } from "../config.js";
import { migrate } from "./migrate.js";
import { createPool, type Db } from "./pool.js";

/** Drops everything in the public schema (tables, enums, migration history) and re-applies every migration. */
export async function resetDatabase(db: Db): Promise<string[]> {
  await db.query("DROP SCHEMA public CASCADE");
  await db.query("CREATE SCHEMA public");
  return migrate(db);
}

// `npm run db:reset` (add `npm run seed` afterwards, or use `npm run db:fresh`)
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const config = loadConfig();
  if (config.nodeEnv === "production") throw new Error("refusing to wipe the database when NODE_ENV=production");
  const url = new URL(config.databaseUrl);
  const db = createPool(config.databaseUrl);
  console.log(`wiping ${url.pathname.slice(1)} on ${url.host}`);
  const applied = await resetDatabase(db);
  console.log(`done. applied: ${applied.join(", ")}`);
  await db.end();
}
