import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import type pg from "pg";
import { closeDb, dbSkip, resetDb, testDb } from "./helpers/db.js";
import { makeApp, makeWorld, UIDS, type World } from "./helpers/world.js";

describe("list sort/filters and all-or-nothing bulk actions", { skip: dbSkip }, () => {
  let db: pg.Pool;
  let w: World;
  let api: Awaited<ReturnType<typeof makeApp>>;
  before(async () => void (db = await testDb()));
  after(closeDb);
  afterEach(async () => void (await api?.app.close()));
  beforeEach(async () => {
    await resetDb(db);
    w = await makeWorld(db);
    api = await makeApp(db, w.clock);
  });

  const failed = (r: { ok: boolean; error?: { code: string; details?: Record<string, unknown> } }) => {
    assert.ok(!r.ok && r.error);
    return r.error;
  };
  const exists = async (table: string, id: string) => (await db.query(`SELECT 1 FROM ${table} WHERE id = $1`, [id])).rowCount === 1;
  const login = async (email: string) => ({ authorization: `Bearer ${(await api.app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email, password: "password1" } })).json().token}` });

  test("users: is_active filter and whitelisted sort", async () => {
    await db.query("UPDATE users SET is_active = FALSE WHERE id = $1", [w.ids.ben]);
    const custP = w.principal(w.ids.custodian, "CUSTODIAN");
    const users = w.identity.users;
    const page = { role: "STUDENT", limit: 50, offset: 0 };
    assert.deepEqual((await users.list(custP, { ...page, is_active: false })).items.map((u) => u.id), [w.ids.ben]);
    assert.equal((await users.list(custP, { ...page, is_active: true })).total, 2);
    assert.deepEqual((await users.list(custP, { ...page, sort: "email", order: "desc" })).items.map((u) => u.id), [w.ids.carla, w.ids.ben, w.ids.ana]);
    assert.deepEqual((await users.list(custP, { ...page, sort: "x; DROP TABLE users" })).items.map((u) => u.id), [w.ids.carla, w.ids.ana, w.ids.ben], "falls back to name order");
  });

  test("users bulk: deactivate/activate apply to all; a custodian id rejects the whole batch", async () => {
    const custP = w.principal(w.ids.custodian, "CUSTODIAN");
    const users = w.identity.users;
    const r = await users.bulk(custP, "deactivate", [w.ids.ana, w.ids.ben]);
    assert.ok(r.ok && r.value.length === 2);
    assert.equal((await users.list(custP, { role: "STUDENT", is_active: false, limit: 50, offset: 0 })).total, 2);
    const bad = failed(await users.bulk(custP, "activate", [w.ids.ana, w.ids.custodian]));
    assert.equal(bad.code, "BULK_FAILED");
    assert.deepEqual((bad.details!.errors as { id: string; code: string }[]).map((e) => [e.id, e.code]), [[w.ids.custodian, "FORBIDDEN"]]);
    assert.equal((await users.list(custP, { role: "STUDENT", is_active: true, limit: 50, offset: 0 })).total, 1, "Ana stays inactive: nothing applied");
  });

  test("users bulk delete: one user with history rolls everything back and every failure is listed", async () => {
    const custP = w.principal(w.ids.custodian, "CUSTODIAN");
    await w.tapAt(UIDS.ana, "08:00"); // Ana now has attendance history
    const r = failed(await w.identity.users.bulk(custP, "delete", [w.ids.ben, w.ids.ana, w.ids.carla]));
    assert.deepEqual((r.details!.errors as { id: string; code: string }[]).map((e) => [e.id, e.code]), [[w.ids.ana, "HAS_HISTORY"]]);
    assert.ok((await exists("users", w.ids.ben)) && (await exists("users", w.ids.carla)));
    assert.ok((await w.identity.users.bulk(custP, "delete", [w.ids.ben, w.ids.carla])).ok);
    assert.ok(!(await exists("users", w.ids.ben)));
  });

  test("users bulk sections: bind adds, replace overwrites, unbind removes; non-student rolls back all", async () => {
    const custP = w.principal(w.ids.custodian, "CUSTODIAN");
    const users = w.identity.users;
    const s1 = await w.facilities.sections.create(custP, { name: "BSCS-3A" });
    const s2 = await w.facilities.sections.create(custP, { name: "BSCS-3B" });
    assert.ok(s1.ok && s2.ok);
    const sec1 = (s1.value as { id: string }).id;
    const sec2 = (s2.value as { id: string }).id;
    const sectionsOf = async (uid: string) =>
      (await db.query<{ section_id: string }>("SELECT section_id FROM section_members WHERE user_id = $1 ORDER BY section_id", [uid])).rows.map((r) => r.section_id);

    // Pre-bind Ana to sec1; additive bind of [sec1, sec2] to Ana & Ben preserves sec1 and is idempotent.
    assert.ok((await users.bulk(custP, "bind_sections", [w.ids.ana], [sec1])).ok);
    const bindRes = await users.bulk(custP, "bind_sections", [w.ids.ana, w.ids.ben], [sec1, sec2]);
    assert.ok(bindRes.ok && bindRes.value.length === 2);
    assert.deepEqual(await sectionsOf(w.ids.ana), [sec1, sec2].sort());
    assert.deepEqual(await sectionsOf(w.ids.ben), [sec1, sec2].sort());

    // Non-student in the batch rejects the whole batch (Carla stays unbound).
    const badRole = failed(await users.bulk(custP, "bind_sections", [w.ids.carla, w.ids.instructor], [sec1]));
    assert.equal(badRole.code, "BULK_FAILED");
    assert.deepEqual((badRole.details!.errors as { id: string; code: string }[]).map((e) => [e.id, e.code]), [[w.ids.instructor, "VALIDATION_ERROR"]]);
    assert.deepEqual(await sectionsOf(w.ids.carla), []);

    // Unknown section_id or empty section_ids for bind/unbind fails with VALIDATION_ERROR.
    assert.equal(failed(await users.bulk(custP, "bind_sections", [w.ids.ana], [])).code, "VALIDATION_ERROR");
    assert.equal(failed(await users.bulk(custP, "bind_sections", [w.ids.ana], ["00000000-0000-0000-0000-000000000099"])).code, "VALIDATION_ERROR");

    // Unbind removes only the specified section.
    assert.ok((await users.bulk(custP, "unbind_sections", [w.ids.ana, w.ids.ben], [sec1])).ok);
    assert.deepEqual(await sectionsOf(w.ids.ana), [sec2]);
    assert.deepEqual(await sectionsOf(w.ids.ben), [sec2]);

    // Replace overwrites all bindings (and [] clears them).
    assert.ok((await users.bulk(custP, "replace_sections", [w.ids.ana, w.ids.ben], [sec1])).ok);
    assert.deepEqual(await sectionsOf(w.ids.ana), [sec1]);
    assert.ok((await users.bulk(custP, "replace_sections", [w.ids.ana], [])).ok);
    assert.deepEqual(await sectionsOf(w.ids.ana), []);

    // HTTP check: bind_sections via POST /api/v1/users/bulk
    const cust = await login("cust@t.test");
    const httpBind = await api.app.inject({
      method: "POST",
      url: "/api/v1/users/bulk",
      headers: cust as never,
      payload: { action: "bind_sections", ids: [w.ids.carla], section_ids: [sec1] },
    });
    assert.equal(httpBind.statusCode, 200);
    assert.equal(httpBind.json().count, 1);
    assert.deepEqual(await sectionsOf(w.ids.carla), [sec1]);
  });

  test("subjects: sort by used-by and bulk delete is all-or-nothing", async () => {
    const custP = w.principal(w.ids.custodian, "CUSTODIAN");
    const extra = await w.facilities.subjects.create(custP, { code: "AA1", title: "Unused" });
    assert.ok(extra.ok);
    const list = (o: object) => w.facilities.subjects.list({ limit: 50, offset: 0, ...o });
    assert.deepEqual((await list({ sort: "schedule_count", order: "desc" })).items.map((s) => s.code).at(-1), "AA1");
    assert.equal((await list({ sort: "code", order: "asc" })).items[0].code, "AA1");
    const r = failed(await w.facilities.subjects.bulkRemove(custP, [(extra.value as { id: string }).id, w.ids.cs101Subject]));
    assert.deepEqual((r.details!.errors as { id: string; code: string }[]).map((e) => [e.id, e.code]), [[w.ids.cs101Subject, "IN_USE"]]);
    assert.ok(await exists("subjects", (extra.value as { id: string }).id), "the unused subject survived the rollback");
    assert.ok((await w.facilities.subjects.bulkRemove(custP, [(extra.value as { id: string }).id])).ok);
  });

  test("schedules: day filter takes several days, sort by subject, bulk delete rejects ones with history", async () => {
    const custP = w.principal(w.ids.custodian, "CUSTODIAN");
    const list = (o: object) => w.facilities.schedules.list({ limit: 50, offset: 0, ...o });
    assert.equal((await list({ day_of_week: [1, 2] })).total, 2);
    assert.equal((await list({ day_of_week: [2] })).total, 0);
    assert.deepEqual((await list({ sort: "subject", order: "desc" })).items.map((s) => s.subject_code), ["CS102", "CS101"]);
    await w.tapAt(UIDS.ana, "08:00");
    const r = failed(await w.facilities.schedules.bulkRemove(custP, [w.ids.cs101, w.ids.cs102]));
    assert.deepEqual((r.details!.errors as { id: string; code: string }[]).map((e) => [e.id, e.code]), [[w.ids.cs101, "HAS_HISTORY"]]);
    assert.ok(await exists("class_schedules", w.ids.cs102));
    assert.ok((await w.facilities.schedules.bulkRemove(custP, [w.ids.cs102])).ok);
  });

  test("sessions bulk: set_result by the owning instructor applies to all and emits events after commit; a foreign session rejects all", async () => {
    await w.tapAt(UIDS.ana, "08:00");
    await w.tapAt(UIDS.ben, "08:01");
    const ids = [(await w.sessionsOf(w.ids.ana))[0].id, (await w.sessionsOf(w.ids.ben))[0].id];
    const prof = w.principal(w.ids.instructor, "INSTRUCTOR");
    w.events.all.length = 0;
    const r = await w.attendance.bulkAction(prof, { action: "set_result", result: "LATE", ids });
    assert.deepEqual(r.ok && r.value, 2);
    assert.equal(w.events.of("SESSION_UPDATED").length, 2);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM attendance_sessions WHERE result = 'LATE'")).rows[0].n, 2);

    w.events.all.length = 0;
    const other = failed(await w.attendance.bulkAction(w.principal(w.ids.otherInstructor, "INSTRUCTOR"), { action: "set_result", result: "ABSENT", ids }));
    assert.equal(other.code, "BULK_FAILED");
    assert.equal(w.events.all.length, 0, "no events when the batch rolled back");
    assert.equal((await db.query("SELECT count(*)::int AS n FROM attendance_sessions WHERE result = 'ABSENT'")).rows[0].n, 0);
  });

  test("sessions bulk review: needs UNVERIFIED_EXIT; rejecting sets ABSENT", async () => {
    await w.tapAt(UIDS.ana, "08:00");
    await w.tapAt(UIDS.ben, "08:01");
    const [a, b] = [(await w.sessionsOf(w.ids.ana))[0].id, (await w.sessionsOf(w.ids.ben))[0].id];
    await db.query("UPDATE attendance_sessions SET status = 'UNVERIFIED_EXIT', review_status = 'PENDING_REVIEW' WHERE id = $1", [a]);
    const prof = w.principal(w.ids.instructor, "INSTRUCTOR");
    const bad = failed(await w.attendance.bulkAction(prof, { action: "instructor_review", review_status: "REJECTED", ids: [a, b] }));
    assert.deepEqual((bad.details!.errors as { id: string; code: string }[]).map((e) => [e.id, e.code]), [[b, "INVALID_STATE"]]);
    const ok = await w.attendance.bulkAction(prof, { action: "instructor_review", review_status: "REJECTED", ids: [a] });
    assert.ok(ok.ok);
    assert.deepEqual((await db.query("SELECT review_status, result FROM attendance_sessions WHERE id = $1", [a])).rows[0], { review_status: "REJECTED", result: "ABSENT" });
  });

  test("HTTP: repeated query params, 400 on an unknown sort, 422 BULK_FAILED, 403 for the wrong role", async () => {
    await w.tapAt(UIDS.ana, "08:00");
    const cust = await login("cust@t.test");
    const prof = await login("gil@t.test");
    const get = (h: object, url: string) => api.app.inject({ method: "GET", url, headers: h as never });
    const list = await get(prof, "/api/v1/attendance-sessions?status=PENDING_SEAT&status=OCCUPIED&result=PRESENT&sort=student&order=desc");
    assert.deepEqual([list.statusCode, list.json().total], [200, 1]);
    assert.equal((await get(prof, "/api/v1/attendance-sessions?status=PENDING_SEAT")).json().total, 1, "a single value is coerced to a list");
    assert.equal((await get(prof, "/api/v1/attendance-sessions?sort=password")).statusCode, 400);
    assert.equal((await get(cust, "/api/v1/users?role=STUDENT&is_active=true&sort=email")).statusCode, 200);

    const post = (h: object, url: string, payload: object) => api.app.inject({ method: "POST", url, headers: h as never, payload });
    const bulkFail = await post(cust, "/api/v1/subjects/bulk", { action: "delete", ids: [w.ids.cs101Subject] });
    assert.equal(bulkFail.statusCode, 422);
    assert.deepEqual([bulkFail.json().error.code, bulkFail.json().error.errors[0].code], ["BULK_FAILED", "IN_USE"]);
    assert.equal((await post(prof, "/api/v1/users/bulk", { action: "delete", ids: [w.ids.ben] })).statusCode, 403);
    assert.equal((await post(cust, "/api/v1/users/bulk", { action: "delete", ids: [] })).statusCode, 400);
    assert.equal((await post(cust, "/api/v1/users/bulk", { action: "deactivate", ids: [w.ids.ben, w.ids.carla] })).json().count, 2);
    const sid = (await w.sessionsOf(w.ids.ana))[0].id;
    assert.equal((await post(prof, "/api/v1/attendance-sessions/bulk", { action: "set_result", result: "ABSENT", ids: [sid] })).json().count, 1);
    assert.equal((await post(cust, "/api/v1/attendance-sessions/bulk", { action: "set_result", result: "ABSENT", ids: [sid] })).statusCode, 403);
  });
});
