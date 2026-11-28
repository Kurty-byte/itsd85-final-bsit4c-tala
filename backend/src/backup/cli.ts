// Terminal backup: docker compose exec backend node dist/backup/cli.js  (kind "manual", not audited: no actor)
import { loadConfig } from "../config.js";
import { createPool } from "../db/pool.js";
import { systemClock } from "../shared/clock.js";
import { createBackups } from "./index.js";

const config = loadConfig();
const db = createPool(config.databaseUrl);
const backups = createBackups({ db, databaseUrl: config.databaseUrl, dir: config.backupDir, key: config.backupKey, labTz: config.labTz, clock: systemClock, pgBinDir: config.pgBinDir });
try {
  const b = await backups.create("manual");
  console.log(`backup written: ${b.name} (${b.size_bytes} bytes) in ${config.backupDir}`);
} catch (err) {
  console.error(`backup failed: ${(err as Error).message}`);
  process.exitCode = 1;
} finally {
  await db.end();
}
