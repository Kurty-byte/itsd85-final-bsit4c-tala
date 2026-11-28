import { execFileSync } from "node:child_process";
import path from "node:path";

/** pg_dump/pg_restore must be major 17 (an older client refuses a 17 server). PG_BIN_DIR points at them when not on PATH. */
export const pgBinDir = process.env.PG_BIN_DIR || undefined;

function version(): string {
  try {
    return execFileSync(pgBinDir ? path.join(pgBinDir, "pg_dump") : "pg_dump", ["--version"], { encoding: "utf8" });
  } catch {
    return "";
  }
}

export const pgToolsSkip = /\(PostgreSQL\) 17\./.test(version()) ? false : "pg_dump 17 not found (install postgresql-client-17 or set PG_BIN_DIR)";
