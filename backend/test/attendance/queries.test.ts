import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import type pg from "pg";
import { closeDb, dbSkip, resetDb, testDb } from "../helpers/db.js";
import { at, makeWorld, UIDS, type World } from "../helpers/world.js";

describe("listSessions, exportSessions, absences", { skip: dbSkip }, () => {
  let db: pg.Pool;
  let w: World;
  before(async () => void (db = await testDb()));
  after(closeDb);
  beforeEach(async () => {
    await resetDb(db);
    w = await makeWorld(db);
  });

  const page = { limit: 50, offset: 0 };
  const custodian = () => w.principal(w.ids.custodian, "CUSTODIAN");
  const instructor = () => w.principal(w.ids.instructor, "INSTRUCTOR");

  test("scoping: a student sees only their own sessions even when asking for more", async () => {
    await w.tapAt(UIDS.ana, "08:00");
    await w.tapAt(UIDS.ben, "08:01");
    const mine = await w.attendance.listSessions(w.principal(w.ids.ana, "STUDENT"), { ...page, me: false, workstation_id: undefined });
    assert.deepEqual(mine.items.map((s) => s.user_id), [w.ids.ana]);
    assert.equal(mine.total, 1);
  });

  test("scoping: an instructor sees only their own classes, a custodian sees everything", async () => {
    await w.tapAt(UIDS.ana, "08:00"); // CS101, instructor Gil
    await w.tapAt(UIDS.ben, "10:05"); // CS102, instructor Hana
    assert.deepEqual((await w.attendance.listSessions(instructor(), page)).items.map((s) => s.subject_code), ["CS101"]);
    assert.deepEqual((await w.attendance.listSessions(w.principal(w.ids.otherInstructor, "INSTRUCTOR"), page)).items.map((s) => s.subject_code), ["CS102"]);
    assert.equal((await w.attendance.listSessions(custodian(), page)).total, 2);
  });

  test("filters: active, schedule, workstation, date range in the lab time zone, and pagination", async () => {
    await w.tapAt(UIDS.ana, "08:00");
    const [a] = await w.sessionsOf(w.ids.ana);
    await w.attendance.claimSeat(w.principal(w.ids.ana, "STUDENT"), a.id, { qrToken: w.pcs[0].token, lat: 7.8596, lng: 125.0515 });
    await w.tapAt(UIDS.ben, "08:01");
    await w.attendance.tick(at("08:12")); // Ben's seat expires

    const f = (extra: object) => w.attendance.listSessions(custodian(), { ...page, ...extra });
    assert.equal((await f({ active: true })).total, 1);
    assert.equal((await f({ schedule_id: w.ids.cs102 })).total, 0);
    assert.equal((await f({ workstation_id: w.pcs[0].id })).items[0].user_id, w.ids.ana);
    assert.equal((await f({ from: "2026-11-16", to: "2026-11-16" })).total, 2, "to is inclusive");
    assert.equal((await f({ from: "2026-11-17" })).total, 0);
    assert.equal((await f({ to: "2026-11-15" })).total, 0);
    assert.equal((await f({ review_status: "PENDING_REVIEW" })).total, 0);
    assert.equal((await f({ review_status: "NONE" })).total, 2);
    assert.equal((await w.attendance.exportSessions(custodian(), { review_status: "APPROVED" })).length, 0);
    const first = await f({ limit: 1, offset: 0 });
    assert.deepEqual([first.items.length, first.total], [1, 2]);
    assert.notEqual((await f({ limit: 1, offset: 1 })).items[0].id, first.items[0].id);
  });

  test("CSV export rows carry LAB_TZ dates and times, the PC number and joined notes", async () => {
    await w.facilities.rosters.replace(w.ids.cs101, custodian(), [w.ids.ana]);
    await w.tapAt(UIDS.ben, "08:15"); // not on roster, LATE
    const rows = await w.attendance.exportSessions(instructor(), { schedule_id: w.ids.cs101 });
    assert.deepEqual(rows, [
      { student_id: "S-2", full_name: "Santos, Ben", date: "2026-11-16", time_in: "08:15:00", time_out: null, pc_number: null, status: "PENDING_SEAT", result: "LATE", review_status: "NONE", notes: "NOT_ON_ROSTER" },
    ]);
  });

  describe("absence report (FR-14)", () => {
    const report = async (date?: string) => {
      const r = await w.attendance.absences(instructor(), w.ids.cs101, date);
      assert.ok(r.ok, r.ok ? "" : r.error.message);
      return r.value;
    };
    const names = (r: Awaited<ReturnType<typeof report>>) => r.absent.map((a) => `${a.full_name}:${a.reason}`);

    test("roster students with no session are NO_TAP; students whose sessions are all ABSENT are ABSENT_RESULT, once each", async () => {
      await w.facilities.rosters.replace(w.ids.cs101, custodian(), [w.ids.ana, w.ids.ben, w.ids.carla]);
      w.clock.set(at("09:00"));
      await w.tapAt(UIDS.ana, "08:00");
      await w.tapAt(UIDS.ben, "08:45"); // ABSENT
      const r = await report("2026-11-16");
      assert.deepEqual(names(r), ["Cruz, Carla:NO_TAP", "Santos, Ben:ABSENT_RESULT"]);
      assert.equal(r.date, "2026-11-16");

      // Ben breaks and returns: the re-entry copies ABSENT, still one row. If any session is not ABSENT he is not listed.
      const [s] = await w.sessionsOf(w.ids.ben);
      await db.query("UPDATE attendance_sessions SET status = 'COMPLETED', time_out = $2 WHERE id = $1", [s.id, at("09:00")]);
      await w.tapAt(UIDS.ben, "09:10");
      assert.deepEqual(names(await report("2026-11-16")), ["Cruz, Carla:NO_TAP", "Santos, Ben:ABSENT_RESULT"]);
      await w.attendance.setResult(instructor(), s.id, "LATE");
      assert.deepEqual(names(await report("2026-11-16")), ["Cruz, Carla:NO_TAP"]);
    });

    test("an open class (empty roster) lists only ABSENT_RESULT rows", async () => {
      await w.tapAt(UIDS.ben, "08:45");
      assert.deepEqual(names(await report("2026-11-16")), ["Santos, Ben:ABSENT_RESULT"]);
    });

    test("the date defaults to today in LAB_TZ; a date on another weekday is rejected", async () => {
      w.clock.set(at("08:00"));
      assert.equal((await report()).date, "2026-11-16");
      const wrong = await w.attendance.absences(instructor(), w.ids.cs101, "2026-11-17"); // a Tuesday
      assert.ok(!wrong.ok && wrong.error.code === "VALIDATION_ERROR");
    });

    test("only the custodian or the owning instructor may read it", async () => {
      const other = await w.attendance.absences(w.principal(w.ids.otherInstructor, "INSTRUCTOR"), w.ids.cs101, "2026-11-16");
      assert.ok(!other.ok && other.error.code === "FORBIDDEN");
      assert.equal((await w.attendance.absences(custodian(), w.ids.cs101, "2026-11-16")).ok, true);
      const missing = await w.attendance.absences(custodian(), "00000000-0000-0000-0000-000000000000");
      assert.ok(!missing.ok && missing.error.code === "NOT_FOUND");
    });
  });
});
