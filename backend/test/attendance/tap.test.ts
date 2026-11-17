import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApp } from "../../src/app.js";
import { createAttendance } from "../../src/attendance/index.js";

const silent = { info() {}, warn() {} };
const clock = { now: () => new Date("2026-11-17T00:00:00.000Z") };
const make = () => createAttendance({ clock, log: silent });

test("tap uppercases a valid UID and stamps the clock time", () => {
  const a = make();
  const r = a.tap({ deviceId: "esp32-01", rawUid: "04a1b2c3" });
  assert.deepEqual(r, { ok: true, value: { deviceId: "esp32-01", uid: "04A1B2C3", receivedAt: "2026-11-17T00:00:00.000Z" } });
});

test("tap rejects an invalid UID and stores nothing", () => {
  const a = make();
  assert.deepEqual(a.tap({ deviceId: "d", rawUid: "xyz" }), { ok: false, error: "invalid_uid" });
  assert.equal(a.latestScan(), undefined);
});

test("recentScans is newest first and keeps only the last 100", () => {
  const a = make();
  for (let i = 0; i < 101; i++) a.tap({ deviceId: "d", rawUid: i.toString(16).padStart(8, "0") });
  const all = a.recentScans(500);
  assert.equal(all.length, 100);
  assert.equal(all[0].uid, "00000064");
  assert.equal(all.at(-1)?.uid, "00000001");
});

test("health and dev scan routes respond (no broker)", async () => {
  const app = await buildApp({ logger: false, mqtt: false });
  assert.equal((await app.inject("/api/health")).statusCode, 200);
  assert.equal((await app.inject("/api/v1/dev/scans/latest")).statusCode, 404);
  assert.equal((await app.inject("/api/v1/dev/scans?limit=0")).statusCode, 400);
  await app.close();
});
