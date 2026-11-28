import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { copyFile, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import type pg from "pg";
import { buildApp } from "../../src/app.js";
import { createBackups, type Backups } from "../../src/backup/index.js";
import { needsPreMigrationBackup } from "../../src/db/migrate.js";
import { fakeClock } from "../helpers/clock.js";
import { closeDb, dbSkip, resetDb, testDb } from "../helpers/db.js";
import { pgBinDir, pgToolsSkip } from "../helpers/pg-tools.js";
import { at, config, makeWorld, type World } from "../helpers/world.js";

const MIGRATIONS = fileURLToPath(new URL("../../migrations", import.meta.url));

describe("pre-migration check", { skip: dbSkip }, () => {
  let db: pg.Pool;
  before(async () => (db = await testDb()));
  after(() => closeDb());

  test("skips when nothing is pending or nothing was ever applied; fires when a new file is pending", async () => {
    assert.equal(await needsPreMigrationBackup(db, MIGRATIONS), false);
    const dir = await mkdtemp(path.join(tmpdir(), "tala-mig-"));
    try {
      for (const f of await readdir(MIGRATIONS)) await copyFile(path.join(MIGRATIONS, f), path.join(dir, f));
      await copyFile(path.join(MIGRATIONS, (await readdir(MIGRATIONS)).sort()[0]), path.join(dir, "9999_new.sql"));
      assert.equal(await needsPreMigrationBackup(db, dir), true);

      const c = await db.connect();
      try {
        await c.query("BEGIN");
        await c.query("DELETE FROM schema_migrations");
        assert.equal(await needsPreMigrationBackup(c, dir), false);
      } finally {
        await c.query("ROLLBACK");
        c.release();
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("backup and restore against real PostgreSQL", { skip: dbSkip || pgToolsSkip }, () => {
  let db: pg.Pool;
  let w: World;
  let dir: string;
  let backups: Backups;
  const key = randomBytes(32);
  const clock = fakeClock(at("08:00"));

  before(async () => (db = await testDb()));
  beforeEach(async () => {
    await resetDb(db);
    w = await makeWorld(db);
    dir = await mkdtemp(path.join(tmpdir(), "tala-bk-"));
    backups = createBackups({ db, databaseUrl: process.env.TEST_DATABASE_URL!, dir, key, labTz: "Asia/Manila", clock, pgBinDir });
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));
  after(() => closeDb());

  const names = async () => (await db.query<{ f_name: string }>("SELECT f_name FROM users ORDER BY f_name")).rows.map((r) => r.f_name);
  const migrations = async () => (await db.query<{ name: string }>("SELECT name FROM schema_migrations ORDER BY name")).rows.map((r) => r.name);

  test("back up, mutate, restore: data matches and the file holds no readable PII", async () => {
    const before = await names();
    const b = await backups.create("manual");
    assert.match(b.name, /^tala-20261116-080000-manual\.dump\.enc$/);
    assert.ok(!(await readFile(path.join(dir, b.name))).includes(Buffer.from("ana@t.test")));
    const runs = JSON.parse(await readFile(path.join(dir, "last-run.json"), "utf8"));
    assert.equal(runs.manual.ok, true);

    await db.query("DELETE FROM class_enrollments");
    await db.query("UPDATE users SET f_name = 'Changed' WHERE email = 'ana@t.test'");
    await backups.restore(path.join(dir, b.name));

    assert.deepEqual(await names(), before);
    assert.ok(Number((await db.query("SELECT count(*) FROM class_enrollments")).rows[0].count) > 0);
    const audit = await db.query("SELECT actor_id, target_id, details FROM audit_logs WHERE action = 'RESTORE_PERFORMED'");
    assert.equal(audit.rows.length, 1);
    assert.equal(audit.rows[0].actor_id, null);
    assert.deepEqual(audit.rows[0].details, { file: b.name, source: "terminal" });
    // The audit trigger survived the restore.
    await assert.rejects(db.query("DELETE FROM audit_logs"));
  });

  test("restore after a bad migration removes the new table and rewinds schema_migrations", async () => {
    const before = await migrations();
    const b = await backups.create("pre-migration");
    await db.query("CREATE TYPE bad_kind AS ENUM ('a'); CREATE TABLE bad_table (id SERIAL PRIMARY KEY, user_id UUID REFERENCES users(id), k bad_kind)");
    await db.query("INSERT INTO schema_migrations (name) VALUES ('9999_bad.sql')");
    await backups.restore(path.join(dir, b.name));
    assert.equal((await db.query("SELECT to_regclass('public.bad_table') AS t")).rows[0].t, null);
    assert.equal((await db.query("SELECT 1 FROM pg_type WHERE typname = 'bad_kind'")).rows.length, 0);
    assert.deepEqual(await migrations(), before);
  });

  test("a held lock gives BACKUP_IN_PROGRESS and is not recorded as a failure", async () => {
    const c = await db.connect();
    try {
      await c.query("SELECT pg_advisory_lock(727002)");
      await assert.rejects(backups.create("manual"), { code: "BACKUP_IN_PROGRESS" });
      await assert.rejects(readFile(path.join(dir, "last-run.json")), { code: "ENOENT" });
    } finally {
      await c.query("SELECT pg_advisory_unlock(727002)");
      c.release();
    }
  });

  test("wrong key: restore refuses before touching the database", async () => {
    const b = await backups.create("manual");
    const other = createBackups({ db, databaseUrl: process.env.TEST_DATABASE_URL!, dir, key: randomBytes(32), labTz: "Asia/Manila", clock, pgBinDir });
    await db.query("UPDATE users SET f_name = 'Kept' WHERE email = 'ana@t.test'");
    await assert.rejects(other.restore(path.join(dir, b.name)), /failed to decrypt/);
    assert.ok((await names()).includes("Kept"));
  });

  test("admin routes: ADMIN-only, create and download are audited, bad names 404, system shows backup block", async () => {
    const app = await buildApp({ config: { ...config, backupKey: key, backupDir: dir, pgBinDir, databaseUrl: process.env.TEST_DATABASE_URL! }, db, clock, logger: false, mqtt: false, ticker: false, backupScheduler: false });
    try {
      const login = async (email: string) => (await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email, password: "password1" } })).json().token as string;
      const admin = { authorization: `Bearer ${await login("admin@t.test")}` };
      const cust = { authorization: `Bearer ${await login("cust@t.test")}` };

      for (const [method, url] of [["GET", "/api/v1/admin/backups"], ["POST", "/api/v1/admin/backups"], ["GET", "/api/v1/admin/backups/x/download"]] as const) {
        assert.equal((await app.inject({ method, url, headers: cust })).statusCode, 403, url);
      }

      const sys0 = (await app.inject({ method: "GET", url: "/api/v1/admin/system", headers: admin })).json();
      assert.deepEqual(sys0.backup, { enabled: true, last_success_at: null, last_attempt_ok: null, stale: true });

      const created = await app.inject({ method: "POST", url: "/api/v1/admin/backups", headers: admin });
      assert.equal(created.statusCode, 201);
      const name = created.json().name as string;

      const listed = (await app.inject({ method: "GET", url: "/api/v1/admin/backups", headers: admin })).json();
      assert.equal(listed.items[0].name, name);
      assert.equal(listed.last_run.manual.ok, true);

      const dl = await app.inject({ method: "GET", url: `/api/v1/admin/backups/${name}/download`, headers: admin });
      assert.equal(dl.statusCode, 200);
      assert.ok(dl.rawPayload.equals(await readFile(path.join(dir, name))));
      assert.match(String(dl.headers["content-disposition"]), new RegExp(name.replaceAll(".", "\\.")));

      for (const bad of ["last-run.json", "..%2F..%2Fetc%2Fpasswd", "tala-20200101-000000-manual.dump.enc"]) {
        assert.equal((await app.inject({ method: "GET", url: `/api/v1/admin/backups/${bad}/download`, headers: admin })).statusCode, 404, bad);
      }

      const sys = (await app.inject({ method: "GET", url: "/api/v1/admin/system", headers: admin })).json();
      assert.equal(sys.backup.last_attempt_ok, true);
      assert.equal(sys.backup.stale, false);

      const actions = (await db.query("SELECT action, target_type, target_id FROM audit_logs WHERE action LIKE 'BACKUP_%' ORDER BY occurred_at, action")).rows;
      assert.deepEqual(
        actions.map((r) => [r.action, r.target_type, r.target_id]).sort(),
        [["BACKUP_CREATED", "backup", name], ["BACKUP_DOWNLOADED", "backup", name]],
      );
    } finally {
      await app.close();
    }
  });
});
