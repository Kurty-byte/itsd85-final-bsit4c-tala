import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";
import { createPool, type Db } from "./db/pool.js";
import { hashPassword } from "./identity/passwords.js";
import { hashUid } from "./identity/rfid.js";

export const DEV_PASSWORD = "smartlab123";

const USERS = [
  { fName: "Lab", mName: null, lName: "Custodian", suffix: null, email: "custodian@smartlab.test", role: "CUSTODIAN", studentId: null, uid: null },
  { fName: "Prof.", mName: null, lName: "Gil", suffix: null, email: "instructor@smartlab.test", role: "INSTRUCTOR", studentId: null, uid: null },
  { fName: "Kurt", mName: null, lName: "Velasco", suffix: null, email: "student1@smartlab.test", role: "STUDENT", studentId: "2024-0001", uid: "04A1B2C3" },
  { fName: "Ana", mName: null, lName: "Reyes", suffix: null, email: "student2@smartlab.test", role: "STUDENT", studentId: "2024-0002", uid: "04A1B2C4" },
  { fName: "Ben", mName: null, lName: "Santos", suffix: null, email: "student3@smartlab.test", role: "STUDENT", studentId: "2024-0003", uid: "04A1B2C5" },
] as const;

/**
 * Idempotent development data: one lab, 15 PCs, demo accounts (password `smartlab123`), and a DEMO101 class
 * meeting today around now so a tap works right after seeding. Student 3 is left off the roster on purpose.
 * Refuses to run in production: the passwords are public.
 */
export async function seed(db: Db, opts: { rfidSecret: string; labTz: string }) {
  const password_hash = await hashPassword(DEV_PASSWORD);
  for (const u of USERS) {
    await db.query(
      `INSERT INTO users (f_name, m_name, l_name, suffix, email, password_hash, role, student_id, rfid_uid_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (email) DO NOTHING`,
      [u.fName, u.mName, u.lName, u.suffix, u.email, password_hash, u.role, u.studentId, u.uid ? await hashUid(u.uid, opts.rfidSecret) : null],
    );
  }

  await db.query(
    `INSERT INTO kiosks (kiosk_id, name) VALUES ('kiosk-lab25', 'Lab 25 – Entrance')
     ON CONFLICT (kiosk_id) DO NOTHING`,
  );

  const lab = (
    await db.query<{ id: string }>(
      `INSERT INTO laboratories (kiosk_id, room_name, location_lat, location_lng, geofence_radius_m)
       VALUES ('kiosk-lab25', 'CISC - Lab25', 7.8596, 125.0515, 50)
       ON CONFLICT (kiosk_id) DO UPDATE SET kiosk_id = EXCLUDED.kiosk_id RETURNING id`,
    )
  ).rows[0];

  for (let pc = 1; pc <= 15; pc++) {
    await db.query("INSERT INTO workstations (lab_id, pc_number, qr_token) VALUES ($1, $2, $3) ON CONFLICT (lab_id, pc_number) DO NOTHING", [lab.id, pc, randomBytes(32).toString("base64url")]);
  }

  let semesterId = (await db.query<{ id: string }>("SELECT id FROM semesters WHERE is_active = TRUE LIMIT 1")).rows[0]?.id;
  if (!semesterId) {
    semesterId = (
      await db.query<{ id: string }>(
        "INSERT INTO semesters (name, is_active) VALUES ('AY 2026-2027 · 1st Semester', TRUE) RETURNING id",
      )
    ).rows[0].id;
  }

  const instructor = (await db.query<{ id: string }>("SELECT id FROM users WHERE email = 'instructor@smartlab.test'")).rows[0];
  // Today's weekday and a window from 30 min ago to 3 h ahead, clamped inside the day. Re-seeding moves it to "now" again.
  const win = (
    await db.query<{ dow: number; start: string; end: string }>(
      `WITH n AS (SELECT now() AT TIME ZONE $1 AS lt)
       SELECT EXTRACT(DOW FROM lt)::int AS dow,
              GREATEST(lt::date::timestamp, lt - interval '30 minutes')::time::text AS start,
              LEAST(lt::date::timestamp + interval '23 hours 59 minutes', lt + interval '3 hours')::time::text AS "end"
       FROM n`,
      [opts.labTz],
    )
  ).rows[0];
  const subjectId = (await db.query<{ id: string }>(
    "INSERT INTO subjects (code, title) VALUES ('DEMO101', 'Demo Class') ON CONFLICT (lower(code)) DO UPDATE SET title = subjects.title RETURNING id",
  )).rows[0].id;
  const sectionId = (await db.query<{ id: string }>(
    "INSERT INTO sections (name) VALUES ('DEMO-A') ON CONFLICT (lower(name)) DO UPDATE SET name = sections.name RETURNING id",
  )).rows[0].id;
  await db.query(
    `INSERT INTO section_members (section_id, user_id)
     SELECT $1::uuid, id FROM users WHERE email IN ('student1@smartlab.test', 'student2@smartlab.test') ON CONFLICT DO NOTHING`,
    [sectionId],
  );
  const existing = await db.query<{ id: string }>("SELECT id FROM class_schedules WHERE subject_id = $1 AND semester_id = $2", [subjectId, semesterId]);
  const scheduleId = existing.rows[0]
    ? (await db.query<{ id: string }>("UPDATE class_schedules SET day_of_week = $1, start_time = $2, end_time = $3, lab_id = $4, instructor_id = $5 WHERE id = $6 RETURNING id", [win.dow, win.start, win.end, lab.id, instructor.id, existing.rows[0].id])).rows[0].id
    : (await db.query<{ id: string }>("INSERT INTO class_schedules (semester_id, instructor_id, lab_id, subject_id, section_id, day_of_week, start_time, end_time) VALUES ($1, $2, $3, $7, $8, $4, $5, $6) RETURNING id", [semesterId, instructor.id, lab.id, win.dow, win.start, win.end, subjectId, sectionId])).rows[0].id;

  await db.query(
    `INSERT INTO class_enrollments (schedule_id, user_id)
     SELECT $1::uuid, id FROM users WHERE email IN ('student1@smartlab.test', 'student2@smartlab.test') ON CONFLICT DO NOTHING`,
    [scheduleId],
  );
}

// `npm run seed`
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const config = loadConfig();
  if (config.nodeEnv === "production") throw new Error("refusing to seed demo accounts in production");
  const db = createPool(config.databaseUrl);
  await migrate(db);
  await seed(db, { rfidSecret: config.rfidHmacSecret, labTz: config.labTz });
  console.log(`seeded. logins: custodian@/instructor@/student1@smartlab.test, password ${DEV_PASSWORD}; card 04A1B2C3 -> student1`);
  await db.end();
}
