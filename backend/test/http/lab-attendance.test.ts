import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import type pg from "pg";
import type { FastifyInstance } from "fastify";
import { closeDb, dbSkip, resetDb, testDb } from "../helpers/db.js";
import { at, makeApp, makeWorld, MONDAY, UIDS, type World } from "../helpers/world.js";

describe("GET /api/v1/lab-attendance", { skip: dbSkip }, () => {
  let db: pg.Pool;
  let w: World;
  let app: FastifyInstance;
  let custToken: string;
  let instrToken: string;
  let studentToken: string;
  let adminToken: string;

  const login = async (email: string) => {
    const r = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email, password: "password1" } });
    assert.equal(r.statusCode, 200);
    return r.json().token as string;
  };

  const get = (token: string, url: string) =>
    app.inject({ method: "GET", url, headers: { authorization: `Bearer ${token}` } });

  before(async () => {
    db = await testDb();
  });

  beforeEach(async () => {
    await resetDb(db);
    w = await makeWorld(db);
    ({ app } = await makeApp(db, w.clock));
    custToken = await login("cust@t.test");
    instrToken = await login("gil@t.test");
    studentToken = await login("ana@t.test");
    adminToken = await login("admin@t.test");
  });

  afterEach(async () => {
    await app?.close();
  });

  after(() => closeDb());

  test("RBAC: only CUSTODIAN can access JSON and CSV exports", async () => {
    assert.equal((await get(custToken, "/api/v1/lab-attendance")).statusCode, 200);
    for (const tok of [adminToken, instrToken, studentToken]) {
      assert.equal((await get(tok, "/api/v1/lab-attendance")).statusCode, 403);
      assert.equal((await get(tok, "/api/v1/lab-attendance?export=csv")).statusCode, 403);
    }
  });

  test("scopes by lab_id, includes unseated entries, and supports q / status / date filters", async () => {
    // Create a second lab + schedule so we can verify per-lab isolation.
    await db.query("INSERT INTO kiosks (kiosk_id, name) VALUES ('lab-2', 'Lab 26 – Entrance')");
    const lab2 = (
      await db.query<{ id: string }>(
        "INSERT INTO laboratories (kiosk_id, room_name, location_lat, location_lng) VALUES ('lab-2', 'Lab 26', 7.8596, 125.0515) RETURNING id",
      )
    ).rows[0].id;
    const sched2 = (
      await db.query<{ id: string }>(
        `INSERT INTO class_schedules (semester_id, instructor_id, lab_id, subject_id, section_id, day_of_week, start_time, end_time)
         VALUES ($1, $2, $3, $4, $5, 1, '08:00', '10:00') RETURNING id`,
        [w.ids.semesterId, w.ids.otherInstructor, lab2, w.ids.cs102Subject, w.ids.sectionId],
      )
    ).rows[0].id;
    await db.query("INSERT INTO class_enrollments (schedule_id, user_id) VALUES ($1, $2)", [sched2, w.ids.carla]);

    // Lab 25: Ana taps in and claims PC-01, then taps out (COMPLETED).
    await w.tapAt(UIDS.ana, "08:00");
    const [anaSess] = await w.sessionsOf(w.ids.ana);
    await w.attendance.claimSeat(w.principal(w.ids.ana, "STUDENT"), anaSess.id, { qrToken: w.pcs[0].token, lat: 7.8596, lng: 125.0515 });
    await w.tapAt(UIDS.ana, "09:15");

    // Lab 25: Ben taps in but never claims a PC (PENDING_SEAT).
    await w.tapAt(UIDS.ben, "08:05");

    // Lab 26: Carla taps in via lab-2 kiosk (PENDING_SEAT).
    w.clock.set(at("08:10"));
    await w.attendance.tap({ kioskId: "lab-2", rawUid: UIDS.carla, recordedAtMs: at("08:10").getTime() });

    // All labs -> 3 rows.
    const all = (await get(custToken, "/api/v1/lab-attendance")).json();
    assert.equal(all.total, 3);

    // Lab 25 only -> Ana (COMPLETED, PC-01) and Ben (PENDING_SEAT, unseated).
    const lab1Res = (await get(custToken, `/api/v1/lab-attendance?lab_id=${w.ids.lab}`)).json();
    assert.equal(lab1Res.total, 2);
    assert.deepEqual(
      lab1Res.items.map((r: { full_name: string; room_name: string; pc_number: number | null; status: string }) => [
        r.full_name,
        r.room_name,
        r.pc_number,
        r.status,
      ]),
      [
        ["Ben Santos", "Lab 25", null, "PENDING_SEAT"],
        ["Ana Reyes", "Lab 25", 1, "COMPLETED"],
      ],
    );

    // Lab 26 only -> Carla.
    const lab2Res = (await get(custToken, `/api/v1/lab-attendance?lab_id=${lab2}`)).json();
    assert.equal(lab2Res.total, 1);
    assert.equal(lab2Res.items[0].full_name, "Carla Cruz");
    assert.equal(lab2Res.items[0].room_name, "Lab 26");

    // Student search by ID and name.
    const byId = (await get(custToken, `/api/v1/lab-attendance?lab_id=${w.ids.lab}&q=S-2`)).json();
    assert.equal(byId.total, 1);
    assert.equal(byId.items[0].full_name, "Ben Santos");

    const byName = (await get(custToken, `/api/v1/lab-attendance?q=reyes`)).json();
    assert.equal(byName.total, 1);
    assert.equal(byName.items[0].student_id, "S-1");

    // Status filter.
    const completed = (await get(custToken, `/api/v1/lab-attendance?lab_id=${w.ids.lab}&status=COMPLETED`)).json();
    assert.equal(completed.total, 1);
    assert.equal(completed.items[0].full_name, "Ana Reyes");

    // Date range filter (outside MONDAY -> 0).
    const emptyDay = (await get(custToken, `/api/v1/lab-attendance?from=2026-11-17&to=2026-11-17`)).json();
    assert.equal(emptyDay.total, 0);
  });

  test("CSV export includes room_name, LAB_TZ times, duration_mins, and class context", async () => {
    await w.tapAt(UIDS.ana, "08:00");
    const [anaSess] = await w.sessionsOf(w.ids.ana);
    await w.attendance.claimSeat(w.principal(w.ids.ana, "STUDENT"), anaSess.id, { qrToken: w.pcs[0].token, lat: 7.8596, lng: 125.0515 });
    await w.tapAt(UIDS.ana, "09:15");

    const res = await get(custToken, `/api/v1/lab-attendance?lab_id=${w.ids.lab}&export=csv`);
    assert.equal(res.statusCode, 200);
    assert.match(String(res.headers["content-type"]), /^text\/csv/);
    assert.match(String(res.headers["content-disposition"]), /^attachment; filename="tala-lab-attendance-\d{4}-\d{2}-\d{2}\.csv"$/);
    const [head, row] = res.body.split("\r\n");
    assert.equal(head, "date,room_name,student_id,full_name,time_in,time_out,duration_mins,pc_number,subject_code,section,instructor_name,status,notes");
    assert.equal(row, `${MONDAY},Lab 25,S-1,Ana Reyes,08:00:00,09:15:00,75,1,CS101,ZZ-1,Prof. Gil,COMPLETED,`);
  });
});
