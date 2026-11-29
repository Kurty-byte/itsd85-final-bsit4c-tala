import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import type pg from "pg";
import { closeDb, dbSkip, resetDb, testDb } from "../helpers/db.js";
import { makeApp, makeWorld, UIDS, type World } from "../helpers/world.js";

type App = Awaited<ReturnType<typeof makeApp>>;

const MISSING_UUID = "00000000-0000-0000-0000-000000000000";

describe("HTTP endpoint success & failure coverage", { skip: dbSkip }, () => {
  let db: pg.Pool;
  let w: World;
  let api: App;

  before(async () => void (db = await testDb()));
  after(closeDb);
  afterEach(async () => {
    await api?.app.close();
  });
  beforeEach(async () => {
    await resetDb(db);
    w = await makeWorld(db);
    api = await makeApp(db, w.clock);
  });

  const login = async (email: string, password = "password1") => {
    const r = await api.app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email, password } });
    assert.equal(r.statusCode, 200, r.body);
    return { authorization: `Bearer ${r.json().token}` };
  };

  const call = (headers: Record<string, string>, method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, payload?: object) =>
    api.app.inject({ method, url, headers, ...(payload ? { payload } : {}) });

  test("GET /:id endpoints enforce RBAC and return 200 / 403 / 404 across main resources", async () => {
    const cust = await login("cust@t.test");
    const instr = await login("gil@t.test");
    const student = await login("ana@t.test");
    const admin = await login("admin@t.test");

    // users/:id
    assert.equal((await call(cust, "GET", `/api/v1/users/${w.ids.ana}`)).statusCode, 200);
    assert.equal((await call(cust, "GET", `/api/v1/users/${w.ids.admin}`)).statusCode, 403);
    assert.equal((await call(admin, "GET", `/api/v1/users/${w.ids.custodian}`)).statusCode, 200);
    assert.equal((await call(cust, "GET", `/api/v1/users/${MISSING_UUID}`)).statusCode, 404);

    // laboratories/:id
    const labRes = await call(cust, "GET", `/api/v1/laboratories/${w.ids.lab}`);
    assert.equal(labRes.statusCode, 200);
    assert.equal(labRes.json().room_name, "Lab 25");
    assert.equal((await call(cust, "GET", `/api/v1/laboratories/${MISSING_UUID}`)).statusCode, 404);
    assert.equal((await call(student, "GET", `/api/v1/laboratories/${w.ids.lab}`)).statusCode, 403);

    // workstations/:id (qr_token hidden from student, visible to custodian & active-semester instructor)
    const wsStudent = await call(student, "GET", `/api/v1/workstations/${w.pcs[0].id}`);
    assert.equal(wsStudent.statusCode, 200);
    assert.equal(wsStudent.json().qr_token, undefined);
    const wsCust = await call(cust, "GET", `/api/v1/workstations/${w.pcs[0].id}`);
    assert.equal(wsCust.statusCode, 200);
    assert.equal(typeof wsCust.json().qr_token, "string");
    assert.equal((await call(cust, "GET", `/api/v1/workstations/${MISSING_UUID}`)).statusCode, 404);

    // class-schedules/:id
    assert.equal((await call(instr, "GET", `/api/v1/class-schedules/${w.ids.cs101}`)).statusCode, 200);
    assert.equal((await call(instr, "GET", `/api/v1/class-schedules/${w.ids.cs102}`)).statusCode, 403);
    assert.equal((await call(cust, "GET", `/api/v1/class-schedules/${MISSING_UUID}`)).statusCode, 404);

    // subjects/:id & sections/:id
    assert.equal((await call(cust, "GET", `/api/v1/subjects/${w.ids.cs101Subject}`)).statusCode, 200);
    assert.equal((await call(cust, "GET", `/api/v1/subjects/${MISSING_UUID}`)).statusCode, 404);
    assert.equal((await call(cust, "GET", `/api/v1/sections/${w.ids.sectionId}`)).statusCode, 200);
    assert.equal((await call(cust, "GET", `/api/v1/sections/${MISSING_UUID}`)).statusCode, 404);

    // attendance-sessions/:id
    await w.tapAt(UIDS.ana, "08:00");
    const sid = (await w.sessionsOf(w.ids.ana))[0].id as string;
    assert.equal((await call(student, "GET", `/api/v1/attendance-sessions/${sid}`)).statusCode, 200);
    assert.equal((await call(await login("ben@t.test"), "GET", `/api/v1/attendance-sessions/${sid}`)).statusCode, 403);
    assert.equal((await call(instr, "GET", `/api/v1/attendance-sessions/${sid}`)).statusCode, 200);
    assert.equal((await call(cust, "GET", `/api/v1/attendance-sessions/${MISSING_UUID}`)).statusCode, 404);
  });

  test("POST creates include Location header and paginated lists return { data, meta }", async () => {
    const cust = await login("cust@t.test");

    const createdUser = await call(cust, "POST", "/api/v1/users", {
      f_name: "Lina",
      l_name: "Cruz",
      email: "lina@t.test",
      role: "STUDENT",
      student_id: "S-99",
    });
    assert.equal(createdUser.statusCode, 201);
    assert.equal(createdUser.headers.location, `/api/v1/users/${createdUser.json().user.id}`);

    const pageRes = await call(cust, "GET", "/api/v1/users?page=1&limit=2&sort=-email");
    assert.equal(pageRes.statusCode, 200);
    const body = pageRes.json();
    assert.equal(body.data.length, 2);
    assert.equal(body.meta.page, 1);
    assert.equal(body.meta.limit, 2);
    assert.ok(body.meta.total >= 4);
    assert.equal(body.meta.total_pages, Math.ceil(body.meta.total / 2));
  });

  test("kiosks HTTP CRUD: create, list, rename, delete, and 409/404 failure paths", async () => {
    const cust = await login("cust@t.test");
    const created = await call(cust, "POST", "/api/v1/kiosks", { kiosk_id: "kiosk-desk", name: "Enrollment Desk" });
    assert.equal(created.statusCode, 201);
    assert.equal(created.headers.location, "/api/v1/kiosks/kiosk-desk");

    assert.equal((await call(cust, "POST", "/api/v1/kiosks", { kiosk_id: "kiosk-desk" })).statusCode, 409);
    assert.equal((await call(cust, "GET", "/api/v1/kiosks")).statusCode, 200);
    assert.equal((await call(cust, "PATCH", "/api/v1/kiosks/kiosk-desk", { name: "CCS Desk" })).statusCode, 200);
    assert.equal((await call(cust, "PATCH", "/api/v1/kiosks/nope", { name: "X" })).statusCode, 404);
    assert.equal((await call(cust, "DELETE", "/api/v1/kiosks/lab-1")).statusCode, 409);
    assert.equal((await call(cust, "DELETE", "/api/v1/kiosks/kiosk-desk")).statusCode, 204);
  });

  test("room-use-requests HTTP lifecycle: options, create, endorse, review, cancel, and failure cases", async () => {
    const student = await login("ana@t.test");
    const instr = await login("gil@t.test");
    const cust = await login("cust@t.test");

    assert.equal((await call(student, "GET", "/api/v1/room-use-requests/options")).statusCode, 200);

    const created = await call(student, "POST", "/api/v1/room-use-requests", {
      lab_id: w.ids.lab,
      request_date: "2026-11-17",
      start_time: "13:00",
      end_time: "15:00",
      purpose: "Capstone dry run",
      endorser_id: w.ids.instructor,
    });
    assert.equal(created.statusCode, 201);
    const id = created.json().id as string;
    assert.equal(created.headers.location, `/api/v1/room-use-requests/${id}`);

    assert.equal((await call(student, "GET", `/api/v1/room-use-requests/${id}`)).statusCode, 200);
    assert.equal((await call(student, "GET", `/api/v1/room-use-requests/${MISSING_UUID}`)).statusCode, 404);
    assert.equal((await call(student, "POST", `/api/v1/room-use-requests/${id}/endorse`, { decision: "ENDORSE" })).statusCode, 403);
    assert.equal((await call(instr, "POST", `/api/v1/room-use-requests/${id}/endorse`, { decision: "ENDORSE" })).statusCode, 200);
    assert.equal((await call(cust, "POST", `/api/v1/room-use-requests/${id}/review`, { decision: "APPROVE" })).statusCode, 200);
    assert.equal((await call(student, "POST", `/api/v1/room-use-requests/${id}/cancel`)).statusCode, 200);
    assert.equal((await call(student, "POST", `/api/v1/room-use-requests/${id}/cancel`)).statusCode, 409);
  });

  test("workstations batch/bulk-rotate, users rfid/reset-password/bulk, and admin backups HTTP paths", async () => {
    const cust = await login("cust@t.test");
    const admin = await login("admin@t.test");

    const batch = await call(cust, "POST", "/api/v1/workstations/batch", { lab_id: w.ids.lab, start: 10, count: 2 });
    assert.equal(batch.statusCode, 201);
    assert.equal(batch.headers.location, "/api/v1/workstations");
    assert.equal((await call(cust, "POST", "/api/v1/workstations/batch", { lab_id: w.ids.lab, start: 9999, count: 2 })).statusCode, 422);

    assert.equal((await call(cust, "POST", "/api/v1/workstations/bulk-rotate", { lab_id: w.ids.lab })).statusCode, 200);
    assert.equal((await call(cust, "POST", "/api/v1/workstations/bulk-rotate", { lab_id: MISSING_UUID })).statusCode, 404);

    assert.equal((await call(cust, "POST", `/api/v1/users/${w.ids.ana}/rfid/block`)).statusCode, 200);
    assert.equal((await call(cust, "DELETE", `/api/v1/users/${w.ids.ana}/rfid/block`)).statusCode, 200);
    assert.equal((await call(cust, "DELETE", `/api/v1/users/${w.ids.ana}/rfid`)).statusCode, 200);
    assert.equal((await call(cust, "POST", `/api/v1/users/${w.ids.ana}/rfid`, { rfid_uid: UIDS.ana })).statusCode, 200);
    assert.equal((await call(cust, "POST", `/api/v1/users/${w.ids.ana}/reset-password`)).statusCode, 200);
    assert.equal((await call(cust, "POST", `/api/v1/users/${MISSING_UUID}/reset-password`)).statusCode, 404);
    assert.equal((await call(cust, "POST", "/api/v1/users/bulk", { action: "deactivate", ids: [w.ids.carla] })).statusCode, 200);

    // Backups disabled in test config -> list ok (enabled: false), create 409, download 404
    const listBk = await call(admin, "GET", "/api/v1/admin/backups");
    assert.equal(listBk.statusCode, 200);
    assert.equal(listBk.json().enabled, false);
    assert.equal((await call(admin, "POST", "/api/v1/admin/backups")).statusCode, 409);
    assert.equal((await call(admin, "GET", "/api/v1/admin/backups/missing.dump.enc/download")).statusCode, 404);
  });
});
