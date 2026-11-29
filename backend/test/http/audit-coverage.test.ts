import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import type pg from "pg";
import { buildApp } from "../../src/app.js";
import { createAudit, type AuditAction } from "../../src/audit/index.js";
import { closeDb, dbSkip, resetDb, testDb } from "../helpers/db.js";
import { fakeClock } from "../helpers/clock.js";
import { at, config, makeWorld, UIDS, type World } from "../helpers/world.js";

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

const AUDITED: Record<string, AuditAction[]> = {
  "POST /api/v1/auth/change-password": ["PASSWORD_CHANGED"],
  "POST /api/v1/users": ["USER_CREATED"],
  "PATCH /api/v1/users/:id": ["USER_UPDATED", "USER_ACTIVATED", "USER_DEACTIVATED"],
  "DELETE /api/v1/users/:id": ["USER_DELETED"],
  "POST /api/v1/users/bulk": ["USER_ACTIVATED", "USER_DEACTIVATED", "USER_DELETED", "USER_UPDATED"],
  "POST /api/v1/users/import": ["USERS_IMPORTED"],
  "POST /api/v1/users/:id/rfid": ["RFID_BOUND"],
  "DELETE /api/v1/users/:id/rfid": ["RFID_UNBOUND"],
  "POST /api/v1/users/:id/rfid/block": ["RFID_BLOCKED"],
  "DELETE /api/v1/users/:id/rfid/block": ["RFID_UNBLOCKED"],
  "POST /api/v1/users/:id/reset-password": ["PASSWORD_RESET"],
  "POST /api/v1/enrollment-batches": ["BATCH_CREATED"],
  "PATCH /api/v1/enrollment-batches/:id": ["BATCH_UPDATED"],
  "DELETE /api/v1/enrollment-batches/:id": ["BATCH_DELETED"],
  "POST /api/v1/enrollment-batches/:id/enroll-schedules": ["BATCH_SCHEDULES_ENROLLED"],
  "POST /api/v1/kiosks": ["KIOSK_CREATED"],
  "PATCH /api/v1/kiosks/:kiosk_id": ["KIOSK_RENAMED"],
  "DELETE /api/v1/kiosks/:kiosk_id": ["KIOSK_DELETED"],
  "POST /api/v1/laboratories": ["LAB_CREATED"],
  "PATCH /api/v1/laboratories/:id": ["LAB_UPDATED"],
  "DELETE /api/v1/laboratories/:id": ["LAB_DELETED"],
  "POST /api/v1/laboratories/import": ["LABS_IMPORTED"],
  "POST /api/v1/workstations": ["WORKSTATION_CREATED"],
  "POST /api/v1/workstations/batch": ["WORKSTATION_CREATED"],
  "PATCH /api/v1/workstations/:id": ["WORKSTATION_UPDATED", "QR_ROTATED"],
  "DELETE /api/v1/workstations/:id": ["WORKSTATION_DELETED"],
  "POST /api/v1/workstations/bulk-rotate": ["QR_ROTATED"],
  "POST /api/v1/semesters/advance": ["SEMESTER_ADVANCED"],
  "POST /api/v1/class-schedules": ["SCHEDULE_CREATED"],
  "PATCH /api/v1/class-schedules/:id": ["SCHEDULE_UPDATED"],
  "DELETE /api/v1/class-schedules/:id": ["SCHEDULE_DELETED"],
  "POST /api/v1/class-schedules/bulk": ["SCHEDULE_DELETED"],
  "PUT /api/v1/class-schedules/:id/roster": ["ROSTER_REPLACED"],
  "POST /api/v1/subjects": ["SUBJECT_CREATED"],
  "PATCH /api/v1/subjects/:id": ["SUBJECT_UPDATED"],
  "DELETE /api/v1/subjects/:id": ["SUBJECT_DELETED"],
  "POST /api/v1/subjects/bulk": ["SUBJECT_DELETED"],
  "POST /api/v1/subjects/import": ["SUBJECTS_IMPORTED"],
  "POST /api/v1/sections": ["SECTION_CREATED"],
  "PATCH /api/v1/sections/:id": ["SECTION_UPDATED"],
  "DELETE /api/v1/sections/:id": ["SECTION_DELETED"],
  "POST /api/v1/sections/bulk": ["SECTION_DELETED"],
  "POST /api/v1/sections/import": ["SECTIONS_IMPORTED"],
  "PUT /api/v1/sections/:id/students": ["SECTION_MEMBERS_REPLACED"],
  "POST /api/v1/room-use-requests": ["ROOM_REQUEST_CREATED"],
  "POST /api/v1/room-use-requests/:id/endorse": ["ROOM_REQUEST_ENDORSED"],
  "POST /api/v1/room-use-requests/:id/review": ["ROOM_REQUEST_REVIEWED"],
  "POST /api/v1/room-use-requests/:id/cancel": ["ROOM_REQUEST_CANCELLED"],
  "PATCH /api/v1/attendance-sessions/:id": ["SESSION_REVIEWED", "RESULT_OVERRIDDEN"],
  "POST /api/v1/attendance-sessions/bulk": ["SESSION_REVIEWED", "RESULT_OVERRIDDEN"],
  "POST /api/v1/admin/backups": ["BACKUP_CREATED"],
};

const EXEMPT: Record<string, string> = {
  "POST /api/v1/auth/login": "audited inside identity.login (LOGIN_SUCCEEDED / LOGIN_FAILED)",
  "POST /api/v1/iot/telemetry": "kiosk batch, recorded in telemetry_logs",
  "POST /api/v1/attendance-sessions/manual": "recorded in telemetry_logs (MANUAL_OVERRIDE)",
  "POST /api/v1/students/resolve": "read-only lookup",
};

describe("audit coverage guard", { skip: dbSkip }, () => {
  let db: pg.Pool;
  let w: World;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let writeRoutes: string[];
  let audit: ReturnType<typeof createAudit>;

  before(async () => {
    db = await testDb();
    audit = createAudit(db);
  });

  beforeEach(async () => {
    await resetDb(db);
    w = await makeWorld(db);
    writeRoutes = [];
    app = await buildApp({
      config,
      db,
      clock: fakeClock(at("08:00")),
      logger: false,
      mqtt: false,
      ticker: false,
      beforeRoutes(a) {
        a.addHook("onRoute", (opts) => {
          const methods = Array.isArray(opts.method) ? opts.method : [opts.method];
          for (const m of methods) {
            if (WRITE_METHODS.has(m)) writeRoutes.push(`${m} ${opts.url}`);
          }
        });
      },
    });
    await app.ready();
  });

  afterEach(async () => {
    await app?.close();
  });

  after(() => closeDb());

  test("every write route is in exactly one of AUDITED or EXEMPT", () => {
    assert.ok(writeRoutes.length > 0);
    for (const r of writeRoutes) {
      assert.ok((r in AUDITED) !== (r in EXEMPT), `${r} must be in exactly one of AUDITED or EXEMPT`);
    }
    const known = new Set(writeRoutes);
    for (const r of [...Object.keys(AUDITED), ...Object.keys(EXEMPT)]) {
      assert.ok(known.has(r), `stale route in audit coverage map: ${r}`);
    }
  });

  test("representative sample across modules writes the expected audit actions", async () => {
    const login = async (email: string) =>
      (await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email, password: "password1" } })).json().token as string;
    const custTok = await login("cust@t.test");
    const instrTok = await login("gil@t.test");
    const adminTok = await login("admin@t.test");

    const r1 = await app.inject({
      method: "POST",
      url: "/api/v1/laboratories",
      headers: { authorization: `Bearer ${custTok}` },
      payload: { room_name: "Lab Sample", location_lat: 7.86, location_lng: 125.05 },
    });
    assert.equal(r1.statusCode, 201);

    const r2 = await app.inject({
      method: "PATCH",
      url: `/api/v1/users/${w.ids.ana}`,
      headers: { authorization: `Bearer ${custTok}` },
      payload: { f_name: "Ana Marie" },
    });
    assert.equal(r2.statusCode, 200);

    const r3 = await app.inject({
      method: "PUT",
      url: `/api/v1/class-schedules/${w.ids.cs101}/roster`,
      headers: { authorization: `Bearer ${instrTok}` },
      payload: { user_ids: [w.ids.ana, w.ids.ben] },
    });
    assert.equal(r3.statusCode, 200);

    await w.tapAt(UIDS.ana, "08:15");
    const [sess] = await w.sessionsOf(w.ids.ana);
    const r4 = await app.inject({
      method: "PATCH",
      url: `/api/v1/attendance-sessions/${sess.id}`,
      headers: { authorization: `Bearer ${instrTok}` },
      payload: { action: "set_result", result: "PRESENT" },
    });
    assert.equal(r4.statusCode, 200);

    // Close Ana's live session before semester advance
    await db.query("UPDATE attendance_sessions SET status = 'COMPLETED' WHERE id = $1", [sess.id]);
    const r5 = await app.inject({
      method: "POST",
      url: "/api/v1/semesters/advance",
      headers: { authorization: `Bearer ${adminTok}` },
      payload: { name: "Next Term" },
    });
    assert.equal(r5.statusCode, 201);

    const { items } = await audit.list({ limit: 50, offset: 0 });
    const actions = new Set(items.map((i) => i.action));
    for (const expected of ["LAB_CREATED", "USER_UPDATED", "ROSTER_REPLACED", "RESULT_OVERRIDDEN", "SEMESTER_ADVANCED"] as const) {
      assert.ok(actions.has(expected), `expected ${expected} in audit log`);
    }
  });
});
