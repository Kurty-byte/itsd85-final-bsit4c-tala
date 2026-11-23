import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import type pg from "pg";
import { closeDb, dbSkip, resetDb, testDb } from "../helpers/db.js";
import { at, makeWorld, MONDAY, ms, UIDS, type World } from "../helpers/world.js";

describe("room use request kiosk taps", { skip: dbSkip }, () => {
  let db: pg.Pool;
  let w: World;

  before(async () => { db = await testDb(); });
  after(closeDb);
  beforeEach(async () => {
    await resetDb(db);
    w = await makeWorld(db);
  });

  test("approved student & instructor room use requests log entry/exit without creating attendance_sessions", async () => {
    const ana = { id: w.ids.ana, role: "STUDENT" as const };
    const inst = { id: w.ids.instructor, role: "INSTRUCTOR" as const };
    const cust = { id: w.ids.custodian, role: "CUSTODIAN" as const };

    // Student request 13:00-15:00
    const stuReq = await w.facilities.roomRequests.create(ana, {
      lab_id: w.ids.lab,
      request_date: MONDAY,
      start_time: "13:00",
      end_time: "15:00",
      purpose: "Capstone dry run",
      endorser_id: w.ids.instructor,
    });
    assert.ok(stuReq.ok);
    await w.facilities.roomRequests.endorse(inst, stuReq.value.id, { decision: "ENDORSE" });
    await w.facilities.roomRequests.review(cust, stuReq.value.id, { decision: "APPROVE" });

    // Non-requester student Ben is rejected at 13:05
    w.clock.set(at("13:05"));
    const benTap = await w.attendance.tap({ kioskId: "lab-1", rawUid: UIDS.ben, recordedAtMs: ms("13:05"), mode: "LIVE" });
    assert.equal(benTap.status, "NO_SCHEDULE");
    assert.equal(benTap.lcd_line_2, "NO CLASS NOW");

    // Requester Ana taps in at 13:05 -> ROOM USE IN (idempotent duplicate returns same ack)
    const tapIn = await w.attendance.tap({ kioskId: "lab-1", rawUid: UIDS.ana, recordedAtMs: ms("13:05"), mode: "LIVE" });
    assert.equal(tapIn.status, "CHECKED_IN");
    assert.equal(tapIn.lcd_line_1, "ROOM USE IN");
    const dupTap = await w.attendance.tap({ kioskId: "lab-1", rawUid: UIDS.ana, recordedAtMs: ms("13:05"), mode: "LIVE" });
    assert.deepEqual(dupTap, tapIn);

    // Ana taps out at 14:20 -> ROOM USE OUT
    w.clock.set(at("14:20"));
    const tapOut = await w.attendance.tap({ kioskId: "lab-1", rawUid: UIDS.ana, recordedAtMs: ms("14:20"), mode: "LIVE" });
    assert.equal(tapOut.status, "CHECKED_OUT");
    assert.equal(tapOut.lcd_line_1, "ROOM USE OUT");

    // Verify 1 room_use_logs row and 0 attendance_sessions rows
    const detail = await w.facilities.roomRequests.getById(ana, stuReq.value.id);
    assert.ok(detail.ok && detail.value.logs?.length === 1 && detail.value.logs[0].time_out !== null);
    const sessCount = await db.query<{ count: string }>("SELECT count(*)::text AS count FROM attendance_sessions");
    assert.equal(Number(sessCount.rows[0].count), 0);

    // Instructor request 15:00-16:00 -> instructor card tap in/out works, outside window fails
    const instReq = await w.facilities.roomRequests.create(inst, {
      lab_id: w.ids.lab,
      request_date: MONDAY,
      start_time: "15:00",
      end_time: "16:00",
      purpose: "Equipment calibration",
    });
    assert.ok(instReq.ok);
    await w.facilities.roomRequests.review(cust, instReq.value.id, { decision: "APPROVE" });

    w.clock.set(at("14:30"));
    const tooEarly = await w.attendance.tap({ kioskId: "lab-1", rawUid: UIDS.prof, recordedAtMs: ms("14:30"), mode: "LIVE" });
    assert.equal(tooEarly.status, "NO_SCHEDULE");
    assert.equal(tooEarly.lcd_line_2, "NO ROOM REQUEST");

    w.clock.set(at("14:50"));
    const profIn = await w.attendance.tap({ kioskId: "lab-1", rawUid: UIDS.prof, recordedAtMs: ms("14:50"), mode: "LIVE" });
    assert.equal(profIn.status, "CHECKED_IN");
    assert.equal(profIn.lcd_line_1, "ROOM USE IN");

    w.clock.set(at("15:40"));
    const profOut = await w.attendance.tap({ kioskId: "lab-1", rawUid: UIDS.prof, recordedAtMs: ms("15:40"), mode: "LIVE" });
    assert.equal(profOut.status, "CHECKED_OUT");
    assert.equal(profOut.lcd_line_1, "ROOM USE OUT");
  });
});
