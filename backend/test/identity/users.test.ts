import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import type pg from "pg";
import { closeDb, dbSkip, resetDb, testDb } from "../helpers/db.js";
import { makeWorld, UIDS, type World } from "../helpers/world.js";

describe("identity: auth, users, RFID, CSV import", { skip: dbSkip }, () => {
  let db: pg.Pool;
  let w: World;
  before(async () => void (db = await testDb()));
  after(closeDb);
  beforeEach(async () => {
    await resetDb(db);
    w = await makeWorld(db);
  });

  describe("auth", () => {
    test("login by email (case-insensitive) returns the user without secrets; wrong password and inactive users fail alike", async () => {
      const ok = await w.identity.login("ANA@t.test", "password1");
      assert.ok(ok.ok);
      assert.equal(ok.value.email, "ana@t.test");
      assert.ok(!("password_hash" in ok.value) && !("rfid_uid_hash" in ok.value));
      const bad = await w.identity.login("ana@t.test", "nope");
      assert.ok(!bad.ok && bad.error.code === "INVALID_CREDENTIALS");
      await db.query("UPDATE users SET is_active = FALSE WHERE id = $1", [w.ids.ana]);
      const inactive = await w.identity.login("ana@t.test", "password1");
      assert.ok(!inactive.ok && inactive.error.code === "INVALID_CREDENTIALS");
      assert.equal((await w.identity.login("ghost@t.test", "password1")).ok, false);
    });

    test("getPrincipal reflects deactivation and the forced password change immediately", async () => {
      assert.deepEqual(await w.identity.getPrincipal(w.ids.ana), { id: w.ids.ana, role: "STUDENT", mustChangePassword: false });
      await db.query("UPDATE users SET must_change_password = TRUE WHERE id = $1", [w.ids.ana]);
      assert.equal((await w.identity.getPrincipal(w.ids.ana))?.mustChangePassword, true);
      await db.query("UPDATE users SET is_active = FALSE WHERE id = $1", [w.ids.ana]);
      assert.equal(await w.identity.getPrincipal(w.ids.ana), null);
    });

    test("changePassword checks the current password, enforces length and difference, then clears the flag", async () => {
      await db.query("UPDATE users SET must_change_password = TRUE WHERE id = $1", [w.ids.ana]);
      const anaP = w.principal(w.ids.ana, "STUDENT");
      const code = async (cur: string, next: string) => {
        const r = await w.identity.changePassword(anaP, cur, next);
        return r.ok ? "OK" : r.error.code;
      };
      assert.equal(await code("wrong", "newpassword1"), "INVALID_CREDENTIALS");
      assert.equal(await code("password1", "short"), "WEAK_PASSWORD");
      assert.equal(await code("password1", "password1"), "WEAK_PASSWORD");
      assert.equal(await code("password1", "newpassword1"), "OK");
      assert.equal((await w.identity.getPrincipal(w.ids.ana))?.mustChangePassword, false);
      assert.equal((await w.identity.login("ana@t.test", "newpassword1")).ok, true);
    });
  });

  describe("users", () => {
    const custP = () => w.principal(w.ids.custodian, "CUSTODIAN");
    const input = { f_name: " New ", m_name: "Maria", l_name: " Student ", suffix: "Jr.", email: " New@T.test ", role: "STUDENT" as const, student_id: "S-99" };

    test("create returns a one-time temporary password, forces a change, and never exposes the hash", async () => {
      const r = await w.identity.users.create(custP(), { ...input, rfid_uid: "04aabbcc" });
      assert.ok(r.ok);
      assert.equal(r.value.user.email, "new@t.test");
      assert.equal(r.value.user.f_name, "New");
      assert.equal(r.value.user.m_name, "Maria");
      assert.equal(r.value.user.l_name, "Student");
      assert.equal(r.value.user.suffix, "Jr.");
      assert.equal(r.value.user.full_name, "New M. Student Jr.");
      assert.deepEqual([r.value.user.must_change_password, r.value.user.has_rfid], [true, true]);
      assert.match(r.value.temporary_password, /^[A-HJ-NP-Z2-9]{12}$/);
      assert.ok(!JSON.stringify(r.value.user).includes("hash"));
      assert.equal((await w.identity.login("new@t.test", r.value.temporary_password)).ok, true);
    });

    test("duplicates map to typed conflicts; sections on an instructor are NOT_A_STUDENT while instructor cards are allowed", async () => {
      const code = async (p: Promise<{ ok: boolean; error?: { code: string } }>) => (await p).error?.code ?? "OK";
      assert.equal(await code(w.identity.users.create(custP(), { ...input, email: "ana@t.test" })), "EMAIL_TAKEN");
      assert.equal(await code(w.identity.users.create(custP(), { ...input, student_id: "S-1" })), "STUDENT_ID_TAKEN");
      assert.equal(await code(w.identity.users.create(custP(), { ...input, rfid_uid: UIDS.ana })), "CARD_TAKEN");
      assert.equal(await code(w.identity.users.create(custP(), { ...input, email: "inst2@t.test", student_id: null, role: "INSTRUCTOR", rfid_uid: "04AABBCC" })), "OK");
      assert.equal(await code(w.identity.users.create(custP(), { ...input, email: "inst3@t.test", student_id: null, role: "INSTRUCTOR", section_ids: [w.ids.sectionId] })), "NOT_A_STUDENT");
      assert.equal(await code(w.identity.users.create(custP(), { ...input, rfid_uid: "xyz" })), "INVALID_UID");
    });

    test("update edits fields, deactivates, refuses to touch custodian accounts, and blocks role change when section-bound", async () => {
      const r = await w.identity.users.update(custP(), w.ids.ana, { f_name: "Anna", is_active: false, section_ids: [w.ids.sectionId] });
      assert.ok(r.ok);
      assert.deepEqual([r.value.full_name, r.value.is_active], ["Anna Reyes", false]);
      const c = await w.identity.users.update(custP(), w.ids.custodian, { is_active: false });
      assert.ok(!c.ok && c.error.code === "FORBIDDEN");
      const role = await w.identity.users.update(custP(), w.ids.ana, { role: "INSTRUCTOR" });
      assert.ok(!role.ok && role.error.code === "NOT_A_STUDENT", "a student bound to a section cannot become an instructor");
    });

    test("delete works for a user with no history and returns HAS_HISTORY otherwise", async () => {
      await w.tapAt(UIDS.ana, "08:00");
      const used = await w.identity.users.remove(custP(), w.ids.ana);
      assert.ok(!used.ok && used.error.code === "HAS_HISTORY");
      assert.equal((await w.identity.users.remove(custP(), w.ids.ben)).ok, true);
      assert.equal(await w.identity.users.getUser(w.ids.ben), null);
      const gone = await w.identity.users.remove(custP(), w.ids.ben);
      assert.ok(!gone.ok && gone.error.code === "NOT_FOUND");
    });

    test("list filters by role and search and paginates", async () => {
      assert.equal((await w.identity.users.list(custP(), { role: "STUDENT", limit: 50, offset: 0 })).total, 3);
      assert.deepEqual((await w.identity.users.list(custP(), { q: "santos", limit: 50, offset: 0 })).items.map((u) => u.email), ["ben@t.test"]);
      assert.equal((await w.identity.users.list(custP(), { q: "%", limit: 50, offset: 0 })).total, 0, "literal % must not act as a wildcard");
      assert.equal((await w.identity.users.listDirectory({ q: "____", limit: 50, offset: 0 })).total, 0, "literal _ must not act as a wildcard");
      const p = await w.identity.users.list(custP(), { limit: 2, offset: 0 });
      assert.deepEqual([p.items.length, p.total], [2, 5]);
    });

    test("invalid section_ids in create or update returns VALIDATION_ERROR without committing the user mutation", async () => {
      const badSec = "00000000-0000-4000-8000-000000000099";
      const created = await w.identity.users.create(custP(), { ...input, email: "ghost-sec@t.test", student_id: "S-999", section_ids: [badSec] });
      assert.ok(!created.ok && created.error.code === "VALIDATION_ERROR");
      assert.equal((await db.query("SELECT 1 FROM users WHERE email = 'ghost-sec@t.test'")).rowCount, 0);

      const updated = await w.identity.users.update(custP(), w.ids.ana, { f_name: "ShouldNotStick", section_ids: [badSec] });
      assert.ok(!updated.ok && updated.error.code === "VALIDATION_ERROR");
      assert.equal((await w.identity.users.getUser(w.ids.ana))?.f_name, "Ana");
    });

    test("reset-password returns a new one-time password and forces a change", async () => {
      const r = await w.identity.users.resetPassword(custP(), w.ids.ana);
      assert.ok(r.ok);
      assert.equal((await w.identity.login("ana@t.test", "password1")).ok, false);
      assert.equal((await w.identity.login("ana@t.test", r.value.temporary_password)).ok, true);
      assert.equal((await w.identity.getPrincipal(w.ids.ana))?.mustChangePassword, true);
    });
  });

  describe("RFID cards", () => {
    const custP = () => w.principal(w.ids.custodian, "CUSTODIAN");

    test("findByRfid returns the owner of a card, null for unbound or invalid UIDs", async () => {
      const owner = await w.identity.users.findByRfid(UIDS.ana.toLowerCase());
      assert.equal(owner?.id, w.ids.ana);
      assert.equal(await w.identity.users.findByRfid(UIDS.stranger), null);
      assert.equal(await w.identity.users.findByRfid("not a uid!"), null);
    });

    test("bind, replace, conflict, unbind", async () => {
      assert.equal((await w.identity.users.unbindRfid(custP(), w.ids.ana)).ok, true);
      assert.equal((await w.tapAt(UIDS.ana, "08:00")).lcd_line_2, "UNKNOWN CARD");
      assert.equal((await w.identity.users.bindRfid(custP(), w.ids.ana, "04a1b2c3")).ok, true); // normalized
      assert.equal((await w.tapAt(UIDS.ana, "08:01")).status, "CHECKED_IN");
      const taken = await w.identity.users.bindRfid(custP(), w.ids.ben, UIDS.ana);
      assert.ok(!taken.ok && taken.error.code === "CARD_TAKEN");
      const prof = await w.identity.users.bindRfid(custP(), w.ids.instructor, "04AABBCC");
      assert.ok(prof.ok && prof.value.has_rfid);
    });

    test("block keeps the card bound and rejected at the kiosk; unblock restores it; a new card clears the block", async () => {
      assert.equal((await w.identity.users.setBlocked(custP(), w.ids.ana, true)).ok, true);
      assert.equal((await w.tapAt(UIDS.ana, "08:00")).lcd_line_2, "CARD BLOCKED");
      const stolen = await w.identity.users.bindRfid(custP(), w.ids.ben, UIDS.ana);
      assert.ok(!stolen.ok && stolen.error.code === "CARD_TAKEN", "a blocked card cannot be enrolled to someone else");
      assert.equal((await w.identity.users.setBlocked(custP(), w.ids.ana, false)).ok, true);
      assert.equal((await w.tapAt(UIDS.ana, "08:02")).status, "CHECKED_IN");

      await w.identity.users.setBlocked(custP(), w.ids.ben, true);
      const fresh = await w.identity.users.bindRfid(custP(), w.ids.ben, "04CCDDEE");
      assert.ok(fresh.ok && fresh.value.rfid_blocked_at === null);
    });

    test("blocking a user with no card is NO_CARD", async () => {
      await w.identity.users.unbindRfid(custP(), w.ids.ben);
      const r = await w.identity.users.setBlocked(custP(), w.ids.ben, true);
      assert.ok(!r.ok && r.error.code === "NO_CARD");
    });
  });

  describe("CSV import (all-or-nothing)", () => {
    const custP = () => w.principal(w.ids.custodian, "CUSTODIAN");
    const header = "f_name,m_name,l_name,suffix,email,student_id,rfid_uid\n";
    const count = async () => Number((await db.query("SELECT count(*) FROM users")).rows[0].count);

    test("a clean file creates every student with a temporary password", async () => {
      const r = await w.identity.importStudents(custP(), `${header}Kurt,Mendoza,Velasco,,kurt@t.test,S-10,04AA0001\nLea,,Lim,Jr.,lea@t.test,S-11,\n`);
      assert.ok(r.ok);
      assert.equal(r.created.length, 2);
      assert.equal(r.created[0].full_name, "Kurt M. Velasco");
      assert.equal(await count(), 9);
      assert.equal((await w.identity.login("kurt@t.test", r.created[0].temporary_password)).ok, true);
      assert.equal((await w.tapAt("04AA0001", "08:00")).student_name, "Velasco, K.");
    });

    test("accepts first_name/middle_name/last_name header aliases", async () => {
      const r = await w.identity.importStudents(custP(), "first_name,middle_name,last_name,email,student_id\nJuan,Santos,Dela Cruz,juan@t.test,S-12\n");
      assert.ok(r.ok);
      assert.equal(r.created[0].full_name, "Juan S. Dela Cruz");
    });

    test("any bad row rejects the whole file with per-row errors (header is row 1) and creates nothing", async () => {
      const r = await w.identity.importStudents(
        custP(),
        `${header}Ok,,One,,one@t.test,S-20,\nBad,,Email,,not-an-email,S-21,\nDup,,Email,,one@t.test,S-22,\nTaken,,Student,,ana@t.test,S-1,\nBad,,Card,,c@t.test,S-23,zzz\n`,
      );
      assert.ok(!r.ok);
      assert.ok(r.errors.some((e) => e.row === 3 && e.field === "email"));
      assert.ok(r.errors.some((e) => e.row === 4 && e.field === "email" && /row 2/.test(e.message)));
      assert.ok(r.errors.some((e) => e.row === 5 && e.field === "email") && r.errors.some((e) => e.row === 5 && e.field === "student_id"));
      assert.ok(r.errors.some((e) => e.row === 6 && e.field === "rfid_uid"));
      assert.equal(await count(), 7);
    });

    test("a missing column or an empty file is rejected", async () => {
      const noCol = await w.identity.importStudents(custP(), "f_name,email\nA,a@t.test\n");
      assert.ok(!noCol.ok && noCol.errors[0].field === "header");
      const empty = await w.identity.importStudents(custP(), header);
      assert.ok(!empty.ok);
    });

    describe("generated emails", () => {
      const hdr = "First Name,Middle Name,Last Name,Suffix,Email,Student ID\n";

      test("blank Email cells get generated, unique emails; filled ones are kept", async () => {
        const first = await w.identity.importStudents(custP(), `${hdr}Juan,,Cruz,,,S-30\n`);
        assert.ok(first.ok);
        assert.equal(first.created[0].email, "s.cruz.j@tala.cisc.edu");
        const r = await w.identity.importStudents(
          custP(),
          `${hdr}Jose,,Cruz,,s.cruz.j2@tala.cisc.edu,S-31\nJuana,,Cruz,,,S-32\nKurt Vincent,Mendoza,Velasco,,,S-33\nLea,,Lim,Jr.,lea@t.test,S-34\n`,
        );
        assert.ok(r.ok, r.ok ? "" : JSON.stringify(r.errors));
        assert.deepEqual(
          r.created.map((c) => c.email),
          ["s.cruz.j2@tala.cisc.edu", "s.cruz.j3@tala.cisc.edu", "s.velasco.kv@tala.cisc.edu", "lea@t.test"],
        );
        assert.equal((await w.identity.login("s.velasco.kv@tala.cisc.edu", r.created[2].temporary_password)).ok, true);
      });

      test("an un-generatable name with blank Email is a row error and nothing is created", async () => {
        const r = await w.identity.importStudents(custP(), `${hdr}李,,王,,,S-40\nAna,,Reyes,,,S-41\n`);
        assert.ok(!r.ok && r.errors.some((e) => e.row === 2 && e.field === "email"));
        assert.equal(await count(), 7);
      });

      test("a file without an Email column is accepted", async () => {
        const r = await w.identity.importStudents(custP(), "First Name,Last Name,Student ID\nLea,Lim,S-50\n");
        assert.ok(r.ok);
        assert.equal(r.created[0].email, "s.lim.l@tala.cisc.edu");
      });

      test("instructor blank Email becomes f.<first>.<last>@tala.cisc.edu, numbered on collision", async () => {
        const r = await w.identity.importInstructors(custP(), "First Name,Last Name,Email\nMaria,Santos,\nMaria,Santos,\nLea,Lim,lea.lim@t.test\n");
        assert.ok(r.ok, r.ok ? "" : JSON.stringify(r.errors));
        assert.deepEqual(r.created.map((c) => c.email), ["f.maria.santos@tala.cisc.edu", "f.maria.santos2@tala.cisc.edu", "lea.lim@t.test"]);
        const noCol = await w.identity.importInstructors(custP(), "First Name,Last Name\nMaria,Santos\n");
        assert.ok(noCol.ok);
        assert.equal(noCol.created[0].email, "f.maria.santos3@tala.cisc.edu");
      });
    });
  });
});
