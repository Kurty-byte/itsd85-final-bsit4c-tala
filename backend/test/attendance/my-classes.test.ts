import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import type pg from "pg";
import { closeDb, dbSkip, resetDb, testDb } from "../helpers/db.js";
import { at, makeApp, makeWorld, UIDS, type World } from "../helpers/world.js";

describe("myClasses: today plus the next 24 hours (student home)", { skip: dbSkip }, () => {
  let db: pg.Pool;
  let w: World;
  before(async () => void (db = await testDb()));
  after(closeDb);
  beforeEach(async () => {
    await resetDb(db);
    w = await makeWorld(db);
  });

  const states = async (id: string) =>
    (await w.attendance.myClasses(w.principal(id, "STUDENT"))).items.map((c) => [c.subject_code, c.state, c.session?.result ?? null]);

  test("states follow the clock and the student's own session", async () => {
    // Monday: CS101 08:00-10:00, CS102 10:00-12:00, both rostered.
    w.clock.set(at("07:30"));
    assert.deepEqual(await states(w.ids.ana), [["CS101", "UPCOMING", null], ["CS102", "UPCOMING", null]]);
    w.clock.set(at("07:50"));
    assert.deepEqual((await states(w.ids.ana))[0], ["CS101", "OPEN", null]);
    w.clock.set(at("08:12"));
    assert.deepEqual((await states(w.ids.ana))[0], ["CS101", "NOT_CHECKED_IN", null]);

    await w.tapAt(UIDS.ana, "08:15");
    assert.deepEqual((await states(w.ids.ana))[0], ["CS101", "CHECKED_IN", "LATE"]);
    assert.deepEqual((await states(w.ids.ben))[0], ["CS101", "NOT_CHECKED_IN", null]); // only her own session counts

    w.clock.set(at("10:05"));
    assert.deepEqual((await states(w.ids.ben))[0], ["CS101", "MISSED", null]);
  });

  test("thresholds are start + 10 and start + 30 minutes; other days and non-students get nothing", async () => {
    w.clock.set(at("08:00"));
    const [cs101] = (await w.attendance.myClasses(w.principal(w.ids.ana, "STUDENT"))).items;
    assert.equal(cs101.present_until, at("08:10").toISOString());
    assert.equal(cs101.late_until, at("08:30").toISOString());
    assert.equal(cs101.room_name, "Lab 25");

    w.clock.set(at("08:00", "2026-11-17")); // Tuesday: no classes today or before Wednesday 08:00
    assert.deepEqual((await w.attendance.myClasses(w.principal(w.ids.ana, "STUDENT"))).items, []);
    assert.deepEqual((await w.attendance.myClasses(w.principal(w.ids.instructor, "INSTRUCTOR"))).items, []);
  });

  test("tomorrow's classes appear once they start within 24 hours, dated tomorrow", async () => {
    const items = async () => (await w.attendance.myClasses(w.principal(w.ids.ana, "STUDENT"))).items.map((c) => [c.subject_code, c.date, c.state]);
    w.clock.set(at("07:59", "2026-11-15")); // Sunday: CS101 (Mon 08:00) is 24h01m away, CS102 (10:00) further
    assert.deepEqual(await items(), []);
    w.clock.set(at("08:30", "2026-11-15")); // CS101 now inside 24 h, CS102 not yet
    assert.deepEqual(await items(), [["CS101", "2026-11-16", "UPCOMING"]]);
    w.clock.set(at("20:00", "2026-11-15"));
    assert.deepEqual(await items(), [["CS101", "2026-11-16", "UPCOMING"], ["CS102", "2026-11-16", "UPCOMING"]]);
  });

  test("route is STUDENT-only", async () => {
    const { app, clock } = await makeApp(db);
    try {
      clock.set(at("08:05"));
      const login = async (email: string) => (await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email, password: "password1" } })).json().token as string;
      const r = await app.inject({ method: "GET", url: "/api/v1/me/classes", headers: { authorization: `Bearer ${await login("ana@t.test")}` } });
      assert.equal(r.statusCode, 200);
      assert.deepEqual(r.json().items.map((c: { state: string }) => c.state), ["NOT_CHECKED_IN", "UPCOMING"]);
      for (const email of ["gil@t.test", "cust@t.test", "admin@t.test"]) {
        const x = await app.inject({ method: "GET", url: "/api/v1/me/classes", headers: { authorization: `Bearer ${await login(email)}` } });
        assert.equal(x.statusCode, 403, email);
      }
    } finally {
      await app.close();
    }
  });
});
