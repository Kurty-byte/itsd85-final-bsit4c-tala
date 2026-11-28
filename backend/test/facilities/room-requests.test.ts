import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import type pg from "pg";
import { closeDb, dbSkip, resetDb, testDb } from "../helpers/db.js";
import { at, makeWorld, MONDAY, type World } from "../helpers/world.js";

describe("room use requests", { skip: dbSkip }, () => {
  let db: pg.Pool;
  let w: World;

  before(async () => { db = await testDb(); });
  after(closeDb);
  beforeEach(async () => {
    await resetDb(db);
    w = await makeWorld(db);
  });

  test("student lifecycle: create -> endorse -> custodian approve (stamp + auto-reject conflict) + RBAC", async () => {
    const ana = { id: w.ids.ana, role: "STUDENT" as const };
    const ben = { id: w.ids.ben, role: "STUDENT" as const };
    const inst = { id: w.ids.instructor, role: "INSTRUCTOR" as const };
    const otherInst = { id: w.ids.otherInstructor, role: "INSTRUCTOR" as const };
    const cust = { id: w.ids.custodian, role: "CUSTODIAN" as const };

    // Monday 08:00-12:00 is scheduled (CS101 08-10, CS102 10-12), so 09:00-11:00 conflicts.
    const conflict = await w.facilities.roomRequests.create(ana, {
      lab_id: w.ids.lab,
      request_date: MONDAY,
      start_time: "09:00",
      end_time: "11:00",
      purpose: "Capstone dry run",
      endorser_id: w.ids.instructor,
    });
    assert.ok(!conflict.ok && conflict.error.code === "SLOT_CONFLICT");

    // 13:00-15:00 on Monday is unscheduled -> allowed; two pending requests can coexist.
    const r1 = await w.facilities.roomRequests.create(ana, {
      lab_id: w.ids.lab,
      request_date: MONDAY,
      start_time: "13:00",
      end_time: "15:00",
      purpose: "Capstone dry run",
      endorser_id: w.ids.instructor,
    });
    assert.ok(r1.ok && r1.value.status === "PENDING_ENDORSEMENT");

    const r2 = await w.facilities.roomRequests.create(ben, {
      lab_id: w.ids.lab,
      request_date: MONDAY,
      start_time: "14:00",
      end_time: "16:00",
      purpose: "Group practice",
      endorser_id: w.ids.instructor,
    });
    assert.ok(r2.ok && r2.value.status === "PENDING_ENDORSEMENT");

    // Custodian cannot approve before instructor endorsement.
    const earlyReview = await w.facilities.roomRequests.review(cust, r1.value.id, { decision: "APPROVE" });
    assert.ok(!earlyReview.ok && earlyReview.error.code === "INVALID_STATE");

    // Non-assigned instructor cannot endorse.
    const wrongEndorser = await w.facilities.roomRequests.endorse(otherInst, r1.value.id, { decision: "ENDORSE" });
    assert.ok(!wrongEndorser.ok && wrongEndorser.error.code === "FORBIDDEN");

    // Assigned instructor endorses r1.
    const endorsed = await w.facilities.roomRequests.endorse(inst, r1.value.id, { decision: "ENDORSE", remark: "Verified" });
    assert.ok(endorsed.ok && endorsed.value.status === "PENDING_CUSTODIAN_APPROVAL" && endorsed.value.endorsed_at !== null);

    // Custodian approves r1 -> generates permission_code & auto-rejects overlapping pending r2.
    const approved = await w.facilities.roomRequests.review(cust, r1.value.id, { decision: "APPROVE", remark: "Key at desk" });
    assert.ok(approved.ok);
    assert.equal(approved.value.status, "APPROVED");
    assert.ok(approved.value.permission_code?.startsWith("RUR-2026-"));
    assert.equal(approved.value.custodian_id, w.ids.custodian);

    const r2After = await w.facilities.roomRequests.getById(ben, r2.value.id);
    assert.ok(r2After.ok && r2After.value.status === "REJECTED");
    assert.equal(r2After.value.custodian_remark, "Slot approved for another request");

    // Student cannot read another student's request.
    const forbidden = await w.facilities.roomRequests.getById(ben, r1.value.id);
    assert.ok(!forbidden.ok && forbidden.error.code === "FORBIDDEN");
  });

  test("instructor request skips endorsement; decline requires remark; cancel blocked after start", async () => {
    const ana = { id: w.ids.ana, role: "STUDENT" as const };
    const inst = { id: w.ids.instructor, role: "INSTRUCTOR" as const };
    const cust = { id: w.ids.custodian, role: "CUSTODIAN" as const };

    // Instructor submits directly to PENDING_CUSTODIAN_APPROVAL.
    const instReq = await w.facilities.roomRequests.create(inst, {
      lab_id: w.ids.lab,
      request_date: MONDAY,
      start_time: "13:00",
      end_time: "14:00",
      purpose: "Make-up exam",
    });
    assert.ok(instReq.ok && instReq.value.status === "PENDING_CUSTODIAN_APPROVAL");

    // Student request declined by instructor -> terminal REJECTED.
    const stuReq = await w.facilities.roomRequests.create(ana, {
      lab_id: w.ids.lab,
      request_date: MONDAY,
      start_time: "15:00",
      end_time: "16:00",
      purpose: "Study",
      endorser_id: w.ids.instructor,
    });
    assert.ok(stuReq.ok);

    const noRemark = await w.facilities.roomRequests.endorse(inst, stuReq.value.id, { decision: "DECLINE" });
    assert.ok(!noRemark.ok && noRemark.error.code === "VALIDATION_ERROR");

    const declined = await w.facilities.roomRequests.endorse(inst, stuReq.value.id, { decision: "DECLINE", remark: "Need supervisor" });
    assert.ok(declined.ok && declined.value.status === "REJECTED" && declined.value.endorser_remark === "Need supervisor");

    // Approve instReq, then test cancellation before vs after start time.
    const approved = await w.facilities.roomRequests.review(cust, instReq.value.id, { decision: "APPROVE" });
    assert.ok(approved.ok);

    w.clock.set(at("13:00"));
    const tooLate = await w.facilities.roomRequests.cancel(inst, instReq.value.id);
    assert.ok(!tooLate.ok && tooLate.error.code === "SLOT_ALREADY_STARTED");

    w.clock.set(at("12:59"));
    const cancelled = await w.facilities.roomRequests.cancel(inst, instReq.value.id);
    assert.ok(cancelled.ok && cancelled.value.status === "CANCELLED" && cancelled.value.cancelled_at !== null);
  });

  test("concurrent custodian approvals for overlapping slots serialize per lab and approve at most one", async () => {
    const inst = { id: w.ids.instructor, role: "INSTRUCTOR" as const };
    const otherInst = { id: w.ids.otherInstructor, role: "INSTRUCTOR" as const };
    const cust = { id: w.ids.custodian, role: "CUSTODIAN" as const };

    const a = await w.facilities.roomRequests.create(inst, {
      lab_id: w.ids.lab,
      request_date: MONDAY,
      start_time: "13:00",
      end_time: "15:00",
      purpose: "Overlap A",
    });
    const b = await w.facilities.roomRequests.create(otherInst, {
      lab_id: w.ids.lab,
      request_date: MONDAY,
      start_time: "14:00",
      end_time: "16:00",
      purpose: "Overlap B",
    });
    assert.ok(a.ok && b.ok);

    const [resA, resB] = await Promise.all([
      w.facilities.roomRequests.review(cust, a.value.id, { decision: "APPROVE" }),
      w.facilities.roomRequests.review(cust, b.value.id, { decision: "APPROVE" }),
    ]);
    const okCount = [resA, resB].filter((r) => r.ok).length;
    assert.equal(okCount, 1, "only one overlapping request may be approved");
    const approvedRows = await db.query("SELECT id FROM room_use_requests WHERE status = 'APPROVED'");
    assert.equal(approvedRows.rowCount, 1);
  });
});
