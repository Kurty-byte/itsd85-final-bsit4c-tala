/**
 * Exports the live Fastify OpenAPI 3 specification to docs/03-api/openapi.yaml without needing PostgreSQL.
 * Usage: npm run openapi:export
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import type { Db } from "../src/db/pool.js";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OUT_PATH = path.join(ROOT, "docs", "03-api", "openapi.yaml");

const stubDb = { query: async () => ({ rows: [], rowCount: 0 }), end: async () => {} } as unknown as Db;
const config = loadConfig({ NODE_ENV: "test", JWT_SECRET: "export", KIOSK_SECRET: "export" });

const app = await buildApp({ config, db: stubDb, logger: false, mqtt: false, ticker: false, backupScheduler: false });
await app.ready();

const yaml = app.swagger({ yaml: true });
mkdirSync(path.dirname(OUT_PATH), { recursive: true });
writeFileSync(OUT_PATH, yaml, "utf8");
await app.close();

console.log(`Exported OpenAPI 3 spec to ${path.relative(ROOT, OUT_PATH)} (${yaml.split("\n").length} lines)`);
