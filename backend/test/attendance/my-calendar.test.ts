import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import type pg from "pg";
import { closeDb, dbSkip, resetDb, testDb } from "../helpers/db.js";
import { at, makeApp, makeWorld, UIDS, type World } from "../helpers/world.js";

describe("myAttendanceCalendar (student History calendar)", { skip: dbSkip }, () => {
  let db: pg.Pool;
  let w: World;
  before(async () => void (db = await testDb()));
  after(closeDb);
  beforeEach(async () => {
    await resetDb(db);
    w = await makeWorld(db);
    // Term and rosters began Nov 1; CS101 meets Mondays 08:00-10:00, CS102 Mondays 10:00-12:00.
    await db.query("UPDATE semesters SET created_at = '2026-11-01T00:00:00+08:00'");
    await db.query("UPDATE class_enrollments SET enrolled_at = '2026-11-01T00:00:00+08:00'");
  });

  const cal = async (id: string, scheduleId?: string) => w.attendance.myAttendanceCalendar(w.principal(id, "STUDENT"), "2026-11", scheduleId);
  const marks = async (id: string, scheduleId?: string) =>
    Object.fromEntries((await cal(id, scheduleId)).meetings.map((m) => [`${m.date} ${m.subject_code}`, m.mark]));

  test("marks: own result, ABSENT when a classmate tapped, NO_CLASS when nobody did, PENDING until the class ends", async () => {
    await w.tapAt(UIDS.ana, "08:05"); // Nov 16 CS101: Present
    await w.tapAt(UIDS.ben, "08:20"); // Late
    w.clock.set(at("12:00", "2026-11-23")); // Monday after: CS101/CS102 that day already over, nobody tapped

    const ana = await marks(w.ids.ana);
    assert.equal(ana["2026-11-16 CS101"], "PRESENT");
    assert.equal(ana["2026-11-16 CS102"], "NO_CLASS");
    assert.equal(ana["2026-11-09 CS101"], "NO_CLASS");
    assert.equal(ana["2026-11-23 CS101"], "NO_CLASS");
    assert.equal(ana["2026-11-30 CS101"], "PENDING");
    assert.equal((await marks(w.ids.ben))["2026-11-16 CS101"], "LATE");
    assert.equal((await marks(w.ids.carla))["2026-11-16 CS101"], "ABSENT");
    // Mondays in Nov 2026 from the Nov 1 term start: 2, 9, 16, 23, 30, two classes each.
    assert.equal((await cal(w.ids.ana)).meetings.length, 10);
  });

  test("best result of the day wins; meetings before joining the roster are hidden", async () => {
    await w.tapAt(UIDS.ana, "08:20"); // LATE
    await db.query(
      `INSERT INTO attendance_sessions (user_id, schedule_id, time_in, time_out, status, result)
       VALUES ($1, $2, '2026-11-16T09:00:00+08:00', '2026-11-16T09:30:00+08:00', 'COMPLETED', 'PRESENT')`,
      [w.ids.ana, w.ids.cs101],
    );
    w.clock.set(at("12:00", "2026-11-23"));
    assert.equal((await marks(w.ids.ana))["2026-11-16 CS101"], "PRESENT");

    await db.query("UPDATE class_enrollments SET enrolled_at = '2026-11-20T00:00:00+08:00' WHERE user_id = $1", [w.ids.carla]);
    const carla = await marks(w.ids.carla);
    assert.equal(carla["2026-11-16 CS101"], undefined);
    assert.equal(carla["2026-11-23 CS101"], "NO_CLASS");
  });

  test("schedule_id narrows meetings but not the class chips", async () => {
    w.clock.set(at("12:00", "2026-11-23"));
    const one = await cal(w.ids.ana, w.ids.cs101);
    assert.ok(one.meetings.every((m) => m.subject_code === "CS101"));
    assert.deepEqual(one.classes.map((c) => c.subject_code), ["CS101", "CS102"]);
  });

  test("roster edits keep enrolled_at for students who stay", async () => {
    const before = (await db.query("SELECT enrolled_at FROM class_enrollments WHERE user_id = $1 AND schedule_id = $2", [w.ids.ana, w.ids.cs101])).rows[0].enrolled_at;
    const r = await w.facilities.rosters.replace(w.ids.cs101, w.principal(w.ids.custodian, "CUSTODIAN"), [w.ids.ana, w.ids.ben]);
    assert.ok(r.ok);
    const afterRow = (await db.query("SELECT enrolled_at FROM class_enrollments WHERE user_id = $1 AND schedule_id = $2", [w.ids.ana, w.ids.cs101])).rows[0];
    assert.equal(afterRow.enrolled_at.toISOString(), before.toISOString());
  });

  test("route is STUDENT-only and validates the month", async () => {
    const { app } = await makeApp(db);
    try {
      const login = async (email: string) => (await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email, password: "password1" } })).json().token as string;
      const ana = { authorization: `Bearer ${await login("ana@t.test")}` };
      assert.equal((await app.inject({ method: "GET", url: "/api/v1/me/attendance-calendar?month=2026-11", headers: ana })).statusCode, 200);
      assert.equal((await app.inject({ method: "GET", url: "/api/v1/me/attendance-calendar?month=2026-13", headers: ana })).statusCode, 400);
      for (const email of ["gil@t.test", "cust@t.test", "admin@t.test"]) {
        const r = await app.inject({ method: "GET", url: "/api/v1/me/attendance-calendar?month=2026-11", headers: { authorization: `Bearer ${await login(email)}` } });
        assert.equal(r.statusCode, 403, email);
      }
    } finally {
      await app.close();
    }
  });
});
