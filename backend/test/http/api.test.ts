import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import type pg from "pg";
import WebSocket from "ws";
import { createHub } from "../../src/adapters/ws/plugin.js";
import { closeDb, dbSkip, resetDb, testDb } from "../helpers/db.js";
import { at, makeApp, makeLiveApp, makeWorld, ms, UIDS, type World } from "../helpers/world.js";

type App = Awaited<ReturnType<typeof makeApp>>;

describe("REST API end to end (inject)", { skip: dbSkip }, () => {
  let db: pg.Pool;
  let w: World;
  let api: App;
  before(async () => void (db = await testDb()));
  after(closeDb);
  afterEach(async () => {
    await api?.app.close(); // stops the WebSocket heartbeat timer, which would keep the process alive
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
  const kiosk = { "x-kiosk-secret": "test-kiosk" };

  test("login returns a token and the public user; bad credentials are 401 with the error envelope", async () => {
    const ok = await api.app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email: "ana@t.test", password: "password1" } });
    assert.deepEqual(Object.keys(ok.json()).sort(), ["token", "user"]);
    const bad = await api.app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email: "ana@t.test", password: "wrong" } });
    assert.equal(bad.statusCode, 401);
    assert.equal(bad.json().error.code, "INVALID_CREDENTIALS");
  });

  test("GET /auth/me restores the user, even while a password change is pending", async () => {
    const h = await login("ana@t.test");
    const me = await call(h, "GET", "/api/v1/auth/me");
    assert.deepEqual([me.statusCode, me.json().email, "password_hash" in me.json()], [200, "ana@t.test", false]);
    await db.query("UPDATE users SET must_change_password = TRUE WHERE id = $1", [w.ids.ana]);
    const locked = await call(h, "GET", "/api/v1/auth/me");
    assert.deepEqual([locked.statusCode, locked.json().must_change_password], [200, true]);
    assert.equal((await api.app.inject("/api/v1/auth/me")).statusCode, 401);
  });

  test("any signed-in user can read the active lab's fence, without the kiosk id", async () => {
    const res = await call(await login("ana@t.test"), "GET", "/api/v1/laboratories/geofence");
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), [{ id: w.ids.lab, room_name: "Lab 25", location_lat: 7.8596, location_lng: 125.0515, geofence_radius_m: 50 }]);
    await db.query("UPDATE laboratories SET is_active = FALSE");
    assert.deepEqual((await call(await login("ana@t.test"), "GET", "/api/v1/laboratories/geofence")).json(), []);
    assert.equal((await api.app.inject("/api/v1/laboratories/geofence")).statusCode, 401);
  });

  test("custodian creates a student, who must change the temporary password before anything else", async () => {
    const cust = await login("cust@t.test");
    const created = await call(cust, "POST", "/api/v1/users", { f_name: "New", l_name: "Student", email: "new@t.test", role: "STUDENT", student_id: "S-50" });
    assert.equal(created.statusCode, 201);
    const { temporary_password } = created.json();

    const student = await login("new@t.test", temporary_password);
    const blocked = await call(student, "GET", "/api/v1/attendance-sessions");
    assert.equal(blocked.statusCode, 403);
    assert.equal(blocked.json().error.code, "PASSWORD_CHANGE_REQUIRED");

    const changed = await call(student, "POST", "/api/v1/auth/change-password", { current_password: temporary_password, new_password: "mynewpassword" });
    assert.equal(changed.statusCode, 204);
    assert.equal((await call(student, "GET", "/api/v1/attendance-sessions")).statusCode, 200);
  });

  test("RBAC: students and instructors cannot use custodian routes", async () => {
    for (const email of ["ana@t.test", "gil@t.test"]) {
      const h = await login(email);
      for (const [m, u] of [["GET", "/api/v1/users"], ["GET", "/api/v1/laboratories"], ["POST", "/api/v1/workstations"]] as const) {
        assert.equal((await call(h, m, u, m === "POST" ? { lab_id: w.ids.lab, pc_number: 9 } : undefined)).statusCode, 403, `${email} ${m} ${u}`);
      }
    }
  });

  test("workstation list hides qr_token from everyone but custodians", async () => {
    const student = (await call(await login("ana@t.test"), "GET", "/api/v1/workstations")).json();
    assert.ok(student.items.every((p: { qr_token?: string }) => p.qr_token === undefined));
    const cust = (await call(await login("cust@t.test"), "GET", "/api/v1/workstations")).json();
    assert.ok(cust.items.every((p: { qr_token?: string }) => typeof p.qr_token === "string"));
  });

  test("kiosk telemetry: live simulation and offline batch return one ack per scan", async () => {
    w.clock.set(at("08:00"));
    const live = await api.app.inject({
      method: "POST", url: "/api/v1/iot/telemetry", headers: kiosk,
      payload: { kiosk_id: "lab-1", is_offline_batch: false, scans: [{ rfid_uid: UIDS.ana, recorded_at_ms: ms("08:00") }] },
    });
    assert.equal(live.statusCode, 200);
    assert.equal(live.json().results[0].status, "CHECKED_IN");

    const batch = await api.app.inject({
      method: "POST", url: "/api/v1/iot/telemetry", headers: kiosk,
      payload: { kiosk_id: "lab-1", is_offline_batch: true, scans: [{ rfid_uid: UIDS.ana, recorded_at_ms: ms("08:00") }, { rfid_uid: UIDS.ben, recorded_at_ms: ms("08:01") }] },
    });
    assert.deepEqual(batch.json().results.map((a: { status: string }) => a.status), ["CHECKED_IN", "CHECKED_IN"], "the duplicate returns Ana's stored ack");
    assert.equal((await w.sessionsOf(w.ids.ana)).length, 1);

    const malformed = await api.app.inject({ method: "POST", url: "/api/v1/iot/telemetry", headers: kiosk, payload: { kiosk_id: "lab-1", is_offline_batch: true } });
    assert.equal(malformed.statusCode, 400);
  });

  test("student session flow: tap in, list active, claim over PATCH, blocked claim is 422 with distance_m", async () => {
    await w.tapAt(UIDS.ana, "08:00");
    const h = await login("ana@t.test");
    const active = (await call(h, "GET", "/api/v1/attendance-sessions?me=true&active=true")).json();
    assert.equal(active.total, 1);
    const id = active.items[0].id;

    const far = await call(h, "PATCH", `/api/v1/attendance-sessions/${id}`, { action: "claim_seat", qr_token: w.pcs[0].token, lat: 7.8606, lng: 125.0515 });
    assert.equal(far.statusCode, 422);
    assert.equal(far.json().error.code, "OUT_OF_GEOFENCE");
    assert.ok(far.json().error.distance_m > 100);

    const ok = await call(h, "PATCH", `/api/v1/attendance-sessions/${id}`, { action: "claim_seat", qr_token: w.pcs[0].token, lat: 7.8596, lng: 125.0515 });
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.json().status, "OCCUPIED");
    assert.equal(ok.json().pc_number, 1);

    const again = await call(h, "PATCH", `/api/v1/attendance-sessions/${id}`, { action: "claim_seat", qr_token: w.pcs[1].token, lat: 7.8596, lng: 125.0515 });
    assert.equal(again.statusCode, 409);
    assert.equal(again.json().error.code, "INVALID_STATE");

    const missing = await call(h, "PATCH", `/api/v1/attendance-sessions/${id}`, { action: "claim_seat", lat: 7.8596 });
    assert.equal(missing.statusCode, 400);
  });

  test("instructor review and result override over PATCH, with role and ownership checks", async () => {
    await w.tapAt(UIDS.ana, "08:00");
    const [s] = await w.sessionsOf(w.ids.ana);
    await w.attendance.claimSeat(w.principal(w.ids.ana, "STUDENT"), s.id, { qrToken: w.pcs[0].token, lat: 7.8596, lng: 125.0515 });
    await w.attendance.tick(at("10:31"));
    const url = `/api/v1/attendance-sessions/${s.id}`;

    assert.equal((await call(await login("ana@t.test"), "PATCH", url, { action: "set_result", result: "ABSENT" })).statusCode, 403);
    assert.equal((await call(await login("hana@t.test"), "PATCH", url, { action: "instructor_review", review_status: "REJECTED" })).statusCode, 403);
    assert.equal((await call(await login("cust@t.test"), "PATCH", url, { action: "set_result", result: "ABSENT" })).statusCode, 403);

    const rejected = await call(await login("gil@t.test"), "PATCH", url, { action: "instructor_review", review_status: "REJECTED" });
    assert.deepEqual([rejected.statusCode, rejected.json().result, rejected.json().review_status], [200, "ABSENT", "REJECTED"]);
    const reset = await call(await login("gil@t.test"), "PATCH", url, { action: "set_result", result: "LATE" });
    assert.equal(reset.json().result, "LATE");
  });

  test("CSV export: text/csv with the SPEC columns, scoped to the instructor's class", async () => {
    await w.tapAt(UIDS.ana, "08:00");
    const res = await call(await login("gil@t.test"), "GET", `/api/v1/attendance-sessions?schedule_id=${w.ids.cs101}&export=csv`);
    assert.equal(res.statusCode, 200);
    assert.match(String(res.headers["content-type"]), /^text\/csv/);
    const [head, row] = res.body.split("\r\n");
    assert.equal(head, "student_id,full_name,date,time_in,time_out,pc_number,status,result,review_status,notes");
    assert.equal(row, 'S-1,Ana Reyes,2026-11-16,08:00:00,,,PENDING_SEAT,PRESENT,NONE,');
  });

  test("instructors list only their classes; roster and absence report follow ownership", async () => {
    const gil = await login("gil@t.test");
    const hana = await login("hana@t.test");
    assert.deepEqual((await call(gil, "GET", "/api/v1/class-schedules")).json().items.map((s: { subject_code: string }) => s.subject_code), ["CS101"]);
    const live = await call(gil, "GET", "/api/v1/class-schedules?current=true"); // app clock starts at 08:00, inside CS101
    assert.deepEqual(live.json().items.map((s: { subject_code: string; phase: string }) => `${s.subject_code}:${s.phase}`), ["CS101:RUNNING"]);
    assert.equal((await call(gil, "GET", "/api/v1/class-schedules?current=true&upcoming=true")).statusCode, 400);

    const put = await call(gil, "PUT", `/api/v1/class-schedules/${w.ids.cs101}/roster`, { user_ids: [w.ids.ana, w.ids.ben] });
    assert.equal(put.statusCode, 200);
    assert.equal((await call(hana, "PUT", `/api/v1/class-schedules/${w.ids.cs101}/roster`, { user_ids: [] })).statusCode, 403);

    await w.tapAt(UIDS.ana, "08:00");
    const report = await call(gil, "GET", `/api/v1/class-schedules/${w.ids.cs101}/absences?date=2026-11-16`);
    assert.deepEqual(report.json().absent.map((a: { reason: string }) => a.reason), ["NO_TAP"]);
    assert.equal((await call(gil, "GET", `/api/v1/class-schedules/${w.ids.cs101}/absences?date=2026-11-17`)).statusCode, 422);

    const sheet = await call(gil, "GET", `/api/v1/class-schedules/${w.ids.cs101}/attendance-sheet`);
    assert.equal(sheet.statusCode, 200);
    assert.deepEqual(sheet.json().dates, ["2026-11-16"]);
    assert.equal((await call(hana, "GET", `/api/v1/class-schedules/${w.ids.cs101}/attendance-sheet`)).statusCode, 403);
    assert.equal((await call(await login("ana@t.test"), "GET", `/api/v1/class-schedules/${w.ids.cs101}/attendance-sheet`)).statusCode, 403);
  });

  test("laboratories: custodian create, move the kiosk, delete with 409 reasons; schedules need a roster", async () => {
    const cust = await login("cust@t.test");
    const gil = await login("gil@t.test");
    const body = { room_name: "Lab B", location_lat: 7.1, location_lng: 125.1 };
    assert.equal((await call(gil, "POST", "/api/v1/laboratories", body)).statusCode, 403);
    const created = await call(cust, "POST", "/api/v1/laboratories", { ...body, kiosk_id: "lab-1" });
    assert.equal(created.statusCode, 201); // the kiosk moves here from Lab 25
    const labs = (await call(cust, "GET", "/api/v1/laboratories")).json();
    assert.deepEqual(labs.map((l: { room_name: string; kiosk_id: string | null }) => [l.room_name, l.kiosk_id]), [["Lab 25", null], ["Lab B", "lab-1"]]);
    assert.equal((await call(cust, "PATCH", `/api/v1/laboratories/${created.json().id}`, { kiosk_id: null })).json().kiosk_id, null);
    assert.equal((await call(cust, "PATCH", `/api/v1/laboratories/${created.json().id}`, { kiosk_id: "bad/topic" })).statusCode, 400);

    const del = await call(cust, "DELETE", `/api/v1/laboratories/${w.ids.lab}`);
    assert.deepEqual([del.statusCode, del.json().error.code], [409, "LAB_HAS_SCHEDULES"]);
    assert.equal((await call(cust, "DELETE", `/api/v1/laboratories/${created.json().id}`)).statusCode, 204);

    const sec = await call(cust, "POST", "/api/v1/sections", { name: "BSIT 3A" });
    assert.equal(sec.statusCode, 201);
    const sched = { lab_id: w.ids.lab, instructor_id: w.ids.instructor, subject_id: w.ids.cs101Subject, section_id: sec.json().id, day_of_week: 2, start_time: "08:00", end_time: "09:00" };
    const noRoster = await call(cust, "POST", "/api/v1/class-schedules", { ...sched, user_ids: [] });
    assert.deepEqual([noRoster.statusCode, noRoster.json().error.code], [422, "INVALID_ROSTER"]);
    const ok = await call(cust, "POST", "/api/v1/class-schedules", { ...sched, user_ids: [w.ids.ana] });
    assert.deepEqual([ok.statusCode, ok.json().section, ok.json().subject_code, ok.json().roster_size], [201, "BSIT 3A", "CS101", 1]);
    const { section_id: _omit, ...noSection } = sched;
    const missing = await call(cust, "POST", "/api/v1/class-schedules", { ...noSection, day_of_week: 3, user_ids: [w.ids.ana] });
    assert.equal(missing.statusCode, 400); // schema: section_id is required
    const unknown = await call(cust, "POST", "/api/v1/class-schedules", { ...sched, subject_id: "00000000-0000-4000-8000-000000000000", day_of_week: 3, user_ids: [w.ids.ana] });
    assert.deepEqual([unknown.statusCode, unknown.json().error.code], [422, "VALIDATION_ERROR"]);
    assert.equal((await call(cust, "PUT", `/api/v1/class-schedules/${ok.json().id}/roster`, { user_ids: [] })).statusCode, 422);
    const byId = await call(cust, "GET", "/api/v1/users?role=STUDENT&student_ids=S-1,S-3,S-99");
    assert.deepEqual(byId.json().items.map((u: { student_id: string }) => u.student_id), ["S-3", "S-1"]); // ordered by name: Cruz, Reyes
  });

  test("subjects and sections are custodian-only; CSV import works", async () => {
    const cust = await login("cust@t.test");
    assert.equal((await call(await login("gil@t.test"), "GET", "/api/v1/subjects")).statusCode, 403);
    assert.equal((await call(await login("gil@t.test"), "GET", "/api/v1/sections")).statusCode, 403);
    const csv = (url: string, payload: string) => api.app.inject({ method: "POST", url, headers: { ...cust, "content-type": "text/csv" }, payload });
    const good = await csv("/api/v1/subjects/import", "code,title\nIT300,Networks\n");
    assert.deepEqual([good.statusCode, good.json().created[0].code], [201, "IT300"]);
    const dup = await csv("/api/v1/subjects/import", "code,title\nit300,Again\n");
    assert.deepEqual([dup.statusCode, dup.json().error.code], [422, "IMPORT_INVALID"]);
    assert.equal((await csv("/api/v1/sections/import", "name\nBSIT 1A\n")).statusCode, 201);
    const list = (await call(cust, "GET", "/api/v1/subjects?q=net")).json();
    assert.deepEqual([list.total, list.items[0].schedule_count], [1, 0]);
  });

  test("custodian CSV import: 201 with passwords, or 422 with per-row errors", async () => {
    const cust = await login("cust@t.test");
    const good = await api.app.inject({ method: "POST", url: "/api/v1/users/import", headers: { ...cust, "content-type": "text/csv" }, payload: "f_name,l_name,email,student_id\nA,One,a1@t.test,S-70\n" });
    assert.equal(good.statusCode, 201);
    assert.equal(good.json().created[0].email, "a1@t.test");
    const bad = await api.app.inject({ method: "POST", url: "/api/v1/users/import", headers: { ...cust, "content-type": "text/csv" }, payload: "f_name,l_name,email,student_id\nB,Two,nope,S-71\n" });
    assert.equal(bad.statusCode, 422);
    assert.deepEqual([bad.json().error.code, bad.json().error.errors[0].row], ["IMPORT_INVALID", 2]);
  });

  test("a deleted-with-history user is a 409 with the error envelope; unknown ids are 404", async () => {
    const cust = await login("cust@t.test");
    await w.tapAt(UIDS.ana, "08:00");
    const del = await call(cust, "DELETE", `/api/v1/users/${w.ids.ana}`);
    assert.deepEqual([del.statusCode, del.json().error.code], [409, "HAS_HISTORY"]);
    assert.equal((await call(cust, "DELETE", "/api/v1/users/00000000-0000-0000-0000-000000000000")).statusCode, 404);
    assert.equal((await call(cust, "DELETE", "/api/v1/users/not-a-uuid")).statusCode, 400);
  });

  test("web socket events reach the recorder: a tap emits SESSION_UPDATED", async () => {
    await w.tapAt(UIDS.ana, "08:00");
    assert.equal(w.events.of("SESSION_UPDATED").length, 1);
  });

  describe("live WebSocket (real hub, real sockets)", () => {
    // Collects every frame so a test can wait for one event without racing the others.
    const frames = (ws: { on(e: "message", f: (d: Buffer) => void): void }) => {
      const seen: { event: string; payload: Record<string, unknown> }[] = [];
      ws.on("message", (d) => seen.push(JSON.parse(d.toString())));
      const waitFor = async (event: string) => {
        for (let i = 0; i < 100; i++) {
          const hit = seen.find((f) => f.event === event);
          if (hit) return hit;
          await new Promise((r) => setTimeout(r, 20));
        }
        return undefined;
      };
      return { seen, waitFor };
    };
    const tapViaHttp = (app: App["app"], uid: string, hhmm: string) =>
      app.inject({
        method: "POST",
        url: "/api/v1/iot/telemetry",
        headers: { "x-kiosk-secret": "test-kiosk" },
        payload: { kiosk_id: "lab-1", is_offline_batch: false, scans: [{ rfid_uid: uid, recorded_at_ms: ms(hhmm) }] },
      });
    const connect = async (app: App["app"], email: string) => {
      const base = (app.server.address() as { port: number }).port;
      const ws = new WebSocket(`ws://127.0.0.1:${base}/api/v1/iot/live?token=${await tokenFor(app, email)}`);
      await new Promise<void>((res, rej) => (ws.once("open", res), ws.once("error", rej)));
      return ws;
    };
    const tokenFor = async (app: App["app"], email: string) =>
      (await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email, password: "password1" } })).json().token as string;

    test("an instructor socket receives SESSION_UPDATED when a student taps", async () => {
      const live = await makeLiveApp(db, w.clock);
      await live.app.listen({ port: 0, host: "127.0.0.1" });
      try {
        const ws = await connect(live.app, "gil@t.test");
        const f = frames(ws);
        assert.equal((await tapViaHttp(live.app, UIDS.ana, "08:00")).statusCode, 200);
        const got = await f.waitFor("SESSION_UPDATED");
        assert.ok(got, "no SESSION_UPDATED frame");
        assert.equal(got.payload.status, "PENDING_SEAT");
        ws.terminate();
      } finally {
        await live.app.close();
      }
    });

    test("CARD_TAPPED reaches only the custodian socket that armed ENROLL_LISTEN", async () => {
      const hub = createHub({ clock: w.clock });
      const live = await makeLiveApp(db, w.clock, hub);
      await live.app.listen({ port: 0, host: "127.0.0.1" });
      try {
        const armed = await connect(live.app, "cust@t.test");
        const idle = await connect(live.app, "cust@t.test");
        const fa = frames(armed);
        const fi = frames(idle);
        armed.send(JSON.stringify({ event: "ENROLL_LISTEN", payload: { kiosk_id: "lab-1", enabled: true } }));
        await new Promise((r) => setTimeout(r, 100));
        assert.equal(hub.enrollRead("lab-1", UIDS.stranger, ms("08:00"), null), "UID_SENT");
        const got = await fa.waitFor("CARD_TAPPED");
        assert.ok(got, "armed socket got no CARD_TAPPED");
        assert.equal(got.payload.kiosk_id, "lab-1");
        assert.equal(got.payload.bound_to, null);
        await new Promise((r) => setTimeout(r, 100));
        assert.equal(fi.seen.some((x) => x.event === "CARD_TAPPED"), false, "unarmed socket must not get CARD_TAPPED");
        armed.terminate();
        idle.terminate();
      } finally {
        await live.app.close();
      }
    });
  });

  test("GET /api/v1/students directory is accessible to instructors and custodians only", async () => {
    assert.equal((await call(await login("ana@t.test"), "GET", "/api/v1/students")).statusCode, 403);
    const gilRes = await call(await login("gil@t.test"), "GET", "/api/v1/students?q=reyes");
    assert.equal(gilRes.statusCode, 200);
    assert.deepEqual(gilRes.json().items.map((u: { email: string }) => u.email), ["ana@t.test"]);
    const custRes = await call(await login("cust@t.test"), "GET", "/api/v1/students?student_ids=S-2,S-3");
    assert.equal(custRes.statusCode, 200);
    assert.deepEqual(custRes.json().items.map((u: { student_id: string }) => u.student_id), ["S-3", "S-2"]);
  });

  test("HTTP manual fallbacks, reassign_pc, and enrollment batches endpoints", async () => {
    const gil = await login("gil@t.test");
    const cust = await login("cust@t.test");

    const manual = await call(gil, "POST", "/api/v1/attendance-sessions/manual", { schedule_id: w.ids.cs101, user_id: w.ids.ana });
    assert.equal(manual.statusCode, 201);
    const sid = manual.json().id;

    const seated = await call(gil, "PATCH", `/api/v1/attendance-sessions/${sid}`, { action: "manual_seat", workstation_id: w.pcs[0].id });
    assert.equal(seated.statusCode, 200);
    assert.equal(seated.json().status, "OCCUPIED");

    const moved = await call(cust, "PATCH", `/api/v1/attendance-sessions/${sid}`, { action: "reassign_pc", workstation_id: w.pcs[1].id, mark_previous_maintenance: true });
    assert.equal(moved.statusCode, 200);
    assert.equal(moved.json().pc_number, 2);

    const out = await call(gil, "PATCH", `/api/v1/attendance-sessions/${sid}`, { action: "manual_checkout" });
    assert.equal(out.statusCode, 200);
    assert.equal(out.json().status, "COMPLETED");

    const batch = await call(cust, "POST", "/api/v1/enrollment-batches", {
      name: "HTTP Batch",
      csv: "f_name,l_name,email,student_id\nTest,Student,ts@t.test,S-99\n",
    });
    assert.equal(batch.statusCode, 201);
    const bid = batch.json().batch.id;
    assert.equal((await call(cust, "GET", `/api/v1/enrollment-batches/${bid}`)).statusCode, 200);
    assert.equal((await call(cust, "PATCH", `/api/v1/enrollment-batches/${bid}`, { status: "ARCHIVED" })).statusCode, 200);
    assert.equal((await call(cust, "POST", `/api/v1/enrollment-batches/${bid}/enroll-schedules`, { schedule_ids: [w.ids.cs101] })).statusCode, 200);
    assert.equal((await call(cust, "DELETE", `/api/v1/enrollment-batches/${bid}`)).statusCode, 204);
  });
});
