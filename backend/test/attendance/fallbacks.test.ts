import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import type pg from "pg";
import { closeDb, dbSkip, resetDb, testDb } from "../helpers/db.js";
import { at, makeWorld, type World } from "../helpers/world.js";

describe("auditable lab fallbacks & PC reassignment (FR-16)", { skip: dbSkip }, () => {
  let db: pg.Pool;
  let w: World;

  before(async () => { db = await testDb(); });
  after(closeDb);
  beforeEach(async () => {
    await resetDb(db);
    w = await makeWorld(db, "08:15");
  });

  const instr = () => w.principal(w.ids.instructor, "INSTRUCTOR");
  const otherInstr = () => w.principal(w.ids.otherInstructor, "INSTRUCTOR");
  const cust = () => w.principal(w.ids.custodian, "CUSTODIAN");

  test("1-step manual check-in without PC creates PENDING_SEAT, then manualSeat seats to OCCUPIED", async () => {
    const r = await w.attendance.manualCheckIn(instr(), { scheduleId: w.ids.cs101, userId: w.ids.ana });
    assert.ok(r.ok, r.ok ? "" : r.error.message);
    assert.equal(r.value.status, "PENDING_SEAT");
    assert.equal(r.value.result, "LATE"); // 08:15 vs 08:00 start
    assert.deepEqual(r.value.notes, ["MANUAL_CHECKIN"]);

    const seated = await w.attendance.manualSeat(instr(), r.value.id, w.pcs[0].id);
    assert.ok(seated.ok);
    assert.equal(seated.value.status, "OCCUPIED");
    assert.equal(seated.value.pc_number, 1);
    assert.deepEqual(seated.value.notes, ["MANUAL_CHECKIN", "MANUAL_SEAT"]);
  });

  test("1-step manual check-in with PC goes straight to OCCUPIED, then manualCheckout completes and frees PC", async () => {
    const r = await w.attendance.manualCheckIn(cust(), { scheduleId: w.ids.cs101, userId: w.ids.ben, workstationId: w.pcs[1].id });
    assert.ok(r.ok);
    assert.equal(r.value.status, "OCCUPIED");
    assert.equal(r.value.pc_number, 2);
    assert.deepEqual(r.value.notes, ["MANUAL_CHECKIN", "MANUAL_SEAT"]);

    const out = await w.attendance.manualCheckout(instr(), r.value.id);
    assert.ok(out.ok);
    assert.equal(out.value.status, "COMPLETED");
    assert.deepEqual(out.value.notes, ["MANUAL_CHECKIN", "MANUAL_SEAT", "MANUAL_CHECKOUT"]);
    const pc = (await db.query<{ status: string }>("SELECT status FROM workstations WHERE id = $1", [w.pcs[1].id])).rows[0];
    assert.equal(pc.status, "AVAILABLE");
  });

  test("manual check-in enforces class window, ownership, and roster membership", async () => {
    // Other instructor cannot touch CS101
    const forbidden = await w.attendance.manualCheckIn(otherInstr(), { scheduleId: w.ids.cs101, userId: w.ids.ana });
    assert.ok(!forbidden.ok && forbidden.error.code === "FORBIDDEN");

    // Outside window (CS102 is 10:00-12:00, current time is 08:15)
    const outside = await w.attendance.manualCheckIn(cust(), { scheduleId: w.ids.cs102, userId: w.ids.ana });
    assert.ok(!outside.ok && outside.error.code === "OUTSIDE_CLASS_WINDOW");

    // Off-roster student
    await w.facilities.rosters.replace(w.ids.cs101, cust(), [w.ids.ana]);
    const offRoster = await w.attendance.manualCheckIn(instr(), { scheduleId: w.ids.cs101, userId: w.ids.ben });
    assert.ok(!offRoster.ok && offRoster.error.code === "NOT_ON_ROSTER");
  });

  test("reassignPc moves student to AVAILABLE PC, audits telemetry_logs, and restricts MAINTENANCE toggle to custodian", async () => {
    const r = await w.attendance.manualCheckIn(instr(), { scheduleId: w.ids.cs101, userId: w.ids.ana, workstationId: w.pcs[0].id });
    assert.ok(r.ok);

    // Instructor cannot mark previous PC as MAINTENANCE
    const denied = await w.attendance.reassignPc(instr(), r.value.id, { workstationId: w.pcs[1].id, markPreviousMaintenance: true });
    assert.ok(!denied.ok && denied.error.code === "FORBIDDEN");

    // Custodian reassigns PC1 -> PC2 and marks PC1 MAINTENANCE
    const moved = await w.attendance.reassignPc(cust(), r.value.id, { workstationId: w.pcs[1].id, markPreviousMaintenance: true });
    assert.ok(moved.ok);
    assert.equal(moved.value.pc_number, 2);
    assert.deepEqual(moved.value.notes, ["MANUAL_CHECKIN", "MANUAL_SEAT", "PC_REASSIGNED"]);

    const statuses = (
      await db.query<{ pc_number: number; status: string }>("SELECT pc_number, status FROM workstations WHERE lab_id = $1 ORDER BY pc_number", [w.ids.lab])
    ).rows;
    assert.deepEqual(statuses.map((s) => [s.pc_number, s.status]), [[1, "MAINTENANCE"], [2, "OCCUPIED"], [3, "AVAILABLE"]]);

    const logs = (await db.query<{ event_type: string; payload: { from_workstation_id: string; to_workstation_id: string } }>(
      "SELECT event_type, payload FROM telemetry_logs WHERE event_type = 'PC_REASSIGNED'",
    )).rows;
    assert.equal(logs.length, 1);
    assert.equal(logs[0].payload.from_workstation_id, w.pcs[0].id);
    assert.equal(logs[0].payload.to_workstation_id, w.pcs[1].id);

    // Clock moves to grace window: manualCheckout still closes AWAITING_TIMEOUT
    w.clock.set(at("10:05"));
    await w.attendance.tick(at("10:05"));
    const graceOut = await w.attendance.manualCheckout(instr(), r.value.id);
    assert.ok(graceOut.ok && graceOut.value.status === "COMPLETED");
  });
});
