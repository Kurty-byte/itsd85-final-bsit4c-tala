import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import type pg from "pg";
import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";
import { createPool, type Db } from "./db/pool.js";
import { hashPassword } from "./identity/passwords.js";
import { hashUid } from "./identity/rfid.js";

type Role = "ADMIN" | "CUSTODIAN" | "INSTRUCTOR" | "STUDENT";
interface Person {
  f: string;
  m: string | null;
  l: string;
  suffix?: string;
  email: string;
  role: Role;
  studentId?: string;
  uid?: string | null;
  active?: boolean;
  blocked?: boolean;
  mustChange?: boolean;
}

// Index i of STUDENT_NAMES is student i everywhere below (sections, rosters, sessions). 0-2 are the smoke accounts.
const STUDENT_NAMES: [string, string | null, string, string?][] = [
  ["Kurt", null, "Velasco"],
  ["Ana", null, "Reyes"],
  ["Ben", null, "Santos"],
  ["Jamaica", "Lopez", "Abellanosa"],
  ["Rey Mark", "Cabahug", "Tumulak"],
  ["Sofia Isabel", "Mendoza", "Dizon"],
  ["Carlo", "Pacatang", "Gonzaga", "Jr."],
  ["Althea", "Quiroga", "Navarro"],
  ["Mikael", "Dagohoy", "Ybañez"],
  ["Trisha Mae", null, "Salazar"],
  ["Gabriel", "Fabian", "Montecillo"],
  ["Princess Joy", "Baculio", "Ladera"],
  ["Jose Rafael", "Tan", "Villaruz", "III"],
  ["Nicole", "Alcantara", "Bernales"],
  ["Dominic", "Sabellano", "Pagaduan"],
  ["Hannah Grace", "Lumapas", "Estoque"],
  ["Emmanuel", "Cuison", "Maglinte", "Jr."],
  ["Katrina", null, "Yap"],
  ["Lorenzo", "Mariano", "Cañete"],
  ["Zian", "Elumba", "Rosal"],
  ["Bianca", "Sumalinog", "Quirante"],
  ["Francis", "Deiparine", "Lagumbay"],
  ["Angelika", "Puyot", "Tabamo"],
  ["Paolo", "Ganancial", "Ocon"],
  ["Clarisse", "Valdez", "Baguio"],
  ["Renzo", "Ancajas", "Lumayag"],
  ["Mariel", "Tiu", "Escobar"],
  ["Gerald", "Inocencio", "Amper"],
  // 28+: BSIT-2A, a 46-student class so the attendance sheet PDF spills onto a second page of names.
  ...Array.from({ length: 46 }, (_, i): [string, string | null, string, string?] => {
    const first = ["Aaron", "Bea", "Cyrus", "Danica", "Ethan", "Faith", "Gian", "Hazel", "Ivan", "Jasmine", "Kyle", "Leah", "Miguel"];
    const last = ["Abarquez", "Bacalso", "Dela Peña", "Delos Santos", "Enriquez", "Fernandez", "Garces", "Hinampas", "Ilagan", "Jumawan", "Lacson", "Macalisang", "Nuñez", "Obsioma", "San Juan", "Torralba", "Umali"];
    const middle = [null, "Alcala", "Bautista", "Cabrera", "Dimaculangan", "Espinosa", "Flores"];
    const suffix = [undefined, undefined, undefined, undefined, undefined, "Jr.", undefined, undefined, undefined, undefined, "II"];
    return [first[i % 13], middle[i % 7], last[i % 17], suffix[i % 11]]; // 13 and 17 coprime: unique (first, last) pairs
  }),
];
const NO_CARD = new Set([21, 22, 23]);
const uidOf = (i: number) => `04${(0xa1b2c3 + i).toString(16).toUpperCase()}`; // 0-2 match the documented smoke cards

const slug = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]/g, "");
const STUDENTS: Person[] = STUDENT_NAMES.map(([f, m, l, suffix], i) => ({
  f, m, l, suffix,
  email: i < 3 ? `student${i + 1}@tala.test` : `${slug(f)}.${slug(l)}@tala.test`,
  role: "STUDENT",
  studentId: i < 3 ? `2024-000${i + 1}` : `${i >= 28 ? 2025 : i < 17 ? 2023 : 2022}-${String(1000 + i * 13).padStart(4, "0")}`,
  uid: NO_CARD.has(i) || (i >= 28 && i % 10 === 9) ? null : uidOf(i),
  blocked: i === 26,
  active: i !== 27,
  mustChange: i === 23,
}));

const STAFF: Person[] = [
  { f: "System", m: null, l: "Admin", email: "admin@tala.test", role: "ADMIN" },
  { f: "Lab", m: null, l: "Custodian", email: "custodian@tala.test", role: "CUSTODIAN" },
  { f: "Rosalinda", m: "Macaraeg", l: "Uy", email: "custodian2@tala.test", role: "CUSTODIAN" },
  { f: "Prof.", m: null, l: "Gil", email: "instructor@tala.test", role: "INSTRUCTOR" },
  { f: "Maria", m: "Cristina", l: "Dela Cruz", email: "instructor2@tala.test", role: "INSTRUCTOR" },
  { f: "Ricardo", m: "Bautista", l: "Oliveros", suffix: "Jr.", email: "instructor3@tala.test", role: "INSTRUCTOR" },
  { f: "Elena", m: "Villanueva", l: "Pacaña", email: "instructor4@tala.test", role: "INSTRUCTOR" },
  { f: "Teodoro", m: null, l: "Fuentes", email: "instructor5@tala.test", role: "INSTRUCTOR", active: false },
];
const GIL = "instructor@tala.test";
const DELA_CRUZ = "instructor2@tala.test";
const OLIVEROS = "instructor3@tala.test";
const PACANA = "instructor4@tala.test";
const stu = (i: number) => STUDENTS[i].email;

const KIOSKS = [
  { id: "kiosk-lab25", name: "Lab 25 – Entrance" },
  { id: "kiosk-lab26", name: "Lab 26 – Entrance" },
  { id: "kiosk-desk01", name: "CCS Desk – Enrollment" }, // registered, assigned to no lab
];

// Coordinates cluster around the campus (demo lab 25 is the original seed point). Radii hit both CHECK bounds (30, 150).
const LABS = [
  { room: "CISC - Lab25", kiosk: "kiosk-lab25", lat: 7.8596, lng: 125.0515, radius: 50, active: true, pcs: 15, maintenance: [1, 2] },
  { room: "CISC - Lab26", kiosk: "kiosk-lab26", lat: 7.8601, lng: 125.0522, radius: 100, active: true, pcs: 12, maintenance: [12] },
  { room: "Networking Lab", kiosk: null, lat: 7.8588, lng: 125.0509, radius: 30, active: true, pcs: 8, maintenance: [8] },
  { room: "Hardware Lab (Old Annex)", kiosk: null, lat: 7.8579, lng: 125.0498, radius: 150, active: false, pcs: 4, maintenance: [] },
];
const L25 = LABS[0].room;
const L26 = LABS[1].room;
const NET = LABS[2].room;

const SUBJECTS: [string, string][] = [
  ["DEMO101", "Demo Class"],
  ["IT 301", "Database Management Systems"],
  ["IT 311", "Web Systems and Technologies"],
  ["IT 321", "Networking 2"],
  ["IT 411", "Capstone Project 1"],
  ["CS 211", "Data Structures and Algorithms"],
  ["CS 101", "Introduction to Computing"],
  ["IT 201", "Object-Oriented Programming"],
  ["IT 222", "Integrative Programming and Technologies"],
  ["GE 101", "Understanding the Self"], // used by no schedule: deletable
];

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
// Many-to-many: student 12 is irregular (two sections). BSIS-1A stays empty.
const SECTIONS: Record<string, number[]> = {
  "DEMO-A": [0, 1],
  "BSIT-3A": [0, 1, ...range(3, 9)],
  "BSIT-3B": [2, ...range(10, 16)],
  "BSCS-2A": [12, ...range(17, 23)],
  "BSIT-4A": range(24, 27),
  "BSIT-2A": range(28, 73),
  "BSIS-1A": [],
};

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00`;
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

type Sem = "ACTIVE" | "ARCHIVED";
interface Sched {
  key: string;
  sem: Sem;
  subject: string;
  section: string;
  lab: string;
  instr: string;
  dow: number;
  start: number; // minutes since midnight
  end: number;
  roster: number[];
}

interface Now {
  day: string;
  dow: number;
  min: number;
}

/** Live classes are anchored to "now" so a tap works right after seeding; the rest sit on weekdays relative to today (never overlapping the live ones). */
function buildSchedules(n: Now): Sched[] {
  const d = (k: number) => (n.dow + k) % 7;
  const s1 = clamp(n.min - 20, 0, 1437);
  const s2 = clamp(n.min - 40, 0, 1437);
  const s3 = clamp(n.min - 100, 0, 1436);
  const s4 = clamp(n.min + 240, 0, 1436);
  return [
    { key: "DEMO", sem: "ACTIVE", subject: "DEMO101", section: "DEMO-A", lab: L25, instr: GIL, dow: n.dow, start: s1, end: clamp(n.min + 100, s1 + 1, 1439), roster: [0, 1, 3, 4, 5, 6, 7, 8] },
    { key: "LIVE26", sem: "ACTIVE", subject: "IT 311", section: "BSIT-3B", lab: L26, instr: DELA_CRUZ, dow: n.dow, start: s2, end: clamp(n.min + 80, s2 + 1, 1439), roster: range(10, 16) },
    { key: "ENDED", sem: "ACTIVE", subject: "CS 211", section: "BSCS-2A", lab: NET, instr: OLIVEROS, dow: n.dow, start: s3, end: clamp(n.min - 10, s3 + 1, 1439), roster: range(17, 23) },
    { key: "LATER", sem: "ACTIVE", subject: "IT 321", section: "BSIT-4A", lab: NET, instr: PACANA, dow: n.dow, start: s4, end: clamp(s4 + 90, s4 + 1, 1439), roster: [24, 25, 26, 12] },
    { key: "DBMS", sem: "ACTIVE", subject: "IT 301", section: "BSIT-3A", lab: L25, instr: GIL, dow: d(2), start: 480, end: 660, roster: [0, 1, ...range(3, 9)] },
    { key: "WEB", sem: "ACTIVE", subject: "IT 311", section: "BSIT-3A", lab: L25, instr: DELA_CRUZ, dow: d(4), start: 780, end: 960, roster: [0, 1, ...range(3, 9)] },
    { key: "CAP", sem: "ACTIVE", subject: "IT 411", section: "BSIT-4A", lab: L26, instr: GIL, dow: d(3), start: 780, end: 960, roster: [24, 25, 26, 12] },
    // Large class for the attendance sheet demo: 47 students (one irregular) over a full term of weekly meetings.
    { key: "IPT", sem: "ACTIVE", subject: "IT 222", section: "BSIT-2A", lab: L25, instr: GIL, dow: d(1), start: 450, end: 630, roster: [...range(28, 73), 12] },
    { key: "A-CS101", sem: "ARCHIVED", subject: "CS 101", section: "BSCS-2A", lab: L25, instr: GIL, dow: d(1), start: 480, end: 660, roster: range(17, 23) },
    { key: "A-IT201", sem: "ARCHIVED", subject: "IT 201", section: "BSIT-3A", lab: L26, instr: DELA_CRUZ, dow: d(5), start: 780, end: 960, roster: [0, 1, ...range(3, 9)] },
  ];
}

type Status = "PENDING_SEAT" | "OCCUPIED" | "AWAITING_TIMEOUT" | "COMPLETED" | "UNVERIFIED_EXIT" | "EXPIRED";
type Result = "PRESENT" | "LATE" | "ABSENT";
type Review = "NONE" | "PENDING_REVIEW" | "APPROVED" | "REJECTED";
interface Sess {
  sched: string;
  student: number;
  day: string; // calendar date of the class
  inMin: number; // minutes after class start
  durMin?: number; // time_out = time_in + dur
  status: Status;
  result: Result;
  review?: Review;
  notes?: string[];
  pc?: number;
  remote?: boolean; // remote time-out coordinates recorded
}

/** Today's in-flight sessions: one of every status, plus coupled workstation states. Students 0-2 stay free for smoke taps. */
function liveSessions(n: Now): Sess[] {
  const t = n.day;
  return [
    { sched: "DEMO", student: 3, day: t, inMin: 2, status: "OCCUPIED", result: "PRESENT", pc: 3 },
    { sched: "DEMO", student: 4, day: t, inMin: 12, status: "OCCUPIED", result: "LATE", pc: 7, notes: ["MANUAL_CHECKIN", "MANUAL_SEAT"] },
    { sched: "DEMO", student: 5, day: t, inMin: 4, status: "OCCUPIED", result: "PRESENT", pc: 9, notes: ["PC_REASSIGNED"] },
    { sched: "DEMO", student: 6, day: t, inMin: 16, status: "PENDING_SEAT", result: "LATE" },
    { sched: "DEMO", student: 7, day: t, inMin: 1, status: "EXPIRED", result: "PRESENT" },
    { sched: "DEMO", student: 8, day: t, inMin: 3, durMin: 4, status: "UNVERIFIED_EXIT", result: "PRESENT", review: "PENDING_REVIEW", notes: ["UNCLAIMED_SEAT_EXIT"] },
    { sched: "LIVE26", student: 10, day: t, inMin: 3, status: "OCCUPIED", result: "PRESENT", pc: 2 },
    { sched: "LIVE26", student: 11, day: t, inMin: 20, status: "OCCUPIED", result: "LATE", pc: 5 },
    { sched: "LIVE26", student: 12, day: t, inMin: 35, status: "OCCUPIED", result: "ABSENT", pc: 6, notes: ["CLOCK_SKEW"] },
    { sched: "LIVE26", student: 13, day: t, inMin: 37, status: "PENDING_SEAT", result: "ABSENT" },
    { sched: "ENDED", student: 17, day: t, inMin: 2, status: "AWAITING_TIMEOUT", result: "PRESENT", pc: 1 },
    { sched: "ENDED", student: 18, day: t, inMin: 14, status: "AWAITING_TIMEOUT", result: "LATE", pc: 2 },
    { sched: "ENDED", student: 19, day: t, inMin: 3, durMin: 60, status: "COMPLETED", result: "PRESENT", pc: 3 },
    { sched: "ENDED", student: 20, day: t, inMin: 15, durMin: 50, status: "COMPLETED", result: "LATE", pc: 4, remote: true, notes: ["MANUAL_CHECKOUT"] },
  ];
}

/** Past weeks per schedule: a deterministic mix of results, review outcomes, expiries, and plain absences (no session). */
function historySessions(scheds: Sched[], n: Now, weeks: number[]): Sess[] {
  const out: Sess[] = [];
  const pcCount = (lab: string) => LABS.find((l) => l.room === lab)!.pcs;
  scheds.forEach((s, si) => {
    const len = s.end - s.start;
    s.roster.forEach((j, ri) => {
      for (const w of weeks) {
        const day = addDays(n.day, -(((n.dow - s.dow + 6) % 7) + 1) - 7 * (w - 1));
        // p: 0-5 present, 6-7 late, 8 absent tap, 9 no session. Per-student profiles give the attendance sheet distinct rows.
        let p = (j * 7 + w * 3 + si) % 10;
        const kind = j % 9;
        if (kind === 0) p %= 6; // never misses
        else if (kind === 1 && p < 5) p = 6; // habitually late
        else if (kind === 4 && w <= 4) p = 9; // stopped coming the last 4 meetings
        if (p === 9) continue; // never tapped: shows up in the absence report only
        const pc = 1 + ((j * 5 + si) % pcCount(s.lab));
        const base = { sched: s.key, student: j, day, pc };
        if (p <= 5) {
          const inMin = 1 + (p % 8);
          out.push({ ...base, inMin, durMin: len - inMin - (j % 5), status: "COMPLETED", result: "PRESENT", remote: ri % 3 === 0, notes: p === 2 ? ["CLOCK_SKEW"] : [] });
        } else if (p <= 7) {
          const inMin = 12 + (p % 14);
          out.push({ ...base, inMin, durMin: len - inMin - (j % 4), status: "COMPLETED", result: "LATE" });
        } else {
          out.push({ ...base, inMin: 33, durMin: len - 33, status: "COMPLETED", result: "ABSENT" });
        }
        const last = out[out.length - 1];
        // Review queue and its resolved states, spread over the first three weeks only.
        if (ri === 0 && w === 1 && last.status === "COMPLETED") Object.assign(last, { status: "UNVERIFIED_EXIT", review: "PENDING_REVIEW", durMin: undefined, remote: false });
        if (ri === 1 && w === 2 && last.status === "COMPLETED") Object.assign(last, { status: "UNVERIFIED_EXIT", review: "APPROVED", durMin: undefined, remote: false });
        if (ri === 2 && w === 3 && last.status === "COMPLETED") Object.assign(last, { status: "UNVERIFIED_EXIT", review: "REJECTED", result: "ABSENT", durMin: undefined, remote: false });
        if (ri === 3 && w === 2 && last.status === "COMPLETED") Object.assign(last, { status: "EXPIRED", durMin: undefined, pc: undefined, remote: false });
      }
    });
  });
  return out;
}

export async function seed(db: Db, opts: { rfidSecret: string; labTz: string; nodeEnv?: string; password: string }) {
  if (opts.nodeEnv === "production") throw new Error("refusing to seed demo accounts in production");
  const tz = opts.labTz;
  const passwordHash = await hashPassword(opts.password);
  const c = await db.connect();
  const q = async <T extends pg.QueryResultRow = pg.QueryResultRow>(sql: string, params: unknown[] = []) => (await c.query<T>(sql, params)).rows;
  try {
    await c.query("BEGIN");

    // ---- Users (smoke accounts keep their emails, names and cards) ----
    const uid: Record<string, string> = {};
    for (const u of [...STAFF, ...STUDENTS]) {
      const [row] = await q<{ id: string }>(
        `INSERT INTO users (f_name, m_name, l_name, suffix, email, password_hash, role, student_id, rfid_uid_hash, rfid_blocked_at, is_active, must_change_password)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         ON CONFLICT (email) DO UPDATE SET
           f_name = EXCLUDED.f_name, m_name = EXCLUDED.m_name, l_name = EXCLUDED.l_name, suffix = EXCLUDED.suffix,
           password_hash = EXCLUDED.password_hash, role = EXCLUDED.role, student_id = EXCLUDED.student_id,
           rfid_uid_hash = COALESCE(users.rfid_uid_hash, EXCLUDED.rfid_uid_hash),
           rfid_blocked_at = EXCLUDED.rfid_blocked_at, is_active = EXCLUDED.is_active, must_change_password = EXCLUDED.must_change_password
         RETURNING id`,
        [u.f, u.m, u.l, u.suffix ?? null, u.email, passwordHash, u.role, u.studentId ?? null, u.uid ? await hashUid(u.uid, opts.rfidSecret) : null,
         u.blocked ? new Date(Date.now() - 3 * 864e5) : null, u.active ?? true, u.mustChange ?? false],
      );
      uid[u.email] = row.id;
    }

    // ---- Kiosks and laboratories ----
    for (const k of KIOSKS) await q("INSERT INTO kiosks (kiosk_id, name) VALUES ($1, $2) ON CONFLICT (kiosk_id) DO NOTHING", [k.id, k.name]);
    // A kiosk can sit on one lab only: free ours from any other lab before assigning.
    await q("UPDATE laboratories SET kiosk_id = NULL WHERE kiosk_id = ANY($1) AND lower(room_name) <> ALL($2)", [KIOSKS.map((k) => k.id), LABS.map((l) => l.room.toLowerCase())]);
    const labId: Record<string, string> = {};
    for (const l of LABS) {
      const [row] = await q<{ id: string }>(
        `INSERT INTO laboratories (kiosk_id, room_name, location_lat, location_lng, geofence_radius_m, is_active)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (lower(room_name)) DO UPDATE SET kiosk_id = EXCLUDED.kiosk_id, location_lat = EXCLUDED.location_lat,
           location_lng = EXCLUDED.location_lng, geofence_radius_m = EXCLUDED.geofence_radius_m, is_active = EXCLUDED.is_active
         RETURNING id`,
        [l.kiosk, l.room, l.lat, l.lng, l.radius, l.active],
      );
      labId[l.room] = row.id;
      for (let pc = 1; pc <= l.pcs; pc++) {
        await q("INSERT INTO workstations (lab_id, pc_number, qr_token) VALUES ($1, $2, $3) ON CONFLICT (lab_id, pc_number) DO NOTHING", [row.id, pc, randomBytes(32).toString("base64url")]);
      }
    }
    // Statuses are re-derived below from the live sessions, so a re-run never leaves a stale OCCUPIED PC.
    await q("UPDATE workstations SET status = 'AVAILABLE' WHERE lab_id = ANY($1)", [Object.values(labId)]);
    for (const l of LABS) {
      if (l.maintenance.length) await q("UPDATE workstations SET status = 'MAINTENANCE' WHERE lab_id = $1 AND pc_number = ANY($2)", [labId[l.room], l.maintenance]);
    }

    // ---- Semesters ----
    const activeName = "AY 2026-2027 · 1st Semester";
    const active = (await q<{ id: string; name: string }>("SELECT id, name FROM semesters WHERE is_active = TRUE"))[0];
    let activeId: string;
    if (!active) {
      activeId = (await q<{ id: string }>(
        `INSERT INTO semesters (name, is_active, created_at) VALUES ($1, TRUE, now() - interval '100 days')
         ON CONFLICT (lower(name)) DO UPDATE SET is_active = TRUE, ended_at = NULL RETURNING id`, [activeName]))[0].id;
    } else {
      activeId = active.id;
      if (active.name.toLowerCase() === "default semester") await q("UPDATE semesters SET name = $2, created_at = now() - interval '100 days' WHERE id = $1", [activeId, activeName]);
    }
    const archivedId = (await q<{ id: string }>(
      `INSERT INTO semesters (name, is_active, created_at, ended_at) VALUES ('AY 2025-2026 · 2nd Semester', FALSE, now() - interval '290 days', now() - interval '100 days')
       ON CONFLICT (lower(name)) DO UPDATE SET name = semesters.name RETURNING id`))[0].id;

    // ---- Catalog: subjects, sections, bindings ----
    const subjectId: Record<string, string> = {};
    for (const [code, title] of SUBJECTS) {
      subjectId[code] = (await q<{ id: string }>("INSERT INTO subjects (code, title) VALUES ($1, $2) ON CONFLICT (lower(code)) DO UPDATE SET title = EXCLUDED.title RETURNING id", [code, title]))[0].id;
    }
    const sectionId: Record<string, string> = {};
    for (const name of Object.keys(SECTIONS)) {
      sectionId[name] = (await q<{ id: string }>("INSERT INTO sections (name) VALUES ($1) ON CONFLICT (lower(name)) DO UPDATE SET name = EXCLUDED.name RETURNING id", [name]))[0].id;
    }
    await q("DELETE FROM section_members WHERE section_id = ANY($1)", [Object.values(sectionId)]);
    for (const [name, members] of Object.entries(SECTIONS)) {
      for (const i of members) await q("INSERT INTO section_members (section_id, user_id) VALUES ($1, $2)", [sectionId[name], uid[stu(i)]]);
    }

    // ---- Schedules and rosters (matched on semester + subject + section so a re-run moves live windows) ----
    const [nowRow] = await q<Now>(
      `SELECT (now() AT TIME ZONE $1)::date::text AS day, EXTRACT(DOW FROM now() AT TIME ZONE $1)::int AS dow,
              (EXTRACT(HOUR FROM now() AT TIME ZONE $1) * 60 + EXTRACT(MINUTE FROM now() AT TIME ZONE $1))::int AS min`, [tz]);
    const now: Now = { day: nowRow.day, dow: Number(nowRow.dow), min: Number(nowRow.min) };
    const scheds = buildSchedules(now);
    const schedId: Record<string, string> = {};
    for (const s of scheds) {
      const sem = s.sem === "ACTIVE" ? activeId : archivedId;
      const vals = [labId[s.lab], uid[s.instr], s.dow, hhmm(s.start), hhmm(s.end)];
      const [ex] = await q<{ id: string }>("SELECT id FROM class_schedules WHERE semester_id = $1 AND subject_id = $2 AND section_id = $3", [sem, subjectId[s.subject], sectionId[s.section]]);
      schedId[s.key] = ex
        ? (await q<{ id: string }>("UPDATE class_schedules SET lab_id = $2, instructor_id = $3, day_of_week = $4, start_time = $5, end_time = $6 WHERE id = $1 RETURNING id", [ex.id, ...vals]))[0].id
        : (await q<{ id: string }>(
            "INSERT INTO class_schedules (semester_id, subject_id, section_id, lab_id, instructor_id, day_of_week, start_time, end_time) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id",
            [sem, subjectId[s.subject], sectionId[s.section], ...vals]))[0].id;
    }
    const ids = Object.values(schedId);
    await q("DELETE FROM class_enrollments WHERE schedule_id = ANY($1)", [ids]);
    for (const s of scheds) for (const i of s.roster) await q("INSERT INTO class_enrollments (schedule_id, user_id) VALUES ($1, $2)", [schedId[s.key], uid[stu(i)]]);

    // ---- Attendance sessions: wipe what this seeder owns (all rows of its schedules), then rebuild ----
    await q("DELETE FROM attendance_sessions WHERE schedule_id = ANY($1)", [ids]);
    await q("DELETE FROM telemetry_logs WHERE payload ? 'seed_key'");
    const labOf = (key: string) => LABS.find((l) => l.room === scheds.find((s) => s.key === key)!.lab)!;
    const current = scheds.filter((s) => s.sem === "ACTIVE");
    const all: Sess[] = [
      ...liveSessions(now),
      // Weekly history fills the term (sheet: 5 dates per page). Week 6 is a holiday: no class, so no column on the sheet.
      ...historySessions(current, now, range(1, 13).filter((w) => w !== 6)),
      ...historySessions(scheds.filter((s) => s.sem === "ARCHIVED"), now, range(16, 30)),
    ];
    for (const [k, s] of all.entries()) {
      const lab = labOf(s.sched);
      const jitter = (a: number) => ((((k * 37 + a) % 21) - 10) * 0.00002).toFixed(8); // about +-20 m, inside every radius
      const claimed = s.pc != null && s.status !== "PENDING_SEAT" && s.status !== "EXPIRED";
      await q(
        `INSERT INTO attendance_sessions (user_id, schedule_id, workstation_id, time_in, time_out, claim_lat, claim_lng, timeout_lat, timeout_lng, status, result, notes, review_status)
         SELECT $1, cs.id, (SELECT w.id FROM workstations w WHERE w.lab_id = cs.lab_id AND w.pc_number = $3), t.time_in,
                CASE WHEN $5::int IS NULL THEN NULL ELSE t.time_in + $5::int * interval '1 minute' END,
                $6::numeric, $7::numeric, $8::numeric, $9::numeric, $10::session_status, $11::attendance_result, $12::text[], $13::review_state
         FROM class_schedules cs,
              LATERAL (SELECT LEAST(now(), ((($2::date + cs.start_time) AT TIME ZONE $4) + $14::int * interval '1 minute')) AS time_in) t
         WHERE cs.id = $15`,
        [uid[stu(s.student)], s.day, claimed ? s.pc : null, tz, s.durMin ?? null,
         claimed ? (lab.lat + Number(jitter(1))).toFixed(8) : null, claimed ? (lab.lng + Number(jitter(2))).toFixed(8) : null,
         s.remote ? (lab.lat + Number(jitter(3))).toFixed(8) : null, s.remote ? (lab.lng + Number(jitter(4))).toFixed(8) : null,
         s.status, s.result, s.notes ?? [], s.review ?? "NONE", s.inMin, schedId[s.sched]],
      );
    }
    // PCs held by an OCCUPIED session are OCCUPIED too (the ticker frees them at class end).
    await q(
      `UPDATE workstations w SET status = 'OCCUPIED'
       FROM attendance_sessions s WHERE s.workstation_id = w.id AND s.status = 'OCCUPIED' AND s.schedule_id = ANY($1)`, [ids]);

    // ---- Telemetry: taps, a rejected tap, claims (one blocked by the geofence), a remote time-out, audit rows ----
    const shortName = (i: number) => `${STUDENTS[i].l}, ${STUDENTS[i].f[0]}.`;
    const tel: { lab: string; event: string; ago: number; student?: number; ack?: object; dist?: number; payload?: object }[] = [];
    const ack = (i: number, line1: string, line2: string, status = "CHECKED_IN") => ({ status, student_name: STUDENTS[i].l, lcd_line_1: line1, lcd_line_2: line2, beep_pattern: status === "CHECKED_IN" ? "SHORT_DOUBLE" : "LONG" });
    for (const s of liveSessions(now)) {
      if (s.sched === "ENDED" || s.student === 12) continue;
      const lab = labOf(s.sched);
      tel.push({ lab: lab.room, event: "LIVE_TAP", ago: Math.max(1, 20 - s.inMin + (s.sched === "LIVE26" ? 20 : 0)), student: s.student, ack: ack(s.student, "CHECKED IN", s.result === "PRESENT" ? "SCAN PC QR CODE" : s.result === "LATE" ? "LATE" : "MARKED ABSENT") });
    }
    tel.push(
      { lab: L25, event: "LIVE_TAP", ago: 6, student: 2, ack: ack(2, "NO SCHEDULE", "NOT ON ROSTER", "NO_SCHEDULE") },
      { lab: L25, event: "LIVE_TAP", ago: 9, student: 26, ack: ack(26, "INVALID CARD", "CARD BLOCKED", "INVALID_CARD") },
      { lab: L26, event: "OFFLINE_BATCH", ago: 33, student: 14, ack: ack(14, "CHECKED IN", "SCAN PC QR CODE"), payload: { is_offline_batch: true } },
      { lab: L25, event: "QR_CLAIM", ago: 17, student: 3, dist: 12.4, payload: { outcome: "CLAIMED", pc_number: 3 } },
      { lab: L25, event: "QR_CLAIM", ago: 3, student: 6, dist: 138.2, payload: { outcome: "BLOCKED", reason: "OUT_OF_GEOFENCE", pc_number: 5 } },
      { lab: NET, event: "REMOTE_TIMEOUT", ago: 4, student: 20, dist: 21, payload: { outcome: "COMPLETED" } },
      { lab: L25, event: "MANUAL_OVERRIDE", ago: 8, student: 4, payload: { action: "manual_seat", pc_number: 7, actor: GIL } },
      { lab: L25, event: "PC_REASSIGNED", ago: 10, student: 5, payload: { from_pc: 4, to_pc: 9, actor: GIL } },
    );
    for (const [i, t] of tel.entries()) {
      const lab = LABS.find((l) => l.room === t.lab)!;
      const hash = t.student != null && (t.event === "LIVE_TAP" || t.event === "OFFLINE_BATCH") && STUDENTS[t.student].uid ? await hashUid(STUDENTS[t.student].uid!, opts.rfidSecret) : null;
      await q(
        `INSERT INTO telemetry_logs (kiosk_id, lab_id, event_type, payload, distance_m, uid_hash, ack, recorded_at)
         VALUES ($1, $2, $3::telemetry_event, $4, $5, $6, $7, now() - ($8::int + $9::int) * interval '1 minute')`,
        [lab.kiosk, labId[t.lab], t.event, { ...(t.payload ?? {}), seed_key: `tel-${i}`, ...(t.student != null && !hash ? { student: shortName(t.student) } : {}) }, t.dist ?? null, hash, t.ack ? JSON.stringify(t.ack) : null, t.ago, i],
      );
    }

    // ---- Enrollment batches (matched by name: no unique key on the table) ----
    const custodian = uid["custodian@tala.test"];
    for (const b of [
      { name: "BSIT 3A – August Intake", status: "ACTIVE", members: range(3, 9), created: [4, 5] },
      { name: "CCS Freshmen Batch", status: "ARCHIVED", members: [24, 25], created: [24, 25] },
    ]) {
      const [ex] = await q<{ id: string }>("SELECT id FROM enrollment_batches WHERE name = $1", [b.name]);
      const bid = ex
        ? (await q<{ id: string }>("UPDATE enrollment_batches SET status = $2, updated_at = now() WHERE id = $1 RETURNING id", [ex.id, b.status]))[0].id
        : (await q<{ id: string }>("INSERT INTO enrollment_batches (name, created_by, status) VALUES ($1, $2, $3) RETURNING id", [b.name, custodian, b.status]))[0].id;
      await q("DELETE FROM enrollment_batch_items WHERE batch_id = $1", [bid]);
      for (const [pos, i] of b.members.entries()) {
        await q("INSERT INTO enrollment_batch_items (batch_id, position, user_id, was_created) VALUES ($1, $2, $3, $4)", [bid, pos + 1, uid[stu(i)], b.created.includes(i)]);
      }
    }

    // ---- Room-use requests: every status, plus entry/exit logs for the approved ones ----
    await q("DELETE FROM room_use_requests WHERE requester_id = ANY($1)", [STUDENTS.map((s) => uid[s.email])]);
    const wantCode = (n: number) => `RUR-${now.day.slice(0, 4)}-SEED0${n}`;
    const nStart = clamp(now.min - 5, 0, 1436);
    const reqs: { lab: string; who: number; endorser: string | null; status: string; day: string; start: number; end: number; purpose: string; code?: number; e?: string; cr?: string; logs?: [number, boolean][] }[] = [
      { lab: L26, who: 13, endorser: DELA_CRUZ, status: "PENDING_ENDORSEMENT", day: addDays(now.day, 2), start: 900, end: 1020, purpose: "Group study and rehearsal for the Capstone demo" },
      { lab: NET, who: 17, endorser: OLIVEROS, status: "PENDING_CUSTODIAN_APPROVAL", day: addDays(now.day, 1), start: 780, end: 900, purpose: "Practice cabling and router configuration for the networking practical", e: "Endorsed. Bring your own console cable." },
      { lab: NET, who: 25, endorser: PACANA, status: "APPROVED", day: now.day, start: nStart, end: clamp(now.min + 100, nStart + 1, 1439), purpose: "Finalize the network topology for the Capstone proposal", code: 1, e: "Endorsed.", cr: "Approved. Sign out the key at the desk.", logs: [[24, true], [25, true]] },
      { lab: L25, who: 9, endorser: GIL, status: "REJECTED", day: addDays(now.day, -3), start: 1080, end: 1200, purpose: "Practice for a personal side project", e: "Endorsed.", cr: "Lab is closed for maintenance that evening." },
      { lab: L26, who: 14, endorser: null, status: "CANCELLED", day: addDays(now.day, 5), start: 840, end: 960, purpose: "Mock defense rehearsal" },
      { lab: L25, who: 8, endorser: DELA_CRUZ, status: "APPROVED", day: addDays(now.day, -7), start: 1020, end: 1140, purpose: "Extra hours to finish the DBMS laboratory exercise", code: 2, e: "Endorsed.", cr: "Approved.", logs: [[8, false], [7, false]] },
    ];
    for (const r of reqs) {
      const decided = r.status === "APPROVED" || r.status === "REJECTED";
      const [row] = await q<{ id: string }>(
        `INSERT INTO room_use_requests (permission_code, lab_id, requester_id, endorser_id, custodian_id, request_date, start_time, end_time, purpose, status,
                                        endorser_remark, custodian_remark, created_at, endorsed_at, decided_at, cancelled_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::room_request_status, $11, $12, now() - interval '3 days',
                 $13, $14, $15)
         ON CONFLICT (permission_code) DO UPDATE SET status = EXCLUDED.status, request_date = EXCLUDED.request_date,
           start_time = EXCLUDED.start_time, end_time = EXCLUDED.end_time, requester_id = EXCLUDED.requester_id RETURNING id`,
        [r.code ? wantCode(r.code) : null, labId[r.lab], uid[stu(r.who)], r.endorser ? uid[r.endorser] : null, decided ? custodian : null,
         r.day, hhmm(r.start), hhmm(r.end), r.purpose, r.status, r.e ?? null, r.cr ?? null,
         r.e ? new Date(Date.now() - 2 * 864e5) : null, decided ? new Date(Date.now() - 864e5) : null, r.status === "CANCELLED" ? new Date(Date.now() - 864e5) : null],
      );
      for (const [who, open] of r.logs ?? []) {
        // Logs of an approved request the dev wiped above are rebuilt with it; the open log is a student still inside.
        await q(
          `INSERT INTO room_use_logs (request_id, user_id, time_in, time_out)
           VALUES ($1, $2, now() - interval '3 minutes', CASE WHEN $3 THEN NULL ELSE now() - interval '1 minute' END)`,
          [row.id, uid[stu(who)], open && who === 24],
        );
      }
    }

    await c.query("COMMIT");
  } catch (err) {
    await c.query("ROLLBACK");
    throw err;
  } finally {
    c.release();
  }
}

// `npm run seed`
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const config = loadConfig();
  if (config.nodeEnv === "production") throw new Error("refusing to seed demo accounts in production");
  // No built-in password: every seeded account gets SEED_PASSWORD (set it in backend/.env).
  const password = process.env.SEED_PASSWORD;
  if (!password || password.length < 8) throw new Error("SEED_PASSWORD (8+ characters) is required to seed accounts");
  const db = createPool(config.databaseUrl);
  await migrate(db);
  await seed(db, { rfidSecret: config.rfidHmacSecret, labTz: config.labTz, nodeEnv: config.nodeEnv, password });
  const [n] = (await db.query<{ users: number; sessions: number; schedules: number }>(
    "SELECT (SELECT count(*) FROM users)::int AS users, (SELECT count(*) FROM attendance_sessions)::int AS sessions, (SELECT count(*) FROM class_schedules)::int AS schedules",
  )).rows;
  console.log(`seeded ${n.users} users, ${n.schedules} schedules, ${n.sessions} sessions. every account uses SEED_PASSWORD; card 04A1B2C3 -> student1 (free for a smoke tap on kiosk-lab25)`);
  await db.end();
}
