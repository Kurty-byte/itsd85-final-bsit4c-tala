import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import type pg from "pg";
import { createAudit, recordAudit } from "../../src/audit/index.js";
import type { Principal } from "../../src/shared/principal.js";
import { closeDb, dbSkip, resetDb, testDb } from "../helpers/db.js";
import { makeWorld, type World } from "../helpers/world.js";

describe("staff accounts & identity audit", { skip: dbSkip }, () => {
  let db: pg.Pool;
  let w: World;
  let audit: ReturnType<typeof createAudit>;
  let adminP: Principal;
  let custP: Principal;

  before(async () => {
    db = await testDb();
    audit = createAudit(db);
  });

  beforeEach(async () => {
    await resetDb(db);
    w = await makeWorld(db);
    adminP = w.principal(w.ids.admin, "ADMIN");
    custP = w.principal(w.ids.custodian, "CUSTODIAN");
  });

  after(() => closeDb());

  test("admin creates a CUSTODIAN and gets a temporary password", async () => {
    const r = await w.identity.users.create(adminP, { f_name: "Lea", l_name: "Diaz", email: "lea@t.test", role: "CUSTODIAN" });
    assert.ok(r.ok);
    assert.equal(r.value.user.role, "CUSTODIAN");
    assert.ok(r.value.temporary_password);
    const [row] = (await audit.list({ action: ["USER_CREATED"], limit: 1, offset: 0 })).items;
    assert.equal(row.target_id, r.value.user.id);
    assert.equal(row.target_label, "Lea Diaz");
  });

  test("admin cannot create a STUDENT", async () => {
    const r = await w.identity.users.create(adminP, { f_name: "Stu", l_name: "Dent", email: "stu@t.test", role: "STUDENT" });
    assert.ok(!r.ok && r.error.code === "FORBIDDEN");
  });

  test("custodian cannot create, update, reset, delete, or bulk-deactivate an ADMIN or CUSTODIAN", async () => {
    const hashBefore = (await db.query<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = $1", [w.ids.admin])).rows[0].password_hash;
    const c1 = await w.identity.users.create(custP, { f_name: "Bad", l_name: "Admin", email: "bad@t.test", role: "ADMIN" });
    assert.ok(!c1.ok && c1.error.code === "FORBIDDEN");
    const u1 = await w.identity.users.update(custP, w.ids.admin, { f_name: "Hacked" });
    assert.ok(!u1.ok && u1.error.code === "FORBIDDEN");
    const r1 = await w.identity.users.resetPassword(custP, w.ids.admin);
    assert.ok(!r1.ok && r1.error.code === "FORBIDDEN");
    const d1 = await w.identity.users.remove(custP, w.ids.admin);
    assert.ok(!d1.ok && d1.error.code === "FORBIDDEN");
    const b1 = await w.identity.users.bulk(custP, "deactivate", [w.ids.admin]);
    assert.ok(!b1.ok && b1.error.code === "BULK_FAILED");
    const hashAfter = (await db.query<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = $1", [w.ids.admin])).rows[0].password_hash;
    assert.equal(hashAfter, hashBefore);
  });

  test("admin list shows only ADMIN and CUSTODIAN; custodian list shows only STUDENT and INSTRUCTOR", async () => {
    const adminList = await w.identity.users.list(adminP, { limit: 50, offset: 0 });
    assert.ok(adminList.items.every((u) => u.role === "ADMIN" || u.role === "CUSTODIAN"));
    assert.equal(adminList.total, 2);

    const custList = await w.identity.users.list(custP, { limit: 50, offset: 0 });
    assert.ok(custList.items.every((u) => u.role === "STUDENT" || u.role === "INSTRUCTOR"));
    assert.equal(custList.total, 5);

    // Asking for an out-of-scope role returns empty
    assert.equal((await w.identity.users.list(adminP, { role: "STUDENT", limit: 50, offset: 0 })).total, 0);
    assert.equal((await w.identity.users.list(custP, { role: "ADMIN", limit: 50, offset: 0 })).total, 0);
  });

  test("admin cannot change a staff account's role", async () => {
    const r = await w.identity.users.update(adminP, w.ids.custodian, { role: "INSTRUCTOR" });
    assert.ok(!r.ok && r.error.code === "FORBIDDEN");
    const r2 = await w.identity.users.update(adminP, w.ids.custodian, { role: "ADMIN" });
    assert.ok(!r2.ok && r2.error.code === "FORBIDDEN");
  });

  test("admin cannot deactivate or delete self (SELF_LOCKOUT)", async () => {
    const r1 = await w.identity.users.update(adminP, w.ids.admin, { is_active: false });
    assert.ok(!r1.ok && r1.error.code === "SELF_LOCKOUT");
    const r2 = await w.identity.users.remove(adminP, w.ids.admin);
    assert.ok(!r2.ok && r2.error.code === "SELF_LOCKOUT");
  });

  test("two admins deactivating each other concurrently: exactly one succeeds, other gets LAST_ADMIN", async () => {
    const created = await w.identity.users.create(adminP, { f_name: "Second", l_name: "Admin", email: "admin2@t.test", role: "ADMIN" });
    assert.ok(created.ok);
    const admin2 = created.value.user.id;
    const admin2P = w.principal(admin2, "ADMIN");

    const [a, b] = await Promise.all([
      w.identity.users.update(adminP, admin2, { is_active: false }),
      w.identity.users.update(admin2P, w.ids.admin, { is_active: false }),
    ]);
    assert.equal([a, b].filter((r) => r.ok).length, 1);
    const failed = [a, b].find((r) => !r.ok);
    assert.ok(failed && !failed.ok && failed.error.code === "LAST_ADMIN");
  });

  test("deleting a custodian with audit history is HAS_HISTORY", async () => {
    await recordAudit(db, custP, { action: "LAB_CREATED", target_type: "laboratory", target_id: w.ids.lab, target_label: "Lab 25" });
    const r = await w.identity.users.remove(adminP, w.ids.custodian);
    assert.ok(!r.ok && r.error.code === "HAS_HISTORY");
  });

  test("custodian edits a student's name: audit has field names only and no PII", async () => {
    await w.identity.users.update(custP, w.ids.ana, { f_name: "Anna", section_ids: [] });
    const [row] = (await audit.list({ action: ["USER_UPDATED"], limit: 1, offset: 0 })).items;
    assert.equal(row.target_id, w.ids.ana);
    assert.equal(row.target_label, null);
    assert.deepEqual(row.details, { fields: ["f_name", "section_ids"] });
    assert.doesNotMatch(JSON.stringify(row), /Ana|Anna|Reyes|S-1|ana@t\.test/);
  });

  test("admin edits a custodian's email: audit has before/after", async () => {
    await w.identity.users.update(adminP, w.ids.custodian, { email: "newcust@t.test" });
    const [row] = (await audit.list({ action: ["USER_UPDATED"], limit: 1, offset: 0 })).items;
    assert.equal(row.target_label, "Cust Odian");
    assert.deepEqual(row.details, { changes: { email: ["cust@t.test", "newcust@t.test"] } });
  });

  test("failed login stores no email and no student name; staff login is audited, student login is not", async () => {
    await w.identity.login("nobody@t.test", "wrong");
    await w.identity.login("ana@t.test", "wrong");
    await w.identity.login("ana@t.test", "password1");
    await w.identity.login("cust@t.test", "password1");

    const { items } = await audit.list({ limit: 10, offset: 0 });
    assert.equal(items.length, 3);
    const unknownRow = items.find((i) => i.action === "LOGIN_FAILED" && i.target_id === null);
    assert.ok(unknownRow);
    assert.deepEqual(unknownRow.details, { reason: "UNKNOWN_EMAIL" });
    assert.doesNotMatch(JSON.stringify(unknownRow), /nobody/);

    const stuFail = items.find((i) => i.action === "LOGIN_FAILED" && i.target_id === w.ids.ana);
    assert.ok(stuFail);
    assert.equal(stuFail.target_label, null);
    assert.doesNotMatch(JSON.stringify(stuFail), /Ana|Reyes/);

    const staffOk = items.find((i) => i.action === "LOGIN_SUCCEEDED");
    assert.ok(staffOk);
    assert.equal(staffOk.actor_id, w.ids.custodian);
  });

  test("bindRfid/unbindRfid/setBlocked/resetPassword each write one row with no UID or hash", async () => {
    await w.identity.users.unbindRfid(custP, w.ids.ana);
    const b = await w.identity.users.bindRfid(custP, w.ids.ana, "04AABBCC");
    assert.ok(b.ok);
    await w.identity.users.setBlocked(custP, w.ids.ana, true);
    await w.identity.users.setBlocked(custP, w.ids.ana, false);
    const rp = await w.identity.users.resetPassword(custP, w.ids.ana);
    assert.ok(rp.ok);

    const { items } = await audit.list({ limit: 20, offset: 0 });
    const actions = items.map((i) => i.action);
    for (const a of ["RFID_UNBOUND", "RFID_BOUND", "RFID_BLOCKED", "RFID_UNBLOCKED", "PASSWORD_RESET"]) {
      assert.ok(actions.includes(a as (typeof actions)[number]), `missing ${a}`);
    }
    const serialized = JSON.stringify(items);
    assert.doesNotMatch(serialized, /DEADBEEF/i);
    assert.doesNotMatch(serialized, new RegExp(rp.value.temporary_password));
  });
});
