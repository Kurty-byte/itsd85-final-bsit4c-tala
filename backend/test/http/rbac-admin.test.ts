import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import type pg from "pg";
import { closeDb, dbSkip, resetDb, testDb } from "../helpers/db.js";
import { makeApp, makeWorld, type World } from "../helpers/world.js";

describe("ADMIN RBAC lockdown", { skip: dbSkip }, () => {
  let db: pg.Pool;
  let w: World;
  let app: Awaited<ReturnType<typeof makeApp>>["app"];
  let adminToken: string;
  let custToken: string;
  let instrToken: string;
  let studentToken: string;

  const login = async (email: string) => {
    const r = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email, password: "password1" } });
    assert.equal(r.statusCode, 200);
    return r.json().token as string;
  };

  const call = (method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, token: string, payload?: Record<string, unknown>) =>
    app.inject({
      method,
      url,
      headers: { authorization: `Bearer ${token}` },
      ...(payload !== undefined ? { payload } : {}),
    });

  before(async () => {
    db = await testDb();
  });

  beforeEach(async () => {
    await resetDb(db);
    w = await makeWorld(db);
    ({ app } = await makeApp(db));
    adminToken = await login("admin@t.test");
    custToken = await login("cust@t.test");
    instrToken = await login("gil@t.test");
    studentToken = await login("ana@t.test");
  });

  afterEach(async () => {
    await app?.close();
  });

  after(() => closeDb());

  test("ADMIN gets 403 on all attendance, workstation, lab, schedule, student, and room-request routes", async () => {
    const routes: Array<["GET" | "POST" | "PATCH", string, Record<string, unknown>?]> = [
      ["GET", "/api/v1/attendance-sessions"],
      ["GET", "/api/v1/lab-attendance"],
      ["POST", "/api/v1/attendance-sessions/bulk", { action: "set_result", result: "PRESENT", ids: ["00000000-0000-0000-0000-000000000001"] }],
      ["PATCH", "/api/v1/attendance-sessions/00000000-0000-0000-0000-000000000001", { action: "set_result", result: "PRESENT" }],
      ["POST", "/api/v1/attendance-sessions/manual", { schedule_id: w.ids.cs101, user_id: w.ids.ana }],
      ["GET", "/api/v1/workstations"],
      ["GET", "/api/v1/laboratories"],
      ["GET", "/api/v1/laboratories/geofence"],
      ["GET", "/api/v1/class-schedules"],
      ["GET", `/api/v1/class-schedules/${w.ids.cs101}/absences`],
      ["GET", `/api/v1/class-schedules/${w.ids.cs101}/attendance-sheet`],
      ["GET", "/api/v1/students"],
      ["GET", "/api/v1/room-use-requests"],
    ];
    for (const [method, url, body] of routes) {
      const r = await call(method, url, adminToken, body);
      assert.equal(r.statusCode, 403, `expected 403 for ADMIN on ${method} ${url}, got ${r.statusCode}`);
    }
  });

  test("ADMIN WebSocket upgrade to /api/v1/iot/live is 403", async () => {
    const r = await app.inject({
      method: "GET",
      url: `/api/v1/iot/live?token=${encodeURIComponent(adminToken)}`,
      headers: { connection: "upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==" },
    });
    assert.equal(r.statusCode, 403);
  });

  test("CUSTODIAN gets 403 on POST /api/v1/semesters/advance; ADMIN gets 201", async () => {
    const denied = await call("POST", "/api/v1/semesters/advance", custToken, { name: "2nd Sem 2026-27" });
    assert.equal(denied.statusCode, 403);

    const ok = await call("POST", "/api/v1/semesters/advance", adminToken, { name: "2nd Sem 2026-27" });
    assert.equal(ok.statusCode, 201);
  });

  test("ADMIN can GET /api/v1/semesters", async () => {
    const r = await call("GET", "/api/v1/semesters", adminToken);
    assert.equal(r.statusCode, 200);
  });

  test("STUDENT, INSTRUCTOR, CUSTODIAN keep their access to GET /api/v1/attendance-sessions", async () => {
    for (const tok of [studentToken, instrToken, custToken]) {
      const r = await call("GET", "/api/v1/attendance-sessions", tok);
      assert.equal(r.statusCode, 200);
    }
  });
});
