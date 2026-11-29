import { fileURLToPath } from "node:url";
import { parseKey } from "./backup/crypto.js";

export interface Config {
  nodeEnv: string;
  port: number;
  host: string;
  databaseUrl: string;
  mqttUrl: string;
  mqttClientId: string;
  mqttUsername?: string;
  mqttPassword?: string;
  jwtSecret: string;
  rfidHmacSecret: string;
  kioskSecret: string;
  labTz: string;
  corsOrigins: string[];
  gitSha: string;
  /** null disables backups (dev/test); required in production. */
  backupKey: Buffer | null;
  backupDir: string;
  /** Folder with pg_dump/pg_restore 17; PATH when unset. */
  pgBinDir?: string;
}

const REQUIRED_IN_PRODUCTION = ["DATABASE_URL", "JWT_SECRET", "RFID_HMAC_SECRET", "KIOSK_SECRET", "BACKUP_ENCRYPTION_KEY"] as const;

// Repo-root ./backups for host runs (npm scripts run from backend/); the container sets BACKUP_DIR=/app/backups.
const DEFAULT_BACKUP_DIR = fileURLToPath(new URL("../../backups", import.meta.url));

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const prod = env.NODE_ENV === "production";
  if (prod) {
    const missing = REQUIRED_IN_PRODUCTION.filter((k) => !env[k]);
    if (missing.length) throw new Error(`missing env in production: ${missing.join(", ")}`);
  }
  return {
    nodeEnv: env.NODE_ENV ?? "development",
    port: Number(env.PORT ?? 3000),
    host: env.HOST ?? "0.0.0.0",
    databaseUrl: env.DATABASE_URL ?? "postgres://tala:tala@localhost:5432/tala",
    mqttUrl: env.MQTT_URL ?? "mqtt://localhost:1883",
    mqttClientId: env.MQTT_CLIENT_ID ?? "tala-backend",
    mqttUsername: env.MQTT_USERNAME,
    mqttPassword: env.MQTT_PASSWORD,
    jwtSecret: env.JWT_SECRET ?? "dev-jwt-secret-change-me",
    rfidHmacSecret: env.RFID_HMAC_SECRET ?? "dev-rfid-secret-change-me",
    kioskSecret: env.KIOSK_SECRET ?? "dev-kiosk-secret",
    labTz: env.LAB_TZ ?? "Asia/Manila",
    corsOrigins: (env.CORS_ORIGINS ?? "http://localhost:5173").split(",").map((s) => s.trim()).filter(Boolean),
    gitSha: env.APP_VERSION || env.GIT_SHA || "dev",
    backupKey: env.BACKUP_ENCRYPTION_KEY ? parseKey(env.BACKUP_ENCRYPTION_KEY) : null,
    backupDir: env.BACKUP_DIR || DEFAULT_BACKUP_DIR,
    pgBinDir: env.PG_BIN_DIR || undefined,
  };
}
