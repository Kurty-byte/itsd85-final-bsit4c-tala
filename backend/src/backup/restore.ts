// Terminal restore (see docs/BACKUP.md). Stop the backend first:
//   docker compose stop backend
//   docker compose run --rm --no-deps backend node dist/backup/restore.js /app/backups/<file>
//   docker compose start backend
import { createInterface } from "node:readline/promises";
import { loadConfig } from "../config.js";
import { createPool } from "../db/pool.js";
import { systemClock } from "../shared/clock.js";
import { createBackups } from "./index.js";

const file = process.argv[2];
if (!file) {
  console.error("usage: node dist/backup/restore.js <backup .dump.enc file>");
  process.exit(2);
}

const config = loadConfig();
const dbName = decodeURIComponent(new URL(config.databaseUrl).pathname.slice(1));
const rl = createInterface({ input: process.stdin, output: process.stdout });
const typed = await rl.question(`This ERASES database "${dbName}" and replaces it with ${file}.\nType the database name to confirm: `);
rl.close();
if (typed.trim() !== dbName) {
  console.error("confirmation did not match, nothing changed");
  process.exit(1);
}

const db = createPool(config.databaseUrl);
const backups = createBackups({ db, databaseUrl: config.databaseUrl, dir: config.backupDir, key: config.backupKey, labTz: config.labTz, clock: systemClock, pgBinDir: config.pgBinDir });
try {
  await backups.restore(file);
  console.log(`restored ${file} into "${dbName}". Start the backend; it applies any newer migrations (after a pre-migration backup).`);
} catch (err) {
  console.error(`restore failed: ${(err as Error).message}`);
  process.exitCode = 1;
} finally {
  await db.end();
}
