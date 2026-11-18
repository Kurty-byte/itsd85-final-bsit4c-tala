import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import type pg from "pg";
import { closeDb, dbSkip, resetDb, testDb } from "../helpers/db.js";
import { makeWorld, UIDS, type World } from "../helpers/world.js";

describe("facilities: laboratories, workstations, schedules, rosters", { skip: dbSkip }, () => {
  let db: pg.Pool;
  let w: World;
  before(async () => void (db = await testDb()));
  after(closeDb);
  beforeEach(async () => {
    await resetDb(db);
    w = await makeWorld(db);
  });
  const custodian = () => w.principal(w.ids.custodian, "CUSTODIAN");
  const code = (r: { ok: boolean; error?: { code: string } }) => r.error?.code ?? "OK";

  describe("laboratories", () => {
    test("list and edit; coordinates come back as numbers", async () => {
      const [lab] = await w.facilities.laboratories.list();
      assert.equal(lab.location_lat, 7.8596);
      const r = await w.facilities.laboratories.update(w.ids.lab, { room_name: "CISC - Lab25", geofence_radius_m: 30, is_active: false });
      assert.ok(r.ok);
      assert.deepEqual([r.value.room_name, r.value.geofence_radius_m, r.value.is_active], ["CISC - Lab25", 30, false]);
    });

    test("the radius stays between 30 and 50 m and kiosk_id stays unique", async () => {
      assert.equal(code(await w.facilities.laboratories.update(w.ids.lab, { geofence_radius_m: 80 })), "VALIDATION_ERROR");
      await db.query("INSERT INTO laboratories (kiosk_id, room_name, location_lat, location_lng) VALUES ('lab-2', 'Other', 1, 1)");
      assert.equal(code(await w.facilities.laboratories.update(w.ids.lab, { kiosk_id: "lab-2" })), "KIOSK_TAKEN");
      assert.equal(code(await w.facilities.laboratories.update("00000000-0000-0000-0000-000000000000", { room_name: "x" })), "NOT_FOUND");
    });

    test("renaming the kiosk keeps its telemetry history", async () => {
      await w.tapAt(UIDS.ana, "08:00");
      assert.equal(code(await w.facilities.laboratories.update(w.ids.lab, { kiosk_id: "kiosk-lab25" })), "OK");
      assert.equal((await db.query("SELECT 1 FROM telemetry_logs WHERE kiosk_id = 'kiosk-lab25'")).rowCount, 1);
    });
  });

  describe("workstations", () => {
    test("create generates a QR token; duplicate numbers are rejected; students never see tokens", async () => {
      const r = await w.facilities.workstations.create({ lab_id: w.ids.lab, pc_number: 16 });
      assert.ok(r.ok);
      assert.ok(r.value.qr_token && r.value.qr_token.length >= 40);
      assert.equal(code(await w.facilities.workstations.create({ lab_id: w.ids.lab, pc_number: 16 })), "PC_NUMBER_TAKEN");
      assert.equal(code(await w.facilities.workstations.create({ lab_id: "00000000-0000-0000-0000-000000000000", pc_number: 1 })), "NOT_FOUND");
      const pub = await w.facilities.workstations.list({ includeQr: false, limit: 50, offset: 0 });
      assert.ok(pub.items.every((p) => p.qr_token === undefined));
      const adm = await w.facilities.workstations.list({ includeQr: true, limit: 50, offset: 0 });
      assert.ok(adm.items.every((p) => typeof p.qr_token === "string"));
      assert.equal(adm.total, 4);
    });

    test("patch: maintenance, renumber, rotate the QR (old token stops working)", async () => {
      const pc = w.pcs[0];
      const rotated = await w.facilities.workstations.update(pc.id, { regenerate_qr: true, pc_number: 7, status: "MAINTENANCE" });
      assert.ok(rotated.ok);
      assert.deepEqual([rotated.value.pc_number, rotated.value.status], [7, "MAINTENANCE"]);
      assert.notEqual(rotated.value.qr_token, pc.token);
      assert.equal(code(await w.facilities.workstations.update(w.pcs[1].id, { pc_number: 7 })), "PC_NUMBER_TAKEN");
      assert.equal(w.events.of("WORKSTATION_UPDATED").length, 1);
    });

    test("an OCCUPIED PC cannot be flipped to maintenance or deleted; a PC with history cannot be deleted", async () => {
      await w.tapAt(UIDS.ana, "08:00");
      const [s] = await w.sessionsOf(w.ids.ana);
      await w.attendance.claimSeat(w.principal(w.ids.ana, "STUDENT"), s.id, { qrToken: w.pcs[0].token, lat: 7.8596, lng: 125.0515 });
      assert.equal(code(await w.facilities.workstations.update(w.pcs[0].id, { status: "MAINTENANCE" })), "WORKSTATION_IN_USE");
      assert.equal(code(await w.facilities.workstations.remove(w.pcs[0].id)), "WORKSTATION_IN_USE");
      await w.tapAt(UIDS.ana, "09:00"); // tap-out frees the PC, history remains
      assert.equal(code(await w.facilities.workstations.remove(w.pcs[0].id)), "HAS_HISTORY");
      assert.equal(code(await w.facilities.workstations.remove(w.pcs[2].id)), "OK");
      assert.equal(code(await w.facilities.workstations.remove(w.pcs[2].id)), "NOT_FOUND");
    });
  });

  describe("class schedules", () => {
    const base = () => ({ lab_id: w.ids.lab, instructor_id: w.ids.instructor, subject_code: "IT200", day_of_week: 1 });

    test("overlapping slots in the same lab and day are rejected; touching slots and other days are fine", async () => {
      assert.equal(code(await w.facilities.schedules.create({ ...base(), start_time: "09:00", end_time: "11:00" })), "SCHEDULE_OVERLAP");
      assert.equal(code(await w.facilities.schedules.create({ ...base(), start_time: "07:00", end_time: "08:00" })), "OK");
      assert.equal(code(await w.facilities.schedules.create({ ...base(), day_of_week: 2, start_time: "08:00", end_time: "10:00" })), "OK");
      assert.equal(code(await w.facilities.schedules.create({ ...base(), start_time: "12:00:00", end_time: "13:00" })), "OK");
    });

    test("an update may keep its own slot but not move into another class", async () => {
      assert.equal(code(await w.facilities.schedules.update(w.ids.cs101, { ...base(), start_time: "08:30", end_time: "09:30" })), "OK");
      assert.equal(code(await w.facilities.schedules.update(w.ids.cs101, { ...base(), start_time: "09:30", end_time: "10:30" })), "SCHEDULE_OVERLAP");
    });

    test("validates times, the instructor and the lab", async () => {
      assert.equal(code(await w.facilities.schedules.create({ ...base(), start_time: "10:00", end_time: "10:00:00" })), "VALIDATION_ERROR");
      assert.equal(code(await w.facilities.schedules.create({ ...base(), instructor_id: w.ids.ana, start_time: "13:00", end_time: "14:00" })), "VALIDATION_ERROR");
      assert.equal(code(await w.facilities.schedules.create({ ...base(), lab_id: "00000000-0000-0000-0000-000000000000", start_time: "13:00", end_time: "14:00" })), "NOT_FOUND");
    });

    test("list shows instructor, room and roster size; delete is blocked once sessions exist", async () => {
      await w.facilities.rosters.replace(w.ids.cs101, custodian(), [w.ids.ana, w.ids.ben]);
      const mine = await w.facilities.schedules.list({ instructor_id: w.ids.instructor, limit: 50, offset: 0 });
      assert.deepEqual(mine.items.map((s) => [s.subject_code, s.room_name, s.roster_size, s.start_time]), [["CS101", "Lab 25", 2, "08:00:00"]]);
      await w.tapAt(UIDS.ana, "08:00");
      assert.equal(code(await w.facilities.schedules.remove(w.ids.cs101)), "HAS_HISTORY");
      assert.equal(code(await w.facilities.schedules.remove(w.ids.cs102)), "OK");
    });
  });

  describe("rosters", () => {
    test("replace stores only active students; an empty list makes the class open again", async () => {
      const r = await w.facilities.rosters.replace(w.ids.cs101, custodian(), [w.ids.ana, w.ids.ben, w.ids.ana]);
      assert.ok(r.ok);
      assert.deepEqual(r.value.map((s) => s.full_name), ["Reyes, Ana", "Santos, Ben"]);
      const open = await w.facilities.rosters.replace(w.ids.cs101, custodian(), []);
      assert.ok(open.ok && open.value.length === 0);
    });

    test("instructors, inactive users and non-students are rejected and the roster is unchanged", async () => {
      await w.facilities.rosters.replace(w.ids.cs101, custodian(), [w.ids.ana]);
      await db.query("UPDATE users SET is_active = FALSE WHERE id = $1", [w.ids.carla]);
      const r = await w.facilities.rosters.replace(w.ids.cs101, custodian(), [w.ids.ben, w.ids.instructor, w.ids.carla]);
      assert.ok(!r.ok && r.error.code === "INVALID_ROSTER");
      assert.deepEqual([...(r.error.details?.user_ids as string[])].sort(), [w.ids.carla, w.ids.instructor].sort());
      const now = await w.facilities.rosters.get(w.ids.cs101, custodian());
      assert.ok(now.ok && now.value.map((s) => s.id).join() === w.ids.ana);
    });

    test("only the custodian or the owning instructor may read or change a roster", async () => {
      const gil = w.principal(w.ids.instructor, "INSTRUCTOR");
      const hana = w.principal(w.ids.otherInstructor, "INSTRUCTOR");
      assert.equal(code(await w.facilities.rosters.replace(w.ids.cs101, gil, [w.ids.ana])), "OK");
      assert.equal(code(await w.facilities.rosters.replace(w.ids.cs101, hana, [w.ids.ana])), "FORBIDDEN");
      assert.equal(code(await w.facilities.rosters.get(w.ids.cs101, hana)), "FORBIDDEN");
      assert.equal(code(await w.facilities.rosters.get(w.ids.cs101, w.principal(w.ids.ana, "STUDENT"))), "FORBIDDEN");
      assert.equal(code(await w.facilities.rosters.get("00000000-0000-0000-0000-000000000000", gil)), "NOT_FOUND");
    });
  });
});
