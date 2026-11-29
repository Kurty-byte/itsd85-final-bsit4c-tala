import { spawn } from "node:child_process";
import { createReadStream, createWriteStream, type ReadStream } from "node:fs";
import { mkdir, mkdtemp, open, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { recordAudit } from "../audit/index.js";
import type { Db } from "../db/pool.js";
import type { Clock } from "../shared/clock.js";
import { decryptFile, encryptStream } from "./crypto.js";
import { backupName, localParts, parseName, pickExpired, type BackupKind } from "./files.js";

export { BACKUP_KINDS, type BackupKind } from "./files.js";

/** One backup or restore at a time across the server, the terminal CLI, and the pre-migration hook. */
const LOCK_KEY = 727002;
const NIGHTLY_HOUR = 2;
const NIGHTLY_RETRY_MS = 60 * 60_000;
const STALE_MS = 26 * 60 * 60_000;
const LAST_RUN = "last-run.json";

export type BackupErrorCode = "BACKUP_IN_PROGRESS" | "BACKUP_FAILED" | "BACKUP_DISABLED";

export class BackupError extends Error {
  constructor(
    readonly code: BackupErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export interface RunRecord {
  kind: BackupKind;
  started_at: string;
  finished_at: string;
  ok: boolean;
  file?: string;
  size_bytes?: number;
  error?: string;
}

export interface BackupItem {
  name: string;
  kind: BackupKind;
  created_at: string;
  size_bytes: number;
}

export interface BackupDeps {
  db: Db;
  databaseUrl: string;
  dir: string;
  /** null: backups disabled (dev/test without BACKUP_ENCRYPTION_KEY). */
  key: Buffer | null;
  labTz: string;
  clock: Clock;
  /** Folder holding pg_dump/pg_restore; PATH when unset. */
  pgBinDir?: string;
}

/** libpq env from a DSN, so the password never shows up in argv (`ps`). */
function pgEnv(databaseUrl: string): NodeJS.ProcessEnv {
  const u = new URL(databaseUrl);
  return {
    ...process.env,
    PGHOST: u.hostname,
    PGPORT: u.port || "5432",
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: decodeURIComponent(u.pathname.slice(1)),
  };
}

export function createBackups(deps: BackupDeps) {
  const { db, dir, key, labTz, clock } = deps;
  const bin = (name: string) => (deps.pgBinDir ? path.join(deps.pgBinDir, name) : name);
  const env = () => pgEnv(deps.databaseUrl);

  async function readRuns(): Promise<Partial<Record<BackupKind, RunRecord>>> {
    try {
      return JSON.parse(await readFile(path.join(dir, LAST_RUN), "utf8"));
    } catch {
      return {};
    }
  }

  async function recordRun(r: RunRecord) {
    const runs = { ...(await readRuns()), [r.kind]: r };
    const tmp = path.join(dir, `${LAST_RUN}.tmp`);
    await writeFile(tmp, JSON.stringify(runs, null, 2));
    await rename(tmp, path.join(dir, LAST_RUN));
  }

  async function list(): Promise<BackupItem[]> {
    const names = await readdir(dir).catch((err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") return [] as string[];
      throw err;
    });
    const items: BackupItem[] = [];
    for (const f of names.map(parseName)) {
      if (!f) continue;
      const s = await stat(path.join(dir, f.name)).catch(() => null);
      if (s) items.push({ name: f.name, kind: f.kind, created_at: s.mtime.toISOString(), size_bytes: s.size });
    }
    return items.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  }

  /** Runs `fn` holding the cross-process advisory lock on one pinned connection (the lock is session-scoped). */
  async function withLock<T>(fn: (c: import("pg").PoolClient) => Promise<T>): Promise<T> {
    const c = await db.connect();
    try {
      const { rows } = await c.query<{ ok: boolean }>("SELECT pg_try_advisory_lock($1) AS ok", [LOCK_KEY]);
      if (!rows[0].ok) throw new BackupError("BACKUP_IN_PROGRESS", "another backup or restore is running");
      try {
        return await fn(c);
      } finally {
        await c.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]).catch(() => {});
      }
    } finally {
      c.release();
    }
  }

  async function cleanup() {
    const files = (await readdir(dir)).map(parseName).filter((f) => f !== null);
    for (const name of pickExpired(files)) await rm(path.join(dir, name), { force: true });
  }

  async function dump(k: Buffer, kind: BackupKind): Promise<BackupItem> {
    const started = clock.now();
    const name = backupName(kind, started, labTz);
    const final = path.join(dir, name);
    const part = `${final}.part`;
    const child = spawn(bin("pg_dump"), ["--format=custom"], { env: env(), stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (d: Buffer) => {
      if (stderr.length < 2000) stderr += d.toString();
    });
    const exited = new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
    exited.catch(() => {}); // awaited below; avoid an unhandled rejection if pipeline throws first
    try {
      await pipeline(child.stdout, encryptStream(k), createWriteStream(part, { mode: 0o600, flags: "wx" }));
      const code = await exited;
      if (code !== 0) throw new Error(stderr.trim() || `pg_dump exited with code ${code}`);
      const fh = await open(part, "r+");
      await fh.sync();
      await fh.close();
      await rename(part, final);
    } catch (err) {
      child.kill();
      await rm(part, { force: true });
      const error = (err as Error).message.slice(0, 2000);
      await recordRun({ kind, started_at: started.toISOString(), finished_at: clock.now().toISOString(), ok: false, error }).catch(() => {});
      throw new BackupError("BACKUP_FAILED", error);
    }
    const s = await stat(final);
    await recordRun({ kind, started_at: started.toISOString(), finished_at: clock.now().toISOString(), ok: true, file: name, size_bytes: s.size });
    await cleanup();
    return { name, kind, created_at: s.mtime.toISOString(), size_bytes: s.size };
  }

  function requireKey(): Buffer {
    if (!key) throw new BackupError("BACKUP_DISABLED", "BACKUP_ENCRYPTION_KEY is not set");
    return key;
  }

  /** Next 02:00 in LAB_TZ. shortcut: uses today's UTC offset, off by the DST shift on change days; fine for Asia/Manila. */
  function nextNightlyAt(now: Date): Date {
    const s = localParts(now, labTz).stamp; // YYYYMMDD-HHmmss
    const [y, m, d, hh, mm, ss] = [s.slice(0, 4), s.slice(4, 6), s.slice(6, 8), s.slice(9, 11), s.slice(11, 13), s.slice(13, 15)].map(Number);
    const offset = Date.UTC(y, m - 1, d, hh, mm, ss) - Math.floor(now.getTime() / 1000) * 1000;
    let at = Date.UTC(y, m - 1, d, NIGHTLY_HOUR) - offset;
    if (at <= now.getTime()) at += 86_400_000;
    return new Date(at);
  }

  return {
    enabled: key !== null,

    /** Dumps, encrypts, records the run, and prunes old files. Throws BackupError. */
    async create(kind: BackupKind): Promise<BackupItem> {
      const k = requireKey();
      await mkdir(dir, { recursive: true });
      return withLock(() => dump(k, kind));
    },

    list,

    /** Read stream of one backup, or null for an unknown or malformed name. */
    async open(name: string): Promise<{ stream: ReadStream; size: number } | null> {
      if (!parseName(name)) return null;
      const file = path.join(dir, name);
      const s = await stat(file).catch(() => null);
      return s?.isFile() ? { stream: createReadStream(file), size: s.size } : null;
    },

    /** True when it is past 02:00 LAB_TZ, today has no nightly file, and no nightly attempt started in the last hour. */
    async nightlyDue(now: Date): Promise<boolean> {
      if (!key) return false;
      const today = localParts(now, labTz);
      if (today.hour < NIGHTLY_HOUR) return false;
      if ((await list()).some((b) => b.kind === "nightly" && parseName(b.name)?.local_date === today.date)) return false;
      const last = (await readRuns()).nightly;
      return !last || now.getTime() - new Date(last.started_at).getTime() >= NIGHTLY_RETRY_MS;
    },

    /** Backup block for System Health and the backups page. */
    async status(now: Date) {
      if (!key) return { enabled: false as const };
      const [items, runs] = await Promise.all([list(), readRuns()]);
      const lastSuccess = items[0]?.created_at ?? null;
      const latest = Object.values(runs).sort((a, b) => (a.started_at < b.started_at ? 1 : -1))[0];
      return {
        enabled: true as const,
        last_success_at: lastSuccess,
        last_attempt_ok: latest ? latest.ok : null,
        stale: !lastSuccess || now.getTime() - new Date(lastSuccess).getTime() > STALE_MS,
        next_nightly_at: nextNightlyAt(now).toISOString(),
        last_run: runs,
      };
    },

    /**
     * Terminal restore: verifies the whole file decrypts BEFORE touching the database, then wipes
     * `public` and restores in one transaction. Backend must be stopped. Audited with actor NULL.
     */
    async restore(file: string): Promise<void> {
      const k = requireKey();
      const tmp = await mkdtemp(path.join(tmpdir(), "tala-restore-"));
      const plain = path.join(tmp, "restore.dump");
      try {
        await decryptFile(file, plain, k);
        await withLock(async (c) => {
          // A plain --clean only drops objects in the dump; tables a bad migration added would survive.
          await c.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
          const input = await open(plain, "r");
          try {
            const child = spawn(bin("pg_restore"), ["--no-owner", "--single-transaction", "--exit-on-error", `--dbname=${env().PGDATABASE}`], {
              env: env(),
              stdio: [input.fd, "inherit", "pipe"],
            });
            let stderr = "";
            child.stderr!.on("data", (d: Buffer) => {
              if (stderr.length < 4000) stderr += d.toString();
            });
            const code = await new Promise<number | null>((resolve, reject) => {
              child.once("error", reject);
              child.once("close", resolve);
            });
            if (code !== 0) throw new BackupError("BACKUP_FAILED", `pg_restore failed (database is now EMPTY, rerun the restore): ${stderr.trim() || `exit ${code}`}`);
          } finally {
            await input.close();
          }
        });
        const base = path.basename(file);
        await recordAudit(db, null, { action: "RESTORE_PERFORMED", target_type: "backup", target_id: base.slice(0, 64), details: { file: base, source: "terminal" } });
      } finally {
        await rm(tmp, { recursive: true, force: true });
      }
    },
  };
}

export type Backups = ReturnType<typeof createBackups>;
