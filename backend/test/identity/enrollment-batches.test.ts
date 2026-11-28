import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import type pg from "pg";
import { closeDb, dbSkip, resetDb, testDb } from "../helpers/db.js";
import { makeWorld, UIDS, type World } from "../helpers/world.js";

describe("enrollment batches (FR-15)", { skip: dbSkip }, () => {
  let db: pg.Pool;
  let w: World;

  before(async () => { db = await testDb(); });
  after(closeDb);
  beforeEach(async () => {
    await resetDb(db);
    w = await makeWorld(db);
  });

  test("Match-or-Create creates new students, matches existing ones in CSV order, and optionally enrolls in schedules", async () => {
    const custP = w.principal(w.ids.custodian, "CUSTODIAN");
    const csv = [
      "first_name,middle_name,last_name,suffix,email,student_id,rfid_uid",
      "Ana,,Reyes,,ana@t.test,S-1,",
      "Maria,Cruz,Lim,,maria@t.test,S-10,04CC0001",
      "Ben,,Santos,,ben@t.test,S-2,",
      "Jose,,Rizal,Jr.,jose@t.test,S-11,",
    ].join("\n");

    const r = await w.identity.enrollmentBatches.create(custP, {
      csv,
      name: "BSIT 3A Batch",
      scheduleIds: [w.ids.cs101],
    });
    assert.ok(r.ok, r.ok ? "" : r.error.message);
    assert.deepEqual(r.value.summary, {
      total: 4,
      created_count: 2,
      matched_count: 2,
      already_has_rfid_count: 3, // ana, maria (from csv), ben
    });
    assert.equal(r.value.batch.total_count, 4);
    assert.equal(r.value.batch.enrolled_count, 3);
    assert.deepEqual(
      r.value.items.map((i) => [i.position, i.email, i.was_created, i.has_rfid]),
      [
        [1, "ana@t.test", false, true],
        [2, "maria@t.test", true, true],
        [3, "ben@t.test", false, true],
        [4, "jose@t.test", true, false],
      ],
    );
    assert.equal(r.value.created.length, 2);

    // Maria and Jose were enrolled into CS101 automatically.
    const roster = await w.facilities.rosters.get(w.ids.cs101, custP);
    assert.ok(roster.ok);
    assert.ok(roster.value.some((s) => s.email === "maria@t.test"));
    assert.ok(roster.value.some((s) => s.email === "jose@t.test"));

    // Live enrolled_count updates when Jose gets a card later.
    await w.identity.users.bindRfid(custP, r.value.created[1].id, "04CC0002");
    const detail = await w.identity.enrollmentBatches.get(r.value.batch.id);
    assert.ok(detail.ok);
    assert.equal(detail.value.batch.enrolled_count, 4);
  });

  test("rejects email/student_id mismatch, non-student match, or card conflict all-or-nothing", async () => {
    const custP = w.principal(w.ids.custodian, "CUSTODIAN");
    const csv = [
      "f_name,l_name,email,student_id,rfid_uid",
      "Cross,Match,ana@t.test,S-2,", // ana's email + ben's student_id
      "Prof,Match,gil@t.test,S-99,", // instructor email
      "Card,Conflict,new@t.test,S-98," + UIDS.ana,
    ].join("\n");

    const r = await w.identity.enrollmentBatches.create(custP, { csv });
    assert.ok(!r.ok && r.error.code === "IMPORT_INVALID");
    const errors = (r.error.details?.errors as { row: number; field: string }[]) ?? [];
    assert.equal(errors.length, 3);
    assert.equal((await w.identity.enrollmentBatches.list({ limit: 10, offset: 0 })).total, 0);
  });

  test("archive, enrollSchedules, and delete metadata keep accounts intact", async () => {
    const custP = w.principal(w.ids.custodian, "CUSTODIAN");
    const csv = "f_name,l_name,email,student_id\nNew,One,n1@t.test,S-80\n";
    const created = await w.identity.enrollmentBatches.create(custP, { csv, name: "Lab Batch" });
    assert.ok(created.ok);
    const batchId = created.value.batch.id;

    const added = await w.identity.enrollmentBatches.enrollSchedules(custP, batchId, [w.ids.cs102]);
    assert.ok(added.ok && added.value.enrolled_count === 1 && added.value.skipped_already_enrolled_count === 0);

    const again = await w.identity.enrollmentBatches.enrollSchedules(custP, batchId, [w.ids.cs102]);
    assert.ok(again.ok && again.value.enrolled_count === 0 && again.value.skipped_already_enrolled_count === 1);

    const archived = await w.identity.enrollmentBatches.update(custP, batchId, { name: "Archived Batch", status: "ARCHIVED" });
    assert.ok(archived.ok && archived.value.status === "ARCHIVED" && archived.value.name === "Archived Batch");

    const del = await w.identity.enrollmentBatches.remove(custP, batchId);
    assert.ok(del.ok);
    // Student account still exists.
    assert.ok((await w.identity.users.getUser(created.value.created[0].id)) !== null);
  });

  test("blank Email matches by Student ID, else creates with a generated unique email", async () => {
    const custP = w.principal(w.ids.custodian, "CUSTODIAN");
    await db.query("UPDATE users SET email = 's.reyes.a@tala.cisc.edu' WHERE id = $1", [w.ids.carla]); // occupy Ana Reyes' base
    const csv = "First Name,Last Name,Email,Student ID\nAna,Reyes,,S-1\nAndre,Reyes,,S-90\nKurt Vincent,Velasco,,S-91\n";
    const r = await w.identity.enrollmentBatches.create(custP, { csv });
    assert.ok(r.ok, r.ok ? "" : JSON.stringify(r.error));
    assert.deepEqual(r.value.created.map((c) => c.email), ["s.reyes.a2@tala.cisc.edu", "s.velasco.kv@tala.cisc.edu"]);
    const ana = (await db.query("SELECT email FROM users WHERE id = $1", [w.ids.ana])).rows[0];
    assert.equal(ana.email, "ana@t.test");
  });
});
