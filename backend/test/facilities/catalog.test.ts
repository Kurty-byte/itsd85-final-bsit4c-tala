import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import type pg from "pg";
import { closeDb, dbSkip, resetDb, testDb } from "../helpers/db.js";
import { makeWorld, type World } from "../helpers/world.js";

describe("facilities: subjects and sections", { skip: dbSkip }, () => {
  let db: pg.Pool;
  let w: World;
  before(async () => void (db = await testDb()));
  after(closeDb);
  beforeEach(async () => {
    await resetDb(db);
    w = await makeWorld(db);
  });
  const code = (r: { ok: boolean; error?: { code: string } }) => r.error?.code ?? "OK";
  const count = async (t: string) => (await db.query(`SELECT 1 FROM ${t}`)).rowCount;
  const page = { limit: 50, offset: 0 };
  const custP = () => w.principal(w.ids.custodian, "CUSTODIAN");

  describe("subjects", () => {
    test("create trims, rejects case-insensitive duplicates, lists with schedule_count and search", async () => {
      const r = await w.facilities.subjects.create(custP(), { code: " IT300 ", title: " Networks " });
      assert.ok(r.ok);
      assert.deepEqual([r.value.code, r.value.title, r.value.schedule_count], ["IT300", "Networks", 0]);
      assert.equal(code(await w.facilities.subjects.create(custP(), { code: "it300", title: "x" })), "SUBJECT_TAKEN");
      assert.equal(code(await w.facilities.subjects.create(custP(), { code: "", title: "x" })), "VALIDATION_ERROR");
      const all = await w.facilities.subjects.list(page);
      assert.deepEqual(all.items.map((s) => [s.code, s.schedule_count]), [["CS101", 1], ["CS102", 1], ["IT300", 0]]);
      assert.deepEqual((await w.facilities.subjects.list({ ...page, q: "structures" })).items.map((s) => s.code), ["CS102"]);
    });

    test("rename shows up on schedules; duplicate rename is refused", async () => {
      const r = await w.facilities.subjects.update(custP(), w.ids.cs101Subject, { code: "CS111", title: "Renamed" });
      assert.ok(r.ok);
      const s = await w.facilities.schedules.get(w.ids.cs101);
      assert.deepEqual([s?.subject_code, s?.subject_title], ["CS111", "Renamed"]);
      assert.equal(code(await w.facilities.subjects.update(custP(), w.ids.cs101Subject, { code: "cs102" })), "SUBJECT_TAKEN");
    });

    test("remove: in use is blocked, unused goes, again is NOT_FOUND", async () => {
      const used = await w.facilities.subjects.remove(custP(), w.ids.cs101Subject);
      assert.equal(code(used), "IN_USE");
      assert.match(used.ok ? "" : used.error.message, /1 schedule/);
      const r = await w.facilities.subjects.create(custP(), { code: "TMP", title: "Temp" });
      assert.ok(r.ok);
      assert.equal(code(await w.facilities.subjects.remove(custP(), r.value.id)), "OK");
      assert.equal(code(await w.facilities.subjects.remove(custP(), r.value.id)), "NOT_FOUND");
    });

    test("import: happy path, header, duplicates, and nothing written on any error", async () => {
      const ok = await w.facilities.subjects.import(custP(), "﻿Code, Title\nIT300,Networks\nIT301,Security\n");
      assert.ok(ok.ok && ok.created.length === 2);
      const before = await count("subjects");
      const rejected = async (csv: string) => {
        const r = await w.facilities.subjects.import(custP(), csv);
        assert.ok(!r.ok);
        assert.equal(await count("subjects"), before);
        return r.errors;
      };
      assert.equal((await rejected("code\nX1\n"))[0].field, "header");
      assert.equal((await rejected("code,title\n"))[0].message, "no data rows");
      assert.match((await rejected("code,title\nA1,One\na1,Two\n"))[0].message, /duplicate of row 2/);
      const errs = await rejected("code,title\nNEW1,Fine\ncs101,Clash\n,\n");
      assert.deepEqual(errs.map((e) => [e.row, e.message]), [[3, "already exists"], [4, "required, at most 50 characters"], [4, "required, at most 150 characters"]]);
    });
  });

  describe("sections", () => {
    test("create, duplicate, rename, remove in use", async () => {
      const r = await w.facilities.sections.create(custP(), { name: " BSIT 3A " });
      assert.ok(r.ok && r.value.name === "BSIT 3A");
      assert.equal(code(await w.facilities.sections.create(custP(), { name: "bsit 3a" })), "SECTION_TAKEN");
      const upd = await w.facilities.sections.update(custP(), r.value.id, { name: "BSIT 3B" });
      assert.ok(upd.ok && upd.value.name === "BSIT 3B");
      await db.query("UPDATE class_schedules SET section_id = $1 WHERE id = $2", [r.value.id, w.ids.cs101]);
      assert.equal((await w.facilities.schedules.get(w.ids.cs101))?.section, "BSIT 3B");
      assert.equal(code(await w.facilities.sections.remove(custP(), r.value.id)), "IN_USE");
      await db.query("UPDATE class_schedules SET section_id = $1", [w.ids.sectionId]);
      assert.equal(code(await w.facilities.sections.remove(custP(), r.value.id)), "OK");
      assert.equal(code(await w.facilities.sections.remove(custP(), r.value.id)), "NOT_FOUND");
    });

    test("import is all-or-nothing", async () => {
      assert.ok((await w.facilities.sections.import(custP(), "name\nA\nB\n")).ok);
      const bad = await w.facilities.sections.import(custP(), "name\nC\nc\nA\n");
      assert.ok(!bad.ok);
      assert.deepEqual(bad.errors.map((e) => [e.row, e.message]), [[3, "duplicate of row 2 in this file"], [4, "already exists"]]);
      assert.equal(await count("sections"), 3); // A, B and the world fixture
      assert.equal((await w.facilities.sections.list({ ...page, q: "a" })).total, 1);
    });
  });
});
