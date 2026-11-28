import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import type pg from "pg";
import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";
import { createPool, type Db } from "./db/pool.js";
import { hashPassword } from "./identity/passwords.js";
import { hashUid } from "./identity/rfid.js";
import {
  STUDENT_EMAIL_DOMAIN,
  emailLocalBase,
  instructorEmailLocalBase,
  pickFreeEmail,
} from "./identity/student-email.js";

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

// ---- Realistic Filipino name pools (23 x 29 = 667 unique first/last combinations) ----
const FIRST_NAMES = [
  "Kurt", "Ana", "Ben", "Jamaica", "Rey Mark", "Sofia Isabel", "Carlo", "Althea",
  "Mikael", "Trisha Mae", "Gabriel", "Princess Joy", "Jose Rafael", "Nicole",
  "Dominic", "Hannah Grace", "Emmanuel", "Katrina", "Lorenzo", "Bianca",
  "Christian Dave", "Ma. Luisa", "Carl Joshua",
];

const MIDDLE_NAMES: (string | null)[] = [
  null, "Lopez", "Cabahug", "Mendoza", "Pacatang", "Quiroga", "Dagohoy", "Fabian",
  "Baculio", "Tan", "Alcantara", "Sabellano", "Lumapas", "Cuison", "Mariano",
  "Elumba", "Sumalinog", "Deiparine", "Valdez",
];

const LAST_NAMES = [
  "Velasco", "Reyes", "Santos", "Dela Cruz", "Dela Peña", "Delos Santos", "San Juan",
  "De Guzman", "Abellanosa", "Tumulak", "Dizon", "Gonzaga", "Navarro", "Ybañez",
  "Salazar", "Montecillo", "Ladera", "Villaruz", "Bernales", "Pagaduan", "Estoque",
  "Maglinte", "Cañete", "Quirante", "Ocampo", "Villanueva", "Bautista", "Aquino", "Torralba",
];

const SUFFIXES: (string | undefined)[] = [
  undefined, undefined, undefined, undefined, undefined, undefined, undefined,
  "Jr.", undefined, undefined, undefined, "II", undefined, undefined, undefined, "III", undefined,
];

const takenEmails = new Set<string>();

function staffEmail(f: string, l: string, fixed?: string): string {
  if (fixed) {
    const lower = fixed.toLowerCase();
    takenEmails.add(lower);
    return lower;
  }
  const base = instructorEmailLocalBase({ f_name: f, l_name: l })!;
  return pickFreeEmail(base, takenEmails);
}

function studentEmail(f: string, l: string, suffix?: string): string {
  const base = emailLocalBase({ f_name: f, l_name: l, suffix: suffix ?? null })!;
  return pickFreeEmail(base, takenEmails);
}

// ---- Staff (18 total: 2 admins, 4 custodians, 12 instructors) ----
const STAFF_RAW: {
  key: string;
  f: string;
  m: string | null;
  l: string;
  suffix?: string;
  role: Role;
  fixedEmail?: string;
  active?: boolean;
  mustChange?: boolean;
}[] = [
  { key: "ADMIN1", f: "System", m: null, l: "Admin", role: "ADMIN", fixedEmail: `admin@${STUDENT_EMAIL_DOMAIN}` },
  { key: "ADMIN2", f: "Roberto", m: "Alvarez", l: "Villanueva", role: "ADMIN" },
  { key: "CUST1", f: "Lab", m: null, l: "Custodian", role: "CUSTODIAN", fixedEmail: `custodian@${STUDENT_EMAIL_DOMAIN}` },
  { key: "CUST2", f: "Rosalinda", m: "Macaraeg", l: "Uy", role: "CUSTODIAN" },
  { key: "CUST3", f: "Marcelo", m: "Pineda", l: "Soriano", role: "CUSTODIAN" },
  { key: "CUST4", f: "Celeste", m: "Ramos", l: "Bautista", role: "CUSTODIAN", active: false },
  { key: "INS1", f: "Gil", m: "Tadeo", l: "Ramos", role: "INSTRUCTOR" },
  { key: "INS2", f: "Maria Cristina", m: "Evangelista", l: "Dela Cruz", role: "INSTRUCTOR" },
  { key: "INS3", f: "Ricardo", m: "Bautista", l: "Oliveros", suffix: "Jr.", role: "INSTRUCTOR" },
  { key: "INS4", f: "Elena", m: "Villanueva", l: "Pacaña", role: "INSTRUCTOR" },
  { key: "INS5", f: "Ferdinand", m: "Castillo", l: "Magsaysay", role: "INSTRUCTOR" },
  { key: "INS6", f: "Claribel", m: "Ocampo", l: "Hernandez", role: "INSTRUCTOR" },
  { key: "INS7", f: "Arturo", m: "Mercado", l: "Salonga", suffix: "III", role: "INSTRUCTOR" },
  { key: "INS8", f: "Marisol", m: "Guevarra", l: "Tolentino", role: "INSTRUCTOR" },
  { key: "INS9", f: "Dennis", m: null, l: "Pangilinan", role: "INSTRUCTOR" },
  { key: "INS10", f: "Lourdes", m: "Sarmiento", l: "Enriquez", role: "INSTRUCTOR" },
  { key: "INS11", f: "Patrick", m: "Lozano", l: "Natividad", role: "INSTRUCTOR", mustChange: true },
  { key: "INS12", f: "Teodoro", m: null, l: "Fuentes", role: "INSTRUCTOR", active: false },
];

const STAFF_BY_KEY: Record<string, Person> = {};
const STAFF: Person[] = STAFF_RAW.map((s) => {
  const person: Person = {
    f: s.f,
    m: s.m,
    l: s.l,
    suffix: s.suffix,
    email: staffEmail(s.f, s.l, s.fixedEmail),
    role: s.role,
    active: s.active,
    mustChange: s.mustChange,
  };
  STAFF_BY_KEY[s.key] = person;
  return person;
});

const staffOf = (key: string) => STAFF_BY_KEY[key].email;

// ---- Students (260 total, all emails generated via student-email.ts pattern) ----
const STUDENT_COUNT = 260;
const uidOf = (i: number) => `04${(0xb10000 + i).toString(16).toUpperCase()}`;

const STUDENTS: Person[] = Array.from({ length: STUDENT_COUNT }, (_, i) => {
  // Deliberately create two same-last + same-initial pairs (indices 10 & 11) so collision numbering (s.<last>.<init>2@...) appears in the dataset.
  const f = i === 11 ? "Juan" : FIRST_NAMES[i % FIRST_NAMES.length];
  const l = i === 11 ? LAST_NAMES[10 % LAST_NAMES.length] : LAST_NAMES[(i * 3) % LAST_NAMES.length];
  const m = MIDDLE_NAMES[i % MIDDLE_NAMES.length];
  const suffix = i === 11 ? undefined : SUFFIXES[i % SUFFIXES.length];
  const year = 2022 + (i % 4);
  const noCard = i >= 200 && i < 214;
  const blocked = i >= 214 && i < 220;
  const mustChange = i >= 220 && i < 226;
  const inactive = i >= 256;
  return {
    f,
    m,
    l,
    suffix,
    email: studentEmail(f, l, suffix),
    role: "STUDENT",
    studentId: `${year}-${String(5001 + i).padStart(4, "0")}`,
    uid: noCard ? null : uidOf(i),
    blocked,
    mustChange,
    active: !inactive,
  };
});

const stu = (i: number) => STUDENTS[i].email;
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

// ---- Kiosks (8 total: 6 lab-assigned, 2 unassigned) ----
const KIOSKS = [
  { id: "kiosk-lab25", name: "Lab 25 – Entrance" },
  { id: "kiosk-lab26", name: "Lab 26 – Entrance" },
  { id: "kiosk-lab27", name: "Lab 27 – Entrance" },
  { id: "kiosk-net01", name: "Networking Lab – Door" },
  { id: "kiosk-ai01", name: "AI & Data Science Lab – Door" },
  { id: "kiosk-mac01", name: "Multimedia Lab – Door" },
  { id: "kiosk-desk01", name: "CCS Desk – Enrollment" },
  { id: "kiosk-spare01", name: "Stockroom – Spare Kiosk" },
];

// ---- Laboratories (8 total, 143 workstations; radii cover CHECK bounds 30..150) ----
const LABS = [
  { room: "CISC - Lab25", kiosk: "kiosk-lab25", lat: 7.8596, lng: 125.0515, radius: 50, active: true, pcs: 25, maintenance: [1, 2] },
  { room: "CISC - Lab26", kiosk: "kiosk-lab26", lat: 7.8601, lng: 125.0522, radius: 75, active: true, pcs: 24, maintenance: [24] },
  { room: "CISC - Lab27", kiosk: "kiosk-lab27", lat: 7.8605, lng: 125.0518, radius: 60, active: true, pcs: 20, maintenance: [19, 20] },
  { room: "Networking Lab", kiosk: "kiosk-net01", lat: 7.8588, lng: 125.0509, radius: 30, active: true, pcs: 16, maintenance: [16] },
  { room: "AI & Data Science Lab", kiosk: "kiosk-ai01", lat: 7.8592, lng: 125.0527, radius: 100, active: true, pcs: 20, maintenance: [20] },
  { room: "Multimedia & Mac Lab", kiosk: "kiosk-mac01", lat: 7.8584, lng: 125.0519, radius: 80, active: true, pcs: 18, maintenance: [] },
  { room: "Cybersecurity Sandbox", kiosk: null, lat: 7.8581, lng: 125.0512, radius: 45, active: true, pcs: 12, maintenance: [12] },
  { room: "Hardware Lab (Old Annex)", kiosk: null, lat: 7.8579, lng: 125.0498, radius: 150, active: false, pcs: 8, maintenance: [] },
];

const L25 = LABS[0].room;
const L26 = LABS[1].room;
const L27 = LABS[2].room;
const NET = LABS[3].room;
const AIL = LABS[4].room;
const MAC = LABS[5].room;
const CYB = LABS[6].room;

// ---- Subjects (20 total; GE 101 left unused so delete-unused works) ----
const SUBJECTS: [string, string][] = [
  ["DEMO101", "Demo Laboratory Class"],
  ["CS 101", "Introduction to Computing"],
  ["CS 102", "Computer Programming 2"],
  ["CS 211", "Data Structures and Algorithms"],
  ["CS 311", "Operating Systems"],
  ["CS 321", "Software Engineering"],
  ["CS 411", "Automata Theory and Formal Languages"],
  ["IT 101", "Human-Computer Interaction"],
  ["IT 201", "Object-Oriented Programming"],
  ["IT 222", "Integrative Programming and Technologies"],
  ["IT 301", "Database Management Systems"],
  ["IT 311", "Web Systems and Technologies"],
  ["IT 321", "Networking 2"],
  ["IT 331", "Information Assurance and Security"],
  ["IT 411", "Capstone Project 1"],
  ["IS 201", "Enterprise Architecture"],
  ["IS 301", "Business Process Management"],
  ["DS 201", "Statistical Computing"],
  ["DS 301", "Machine Learning Fundamentals"],
  ["GE 101", "Understanding the Self"],
];

// ---- Sections (14 total; many-to-many irregulars included; BSIS-1A stays empty) ----
const SECTIONS: Record<string, number[]> = {
  "BSIT-1A": range(0, 17),
  "BSIT-2A": range(18, 65), // 48 students for multi-page attendance sheet PDF
  "BSIT-2B": range(66, 85),
  "BSIT-3A": [...range(86, 105), 3, 4], // irregulars 3, 4
  "BSIT-3B": [...range(106, 125), 18, 19],
  "BSIT-4A": [...range(126, 143), 86, 87],
  "BSCS-1A": range(144, 161),
  "BSCS-2A": [...range(162, 179), 144],
  "BSCS-3A": [...range(180, 197), 162, 163],
  "BSCS-4A": range(198, 213),
  "BSIS-2A": [...range(214, 229), 66],
  "BSIS-3A": range(230, 243),
  "BSDS-2A": [...range(244, 255), 180, 181],
  "BSIS-1A": [],
};

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00`;
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

type Sem = "ACTIVE" | "ARCHIVED_1" | "ARCHIVED_2";
interface Sched {
  key: string;
  sem: Sem;
  subject: string;
  section: string;
  lab: string;
  instr: string;
  dow: number;
  start: number;
  end: number;
  roster: number[];
}

interface Now {
  day: string;
  dow: number;
  min: number;
}

/**
 * 28 schedules across 3 semesters (18 ACTIVE, 6 ARCHIVED_1, 4 ARCHIVED_2).
 * Today's live schedules are anchored to "now" (clamped inside 00:00..23:59) in distinct labs so they never overlap.
 */
function buildSchedules(n: Now): Sched[] {
  const d = (k: number) => (n.dow + k) % 7;
  const s1 = clamp(n.min - 20, 0, 1437);
  const s2 = clamp(n.min - 35, 0, 1437);
  const s3 = clamp(n.min - 15, 0, 1437);
  const s4 = clamp(n.min - 105, 0, 1436);
  const s5 = clamp(n.min + 180, 0, 1436);

  return [
    // ---- Today's live/anchored active classes (distinct labs) ----
    { key: "LIVE-L25", sem: "ACTIVE", subject: "DEMO101", section: "BSIT-1A", lab: L25, instr: "INS1", dow: n.dow, start: s1, end: clamp(n.min + 100, s1 + 1, 1439), roster: SECTIONS["BSIT-1A"] },
    { key: "LIVE-L26", sem: "ACTIVE", subject: "IT 311", section: "BSIT-3B", lab: L26, instr: "INS2", dow: n.dow, start: s2, end: clamp(n.min + 85, s2 + 1, 1439), roster: SECTIONS["BSIT-3B"] },
    { key: "LIVE-AIL", sem: "ACTIVE", subject: "DS 301", section: "BSDS-2A", lab: AIL, instr: "INS5", dow: n.dow, start: s3, end: clamp(n.min + 105, s3 + 1, 1439), roster: SECTIONS["BSDS-2A"] },
    { key: "ENDED-NET", sem: "ACTIVE", subject: "IT 321", section: "BSCS-2A", lab: NET, instr: "INS3", dow: n.dow, start: s4, end: clamp(n.min - 10, s4 + 1, 1439), roster: SECTIONS["BSCS-2A"] },
    { key: "LATER-MAC", sem: "ACTIVE", subject: "IT 101", section: "BSIS-2A", lab: MAC, instr: "INS4", dow: n.dow, start: s5, end: clamp(s5 + 90, s5 + 1, 1439), roster: SECTIONS["BSIS-2A"] },

    // ---- Active-semester weekday classes (days d(1)..d(6), zero lab/day/time overlap) ----
    { key: "ACT-IPT", sem: "ACTIVE", subject: "IT 222", section: "BSIT-2A", lab: L25, instr: "INS1", dow: d(1), start: 450, end: 630, roster: SECTIONS["BSIT-2A"] },
    { key: "ACT-DBMS", sem: "ACTIVE", subject: "IT 301", section: "BSIT-3A", lab: L25, instr: "INS1", dow: d(2), start: 480, end: 660, roster: SECTIONS["BSIT-3A"] },
    { key: "ACT-WEB", sem: "ACTIVE", subject: "IT 311", section: "BSIT-3A", lab: L25, instr: "INS2", dow: d(4), start: 780, end: 960, roster: SECTIONS["BSIT-3A"] },
    { key: "ACT-CAP", sem: "ACTIVE", subject: "IT 411", section: "BSIT-4A", lab: L26, instr: "INS1", dow: d(3), start: 780, end: 960, roster: SECTIONS["BSIT-4A"] },
    { key: "ACT-OOP", sem: "ACTIVE", subject: "IT 201", section: "BSIT-2B", lab: L26, instr: "INS6", dow: d(1), start: 600, end: 780, roster: SECTIONS["BSIT-2B"] },
    { key: "ACT-DSA", sem: "ACTIVE", subject: "CS 211", section: "BSCS-2A", lab: L27, instr: "INS3", dow: d(2), start: 540, end: 720, roster: SECTIONS["BSCS-2A"] },
    { key: "ACT-OS", sem: "ACTIVE", subject: "CS 311", section: "BSCS-3A", lab: L27, instr: "INS7", dow: d(3), start: 480, end: 660, roster: SECTIONS["BSCS-3A"] },
    { key: "ACT-SE", sem: "ACTIVE", subject: "CS 321", section: "BSCS-3A", lab: L27, instr: "INS8", dow: d(5), start: 840, end: 1020, roster: SECTIONS["BSCS-3A"] },
    { key: "ACT-AUTO", sem: "ACTIVE", subject: "CS 411", section: "BSCS-4A", lab: AIL, instr: "INS7", dow: d(4), start: 540, end: 720, roster: SECTIONS["BSCS-4A"] },
    { key: "ACT-SEC", sem: "ACTIVE", subject: "IT 331", section: "BSIT-4A", lab: CYB, instr: "INS9", dow: d(1), start: 840, end: 1020, roster: SECTIONS["BSIT-4A"] },
    { key: "ACT-EA", sem: "ACTIVE", subject: "IS 201", section: "BSIS-2A", lab: MAC, instr: "INS10", dow: d(2), start: 780, end: 960, roster: SECTIONS["BSIS-2A"] },
    { key: "ACT-BPM", sem: "ACTIVE", subject: "IS 301", section: "BSIS-3A", lab: MAC, instr: "INS10", dow: d(4), start: 480, end: 660, roster: SECTIONS["BSIS-3A"] },
    { key: "ACT-CS1", sem: "ACTIVE", subject: "CS 101", section: "BSCS-1A", lab: L25, instr: "INS11", dow: d(5), start: 480, end: 660, roster: SECTIONS["BSCS-1A"] },

    // ---- Archived Semester 1 (AY 2025-2026 · 2nd Semester) ----
    { key: "A1-CS102", sem: "ARCHIVED_1", subject: "CS 102", section: "BSCS-2A", lab: L25, instr: "INS1", dow: d(1), start: 480, end: 660, roster: SECTIONS["BSCS-2A"] },
    { key: "A1-IT201", sem: "ARCHIVED_1", subject: "IT 201", section: "BSIT-3A", lab: L26, instr: "INS2", dow: d(2), start: 780, end: 960, roster: SECTIONS["BSIT-3A"] },
    { key: "A1-IT301", sem: "ARCHIVED_1", subject: "IT 301", section: "BSIT-4A", lab: L27, instr: "INS3", dow: d(3), start: 540, end: 720, roster: SECTIONS["BSIT-4A"] },
    { key: "A1-DS201", sem: "ARCHIVED_1", subject: "DS 201", section: "BSDS-2A", lab: AIL, instr: "INS5", dow: d(4), start: 600, end: 780, roster: SECTIONS["BSDS-2A"] },
    { key: "A1-IT321", sem: "ARCHIVED_1", subject: "IT 321", section: "BSIT-3B", lab: NET, instr: "INS9", dow: d(5), start: 480, end: 660, roster: SECTIONS["BSIT-3B"] },
    { key: "A1-IS201", sem: "ARCHIVED_1", subject: "IS 201", section: "BSIS-3A", lab: MAC, instr: "INS10", dow: d(3), start: 840, end: 1020, roster: SECTIONS["BSIS-3A"] },

    // ---- Archived Semester 2 (AY 2025-2026 · 1st Semester) ----
    { key: "A2-CS101", sem: "ARCHIVED_2", subject: "CS 101", section: "BSCS-3A", lab: L25, instr: "INS7", dow: d(1), start: 780, end: 960, roster: SECTIONS["BSCS-3A"] },
    { key: "A2-IT101", sem: "ARCHIVED_2", subject: "IT 101", section: "BSIT-3B", lab: L26, instr: "INS6", dow: d(2), start: 480, end: 660, roster: SECTIONS["BSIT-3B"] },
    { key: "A2-CS211", sem: "ARCHIVED_2", subject: "CS 211", section: "BSCS-4A", lab: L27, instr: "INS8", dow: d(4), start: 780, end: 960, roster: SECTIONS["BSCS-4A"] },
    { key: "A2-IT222", sem: "ARCHIVED_2", subject: "IT 222", section: "BSIT-4A", lab: L25, instr: "INS4", dow: d(5), start: 780, end: 960, roster: SECTIONS["BSIT-4A"] },
  ];
}

type Status = "PENDING_SEAT" | "OCCUPIED" | "AWAITING_TIMEOUT" | "COMPLETED" | "UNVERIFIED_EXIT" | "EXPIRED";
type Result = "PRESENT" | "LATE" | "ABSENT";
type Review = "NONE" | "PENDING_REVIEW" | "APPROVED" | "REJECTED";

interface Sess {
  sched: string;
  student: number;
  day: string;
  inMin: number;
  durMin?: number;
  status: Status;
  result: Result;
  review?: Review;
  notes?: string[];
  pc?: number;
  remote?: boolean;
}

/**
 * Today's in-flight sessions across 4 active labs: covers every status, result, review state, and note tag.
 * Students 0, 1, 2 (in LIVE-L25) stay free so smoke taps on kiosk-lab25 work immediately.
 * Never places OCCUPIED on a MAINTENANCE PC.
 */
function liveSessions(n: Now): Sess[] {
  const t = n.day;
  return [
    // LIVE-L25 (maintenance: 1, 2; PCs 3..25 free)
    { sched: "LIVE-L25", student: 3, day: t, inMin: 2, status: "OCCUPIED", result: "PRESENT", pc: 3 },
    { sched: "LIVE-L25", student: 4, day: t, inMin: 4, status: "OCCUPIED", result: "PRESENT", pc: 4 },
    { sched: "LIVE-L25", student: 5, day: t, inMin: 5, status: "OCCUPIED", result: "PRESENT", pc: 5, notes: ["PC_REASSIGNED"] },
    { sched: "LIVE-L25", student: 6, day: t, inMin: 12, status: "OCCUPIED", result: "LATE", pc: 7, notes: ["MANUAL_CHECKIN", "MANUAL_SEAT"] },
    { sched: "LIVE-L25", student: 7, day: t, inMin: 14, status: "OCCUPIED", result: "LATE", pc: 8 },
    { sched: "LIVE-L25", student: 8, day: t, inMin: 3, status: "OCCUPIED", result: "PRESENT", pc: 10 },
    { sched: "LIVE-L25", student: 9, day: t, inMin: 17, status: "PENDING_SEAT", result: "LATE" },
    { sched: "LIVE-L25", student: 10, day: t, inMin: 18, status: "PENDING_SEAT", result: "LATE" },
    { sched: "LIVE-L25", student: 11, day: t, inMin: 1, status: "EXPIRED", result: "PRESENT" },
    { sched: "LIVE-L25", student: 12, day: t, inMin: 3, durMin: 5, status: "UNVERIFIED_EXIT", result: "PRESENT", review: "PENDING_REVIEW", notes: ["UNCLAIMED_SEAT_EXIT"] },
    { sched: "LIVE-L25", student: 13, day: t, inMin: 6, durMin: 11, status: "COMPLETED", result: "PRESENT", pc: 12 },

    // LIVE-L26 (maintenance: 24; PCs 1..23 free)
    { sched: "LIVE-L26", student: 106, day: t, inMin: 2, status: "OCCUPIED", result: "PRESENT", pc: 1 },
    { sched: "LIVE-L26", student: 107, day: t, inMin: 3, status: "OCCUPIED", result: "PRESENT", pc: 2 },
    { sched: "LIVE-L26", student: 108, day: t, inMin: 7, status: "OCCUPIED", result: "PRESENT", pc: 4 },
    { sched: "LIVE-L26", student: 109, day: t, inMin: 15, status: "OCCUPIED", result: "LATE", pc: 5 },
    { sched: "LIVE-L26", student: 110, day: t, inMin: 22, status: "OCCUPIED", result: "LATE", pc: 6 },
    { sched: "LIVE-L26", student: 111, day: t, inMin: 32, status: "OCCUPIED", result: "ABSENT", pc: 8, notes: ["CLOCK_SKEW"] },
    { sched: "LIVE-L26", student: 112, day: t, inMin: 34, status: "PENDING_SEAT", result: "ABSENT" },
    { sched: "LIVE-L26", student: 113, day: t, inMin: 2, status: "EXPIRED", result: "PRESENT" },
    { sched: "LIVE-L26", student: 114, day: t, inMin: 4, durMin: 18, status: "COMPLETED", result: "PRESENT", pc: 9, notes: ["MANUAL_CHECKOUT"] },

    // LIVE-AIL (maintenance: 20; PCs 1..19 free)
    { sched: "LIVE-AIL", student: 244, day: t, inMin: 1, status: "OCCUPIED", result: "PRESENT", pc: 1 },
    { sched: "LIVE-AIL", student: 245, day: t, inMin: 3, status: "OCCUPIED", result: "PRESENT", pc: 2 },
    { sched: "LIVE-AIL", student: 246, day: t, inMin: 6, status: "OCCUPIED", result: "PRESENT", pc: 3 },
    { sched: "LIVE-AIL", student: 247, day: t, inMin: 11, status: "OCCUPIED", result: "LATE", pc: 4 },
    { sched: "LIVE-AIL", student: 248, day: t, inMin: 13, status: "PENDING_SEAT", result: "LATE" },
    { sched: "LIVE-AIL", student: 249, day: t, inMin: 2, status: "OCCUPIED", result: "PRESENT", pc: 7, notes: ["PC_REASSIGNED"] },

    // ENDED-NET (just ended 10 min ago -> AWAITING_TIMEOUT grace window active)
    { sched: "ENDED-NET", student: 162, day: t, inMin: 2, status: "AWAITING_TIMEOUT", result: "PRESENT", pc: 1 },
    { sched: "ENDED-NET", student: 163, day: t, inMin: 5, status: "AWAITING_TIMEOUT", result: "PRESENT", pc: 2 },
    { sched: "ENDED-NET", student: 164, day: t, inMin: 14, status: "AWAITING_TIMEOUT", result: "LATE", pc: 3 },
    { sched: "ENDED-NET", student: 165, day: t, inMin: 3, durMin: 82, status: "COMPLETED", result: "PRESENT", pc: 4, remote: true },
    { sched: "ENDED-NET", student: 166, day: t, inMin: 16, durMin: 70, status: "COMPLETED", result: "LATE", pc: 5, remote: true, notes: ["MANUAL_CHECKOUT"] },
    { sched: "ENDED-NET", student: 167, day: t, inMin: 4, durMin: 80, status: "COMPLETED", result: "PRESENT", pc: 6 },
    { sched: "ENDED-NET", student: 168, day: t, inMin: 34, durMin: 55, status: "COMPLETED", result: "ABSENT", pc: 7 },
  ];
}

/** Past weeks per schedule: deterministic mix of attendance profiles, review outcomes, expiries, and absences. */
function historySessions(scheds: Sched[], n: Now, weeks: number[]): Sess[] {
  const out: Sess[] = [];
  const pcCount = (lab: string) => LABS.find((l) => l.room === lab)!.pcs;
  scheds.forEach((s, si) => {
    const len = Math.max(45, s.end - s.start);
    s.roster.forEach((j, ri) => {
      if (STUDENTS[j].active === false) return;
      for (const w of weeks) {
        const day = addDays(n.day, -(((n.dow - s.dow + 6) % 7) + 1) - 7 * (w - 1));
        let p = (j * 7 + w * 3 + si * 5) % 10;
        const profile = j % 11;
        if (profile === 0) p %= 6; // consistent attendee
        else if (profile === 1 && p < 5) p = 6; // habitually late
        else if (profile === 4 && w <= 4) p = 9; // dropped off recently
        else if (profile === 7 && w % 3 === 0) p = 9; // intermittent absences
        if (p === 9) continue; // absent without tapping (shows up in absence report)
        const pc = 1 + ((j * 5 + si + w) % pcCount(s.lab));
        const base = { sched: s.key, student: j, day, pc };
        if (p <= 5) {
          const inMin = 1 + (p % 8);
          out.push({
            ...base,
            inMin,
            durMin: Math.max(15, len - inMin - (j % 6)),
            status: "COMPLETED",
            result: "PRESENT",
            remote: (ri + w) % 4 === 0,
            notes: p === 2 && w % 4 === 0 ? ["CLOCK_SKEW"] : [],
          });
        } else if (p <= 7) {
          const inMin = 12 + (p % 15);
          out.push({
            ...base,
            inMin,
            durMin: Math.max(15, len - inMin - (j % 5)),
            status: "COMPLETED",
            result: "LATE",
            remote: ri % 5 === 0,
          });
        } else {
          out.push({
            ...base,
            inMin: 33 + (j % 8),
            durMin: Math.max(10, len - 35),
            status: "COMPLETED",
            result: "ABSENT",
          });
        }
        const last = out[out.length - 1];
        if (ri === 0 && w <= 2 && last.status === "COMPLETED") {
          Object.assign(last, { status: "UNVERIFIED_EXIT", review: "PENDING_REVIEW", durMin: undefined, remote: false });
        } else if (ri === 1 && w <= 3 && last.status === "COMPLETED") {
          Object.assign(last, { status: "UNVERIFIED_EXIT", review: "APPROVED", durMin: undefined, remote: false });
        } else if (ri === 2 && w <= 3 && last.status === "COMPLETED") {
          Object.assign(last, { status: "UNVERIFIED_EXIT", review: "REJECTED", result: "ABSENT", durMin: undefined, remote: false });
        } else if (ri === 3 && w % 4 === 2 && last.status === "COMPLETED") {
          Object.assign(last, { status: "EXPIRED", durMin: undefined, pc: undefined, remote: false });
        }
      }
    });
  });
  return out;
}

export async function seedRich(db: Db, opts: { rfidSecret: string; labTz: string; nodeEnv?: string; password: string }) {
  if (opts.nodeEnv === "production") throw new Error("refusing to seed demo accounts in production");
  const tz = opts.labTz;
  const passwordHash = await hashPassword(opts.password);
  const c = await db.connect();
  const q = async <T extends pg.QueryResultRow = pg.QueryResultRow>(sql: string, params: unknown[] = []) =>
    (await c.query<T>(sql, params)).rows;

  try {
    await c.query("BEGIN");

    // ---- 1. Users (Staff + 260 Students) ----
    const uid: Record<string, string> = {};
    const allUsers = [...STAFF, ...STUDENTS];
    for (const u of allUsers) {
      const hash = u.uid ? await hashUid(u.uid, opts.rfidSecret) : null;
      const [row] = await q<{ id: string }>(
        `INSERT INTO users (f_name, m_name, l_name, suffix, email, password_hash, role, student_id, rfid_uid_hash, rfid_blocked_at, is_active, must_change_password)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         ON CONFLICT (email) DO UPDATE SET
           f_name = EXCLUDED.f_name, m_name = EXCLUDED.m_name, l_name = EXCLUDED.l_name, suffix = EXCLUDED.suffix,
           password_hash = EXCLUDED.password_hash, role = EXCLUDED.role, student_id = EXCLUDED.student_id,
           rfid_uid_hash = COALESCE(users.rfid_uid_hash, EXCLUDED.rfid_uid_hash),
           rfid_blocked_at = EXCLUDED.rfid_blocked_at, is_active = EXCLUDED.is_active, must_change_password = EXCLUDED.must_change_password
         RETURNING id`,
        [
          u.f,
          u.m,
          u.l,
          u.suffix ?? null,
          u.email,
          passwordHash,
          u.role,
          u.studentId ?? null,
          hash,
          u.blocked ? new Date(Date.now() - 4 * 864e5) : null,
          u.active ?? true,
          u.mustChange ?? false,
        ],
      );
      uid[u.email] = row.id;
    }

    // ---- 2. Kiosks, Laboratories, Workstations ----
    for (const k of KIOSKS) {
      await q(
        "INSERT INTO kiosks (kiosk_id, name) VALUES ($1, $2) ON CONFLICT (kiosk_id) DO UPDATE SET name = EXCLUDED.name, updated_at = now()",
        [k.id, k.name],
      );
    }
    await q(
      "UPDATE laboratories SET kiosk_id = NULL WHERE kiosk_id = ANY($1) AND lower(room_name) <> ALL($2)",
      [KIOSKS.map((k) => k.id), LABS.map((l) => l.room.toLowerCase())],
    );
    const labId: Record<string, string> = {};
    for (const l of LABS) {
      const [row] = await q<{ id: string }>(
        `INSERT INTO laboratories (kiosk_id, room_name, location_lat, location_lng, geofence_radius_m, is_active)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (lower(room_name)) DO UPDATE SET
           kiosk_id = EXCLUDED.kiosk_id, location_lat = EXCLUDED.location_lat,
           location_lng = EXCLUDED.location_lng, geofence_radius_m = EXCLUDED.geofence_radius_m,
           is_active = EXCLUDED.is_active
         RETURNING id`,
        [l.kiosk, l.room, l.lat, l.lng, l.radius, l.active],
      );
      labId[l.room] = row.id;
      for (let pc = 1; pc <= l.pcs; pc++) {
        await q(
          "INSERT INTO workstations (lab_id, pc_number, qr_token) VALUES ($1, $2, $3) ON CONFLICT (lab_id, pc_number) DO NOTHING",
          [row.id, pc, randomBytes(32).toString("base64url")],
        );
      }
    }
    await q("UPDATE workstations SET status = 'AVAILABLE' WHERE lab_id = ANY($1)", [Object.values(labId)]);
    for (const l of LABS) {
      if (l.maintenance.length) {
        await q("UPDATE workstations SET status = 'MAINTENANCE' WHERE lab_id = $1 AND pc_number = ANY($2)", [
          labId[l.room],
          l.maintenance,
        ]);
      }
    }

    // ---- 3. Semesters (1 active + 2 archived; clear any other active row first) ----
    const activeName = "AY 2026-2027 · 1st Semester";
    await q(
      "UPDATE semesters SET is_active = FALSE, ended_at = COALESCE(ended_at, now()) WHERE is_active = TRUE AND lower(name) <> lower($1)",
      [activeName],
    );
    const [activeSem] = await q<{ id: string }>(
      `INSERT INTO semesters (name, is_active, created_at)
       VALUES ($1, TRUE, now() - interval '105 days')
       ON CONFLICT (lower(name)) DO UPDATE SET is_active = TRUE, ended_at = NULL
       RETURNING id`,
      [activeName],
    );
    const [arch1Sem] = await q<{ id: string }>(
      `INSERT INTO semesters (name, is_active, created_at, ended_at)
       VALUES ('AY 2025-2026 · 2nd Semester', FALSE, now() - interval '290 days', now() - interval '105 days')
       ON CONFLICT (lower(name)) DO UPDATE SET name = semesters.name
       RETURNING id`,
    );
    const [arch2Sem] = await q<{ id: string }>(
      `INSERT INTO semesters (name, is_active, created_at, ended_at)
       VALUES ('AY 2025-2026 · 1st Semester', FALSE, now() - interval '460 days', now() - interval '290 days')
       ON CONFLICT (lower(name)) DO UPDATE SET name = semesters.name
       RETURNING id`,
    );
    const semMap: Record<Sem, string> = {
      ACTIVE: activeSem.id,
      ARCHIVED_1: arch1Sem.id,
      ARCHIVED_2: arch2Sem.id,
    };

    // ---- 4. Subjects, Sections, Section Members ----
    const subjectId: Record<string, string> = {};
    for (const [code, title] of SUBJECTS) {
      subjectId[code] = (
        await q<{ id: string }>(
          "INSERT INTO subjects (code, title) VALUES ($1, $2) ON CONFLICT (lower(code)) DO UPDATE SET title = EXCLUDED.title RETURNING id",
          [code, title],
        )
      )[0].id;
    }
    const sectionId: Record<string, string> = {};
    for (const name of Object.keys(SECTIONS)) {
      sectionId[name] = (
        await q<{ id: string }>(
          "INSERT INTO sections (name) VALUES ($1) ON CONFLICT (lower(name)) DO UPDATE SET name = EXCLUDED.name RETURNING id",
          [name],
        )
      )[0].id;
    }
    await q("DELETE FROM section_members WHERE section_id = ANY($1)", [Object.values(sectionId)]);
    const secMemberRows: { section_id: string; user_id: string }[] = [];
    for (const [name, members] of Object.entries(SECTIONS)) {
      for (const i of members) secMemberRows.push({ section_id: sectionId[name], user_id: uid[stu(i)] });
    }
    await q(
      `INSERT INTO section_members (section_id, user_id)
       SELECT v.section_id, v.user_id
       FROM jsonb_to_recordset($1::jsonb) AS v(section_id uuid, user_id uuid)
       ON CONFLICT (section_id, user_id) DO NOTHING`,
      [JSON.stringify(secMemberRows)],
    );

    // ---- 5. Schedules & Rosters ----
    const [nowRow] = await q<Now>(
      `SELECT (now() AT TIME ZONE $1)::date::text AS day, EXTRACT(DOW FROM now() AT TIME ZONE $1)::int AS dow,
              (EXTRACT(HOUR FROM now() AT TIME ZONE $1) * 60 + EXTRACT(MINUTE FROM now() AT TIME ZONE $1))::int AS min`,
      [tz],
    );
    const now: Now = { day: nowRow.day, dow: Number(nowRow.dow), min: Number(nowRow.min) };
    const scheds = buildSchedules(now);
    const schedId: Record<string, string> = {};
    for (const s of scheds) {
      const sem = semMap[s.sem];
      const vals = [labId[s.lab], uid[staffOf(s.instr)], s.dow, hhmm(s.start), hhmm(s.end)];
      const [ex] = await q<{ id: string }>(
        "SELECT id FROM class_schedules WHERE semester_id = $1 AND subject_id = $2 AND section_id = $3",
        [sem, subjectId[s.subject], sectionId[s.section]],
      );
      schedId[s.key] = ex
        ? (
            await q<{ id: string }>(
              "UPDATE class_schedules SET lab_id = $2, instructor_id = $3, day_of_week = $4, start_time = $5, end_time = $6 WHERE id = $1 RETURNING id",
              [ex.id, ...vals],
            )
          )[0].id
        : (
            await q<{ id: string }>(
              "INSERT INTO class_schedules (semester_id, subject_id, section_id, lab_id, instructor_id, day_of_week, start_time, end_time) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id",
              [sem, subjectId[s.subject], sectionId[s.section], ...vals],
            )
          )[0].id;
    }

    const schedIds = Object.values(schedId);
    await q("DELETE FROM class_enrollments WHERE schedule_id = ANY($1)", [schedIds]);
    const enrollRows: { schedule_id: string; user_id: string }[] = [];
    for (const s of scheds) {
      for (const i of s.roster) enrollRows.push({ schedule_id: schedId[s.key], user_id: uid[stu(i)] });
    }
    await q(
      `INSERT INTO class_enrollments (schedule_id, user_id)
       SELECT v.schedule_id, v.user_id
       FROM jsonb_to_recordset($1::jsonb) AS v(schedule_id uuid, user_id uuid)
       ON CONFLICT (schedule_id, user_id) DO NOTHING`,
      [JSON.stringify(enrollRows)],
    );

    // ---- 6. Attendance Sessions (bulk jsonb_to_recordset for high volume) ----
    await q("DELETE FROM attendance_sessions WHERE schedule_id = ANY($1)", [schedIds]);
    const labOf = (key: string) => LABS.find((l) => l.room === scheds.find((s) => s.key === key)!.lab)!;
    const allSessions: Sess[] = [
      ...liveSessions(now),
      ...historySessions(
        scheds.filter((s) => s.sem === "ACTIVE"),
        now,
        range(1, 13).filter((w) => w !== 6), // Week 6 holiday gap
      ),
      ...historySessions(
        scheds.filter((s) => s.sem === "ARCHIVED_1"),
        now,
        range(16, 29),
      ),
      ...historySessions(
        scheds.filter((s) => s.sem === "ARCHIVED_2"),
        now,
        range(40, 52),
      ),
    ];

    const sessionPayload = allSessions.map((s, k) => {
      const lab = labOf(s.sched);
      const jitter = (a: number) => ((((k * 37 + a) % 21) - 10) * 0.000018);
      const claimed = s.pc != null && s.status !== "PENDING_SEAT" && s.status !== "EXPIRED";
      return {
        user_id: uid[stu(s.student)],
        schedule_id: schedId[s.sched],
        pc_number: claimed ? s.pc : null,
        day: s.day,
        in_min: s.inMin,
        dur_min: s.durMin ?? null,
        claim_lat: claimed ? Number((lab.lat + jitter(1)).toFixed(8)) : null,
        claim_lng: claimed ? Number((lab.lng + jitter(2)).toFixed(8)) : null,
        timeout_lat: s.remote ? Number((lab.lat + jitter(3)).toFixed(8)) : null,
        timeout_lng: s.remote ? Number((lab.lng + jitter(4)).toFixed(8)) : null,
        status: s.status,
        result: s.result,
        notes: s.notes ?? [],
        review_status: s.review ?? "NONE",
      };
    });

    const CHUNK = 1500;
    for (let i = 0; i < sessionPayload.length; i += CHUNK) {
      await q(
        `INSERT INTO attendance_sessions
           (user_id, schedule_id, workstation_id, time_in, time_out, claim_lat, claim_lng, timeout_lat, timeout_lng, status, result, notes, review_status)
         SELECT
           v.user_id,
           cs.id,
           w.id,
           t.time_in,
           CASE WHEN v.dur_min IS NULL THEN NULL ELSE t.time_in + v.dur_min * interval '1 minute' END,
           v.claim_lat,
           v.claim_lng,
           v.timeout_lat,
           v.timeout_lng,
           v.status::session_status,
           v.result::attendance_result,
           COALESCE(v.notes, '{}'::text[]),
           v.review_status::review_state
         FROM jsonb_to_recordset($1::jsonb) AS v(
           user_id uuid, schedule_id uuid, pc_number int, day date, in_min int, dur_min int,
           claim_lat numeric, claim_lng numeric, timeout_lat numeric, timeout_lng numeric,
           status text, result text, notes text[], review_status text
         )
         JOIN class_schedules cs ON cs.id = v.schedule_id
         LEFT JOIN workstations w ON w.lab_id = cs.lab_id AND w.pc_number = v.pc_number
         CROSS JOIN LATERAL (
           SELECT LEAST(now(), (((v.day + cs.start_time) AT TIME ZONE $2) + v.in_min * interval '1 minute')) AS time_in
         ) t`,
        [JSON.stringify(sessionPayload.slice(i, i + CHUNK)), tz],
      );
    }

    // Sync coupled workstation OCCUPIED state from live OCCUPIED sessions
    await q(
      `UPDATE workstations w SET status = 'OCCUPIED'
       FROM attendance_sessions s
       WHERE s.workstation_id = w.id AND s.status = 'OCCUPIED' AND s.schedule_id = ANY($1)`,
      [schedIds],
    );

    // ---- 7. Telemetry Logs (~120+ rich events across all 6 event types) ----
    await q("DELETE FROM telemetry_logs WHERE payload ? 'rich_seed_key'");
    const shortName = (i: number) => `${STUDENTS[i].l}, ${STUDENTS[i].f[0]}.`;
    const makeAck = (i: number, line1: string, line2: string, status = "CHECKED_IN") => ({
      status,
      student_name: STUDENTS[i].l,
      lcd_line_1: line1,
      lcd_line_2: line2,
      beep_pattern: status === "CHECKED_IN" ? "SHORT_DOUBLE" : "LONG",
    });

    interface TelRow {
      lab: string;
      event: string;
      agoSec: number;
      student?: number;
      ack?: object;
      dist?: number;
      payload?: object;
    }
    const tel: TelRow[] = [];

    // Live taps & claims for today's sessions
    liveSessions(now).forEach((s, idx) => {
      const lab = labOf(s.sched);
      const baseSec = 600 + idx * 95;
      tel.push({
        lab: lab.room,
        event: "LIVE_TAP",
        agoSec: baseSec,
        student: s.student,
        ack: makeAck(
          s.student,
          "CHECKED IN",
          s.result === "PRESENT" ? "SCAN PC QR CODE" : s.result === "LATE" ? "LATE" : "MARKED ABSENT",
        ),
      });
      if (s.pc != null && s.status !== "PENDING_SEAT" && s.status !== "EXPIRED") {
        tel.push({
          lab: lab.room,
          event: "QR_CLAIM",
          agoSec: Math.max(60, baseSec - 45),
          student: s.student,
          dist: Number((6.5 + (idx % 19) * 1.3).toFixed(2)),
          payload: { outcome: "CLAIMED", pc_number: s.pc },
        });
      }
      if (s.remote) {
        tel.push({
          lab: lab.room,
          event: "REMOTE_TIMEOUT",
          agoSec: 180 + idx * 17,
          student: s.student,
          dist: Number((12.4 + (idx % 10) * 1.6).toFixed(2)),
          payload: { outcome: "COMPLETED" },
        });
      }
    });

    // Edge cases: rejected taps, blocked cards, geofence blocks, offline batch burst, manual overrides, PC reassignments
    tel.push(
      { lab: L25, event: "LIVE_TAP", agoSec: 210, student: 106, ack: makeAck(106, "NO SCHEDULE", "NOT ON ROSTER", "NO_SCHEDULE") },
      { lab: L26, event: "LIVE_TAP", agoSec: 260, student: 3, ack: makeAck(3, "NO SCHEDULE", "NOT ON ROSTER", "NO_SCHEDULE") },
      { lab: L25, event: "LIVE_TAP", agoSec: 320, student: 214, ack: makeAck(214, "INVALID CARD", "CARD BLOCKED", "INVALID_CARD") },
      { lab: AIL, event: "LIVE_TAP", agoSec: 390, student: 215, ack: makeAck(215, "INVALID CARD", "CARD BLOCKED", "INVALID_CARD") },
      { lab: L25, event: "QR_CLAIM", agoSec: 140, student: 9, dist: 142.6, payload: { outcome: "BLOCKED", reason: "OUT_OF_GEOFENCE", pc_number: 11 } },
      { lab: NET, event: "QR_CLAIM", agoSec: 175, student: 162, dist: 48.9, payload: { outcome: "BLOCKED", reason: "OUT_OF_GEOFENCE", pc_number: 9 } },
      { lab: NET, event: "REMOTE_TIMEOUT", agoSec: 115, student: 164, dist: 79.3, payload: { outcome: "BLOCKED", reason: "OUT_OF_GEOFENCE" } },
      { lab: L25, event: "MANUAL_OVERRIDE", agoSec: 410, student: 6, payload: { action: "manual_checkin", pc_number: 7, actor: staffOf("INS1") } },
      { lab: L26, event: "MANUAL_OVERRIDE", agoSec: 455, student: 114, payload: { action: "manual_checkout", actor: staffOf("INS2") } },
      { lab: L25, event: "PC_REASSIGNED", agoSec: 495, student: 5, payload: { from_pc: 6, to_pc: 5, actor: staffOf("INS1") } },
      { lab: AIL, event: "PC_REASSIGNED", agoSec: 530, student: 249, payload: { from_pc: 5, to_pc: 7, actor: staffOf("INS5") } },
    );

    // Offline batch sync burst (15 taps from yesterday's brief LAN outage)
    for (let k = 0; k < 15; k++) {
      const stuIdx = 18 + k;
      tel.push({
        lab: k % 2 === 0 ? L25 : L26,
        event: "OFFLINE_BATCH",
        agoSec: 86400 + k * 43,
        student: stuIdx,
        ack: makeAck(stuIdx, "CHECKED IN", "SCAN PC QR CODE"),
        payload: { is_offline_batch: true, batch_size: 15 },
      });
    }

    const telRows = await Promise.all(
      tel.map(async (t, i) => {
        const lab = LABS.find((l) => l.room === t.lab)!;
        const isTap = t.event === "LIVE_TAP" || t.event === "OFFLINE_BATCH";
        const hash = t.student != null && isTap && STUDENTS[t.student].uid
          ? await hashUid(STUDENTS[t.student].uid!, opts.rfidSecret)
          : null;
        return {
          kiosk_id: lab.kiosk,
          lab_id: labId[t.lab],
          event_type: t.event,
          payload: {
            ...(t.payload ?? {}),
            rich_seed_key: `rtel-${i}`,
            ...(t.student != null && !hash ? { student: shortName(t.student) } : {}),
          },
          distance_m: t.dist ?? null,
          uid_hash: hash,
          ack: t.ack ?? null,
          ago_sec: t.agoSec + i, // distinct recorded_at per row
        };
      }),
    );

    await q(
      `INSERT INTO telemetry_logs (kiosk_id, lab_id, event_type, payload, distance_m, uid_hash, ack, recorded_at)
       SELECT v.kiosk_id, v.lab_id, v.event_type::telemetry_event, v.payload, v.distance_m, v.uid_hash, v.ack,
              now() - v.ago_sec * interval '1 second'
       FROM jsonb_to_recordset($1::jsonb) AS v(
         kiosk_id text, lab_id uuid, event_type text, payload jsonb,
         distance_m numeric, uid_hash text, ack jsonb, ago_sec int
       )`,
      [JSON.stringify(telRows)],
    );

    // ---- 8. Enrollment Batches (5 batches: 3 ACTIVE, 2 ARCHIVED) ----
    const custodianId = uid[staffOf("CUST1")];
    const custodian2Id = uid[staffOf("CUST2")];
    const batches = [
      { name: "BSIT 1A – Orientation Intake", status: "ACTIVE", by: custodianId, members: range(0, 17), created: range(0, 5) },
      { name: "BSIT 2A – Bulk Card Replacement", status: "ACTIVE", by: custodian2Id, members: range(18, 35), created: [18, 19, 20] },
      { name: "BSCS 4A – Unbound Cards Queue", status: "ACTIVE", by: custodianId, members: range(198, 213), created: range(200, 213) },
      { name: "BSIS 2A – Midyear Transfer Batch", status: "ARCHIVED", by: custodian2Id, members: range(214, 225), created: [214, 215] },
      { name: "CCS Freshmen Batch (AY 2025-2026)", status: "ARCHIVED", by: custodianId, members: range(144, 155), created: range(144, 155) },
    ];
    for (const b of batches) {
      const [ex] = await q<{ id: string }>("SELECT id FROM enrollment_batches WHERE name = $1", [b.name]);
      const bid = ex
        ? (
            await q<{ id: string }>(
              "UPDATE enrollment_batches SET status = $2, updated_at = now() WHERE id = $1 RETURNING id",
              [ex.id, b.status],
            )
          )[0].id
        : (
            await q<{ id: string }>(
              "INSERT INTO enrollment_batches (name, created_by, status) VALUES ($1, $2, $3) RETURNING id",
              [b.name, b.by, b.status],
            )
          )[0].id;
      await q("DELETE FROM enrollment_batch_items WHERE batch_id = $1", [bid]);
      const items = b.members.map((idx, pos) => ({
        batch_id: bid,
        position: pos + 1,
        user_id: uid[stu(idx)],
        was_created: b.created.includes(idx),
      }));
      await q(
        `INSERT INTO enrollment_batch_items (batch_id, position, user_id, was_created)
         SELECT v.batch_id, v.position, v.user_id, v.was_created
         FROM jsonb_to_recordset($1::jsonb) AS v(batch_id uuid, position int, user_id uuid, was_created boolean)`,
        [JSON.stringify(items)],
      );
    }

    // ---- 9. Room-Use Requests (18 requests across all 5 statuses + live & past logs) ----
    await q("DELETE FROM room_use_requests WHERE permission_code LIKE 'RUR-%-RICH%' OR requester_id = ANY($1)", [
      STUDENTS.map((s) => uid[s.email]),
    ]);
    const richCode = (n: number) => `RUR-${now.day.slice(0, 4)}-RICH${String(n).padStart(2, "0")}`;
    const nStart = clamp(now.min - 10, 0, 1436);
    const nEnd = clamp(now.min + 110, nStart + 1, 1439);

    const reqs: {
      lab: string;
      who: number;
      endorser: string | null;
      custodian?: string;
      status: string;
      day: string;
      start: number;
      end: number;
      purpose: string;
      code?: number;
      e?: string;
      cr?: string;
      logs?: [number, boolean][];
    }[] = [
      // Live APPROVED requests today (with open & closed room_use_logs)
      { lab: CYB, who: 126, endorser: "INS9", custodian: "CUST1", status: "APPROVED", day: now.day, start: nStart, end: nEnd, purpose: "Capture-the-Flag practice and packet analysis lab", code: 1, e: "Endorsed for CTF team.", cr: "Approved. Sign key log at CCS desk.", logs: [[126, true], [127, true], [128, false]] },
      { lab: L27, who: 180, endorser: "INS7", custodian: "CUST2", status: "APPROVED", day: now.day, start: nStart, end: nEnd, purpose: "OS kernel compilation and benchmarking group work", code: 2, e: "Endorsed.", cr: "Approved. Keep workstations tidy.", logs: [[180, true], [181, false]] },
      // Upcoming APPROVED
      { lab: AIL, who: 244, endorser: "INS5", custodian: "CUST1", status: "APPROVED", day: addDays(now.day, 1), start: 840, end: 1020, purpose: "GPU model training for thesis milestone", code: 3, e: "Endorsed.", cr: "Approved for 3 hours." },
      { lab: MAC, who: 230, endorser: "INS10", custodian: "CUST2", status: "APPROVED", day: addDays(now.day, 2), start: 600, end: 720, purpose: "UI/UX prototype usability testing session", code: 4, e: "Endorsed.", cr: "Approved." },
      // Past APPROVED with completed logs
      { lab: L25, who: 18, endorser: "INS1", custodian: "CUST1", status: "APPROVED", day: addDays(now.day, -4), start: 960, end: 1140, purpose: "Extra hours for Integrative Programming project", code: 5, e: "Endorsed.", cr: "Approved.", logs: [[18, false], [19, false], [20, false]] },
      { lab: L26, who: 86, endorser: "INS2", custodian: "CUST2", status: "APPROVED", day: addDays(now.day, -9), start: 900, end: 1080, purpose: "DBMS indexing and query tuning rehearsal", code: 6, e: "Endorsed.", cr: "Approved.", logs: [[86, false], [87, false]] },
      { lab: NET, who: 106, endorser: "INS3", custodian: "CUST1", status: "APPROVED", day: addDays(now.day, -14), start: 780, end: 900, purpose: "VLAN trunking and OSPF lab make-up", code: 7, e: "Endorsed.", cr: "Approved.", logs: [[106, false], [107, false], [108, false], [109, false]] },
      // PENDING_ENDORSEMENT
      { lab: L25, who: 25, endorser: "INS1", status: "PENDING_ENDORSEMENT", day: addDays(now.day, 2), start: 960, end: 1080, purpose: "Group study and code review for Web Systems" },
      { lab: AIL, who: 248, endorser: "INS5", status: "PENDING_ENDORSEMENT", day: addDays(now.day, 3), start: 780, end: 960, purpose: "Dataset preprocessing for ML project" },
      { lab: CYB, who: 130, endorser: "INS9", status: "PENDING_ENDORSEMENT", day: addDays(now.day, 4), start: 900, end: 1020, purpose: "Security audit simulation for Capstone" },
      { lab: MAC, who: 216, endorser: "INS4", status: "PENDING_ENDORSEMENT", day: addDays(now.day, 3), start: 540, end: 660, purpose: "Interactive wireframe demonstration" },
      // PENDING_CUSTODIAN_APPROVAL
      { lab: NET, who: 165, endorser: "INS3", status: "PENDING_CUSTODIAN_APPROVAL", day: addDays(now.day, 1), start: 780, end: 900, purpose: "Router cabling and CLI practical review", e: "Endorsed. Bring console cables." },
      { lab: L26, who: 92, endorser: "INS2", status: "PENDING_CUSTODIAN_APPROVAL", day: addDays(now.day, 2), start: 840, end: 960, purpose: "Capstone defense dry run with team", e: "Endorsed. Adviser will drop by." },
      { lab: L27, who: 185, endorser: "INS8", status: "PENDING_CUSTODIAN_APPROVAL", day: addDays(now.day, 2), start: 600, end: 720, purpose: "Software Engineering sprint retrospective demo", e: "Endorsed." },
      // REJECTED
      { lab: L25, who: 40, endorser: "INS1", custodian: "CUST1", status: "REJECTED", day: addDays(now.day, -2), start: 1080, end: 1200, purpose: "Late-evening personal gaming tournament practice", e: "Endorsed pending custodian check.", cr: "Lab is closed for scheduled maintenance." },
      { lab: AIL, who: 199, endorser: "INS7", custodian: "CUST2", status: "REJECTED", day: addDays(now.day, -6), start: 480, end: 660, purpose: "External workshop dry run", e: "Endorsed.", cr: "Conflicts with scheduled class block." },
      // CANCELLED
      { lab: L26, who: 70, endorser: null, status: "CANCELLED", day: addDays(now.day, 5), start: 840, end: 960, purpose: "Mock defense rehearsal (moved online)" },
      { lab: MAC, who: 235, endorser: "INS10", status: "CANCELLED", day: addDays(now.day, 1), start: 960, end: 1080, purpose: "Team presentation prep (rescheduled)", e: "Endorsed." },
    ];

    for (const r of reqs) {
      const decided = r.status === "APPROVED" || r.status === "REJECTED";
      const [row] = await q<{ id: string }>(
        `INSERT INTO room_use_requests
           (permission_code, lab_id, requester_id, endorser_id, custodian_id, request_date, start_time, end_time, purpose, status,
            endorser_remark, custodian_remark, created_at, endorsed_at, decided_at, cancelled_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::room_request_status, $11, $12, now() - interval '3 days', $13, $14, $15)
         ON CONFLICT (permission_code) DO UPDATE SET
           status = EXCLUDED.status, request_date = EXCLUDED.request_date,
           start_time = EXCLUDED.start_time, end_time = EXCLUDED.end_time, requester_id = EXCLUDED.requester_id
         RETURNING id`,
        [
          r.code ? richCode(r.code) : null,
          labId[r.lab],
          uid[stu(r.who)],
          r.endorser ? uid[staffOf(r.endorser)] : null,
          decided ? uid[staffOf(r.custodian ?? "CUST1")] : null,
          r.day,
          hhmm(r.start),
          hhmm(r.end),
          r.purpose,
          r.status,
          r.e ?? null,
          r.cr ?? null,
          r.e ? new Date(Date.now() - 2 * 864e5) : null,
          decided ? new Date(Date.now() - 864e5) : null,
          r.status === "CANCELLED" ? new Date(Date.now() - 864e5) : null,
        ],
      );
      for (const [who, open] of r.logs ?? []) {
        await q(
          `INSERT INTO room_use_logs (request_id, user_id, time_in, time_out)
           VALUES ($1, $2, now() - interval '8 minutes', CASE WHEN $3 THEN NULL ELSE now() - interval '2 minutes' END)`,
          [row.id, uid[stu(who)], open],
        );
      }
    }

    // ---- 10. Audit Logs (append-only table: insert only if seed_key not present) ----
    const auditEntries: {
      key: string;
      agoMin: number;
      actorKey: string | null;
      role: Role | null;
      action: string;
      targetType: string | null;
      targetId: string | null;
      targetLabel: string | null;
      details: Record<string, unknown>;
    }[] = [
      { key: "ra-01", agoMin: 14400, actorKey: "ADMIN1", role: "ADMIN", action: "LOGIN_SUCCEEDED", targetType: "user", targetId: uid[staffOf("ADMIN1")], targetLabel: staffOf("ADMIN1"), details: {} },
      { key: "ra-02", agoMin: 14300, actorKey: "ADMIN1", role: "ADMIN", action: "USER_CREATED", targetType: "user", targetId: uid[staffOf("CUST2")], targetLabel: staffOf("CUST2"), details: { role: "CUSTODIAN" } },
      { key: "ra-03", agoMin: 14200, actorKey: "ADMIN1", role: "ADMIN", action: "USER_DEACTIVATED", targetType: "user", targetId: uid[staffOf("CUST4")], targetLabel: staffOf("CUST4"), details: { reason: "reassigned" } },
      { key: "ra-04", agoMin: 13800, actorKey: "ADMIN1", role: "ADMIN", action: "SEMESTER_ADVANCED", targetType: "semester", targetId: activeSem.id, targetLabel: activeName, details: { previous: "AY 2025-2026 · 2nd Semester" } },
      { key: "ra-05", agoMin: 12000, actorKey: "CUST1", role: "CUSTODIAN", action: "LAB_CREATED", targetType: "laboratory", targetId: labId[AIL], targetLabel: AIL, details: { geofence_radius_m: 100 } },
      { key: "ra-06", agoMin: 11500, actorKey: "CUST1", role: "CUSTODIAN", action: "KIOSK_RENAMED", targetType: "kiosk", targetId: "kiosk-desk01", targetLabel: "CCS Desk – Enrollment", details: { from: "kiosk-desk01" } },
      { key: "ra-07", agoMin: 10800, actorKey: "CUST1", role: "CUSTODIAN", action: "USERS_IMPORTED", targetType: "user", targetId: null, targetLabel: "CSV student import", details: { count: 48, role: "STUDENT" } },
      { key: "ra-08", agoMin: 10200, actorKey: "CUST2", role: "CUSTODIAN", action: "SUBJECTS_IMPORTED", targetType: "subject", targetId: null, targetLabel: "Catalog import", details: { count: 20 } },
      { key: "ra-09", agoMin: 9800, actorKey: "CUST2", role: "CUSTODIAN", action: "SECTIONS_IMPORTED", targetType: "section", targetId: null, targetLabel: "Section catalog", details: { count: 14 } },
      { key: "ra-10", agoMin: 9000, actorKey: "CUST1", role: "CUSTODIAN", action: "SCHEDULE_CREATED", targetType: "schedule", targetId: schedId["ACT-IPT"], targetLabel: "IT 222 · BSIT-2A", details: { lab: L25 } },
      { key: "ra-11", agoMin: 8600, actorKey: "INS1", role: "INSTRUCTOR", action: "ROSTER_REPLACED", targetType: "schedule", targetId: schedId["ACT-IPT"], targetLabel: "IT 222 · BSIT-2A", details: { count: 48 } },
      { key: "ra-12", agoMin: 7200, actorKey: "CUST1", role: "CUSTODIAN", action: "QR_ROTATED", targetType: "workstation", targetId: null, targetLabel: "CISC - Lab25 PC-03", details: { lab: L25, pc_number: 3 } },
      { key: "ra-13", agoMin: 5800, actorKey: "CUST2", role: "CUSTODIAN", action: "RFID_BOUND", targetType: "user", targetId: uid[stu(18)], targetLabel: null, details: { kiosk_id: "kiosk-desk01" } },
      { key: "ra-14", agoMin: 5400, actorKey: "CUST1", role: "CUSTODIAN", action: "RFID_BLOCKED", targetType: "user", targetId: uid[stu(214)], targetLabel: null, details: { reason: "lost card" } },
      { key: "ra-15", agoMin: 4320, actorKey: "ADMIN2", role: "ADMIN", action: "BACKUP_CREATED", targetType: "backup", targetId: null, targetLabel: "nightly", details: { kind: "nightly", encrypted: true } },
      { key: "ra-16", agoMin: 3600, actorKey: "INS2", role: "INSTRUCTOR", action: "SESSION_REVIEWED", targetType: "attendance_session", targetId: null, targetLabel: null, details: { decision: "APPROVED" } },
      { key: "ra-17", agoMin: 2880, actorKey: "INS3", role: "INSTRUCTOR", action: "RESULT_OVERRIDDEN", targetType: "attendance_session", targetId: null, targetLabel: null, details: { from: "ABSENT", to: "LATE" } },
      { key: "ra-18", agoMin: 1800, actorKey: "INS9", role: "INSTRUCTOR", action: "ROOM_REQUEST_ENDORSED", targetType: "room_use_request", targetId: null, targetLabel: CYB, details: { status: "PENDING_CUSTODIAN_APPROVAL" } },
      { key: "ra-19", agoMin: 1440, actorKey: "CUST1", role: "CUSTODIAN", action: "ROOM_REQUEST_REVIEWED", targetType: "room_use_request", targetId: null, targetLabel: CYB, details: { decision: "APPROVED" } },
      { key: "ra-20", agoMin: 720, actorKey: null, role: null, action: "LOGIN_FAILED", targetType: "user", targetId: null, targetLabel: staffOf("ADMIN1"), details: { reason: "INVALID_CREDENTIALS" } },
      { key: "ra-21", agoMin: 240, actorKey: "ADMIN1", role: "ADMIN", action: "PASSWORD_RESET", targetType: "user", targetId: uid[staffOf("INS11")], targetLabel: staffOf("INS11"), details: { must_change_password: true } },
      { key: "ra-22", agoMin: 90, actorKey: "CUST2", role: "CUSTODIAN", action: "LAB_UPDATED", targetType: "laboratory", targetId: labId[L26], targetLabel: L26, details: { geofence_radius_m: 75 } },
      { key: "ra-23", agoMin: 30, actorKey: "INS1", role: "INSTRUCTOR", action: "LOGIN_SUCCEEDED", targetType: "user", targetId: uid[staffOf("INS1")], targetLabel: staffOf("INS1"), details: {} },
    ];

    await q(
      `INSERT INTO audit_logs (occurred_at, actor_id, actor_role, action, target_type, target_id, target_label, details)
       SELECT now() - v.ago_min * interval '1 minute',
              v.actor_id, v.actor_role::user_role, v.action, v.target_type, v.target_id, v.target_label, v.details
       FROM jsonb_to_recordset($1::jsonb) AS v(
         seed_key text, ago_min int, actor_id uuid, actor_role text, action text,
         target_type text, target_id text, target_label text, details jsonb
       )
       WHERE NOT EXISTS (SELECT 1 FROM audit_logs a WHERE a.details->>'rich_seed_key' = v.seed_key)`,
      [
        JSON.stringify(
          auditEntries.map((a) => ({
            seed_key: a.key,
            ago_min: a.agoMin,
            actor_id: a.actorKey ? uid[staffOf(a.actorKey)] : null,
            actor_role: a.role,
            action: a.action,
            target_type: a.targetType,
            target_id: a.targetId,
            target_label: a.targetLabel,
            details: { ...a.details, rich_seed_key: a.key },
          })),
        ),
      ],
    );

    await c.query("COMMIT");
  } catch (err) {
    await c.query("ROLLBACK");
    throw err;
  } finally {
    c.release();
  }
}

// `npm run db:seed:rich`
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const config = loadConfig();
  if (config.nodeEnv === "production") throw new Error("refusing to seed demo accounts in production");
  const password = process.env.SEED_PASSWORD;
  if (!password || password.length < 8) throw new Error("SEED_PASSWORD (8+ characters) is required to seed accounts");
  const db = createPool(config.databaseUrl);
  try {
    await migrate(db);
    await seedRich(db, { rfidSecret: config.rfidHmacSecret, labTz: config.labTz, nodeEnv: config.nodeEnv, password });
    const [n] = (
      await db.query<{
        users: number;
        labs: number;
        pcs: number;
        schedules: number;
        sessions: number;
        telemetry: number;
        requests: number;
        audits: number;
      }>(
        `SELECT
           (SELECT count(*) FROM users)::int AS users,
           (SELECT count(*) FROM laboratories)::int AS labs,
           (SELECT count(*) FROM workstations)::int AS pcs,
           (SELECT count(*) FROM class_schedules)::int AS schedules,
           (SELECT count(*) FROM attendance_sessions)::int AS sessions,
           (SELECT count(*) FROM telemetry_logs)::int AS telemetry,
           (SELECT count(*) FROM room_use_requests)::int AS requests,
           (SELECT count(*) FROM audit_logs)::int AS audits`,
      )
    ).rows;
    console.log(
      `seeded rich dataset: ${n.users} users, ${n.labs} labs, ${n.pcs} workstations, ${n.schedules} schedules, ${n.sessions} sessions, ${n.telemetry} telemetry logs, ${n.requests} room-use requests, ${n.audits} audit logs.`,
    );
    console.log(
      `sample logins (all use SEED_PASSWORD): admin=${staffOf("ADMIN1")}, custodian=${staffOf("CUST1")}, instructor=${staffOf("INS1")}, student=${STUDENTS[0].email} (RFID ${STUDENTS[0].uid}, free for kiosk-lab25)`,
    );
  } finally {
    await db.end();
  }
}
