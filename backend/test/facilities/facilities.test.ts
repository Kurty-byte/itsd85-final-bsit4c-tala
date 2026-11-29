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
      const r = await w.facilities.laboratories.update(custodian(), w.ids.lab, { room_name: "CISC - Lab25", geofence_radius_m: 30, is_active: false });
      assert.ok(r.ok);
      assert.deepEqual([r.value.room_name, r.value.geofence_radius_m, r.value.is_active], ["CISC - Lab25", 30, false]);
    });

    test("the radius stays between 30 and 150 m and a missing lab is NOT_FOUND", async () => {
      assert.equal(code(await w.facilities.laboratories.update(custodian(), w.ids.lab, { geofence_radius_m: 120 })), "OK");
      assert.equal(code(await w.facilities.laboratories.update(custodian(), w.ids.lab, { geofence_radius_m: 20 })), "VALIDATION_ERROR");
      assert.equal(code(await w.facilities.laboratories.update(custodian(), w.ids.lab, { geofence_radius_m: 151 })), "VALIDATION_ERROR");
      assert.equal(code(await w.facilities.laboratories.update(custodian(), "00000000-0000-0000-0000-000000000000", { room_name: "x" })), "NOT_FOUND");
    });

    test("create: a lab with and without a kiosk; defaults to a 50 m fence and active", async () => {
      const a = await w.facilities.laboratories.create(custodian(), { room_name: " Lab B ", location_lat: 7.1, location_lng: 125.1 });
      assert.ok(a.ok);
      assert.deepEqual([a.value.room_name, a.value.kiosk_id, a.value.geofence_radius_m, a.value.is_active, a.value.kiosk_last_seen_at], ["Lab B", null, 50, true, null]);
      const b = await w.facilities.laboratories.create(custodian(), { room_name: "Lab C", location_lat: 7.2, location_lng: 125.2, kiosk_id: "lab-3", geofence_radius_m: 100 });
      assert.ok(b.ok && b.value.kiosk_id === "lab-3" && b.value.geofence_radius_m === 100);
      assert.equal(code(await w.facilities.laboratories.create(custodian(), { room_name: "Bad", location_lat: 1, location_lng: 1, geofence_radius_m: 155 })), "VALIDATION_ERROR");
    });

    test("assigning a kiosk that another lab holds moves it; unassigning leaves the lab without one", async () => {
      const b = await w.facilities.laboratories.create(custodian(), { room_name: "Lab B", location_lat: 7.1, location_lng: 125.1 });
      assert.ok(b.ok);
      const moved = await w.facilities.laboratories.update(custodian(), b.value.id, { kiosk_id: "lab-1" });
      assert.ok(moved.ok && moved.value.kiosk_id === "lab-1");
      const labs = await w.facilities.laboratories.list();
      assert.deepEqual(labs.map((l) => [l.room_name, l.kiosk_id]).sort(), [["Lab 25", null], ["Lab B", "lab-1"]]);
      const cleared = await w.facilities.laboratories.update(custodian(), b.value.id, { kiosk_id: null });
      assert.ok(cleared.ok && cleared.value.kiosk_id === null);
    });

    test("updating a missing lab does not take the kiosk from the lab that holds it", async () => {
      assert.equal(code(await w.facilities.laboratories.update(custodian(), "00000000-0000-0000-0000-000000000000", { kiosk_id: "lab-1" })), "NOT_FOUND");
      assert.equal((await w.facilities.laboratories.list())[0].kiosk_id, "lab-1");
    });

    test("taps follow the kiosk to its new lab; old telemetry keeps the lab it was written for", async () => {
      await w.tapAt(UIDS.ana, "08:00");
      const b = await w.facilities.laboratories.create(custodian(), { room_name: "Lab B", location_lat: 7.1, location_lng: 125.1, kiosk_id: "lab-1" });
      assert.ok(b.ok);
      const logs = (await db.query("SELECT kiosk_id, lab_id FROM telemetry_logs")).rows;
      assert.deepEqual(logs, [{ kiosk_id: "lab-1", lab_id: w.ids.lab }]);
      assert.equal((await w.tapAt(UIDS.ben, "08:01")).lcd_line_2, "NO CLASS NOW"); // Lab B has no classes
      assert.equal((await db.query("SELECT 1 FROM telemetry_logs WHERE lab_id = $1", [b.value.id])).rowCount, 1);
    });

    test("kiosk_last_seen_at follows the kiosk's taps and ignores phone events", async () => {
      const seen = async () => (await w.facilities.laboratories.list())[0].kiosk_last_seen_at;
      assert.equal(await seen(), null);
      await db.query("INSERT INTO telemetry_logs (kiosk_id, lab_id, event_type, payload, recorded_at) VALUES ('lab-1', $1, 'QR_CLAIM', '{}', now())", [w.ids.lab]);
      assert.equal(await seen(), null);
      await w.tapAt(UIDS.ana, "08:00");
      assert.ok(await seen());
    });

    test("delete: blocked by schedules, attendance history, and room use requests; otherwise removes the lab and its PCs", async () => {
      assert.equal(code(await w.facilities.laboratories.remove(custodian(), w.ids.lab)), "LAB_HAS_SCHEDULES");
      const b = await w.facilities.laboratories.create(custodian(), { room_name: "Lab B", location_lat: 7.1, location_lng: 125.1 });
      assert.ok(b.ok);
      await w.facilities.workstations.create(custodian(), { lab_id: b.value.id, pc_number: 1 });
      assert.equal(code(await w.facilities.laboratories.remove(custodian(), b.value.id)), "OK");
      assert.equal((await db.query("SELECT 1 FROM workstations WHERE lab_id = $1", [b.value.id])).rowCount, 0);
      assert.equal(code(await w.facilities.laboratories.remove(custodian(), b.value.id)), "NOT_FOUND");

      // A lab referenced by room_use_requests returns HAS_HISTORY instead of throwing a 23503 FK error.
      const c = await w.facilities.laboratories.create(custodian(), { room_name: "Lab C", location_lat: 7.1, location_lng: 125.1 });
      assert.ok(c.ok);
      const rur = await w.facilities.roomRequests.create({ id: w.ids.instructor, role: "INSTRUCTOR" }, {
        lab_id: c.value.id,
        request_date: "2026-11-16",
        start_time: "13:00",
        end_time: "14:00",
        purpose: "Lab test",
      });
      assert.ok(rur.ok);
      assert.equal(code(await w.facilities.laboratories.remove(custodian(), c.value.id)), "HAS_HISTORY");

      // history without schedules: sessions of a lab whose schedules were removed cannot exist (FK), so delete the schedules' sessions' lab last
      await db.query("DELETE FROM class_schedules WHERE lab_id = $1 AND id <> $2", [w.ids.lab, w.ids.cs101]);
      await w.tapAt(UIDS.ana, "08:00");
      assert.equal(code(await w.facilities.laboratories.remove(custodian(), w.ids.lab)), "LAB_HAS_SCHEDULES");
    });
  });

  describe("workstations", () => {
    test("create generates a QR token; duplicate numbers are rejected; students never see tokens", async () => {
      const r = await w.facilities.workstations.create(custodian(), { lab_id: w.ids.lab, pc_number: 16 });
      assert.ok(r.ok);
      assert.ok(r.value.qr_token && r.value.qr_token.length >= 40);
      assert.equal(code(await w.facilities.workstations.create(custodian(), { lab_id: w.ids.lab, pc_number: 16 })), "PC_NUMBER_TAKEN");
      assert.equal(code(await w.facilities.workstations.create(custodian(), { lab_id: "00000000-0000-0000-0000-000000000000", pc_number: 1 })), "NOT_FOUND");
      const pub = await w.facilities.workstations.list({ principal: w.principal(w.ids.ana, "STUDENT"), limit: 50, offset: 0 });
      assert.ok(pub.items.every((p) => p.qr_token === undefined));
      const adm = await w.facilities.workstations.list({ principal: w.principal(w.ids.custodian, "CUSTODIAN"), limit: 50, offset: 0 });
      assert.ok(adm.items.every((p) => typeof p.qr_token === "string"));
      assert.equal(adm.total, 4);
    });

    test("createMany adds a numbered range with unique tokens, all or nothing on any taken number", async () => {
      const r = await w.facilities.workstations.createMany(custodian(), { lab_id: w.ids.lab, start: 10, count: 5 });
      assert.ok(r.ok);
      assert.deepEqual(r.value.items.map((p) => p.pc_number), [10, 11, 12, 13, 14]);
      assert.equal(new Set(r.value.items.map((p) => p.qr_token)).size, 5);
      const audits = await db.query("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'WORKSTATION_CREATED'");
      assert.equal(audits.rows[0].n, 5);

      // World has PCs 1-3: a range overlapping PC 3 and PC 10 adds nothing and names both.
      const clash = await w.facilities.workstations.createMany(custodian(), { lab_id: w.ids.lab, start: 3, count: 8 });
      assert.ok(!clash.ok);
      assert.equal(clash.error.code, "PC_NUMBER_TAKEN");
      assert.deepEqual(clash.error.details, { taken: [3, 10] });
      const total = (await db.query("SELECT count(*)::int AS n FROM workstations WHERE lab_id = $1", [w.ids.lab])).rows[0].n;
      assert.equal(total, 8);
    });

    test("patch: maintenance, renumber, rotate the QR (old token stops working)", async () => {
      const pc = w.pcs[0];
      const rotated = await w.facilities.workstations.update(custodian(), pc.id, { regenerate_qr: true, pc_number: 7, status: "MAINTENANCE" });
      assert.ok(rotated.ok);
      assert.deepEqual([rotated.value.pc_number, rotated.value.status], [7, "MAINTENANCE"]);
      assert.notEqual(rotated.value.qr_token, pc.token);
      assert.equal(code(await w.facilities.workstations.update(custodian(), w.pcs[1].id, { pc_number: 7 })), "PC_NUMBER_TAKEN");
      assert.equal(w.events.of("WORKSTATION_UPDATED").length, 1);
    });

    test("an OCCUPIED PC cannot be flipped to maintenance or deleted; a PC with history cannot be deleted", async () => {
      await w.tapAt(UIDS.ana, "08:00");
      const [s] = await w.sessionsOf(w.ids.ana);
      await w.attendance.claimSeat(w.principal(w.ids.ana, "STUDENT"), s.id, { qrToken: w.pcs[0].token, lat: 7.8596, lng: 125.0515 });
      assert.equal(code(await w.facilities.workstations.update(custodian(), w.pcs[0].id, { status: "MAINTENANCE" })), "WORKSTATION_IN_USE");
      assert.equal(code(await w.facilities.workstations.remove(custodian(), w.pcs[0].id)), "WORKSTATION_IN_USE");
      await w.tapAt(UIDS.ana, "09:00"); // tap-out frees the PC, history remains
      assert.equal(code(await w.facilities.workstations.remove(custodian(), w.pcs[0].id)), "HAS_HISTORY");
      assert.equal(code(await w.facilities.workstations.remove(custodian(), w.pcs[2].id)), "OK");
      assert.equal(code(await w.facilities.workstations.remove(custodian(), w.pcs[2].id)), "NOT_FOUND");
    });

    test("bulkRotateQr rotates selected or all lab workstations atomically and emits events", async () => {
      const subset = await w.facilities.workstations.bulkRotateQr(custodian(), { lab_id: w.ids.lab, workstation_ids: [w.pcs[0].id, w.pcs[1].id] });
      assert.ok(subset.ok);
      assert.equal(subset.value.rotated, 2);
      assert.notEqual(subset.value.items[0].qr_token, w.pcs[0].token);
      assert.notEqual(subset.value.items[1].qr_token, w.pcs[1].token);
      const thirdBefore = (await w.facilities.workstations.list({ principal: w.principal(w.ids.custodian, "CUSTODIAN"), lab_id: w.ids.lab, limit: 50, offset: 0 })).items.find((p) => p.id === w.pcs[2].id);
      assert.equal(thirdBefore?.qr_token, w.pcs[2].token);
      assert.equal(w.events.of("WORKSTATION_UPDATED").filter((e) => (e.payload as { qr_rotated?: boolean }).qr_rotated).length, 2);

      const all = await w.facilities.workstations.bulkRotateQr(custodian(), { lab_id: w.ids.lab });
      assert.ok(all.ok);
      assert.equal(all.value.rotated, 3);
      assert.notEqual(all.value.items[2].qr_token, w.pcs[2].token);

      const otherLab = await w.facilities.laboratories.create(custodian(), { room_name: "Lab B", location_lat: 7.86, location_lng: 125.05 });
      assert.ok(otherLab.ok);
      const otherPc = await w.facilities.workstations.create(custodian(), { lab_id: otherLab.value.id, pc_number: 1 });
      assert.ok(otherPc.ok);
      assert.equal(code(await w.facilities.workstations.bulkRotateQr(custodian(), { lab_id: w.ids.lab, workstation_ids: [otherPc.value.id] })), "NOT_FOUND");
      assert.equal(code(await w.facilities.workstations.bulkRotateQr(custodian(), { lab_id: "00000000-0000-0000-0000-000000000000" })), "NOT_FOUND");
    });
  });

  describe("class schedules", () => {
    const base = () => ({ lab_id: w.ids.lab, instructor_id: w.ids.instructor, subject_id: w.ids.cs101Subject, section_id: w.ids.sectionId, day_of_week: 1 });
    const create = (extra: Record<string, unknown>) => w.facilities.schedules.create(custodian(), { ...base(), user_ids: [w.ids.ana], ...extra } as never);

    test("create needs a roster of active students and requires an existing section", async () => {
      const times = { start_time: "07:00", end_time: "08:00" };
      assert.equal(code(await create({ ...times, user_ids: [] })), "INVALID_ROSTER");
      assert.equal(code(await create({ ...times, user_ids: undefined })), "INVALID_ROSTER");
      assert.equal(code(await create({ ...times, user_ids: [w.ids.instructor] })), "INVALID_ROSTER");
      assert.equal((await db.query("SELECT 1 FROM class_schedules WHERE start_time = '07:00'")).rowCount, 0); // nothing half-created
      const sec = await w.facilities.sections.create(custodian(), { name: " BSIT 3A " });
      assert.ok(sec.ok);
      assert.equal(code(await create({ ...times, section_id: "00000000-0000-4000-8000-000000000000" })), "VALIDATION_ERROR");
      assert.equal(code(await create({ ...times, subject_id: "00000000-0000-4000-8000-000000000000" })), "VALIDATION_ERROR");
      const r = await create({ ...times, section_id: sec.value.id, user_ids: [w.ids.ana, w.ids.ben] });
      assert.ok(r.ok);
      assert.deepEqual([r.value.section, r.value.roster_size], ["BSIT 3A", 2]);
      assert.equal(code(await create({ start_time: "12:00", end_time: "13:00", section_id: undefined })), "VALIDATION_ERROR");
      assert.equal((await db.query("SELECT 1 FROM class_schedules WHERE start_time = '12:00'")).rowCount, 0);
    });

    test("overlapping slots in the same lab and day are rejected; touching slots and other days are fine", async () => {
      assert.equal(code(await create({ start_time: "09:00", end_time: "11:00" })), "SCHEDULE_OVERLAP");
      assert.equal(code(await create({ start_time: "07:00", end_time: "08:00" })), "OK");
      assert.equal(code(await create({ day_of_week: 2, start_time: "08:00", end_time: "10:00" })), "OK");
      assert.equal(code(await create({ start_time: "12:00:00", end_time: "13:00" })), "OK");
    });

    test("an update may keep its own slot but not move into another class", async () => {
      assert.equal(code(await w.facilities.schedules.update(custodian(), w.ids.cs101, { ...base(), start_time: "08:30", end_time: "09:30" })), "OK");
      assert.equal(code(await w.facilities.schedules.update(custodian(), w.ids.cs101, { ...base(), start_time: "09:30", end_time: "10:30" })), "SCHEDULE_OVERLAP");
    });

    test("validates times, the instructor and the lab", async () => {
      assert.equal(code(await create({ start_time: "10:00", end_time: "10:00:00" })), "VALIDATION_ERROR");
      assert.equal(code(await create({ instructor_id: w.ids.ana, start_time: "13:00", end_time: "14:00" })), "VALIDATION_ERROR");
      assert.equal(code(await create({ lab_id: "00000000-0000-0000-0000-000000000000", start_time: "13:00", end_time: "14:00" })), "NOT_FOUND");
    });

    test("list shows instructor, room and roster size; delete is blocked once sessions exist", async () => {
      await w.facilities.rosters.replace(w.ids.cs101, custodian(), [w.ids.ana, w.ids.ben]);
      const mine = await w.facilities.schedules.list({ instructor_id: w.ids.instructor, limit: 50, offset: 0 });
      assert.deepEqual(mine.items.map((s) => [s.subject_code, s.room_name, s.roster_size, s.start_time]), [["CS101", "Lab 25", 2, "08:00:00"]]);
      await w.tapAt(UIDS.ana, "08:00");
      assert.equal(code(await w.facilities.schedules.remove(custodian(), w.ids.cs101)), "HAS_HISTORY");
      assert.equal(code(await w.facilities.schedules.remove(custodian(), w.ids.cs102)), "OK");
    });
  });

  describe("rosters", () => {
    test("replace stores only active students; an empty list is rejected", async () => {
      const r = await w.facilities.rosters.replace(w.ids.cs101, custodian(), [w.ids.ana, w.ids.ben, w.ids.ana]);
      assert.ok(r.ok);
      assert.deepEqual(r.value.map((s) => s.full_name), ["Ana Reyes", "Ben Santos"]);
      const empty = await w.facilities.rosters.replace(w.ids.cs101, custodian(), []);
      assert.ok(!empty.ok && empty.error.code === "INVALID_ROSTER"); // every class keeps at least one student
      assert.equal((await w.facilities.rosters.get(w.ids.cs101, custodian()) as { ok: true; value: unknown[] }).value.length, 2);
    });

    test("instructors, inactive users and non-students are rejected and the roster is unchanged", async () => {
      await w.facilities.rosters.replace(w.ids.cs101, custodian(), [w.ids.ana]);
      await db.query("UPDATE users SET is_active = FALSE WHERE id = $1", [w.ids.carla]);
      const r = await w.facilities.rosters.replace(w.ids.cs101, custodian(), [w.ids.ben, w.ids.instructor, w.ids.carla]);
      assert.ok(!r.ok && r.error.code === "INVALID_ROSTER");
      assert.deepEqual([...((r.error.details?.user_ids as string[] | undefined) ?? [])].sort(), [w.ids.carla, w.ids.instructor].sort());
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
