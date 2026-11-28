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

  test("scoping: an ADMIN receives no sessions (defense in depth)", async () => {
    await w.tapAt(UIDS.ana, "08:00");
    const adminP = w.principal(w.ids.admin, "ADMIN");
    assert.deepEqual(await w.attendance.listSessions(adminP, page), { items: [], total: 0 });
    assert.deepEqual(await w.attendance.exportSessions(adminP, {}), []);
    assert.deepEqual(await w.attendance.classesForLiveMap(adminP, "current"), { items: [], total: 0 });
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
    assert.equal((await f({ review_status: ["PENDING_REVIEW"] })).total, 0);
    assert.equal((await f({ review_status: ["NONE"] })).total, 2);
    assert.equal((await w.attendance.exportSessions(custodian(), { review_status: ["APPROVED"] })).length, 0);
    const first = await f({ limit: 1, offset: 0 });
    assert.deepEqual([first.items.length, first.total], [1, 2]);
    assert.notEqual((await f({ limit: 1, offset: 1 })).items[0].id, first.items[0].id);
  });

  test("facets: status, result and has_workstation filters change the total", async () => {
    await w.tapAt(UIDS.ana, "08:00"); // PRESENT
    const [a] = await w.sessionsOf(w.ids.ana);
    await w.attendance.claimSeat(w.principal(w.ids.ana, "STUDENT"), a.id, { qrToken: w.pcs[0].token, lat: 7.8596, lng: 125.0515 });
    await w.tapAt(UIDS.ben, "08:20"); // LATE, no PC
    const f = (extra: object) => w.attendance.listSessions(custodian(), { ...page, ...extra });
    assert.equal((await f({ status: ["OCCUPIED"] })).total, 1);
    assert.equal((await f({ status: ["OCCUPIED", "PENDING_SEAT"] })).total, 2);
    assert.equal((await f({ result: ["LATE"] })).items[0].user_id, w.ids.ben);
    assert.equal((await f({ has_workstation: true })).total, 1);
    assert.equal((await f({ has_workstation: false })).items[0].user_id, w.ids.ben);
  });

  test("sort: whitelisted keys order the whole result, nulls last, unknown key falls back to newest first", async () => {
    await w.tapAt(UIDS.ana, "08:00");
    const [a] = await w.sessionsOf(w.ids.ana);
    await w.attendance.claimSeat(w.principal(w.ids.ana, "STUDENT"), a.id, { qrToken: w.pcs[0].token, lat: 7.8596, lng: 125.0515 });
    await w.tapAt(UIDS.ben, "08:05");
    const names = async (extra: object) => (await w.attendance.listSessions(custodian(), { ...page, ...extra })).items.map((s) => s.user_id);
    assert.deepEqual(await names({ sort: "student", order: "asc" }), [w.ids.ana, w.ids.ben]); // Reyes before Santos
    assert.deepEqual(await names({ sort: "student", order: "desc" }), [w.ids.ben, w.ids.ana]);
    assert.deepEqual(await names({ sort: "pc_number", order: "desc" }), [w.ids.ana, w.ids.ben], "null PC sorts last in both directions");
    assert.deepEqual(await names({ sort: "pc_number", order: "asc" }), [w.ids.ana, w.ids.ben]);
    assert.deepEqual(await names({ sort: "nope; DROP TABLE users" }), [w.ids.ben, w.ids.ana], "default is time_in DESC");
  });

  test("CSV export rows carry LAB_TZ dates and times, the PC number and joined notes", async () => {
    w.clock.set(at("08:15"));
    await w.attendance.tap({ kioskId: "lab-1", rawUid: UIDS.ben, recordedAtMs: at("08:30").getTime() }); // kiosk clock 15 min fast: processed at 08:15, LATE, CLOCK_SKEW
    const rows = await w.attendance.exportSessions(instructor(), { schedule_id: w.ids.cs101 });
    assert.deepEqual(rows, [
      { student_id: "S-2", full_name: "Ben Santos", date: "2026-11-16", time_in: "08:15:00", time_out: null, pc_number: null, status: "PENDING_SEAT", result: "LATE", review_status: "NONE", notes: "CLOCK_SKEW" },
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
      assert.deepEqual(names(r), ["Carla Cruz:NO_TAP", "Ben Santos:ABSENT_RESULT"]);
      assert.equal(r.date, "2026-11-16");

      // Ben breaks and returns: the re-entry copies ABSENT, still one row. If any session is not ABSENT he is not listed.
      const [s] = await w.sessionsOf(w.ids.ben);
      await db.query("UPDATE attendance_sessions SET status = 'COMPLETED', time_out = $2 WHERE id = $1", [s.id, at("09:00")]);
      await w.tapAt(UIDS.ben, "09:10");
      assert.deepEqual(names(await report("2026-11-16")), ["Carla Cruz:NO_TAP", "Ben Santos:ABSENT_RESULT"]);
      await w.attendance.setResult(instructor(), s.id, "LATE");
      assert.deepEqual(names(await report("2026-11-16")), ["Carla Cruz:NO_TAP"]);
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

  describe("attendanceSheet", () => {
    test("rows are the roster in name order; columns are the days the class met; best result per day; missing is A", async () => {
      await w.tapAt(UIDS.ana, "08:00"); // Mon 16 PRESENT
      await w.tapAt(UIDS.ben, "08:20"); // Mon 16 LATE
      const [s] = await w.sessionsOf(w.ids.ana);
      await db.query("UPDATE attendance_sessions SET status = 'COMPLETED', time_out = $2 WHERE id = $1", [s.id, at("10:00")]);
      await w.tapAt(UIDS.ana, "08:45", "2026-11-23"); // Mon 23 ABSENT (after start + 30)
      const r = await w.attendance.attendanceSheet(instructor(), w.ids.cs101);
      assert.ok(r.ok, r.ok ? "" : r.error.message);
      assert.deepEqual(r.value.dates, ["2026-11-16", "2026-11-23"]);
      assert.deepEqual(r.value.students.map((u) => u.l_name), ["Cruz", "Reyes", "Santos"]);
      assert.deepEqual(Object.fromEntries(r.value.students.map((u) => [u.l_name, u.marks])), {
        Cruz: { "2026-11-16": "A", "2026-11-23": "A" },
        Reyes: { "2026-11-16": "P", "2026-11-23": "A" },
        Santos: { "2026-11-16": "L", "2026-11-23": "A" },
      });
      assert.equal(r.value.schedule.subject_code, "CS101");
      assert.equal(r.value.schedule.start_time, "08:00:00");
    });

    test("several sessions on one day: the best result wins, and set_result overrides count", async () => {
      await w.tapAt(UIDS.ben, "08:20"); // LATE
      const [s] = await w.sessionsOf(w.ids.ben);
      const set = await w.attendance.setResult(instructor(), s.id, "PRESENT");
      assert.ok(set.ok);
      await db.query("UPDATE attendance_sessions SET status = 'COMPLETED', time_out = $2 WHERE id = $1", [s.id, at("09:00")]);
      await w.tapAt(UIDS.ben, "09:10"); // re-entry
      const r = await w.attendance.attendanceSheet(custodian(), w.ids.cs101);
      assert.ok(r.ok);
      assert.equal(r.value.students.find((u) => u.l_name === "Santos")?.marks["2026-11-16"], "P");
    });

    test("only the custodian or the owning instructor may read it; unknown id is NOT_FOUND", async () => {
      const other = await w.attendance.attendanceSheet(w.principal(w.ids.otherInstructor, "INSTRUCTOR"), w.ids.cs101);
      assert.ok(!other.ok && other.error.code === "FORBIDDEN");
      const missing = await w.attendance.attendanceSheet(custodian(), "00000000-0000-0000-0000-000000000000");
      assert.ok(!missing.ok && missing.error.code === "NOT_FOUND");
      const empty = await w.attendance.attendanceSheet(custodian(), w.ids.cs101);
      assert.ok(empty.ok && empty.value.dates.length === 0 && empty.value.students.length === 3);
    });
  });

  describe("classesForLiveMap", () => {
    const codes = async (who: ReturnType<typeof instructor>, kind: "current" | "upcoming", hhmm: string) => {
      w.clock.set(at(hhmm));
      return (await w.attendance.classesForLiveMap(who, kind)).items.map((c) => `${c.subject_code}:${(c as { phase?: string }).phase ?? "-"}`);
    };

    test("window opens 15 min before start and closes 30 min after end, with phases", async () => {
      assert.deepEqual(await codes(instructor(), "current", "07:44"), []);
      assert.deepEqual(await codes(instructor(), "current", "07:45"), ["CS101:OPEN"]);
      assert.deepEqual(await codes(instructor(), "current", "08:00"), ["CS101:RUNNING"]);
      assert.deepEqual(await codes(instructor(), "current", "10:00"), ["CS101:GRACE"]);
      assert.deepEqual(await codes(instructor(), "current", "10:29"), ["CS101:GRACE"]);
      assert.deepEqual(await codes(instructor(), "current", "10:30"), []);
    });

    test("upcoming lists today's classes that have not opened yet", async () => {
      assert.deepEqual(await codes(instructor(), "upcoming", "07:00"), ["CS101:-"]);
      assert.deepEqual(await codes(instructor(), "upcoming", "07:45"), []);
    });

    test("an instructor sees only their own classes, a custodian sees all", async () => {
      assert.deepEqual(await codes(w.principal(w.ids.otherInstructor, "INSTRUCTOR"), "current", "09:50"), ["CS102:OPEN"]);
      assert.deepEqual(await codes(custodian(), "current", "09:50"), ["CS101:RUNNING", "CS102:OPEN"]);
    });

    test("another weekday has no current class", async () => {
      w.clock.set(at("09:00", "2026-11-17"));
      assert.equal((await w.attendance.classesForLiveMap(instructor(), "current")).total, 0);
    });
  });
});
