import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import type pg from "pg";
import { closeDb, dbSkip, resetDb, testDb } from "../helpers/db.js";
import { at, makeWorld, ms, UIDS, type World } from "../helpers/world.js";

describe("kiosks, semesters, section bindings, CSV imports, and QR scoping", { skip: dbSkip }, () => {
  let db: pg.Pool;
  let w: World;

  before(async () => { db = await testDb(); });
  after(closeDb);
  beforeEach(async () => {
    await resetDb(db);
    w = await makeWorld(db);
  });

  test("kiosks: auto-upsert on heartbeat, rename, delete unassigned vs assigned, UNASSIGNED KIOSK tap", async () => {
    const up = await w.facilities.kiosks.upsertFromHeartbeat("kiosk-desk");
    assert.equal(up.kiosk_id, "kiosk-desk");
    assert.equal(up.name, "kiosk-desk");
    assert.equal(up.lab_id, null);

    const custP = w.principal(w.ids.custodian, "CUSTODIAN");
    const renamed = await w.facilities.kiosks.rename(custP, "kiosk-desk", "CCS Desk – Enrollment");
    assert.ok(renamed.ok && renamed.value.name === "CCS Desk – Enrollment");

    // Assigned kiosk cannot be deleted; unassigned desk kiosk can.
    const delAssigned = await w.facilities.kiosks.remove(custP, "lab-1");
    assert.ok(!delAssigned.ok && delAssigned.error.code === "KIOSK_ASSIGNED");

    // Tap on unassigned registered kiosk returns UNASSIGNED KIOSK.
    w.clock.set(at("08:00"));
    const tap = await w.attendance.tap({ kioskId: "kiosk-desk", rawUid: UIDS.ana, recordedAtMs: ms("08:00") });
    assert.equal(tap.status, "NO_SCHEDULE");
    assert.equal(tap.lcd_line_2, "UNASSIGNED KIOSK");

    const delUnassigned = await w.facilities.kiosks.remove(custP, "kiosk-desk");
    assert.ok(delUnassigned.ok);
  });

  test("semesters: rollover guards active sessions, archives schedules/batches, clears section_members, preserves history", async () => {
    const custP = w.principal(w.ids.custodian, "CUSTODIAN");
    const adminP = w.principal(w.ids.admin, "ADMIN");
    // Bind Ana to ZZ-1 and create an ACTIVE enrollment batch
    await w.facilities.sections.replaceStudents(custP, w.ids.sectionId, [w.ids.ana]);
    const batch = await w.identity.enrollmentBatches.create(custP, {
      csv: "First Name,Last Name,Email,Student ID,Section\nAna,Reyes,ana@t.test,S-1,ZZ-1\n",
      name: "Term 1 Batch",
    });
    assert.ok(batch.ok);

    // Open a live session -> rollover must be blocked
    await w.tapAt(UIDS.ana, "08:05");
    const blocked = await w.facilities.semesters.advance(adminP, "Term 2");
    assert.ok(!blocked.ok && blocked.error.code === "ACTIVE_SESSIONS_EXIST");

    // Complete the session, then advance semester
    await w.attendance.claimSeat(w.principal(w.ids.ana, "STUDENT"), (await w.sessionsOf(w.ids.ana))[0].id, {
      qrToken: w.pcs[0].token,
      lat: 7.8596,
      lng: 125.0515,
    });
    w.clock.set(at("08:30"));
    await w.attendance.tap({ kioskId: "lab-1", rawUid: UIDS.ana, recordedAtMs: ms("08:30") });

    const adv = await w.facilities.semesters.advance(adminP, "AY 2026-2027 · 2nd Semester");
    assert.ok(adv.ok);
    assert.equal(adv.value.cleared_section_bindings, 1);
    assert.equal(adv.value.archived_batches, 1);

    // Old schedule is archived (read-only) and no longer blocks the same time slot in the new term.
    const editOld = await w.facilities.schedules.update(custP, w.ids.cs101, {
      lab_id: w.ids.lab,
      instructor_id: w.ids.instructor,
      subject_id: w.ids.cs101Subject,
      section_id: w.ids.sectionId,
      day_of_week: 1,
      start_time: "08:00",
      end_time: "10:00",
    });
    assert.ok(!editOld.ok && editOld.error.code === "SCHEDULE_ARCHIVED");

    const newSlot = await w.facilities.schedules.create(custP, {
      lab_id: w.ids.lab,
      instructor_id: w.ids.instructor,
      subject_id: w.ids.cs101Subject,
      section_id: w.ids.sectionId,
      day_of_week: 1,
      start_time: "08:00",
      end_time: "10:00",
      user_ids: [w.ids.ben],
    });
    assert.ok(newSlot.ok);

    // Live tap in new term only matches new-term schedule (Ana is not on newSlot's roster -> NOT ON ROSTER)
    w.clock.set(at("08:35"));
    const tapNew = await w.attendance.tap({ kioskId: "lab-1", rawUid: UIDS.ana, recordedAtMs: ms("08:35") });
    assert.equal(tapNew.status, "NO_SCHEDULE");
    assert.equal(tapNew.lcd_line_2, "NOT ON ROSTER");

    // Past-semester setResult & Absence Report still work
    const pastSess = (await w.sessionsOf(w.ids.ana))[0];
    const ovr = await w.attendance.setResult(w.principal(w.ids.instructor, "INSTRUCTOR"), pastSess.id, "LATE");
    assert.ok(ovr.ok && ovr.value.result === "LATE");

    const abs = await w.attendance.absences(w.principal(w.ids.instructor, "INSTRUCTOR"), w.ids.cs101, "2026-11-16");
    assert.ok(abs.ok);
  });

  test("many-to-many section bindings, readable CSV templates, Labs & Instructors imports, resolveStudents, and instructor QR scoping", async () => {
    const custP = w.principal(w.ids.custodian, "CUSTODIAN");
    const secB = await w.facilities.sections.create(custP, { name: "BSIT 3B" });
    assert.ok(secB.ok);

    // Student CSV import with readable headers + multi-section binding
    const stuCsv = [
      "First Name,Middle Name,Last Name,Suffix,Email,Student ID,Section,RFID UID",
      "Elena,M.,Garcia,,elena@t.test,S-50,ZZ-1; BSIT 3B,04DD0001",
    ].join("\n");
    const impStu = await w.identity.importStudents(custP, stuCsv);
    assert.ok(impStu.ok && impStu.created.length === 1);

    const dirB = await w.identity.users.listDirectory({ section_id: secB.value.id, limit: 50, offset: 0 });
    assert.equal(dirB.total, 1);
    assert.equal(dirB.items[0].sections.length, 2);

    // Unknown section in CSV rejects all-or-nothing
    const badSec = await w.identity.importStudents(custP, "First Name,Last Name,Email,Student ID,Section\nX,Y,x@t.test,S-51,NOPE\n");
    assert.ok(!badSec.ok && badSec.errors[0].field === "section");

    // Deleting a section with bound students returns 409 IN_USE
    const delBound = await w.facilities.sections.remove(custP, secB.value.id);
    assert.ok(!delBound.ok && delBound.error.code === "IN_USE");

    // Instructor CSV import
    const impInstr = await w.identity.importInstructors(custP, "First Name,Last Name,Email\nMarco,Polo,marco@t.test\n");
    assert.ok(impInstr.ok && impInstr.created.length === 1);

    // Laboratories CSV import
    const impLab = await w.facilities.laboratories.importCsv(
      custP,
      "Room Name,Latitude,Longitude,Geofence Radius (m),Kiosk ID,Kiosk Name,Active\nCISC - Lab26,7.86,125.05,60,kiosk-lab26,Lab 26 – Door,true\n",
    );
    assert.ok(impLab.ok && impLab.created.length === 1);
    assert.equal(impLab.created[0].kiosk_name, "Lab 26 – Door");

    // resolveStudents for Schedule CSV upload
    await w.identity.users.update(custP, w.ids.carla, { is_active: false });
    const res = await w.identity.users.resolveStudents({ csv: "Student ID\nS-1\nS-3\nMISSING-99\n" });
    assert.ok(res.ok);
    assert.equal(res.value.matched.length, 1);
    assert.equal(res.value.skipped_inactive.length, 1);
    assert.deepEqual(res.value.failed_not_found, ["MISSING-99"]);

    // Instructor qr_token scoping: gets qr_token for w.ids.lab (has active schedule), NOT for Lab26
    await w.facilities.workstations.create(custP, { lab_id: impLab.created[0].id, pc_number: 1 });
    const instrWs = await w.facilities.workstations.list({ principal: w.principal(w.ids.instructor, "INSTRUCTOR"), limit: 50, offset: 0 });
    const lab1Pcs = instrWs.items.filter((x) => x.lab_id === w.ids.lab);
    const lab26Pcs = instrWs.items.filter((x) => x.lab_id === impLab.created[0].id);
    assert.ok(lab1Pcs.every((p) => typeof p.qr_token === "string"));
    assert.ok(lab26Pcs.every((p) => p.qr_token === undefined));
  });
});
