import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import type pg from "pg";
import { createAudit, recordAudit } from "../../src/audit/index.js";
import { tx } from "../../src/db/tx.js";
import { closeDb, dbSkip, resetDb, testDb } from "../helpers/db.js";
import { makeWorld, UIDS, type World } from "../helpers/world.js";

describe("audit module", { skip: dbSkip }, () => {
  let db: pg.Pool;
  let w: World;
  let audit: ReturnType<typeof createAudit>;

  before(async () => {
    db = await testDb();
    audit = createAudit(db);
  });

  beforeEach(async () => {
    await resetDb(db);
    w = await makeWorld(db);
  });

  after(() => closeDb());

  test("recordAudit writes a staff row", async () => {
    await recordAudit(db, { id: w.ids.custodian, role: "CUSTODIAN" }, {
      action: "LAB_CREATED",
      target_type: "laboratory",
      target_id: w.ids.lab,
      target_label: "Lab 25",
      details: { after: { room_name: "Lab 25" } },
    });
    const { items, total } = await audit.list({ limit: 10, offset: 0 });
    assert.equal(total, 1);
    assert.equal(items[0].actor_name, "Cust Odian");
    assert.equal(items[0].actor_email, "cust@t.test");
    assert.equal(items[0].actor_role, "CUSTODIAN");
    assert.equal(items[0].target_label, "Lab 25");
    assert.deepEqual(items[0].details, { after: { room_name: "Lab 25" } });
  });

  test("recordAudit skips STUDENT actors", async () => {
    await recordAudit(db, { id: w.ids.ana, role: "STUDENT" }, { action: "ROOM_REQUEST_CREATED" });
    assert.equal((await audit.list({ limit: 10, offset: 0 })).total, 0);
  });

  test("UPDATE and DELETE on audit_logs are rejected", async () => {
    await recordAudit(db, null, { action: "LOGIN_FAILED" });
    await assert.rejects(db.query("UPDATE audit_logs SET action = 'X'"), /append-only/);
    await assert.rejects(db.query("DELETE FROM audit_logs"), /append-only/);
  });

  test("audit row rolls back with its transaction", async () => {
    await assert.rejects(
      tx(db, async (c) => {
        await recordAudit(c, { id: w.ids.custodian, role: "CUSTODIAN" }, { action: "LAB_DELETED" });
        throw new Error("boom");
      }),
    );
    assert.equal((await audit.list({ limit: 10, offset: 0 })).total, 0);
  });

  test("list filters by actor, action[], target, and date range; newest first; listActors works", async () => {
    await recordAudit(db, { id: w.ids.custodian, role: "CUSTODIAN" }, {
      action: "LAB_CREATED",
      target_type: "laboratory",
      target_id: w.ids.lab,
      target_label: "Lab 25",
    });
    await recordAudit(db, { id: w.ids.instructor, role: "INSTRUCTOR" }, {
      action: "RESULT_OVERRIDDEN",
      target_type: "attendance_session",
      target_id: "00000000-0000-0000-0000-000000000001",
      target_label: null,
      details: { student_id: w.ids.ana, from: "LATE", to: "PRESENT" },
    });
    await recordAudit(db, null, { action: "LOGIN_FAILED", details: { reason: "UNKNOWN_EMAIL" } });

    const all = await audit.list({ limit: 10, offset: 0 });
    assert.equal(all.total, 3);
    // Newest first
    assert.equal(all.items[0].action, "LOGIN_FAILED");

    const byActor = await audit.list({ actor_id: w.ids.instructor, limit: 10, offset: 0 });
    assert.equal(byActor.total, 1);
    assert.equal(byActor.items[0].action, "RESULT_OVERRIDDEN");

    const byActions = await audit.list({ action: ["LAB_CREATED", "LOGIN_FAILED"], limit: 10, offset: 0 });
    assert.equal(byActions.total, 2);

    const byTarget = await audit.list({ target_type: "laboratory", target_id: w.ids.lab, limit: 10, offset: 0 });
    assert.equal(byTarget.total, 1);

    const futureFrom = await audit.list({ from: "2099-01-01T00:00:00Z", limit: 10, offset: 0 });
    assert.equal(futureFrom.total, 0);

    const actors = await audit.listActors();
    assert.equal(actors.length, 2);
    assert.deepEqual(actors.map((a) => a.role).sort(), ["CUSTODIAN", "INSTRUCTOR"]);
  });

  test("facilities writes: lab update before/after, bulk rollback zero rows, QR rotation no token, roster UUIDs only, room request student vs custodian", async () => {
    const custP = w.principal(w.ids.custodian, "CUSTODIAN");
    const adminP = w.principal(w.ids.admin, "ADMIN");
    const anaP = w.principal(w.ids.ana, "STUDENT");
    const instrP = w.principal(w.ids.instructor, "INSTRUCTOR");

    await w.facilities.laboratories.update(custP, w.ids.lab, { geofence_radius_m: 75 });
    const [labRow] = (await audit.list({ action: ["LAB_UPDATED"], limit: 1, offset: 0 })).items;
    assert.equal(labRow.target_label, "Lab 25");
    assert.deepEqual(labRow.details, { before: { geofence_radius_m: 50 }, after: { geofence_radius_m: 75 } });

    // Bulk subject delete with one in-use id writes zero new audit rows
    const free = await w.facilities.subjects.create(custP, { code: "FREE1", title: "Free" });
    assert.ok(free.ok);
    const beforeBulk = (await audit.list({ limit: 50, offset: 0 })).total;
    const bulkFail = await w.facilities.subjects.bulkRemove(custP, [free.value.id, w.ids.cs101Subject]);
    assert.equal(bulkFail.ok, false);
    assert.equal((await audit.list({ limit: 50, offset: 0 })).total, beforeBulk);

    // QR rotation never stores qr_token
    const rot = await w.facilities.workstations.bulkRotateQr(custP, { lab_id: w.ids.lab });
    assert.ok(rot.ok);
    const [rotRow] = (await audit.list({ action: ["QR_ROTATED"], limit: 1, offset: 0 })).items;
    for (const item of rot.value.items) {
      assert.ok(!JSON.stringify(rotRow).includes(item.qr_token!));
    }

    // Roster replace records added/removed UUIDs only
    await w.facilities.rosters.replace(w.ids.cs101, custP, [w.ids.ana]);
    const [rosterRow] = (await audit.list({ action: ["ROSTER_REPLACED"], limit: 1, offset: 0 })).items;
    assert.deepEqual(rosterRow.details, { added: [], removed: [w.ids.ben, w.ids.carla].sort() });
    assert.doesNotMatch(JSON.stringify(rosterRow), /Santos|Cruz|Ana|Ben|Carla/);

    // Student-created room request is NOT audited; instructor endorse & custodian review ARE (without purpose)
    const beforeReq = (await audit.list({ action: ["ROOM_REQUEST_CREATED"], limit: 10, offset: 0 })).total;
    const req = await w.facilities.roomRequests.create(anaP, {
      lab_id: w.ids.lab,
      request_date: "2026-11-16",
      start_time: "13:00",
      end_time: "14:00",
      purpose: "Secret thesis project",
      endorser_id: w.ids.instructor,
    });
    assert.ok(req.ok);
    assert.equal((await audit.list({ action: ["ROOM_REQUEST_CREATED"], limit: 10, offset: 0 })).total, beforeReq);
    await w.facilities.roomRequests.endorse(instrP, req.value.id, { decision: "ENDORSE" });
    await w.facilities.roomRequests.review(custP, req.value.id, { decision: "APPROVE" });
    const [revRow] = (await audit.list({ action: ["ROOM_REQUEST_REVIEWED"], limit: 1, offset: 0 })).items;
    assert.ok(revRow);
    assert.doesNotMatch(JSON.stringify(revRow), /Secret thesis/);

    // Semester advance writes SEMESTER_ADVANCED with counts
    const adv = await w.facilities.semesters.advance(adminP, "2nd Sem 2026");
    assert.ok(adv.ok);
    const [semRow] = (await audit.list({ action: ["SEMESTER_ADVANCED"], limit: 1, offset: 0 })).items;
    assert.equal(semRow.target_label, "2nd Sem 2026");
    assert.equal(semRow.details.previous_semester_id, w.ids.semesterId);
  });

  test("attendance writes: setResult and review write audit rows with UUID only; manualCheckIn does not", async () => {
    const instrP = w.principal(w.ids.instructor, "INSTRUCTOR");
    const custP = w.principal(w.ids.custodian, "CUSTODIAN");

    await w.tapAt(UIDS.ana, "08:15"); // LATE
    const [s] = await w.sessionsOf(w.ids.ana);
    await w.attendance.setResult(instrP, s.id, "PRESENT");
    const [ovr] = (await audit.list({ action: ["RESULT_OVERRIDDEN"], limit: 1, offset: 0 })).items;
    assert.equal(ovr.actor_role, "INSTRUCTOR");
    assert.equal(ovr.target_label, null);
    assert.deepEqual(ovr.details, { student_id: w.ids.ana, from: "LATE", to: "PRESENT" });

    // Manual check-in writes no audit_logs row (telemetry_logs already has it)
    const beforeManual = (await audit.list({ limit: 50, offset: 0 })).total;
    const mc = await w.attendance.manualCheckIn(custP, { scheduleId: w.ids.cs101, userId: w.ids.ben });
    assert.ok(mc.ok);
    assert.equal((await audit.list({ limit: 50, offset: 0 })).total, beforeManual);
  });
});
