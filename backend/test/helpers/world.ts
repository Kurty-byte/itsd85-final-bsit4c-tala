import type pg from "pg";
import { buildApp } from "../../src/app.js";
import type { Hub } from "../../src/adapters/ws/plugin.js";
import { createAttendance } from "../../src/attendance/index.js";
import { loadConfig } from "../../src/config.js";
import { createFacilities } from "../../src/facilities/index.js";
import { createIdentity } from "../../src/identity/index.js";
import { hashPassword } from "../../src/identity/passwords.js";
import { hashUid } from "../../src/identity/rfid.js";
import { fakeClock } from "./clock.js";
import { recordingEvents } from "./events.js";

export const config = loadConfig({ NODE_ENV: "test", LAB_TZ: "Asia/Manila", RFID_HMAC_SECRET: "test-rfid", JWT_SECRET: "test-jwt", KIOSK_SECRET: "test-kiosk" });

// 2026-11-16 is a Monday (day_of_week 1). Manila is UTC+8 with no DST.
export const MONDAY = "2026-11-16";
export const at = (hhmm: string, date = MONDAY) => new Date(`${date}T${hhmm}:00+08:00`);
export const ms = (hhmm: string, date = MONDAY) => at(hhmm, date).getTime();

export const UIDS = { ana: "04A1B2C3", ben: "04A1B2C4", carla: "04A1B2C5", prof: "04A1B2C6", stranger: "04FFFFFF" };

/** One lab (lab-1, 3 PCs), CS101 Mon 08:00-10:00 and CS102 Mon 10:00-12:00 by one instructor, students Ana/Ben/Carla with cards. */
export async function makeWorld(db: pg.Pool, startAt = "08:00") {
  const clock = fakeClock(at(startAt));
  const events = recordingEvents();
  const deps = { db, clock, events, log: { info() {}, warn() {} }, rfidSecret: config.rfidHmacSecret, labTz: config.labTz };
  const attendance = createAttendance(deps);
  const identity = createIdentity({ db, rfidSecret: config.rfidHmacSecret });
  const facilities = createFacilities({ db, events, clock, labTz: config.labTz });

  const pw = await hashPassword("password1");
  const user = async (fName: string, lName: string, email: string, role: string, uid: string | null, sid: string | null = null) =>
    (
      await db.query<{ id: string }>(
        "INSERT INTO users (f_name, l_name, email, password_hash, role, student_id, rfid_uid_hash) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id",
        [fName, lName, email, pw, role, sid, uid ? await hashUid(uid, config.rfidHmacSecret) : null],
      )
    ).rows[0].id;

  const admin = await user("Ada", "Min", "admin@t.test", "ADMIN", null);
  const custodian = await user("Cust", "Odian", "cust@t.test", "CUSTODIAN", null);
  const instructor = await user("Prof.", "Gil", "gil@t.test", "INSTRUCTOR", UIDS.prof);
  const otherInstructor = await user("Prof.", "Hana", "hana@t.test", "INSTRUCTOR", null);
  const ana = await user("Ana", "Reyes", "ana@t.test", "STUDENT", UIDS.ana, "S-1");
  const ben = await user("Ben", "Santos", "ben@t.test", "STUDENT", UIDS.ben, "S-2");
  const carla = await user("Carla", "Cruz", "carla@t.test", "STUDENT", UIDS.carla, "S-3");

  await db.query("INSERT INTO kiosks (kiosk_id, name) VALUES ('lab-1', 'Lab 25 – Entrance') ON CONFLICT DO NOTHING");
  const lab = (
    await db.query<{ id: string }>("INSERT INTO laboratories (kiosk_id, room_name, location_lat, location_lng) VALUES ('lab-1','Lab 25', 7.8596, 125.0515) RETURNING id")
  ).rows[0].id;
  const pcs: { id: string; token: string; n: number }[] = [];
  for (const n of [1, 2, 3]) {
    const token = `token-pc-${n}`;
    const id = (await db.query<{ id: string }>("INSERT INTO workstations (lab_id, pc_number, qr_token) VALUES ($1,$2,$3) RETURNING id", [lab, n, token])).rows[0].id;
    pcs.push({ id, token, n });
  }
  // Every class needs a roster, so the three students are enrolled in each. Tests that need an outsider remove them.
  const semesterId = (
    await db.query<{ id: string }>("INSERT INTO semesters (name, is_active) VALUES ('Test Semester', TRUE) RETURNING id")
  ).rows[0].id;
  const subject = async (code: string, title: string) => (await db.query<{ id: string }>("INSERT INTO subjects (code, title) VALUES ($1,$2) RETURNING id", [code, title])).rows[0].id;
  const cs101Subject = await subject("CS101", "Intro to Computing");
  const cs102Subject = await subject("CS102", "Data Structures");
  const sectionId = (await db.query<{ id: string }>("INSERT INTO sections (name) VALUES ('ZZ-1') RETURNING id")).rows[0].id;
  const schedule = async (subjectId: string, start: string, end: string, instr = instructor) => {
    const id = (await db.query<{ id: string }>("INSERT INTO class_schedules (semester_id, instructor_id, lab_id, subject_id, section_id, day_of_week, start_time, end_time) VALUES ($7,$1,$2,$3,$6,1,$4,$5) RETURNING id", [instr, lab, subjectId, start, end, sectionId, semesterId])).rows[0].id;
    await db.query("INSERT INTO class_enrollments (schedule_id, user_id) SELECT $1::uuid, unnest($2::uuid[])", [id, [ana, ben, carla]]);
    return id;
  };
  const cs101 = await schedule(cs101Subject, "08:00", "10:00");
  const cs102 = await schedule(cs102Subject, "10:00", "12:00", otherInstructor);

  const principal = (id: string, role: "STUDENT" | "INSTRUCTOR" | "CUSTODIAN" | "ADMIN") => ({ id, role });
  /** A live tap at `hhmm`: the server clock moves there first, so the tap is not clock-skewed. */
  const tapAt = async (uid: string, hhmm: string, date = MONDAY) => {
    clock.set(at(hhmm, date));
    return attendance.tap({ kioskId: "lab-1", rawUid: uid, recordedAtMs: ms(hhmm, date) });
  };
  const sessionsOf = async (userId: string) => (await db.query("SELECT * FROM attendance_sessions WHERE user_id = $1 ORDER BY time_in", [userId])).rows;

  return {
    db, clock, events, attendance, identity, facilities, deps,
    ids: { admin, custodian, instructor, otherInstructor, ana, ben, carla, lab, semesterId, cs101, cs102, cs101Subject, cs102Subject, sectionId },
    pcs, principal, tapAt, sessionsOf,
    liveTap: tapAt,
  };
}

export type World = Awaited<ReturnType<typeof makeWorld>>;

export async function makeApp(db: pg.Pool, clock = fakeClock(at("08:00"))) {
  const events = recordingEvents();
  const app = await buildApp({ config, db, clock, events, logger: false, mqtt: false, ticker: false });
  return { app, events, clock };
}

/** Same app but with the real WebSocket hub as the event sink (no recorder), for socket-level tests. */
export async function makeLiveApp(db: pg.Pool, clock = fakeClock(at("08:00")), hub?: Hub) {
  const app = await buildApp({ config, db, clock, hub, logger: false, mqtt: false, ticker: false });
  await app.ready();
  return { app, clock };
}
