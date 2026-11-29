import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createWriteStream } from "node:fs";
import { describe, test } from "node:test";
import { createBackups } from "../../src/backup/index.js";
import { decryptFile, encryptStream, parseKey } from "../../src/backup/crypto.js";
import { backupName, isoWeek, parseName, pickExpired, type BackupKind } from "../../src/backup/files.js";
import type { Db } from "../../src/db/pool.js";
import { fakeClock } from "../helpers/clock.js";

const TZ = "Asia/Manila";
const key = randomBytes(32);

async function tmp() {
  return mkdtemp(path.join(tmpdir(), "tala-backup-test-"));
}

async function encryptTo(file: string, data: Buffer, k = key) {
  await pipeline(Readable.from([data]), encryptStream(k), createWriteStream(file));
}

describe("backup encryption", () => {
  test("round trip, wrong key and tampered byte both fail and leave no output", async () => {
    const dir = await tmp();
    try {
      const data = randomBytes(200_000);
      const enc = path.join(dir, "a.enc");
      await encryptTo(enc, data);
      assert.ok(!(await readFile(enc)).includes(data.subarray(0, 64)));

      await decryptFile(enc, path.join(dir, "ok"), key);
      assert.ok((await readFile(path.join(dir, "ok"))).equals(data));

      await assert.rejects(decryptFile(enc, path.join(dir, "bad-key"), randomBytes(32)), /failed to decrypt/);
      await assert.rejects(readFile(path.join(dir, "bad-key")), { code: "ENOENT" });

      const bytes = await readFile(enc);
      bytes[1000] ^= 1;
      await writeFile(enc, bytes);
      await assert.rejects(decryptFile(enc, path.join(dir, "tampered"), key), /failed to decrypt/);
      await assert.rejects(readFile(path.join(dir, "tampered")), { code: "ENOENT" });

      await writeFile(path.join(dir, "junk"), "hello world, not a backup at all");
      await assert.rejects(decryptFile(path.join(dir, "junk"), path.join(dir, "x"), key), /not a Tala backup/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("parseKey wants 64 hex chars", () => {
    assert.equal(parseKey("ab".repeat(32)).length, 32);
    assert.throws(() => parseKey("abc"), /64 hex/);
    assert.throws(() => parseKey("zz".repeat(32)), /64 hex/);
  });
});

describe("backup file names", () => {
  test("name uses LAB_TZ wall time and parses back", () => {
    const name = backupName("nightly", new Date("2026-11-27T18:00:05Z"), TZ);
    assert.equal(name, "tala-20261128-020005-nightly.dump.enc");
    assert.deepEqual(parseName(name), { name, kind: "nightly", local_date: "2026-11-28", local_time: "02:00:05" });
  });

  test("rejects traversal and anything off-pattern", () => {
    for (const bad of ["../tala-20261128-020005-nightly.dump.enc", "tala-20261128-020005-nightly.dump.enc/../x", "tala-20261128-020005-other.dump.enc", "last-run.json", "tala-20261128-020005-manual.dump.enc.part"]) {
      assert.equal(parseName(bad), null, bad);
    }
  });

  test("ISO week", () => {
    assert.equal(isoWeek("2026-11-28"), "2026-W48");
    assert.equal(isoWeek("2027-01-01"), "2026-W53");
    assert.equal(isoWeek("2025-12-29"), "2026-W01");
  });
});

describe("retention", () => {
  const file = (kind: BackupKind, date: string, time = "020000") => parseName(`tala-${date.replaceAll("-", "")}-${time}-${kind}.dump.enc`)!;
  const day = (n: number) => new Date(Date.UTC(2026, 10, 28 - n)).toISOString().slice(0, 10);

  test("nightly keeps newest 7 plus newest of 4 ISO weeks; manual and pre-migration keep 5", () => {
    const nightly = Array.from({ length: 40 }, (_, i) => file("nightly", day(i)));
    const manual = Array.from({ length: 8 }, (_, i) => file("manual", day(i), "120000"));
    const pre = Array.from({ length: 2 }, (_, i) => file("pre-migration", day(i), "090000"));
    const expired = new Set(pickExpired([...nightly, ...manual, ...pre]));
    const kept = nightly.filter((f) => !expired.has(f.name)).map((f) => f.local_date);
    // 7 newest (Nov 22..28) + newest of weeks W47 (Nov 22, already kept), W46 (Nov 15), W45 (Nov 8): 4 weeks incl. W48.
    assert.deepEqual(kept, ["2026-11-28", "2026-11-27", "2026-11-26", "2026-11-25", "2026-11-24", "2026-11-23", "2026-11-22", "2026-11-15", "2026-11-08"]);
    assert.equal(manual.filter((f) => !expired.has(f.name)).length, 5);
    assert.ok(!expired.has(manual[0].name));
    assert.equal(pre.filter((f) => expired.has(f.name)).length, 0);
  });

  test("a single file of a kind is never deleted", () => {
    assert.deepEqual(pickExpired([file("nightly", "2025-01-01"), file("manual", "2024-01-01")]), []);
  });
});

describe("nightly schedule", () => {
  test("due once after 02:00 Manila, not before, not twice, and not again within the retry hour", async () => {
    const dir = await tmp();
    try {
      const clock = fakeClock("2026-11-28T01:59:00+08:00");
      const b = createBackups({ db: {} as Db, databaseUrl: "postgres://x@localhost/x", dir, key, labTz: TZ, clock });
      assert.equal(await b.nightlyDue(clock.now()), false);
      clock.set("2026-11-28T02:01:00+08:00");
      assert.equal(await b.nightlyDue(clock.now()), true);

      // Today's file exists (named in lab time): the next minute's check is a no-op.
      await writeFile(path.join(dir, backupName("nightly", clock.now(), TZ)), "x");
      clock.advanceMin(1);
      assert.equal(await b.nightlyDue(clock.now()), false);

      // Next day, a failed attempt 10 minutes ago blocks retries for an hour.
      await rm(path.join(dir, backupName("nightly", new Date("2026-11-28T02:01:00+08:00"), TZ)));
      clock.set("2026-11-29T02:10:00+08:00");
      await writeFile(path.join(dir, "last-run.json"), JSON.stringify({ nightly: { kind: "nightly", started_at: "2026-11-28T18:00:00Z", finished_at: "2026-11-28T18:00:01Z", ok: false, error: "x" } }));
      assert.equal(await b.nightlyDue(clock.now()), false);
      clock.set("2026-11-29T03:01:00+08:00");
      assert.equal(await b.nightlyDue(clock.now()), true);

      const s = await b.status(clock.now());
      assert.ok(s.enabled);
      assert.equal(s.next_nightly_at, "2026-11-29T18:00:00.000Z");
      assert.equal(s.last_attempt_ok, false);
      assert.equal(s.stale, true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("disabled without a key", async () => {
    const b = createBackups({ db: {} as Db, databaseUrl: "postgres://x@localhost/x", dir: "/nonexistent", key: null, labTz: TZ, clock: fakeClock("2026-11-28T03:00:00+08:00") });
    assert.equal(await b.nightlyDue(new Date()), false);
    assert.deepEqual(await b.status(new Date()), { enabled: false });
    await assert.rejects(b.create("manual"), { code: "BACKUP_DISABLED" });
  });
});
