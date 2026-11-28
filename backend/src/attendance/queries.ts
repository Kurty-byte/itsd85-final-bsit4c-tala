import type { Principal } from "../shared/principal.js";
import { fail, ok, type Failure, type Result } from "../shared/result.js";
import { orderBy } from "../db/order.js";
import { SCHEDULE_SELECT } from "../facilities/schedules.js";
import type { Schedule } from "../facilities/types.js";
import { EARLY_WINDOW_MIN, GRACE_MINUTES, SESSION_VIEW } from "./sql.js";
import type { AttendanceDeps, SessionFilters, SessionView } from "./types.js";

/** Scoping (SPEC Section 5): students see their own, instructors their classes', custodians all. */
function sessionWhere(who: Principal, f: SessionFilters, tz: string) {
  const params: unknown[] = [tz];
  const where: string[] = [];
  const add = (sql: string, v: unknown) => where.push(sql.replace("?", `$${params.push(v)}`));

  if (who.role === "STUDENT" || f.me) add("s.user_id = ?", who.id);
  if (who.role === "INSTRUCTOR") add("cs.instructor_id = ?", who.id);
  if (f.semester_id && f.semester_id !== "all") add("cs.semester_id = ?", f.semester_id);
  if (f.active) where.push("s.status IN ('PENDING_SEAT', 'OCCUPIED', 'AWAITING_TIMEOUT')");
  if (f.workstation_id) add("s.workstation_id = ?", f.workstation_id);
  if (f.schedule_id) add("s.schedule_id = ?", f.schedule_id);
  if (f.review_status?.length) add("s.review_status = ANY(?::review_state[])", f.review_status);
  if (f.status?.length) add("s.status = ANY(?::session_status[])", f.status);
  if (f.result?.length) add("s.result = ANY(?::attendance_result[])", f.result);
  if (f.has_workstation !== undefined) where.push(f.has_workstation ? "s.workstation_id IS NOT NULL" : "s.workstation_id IS NULL");
  // Inclusive ISO dates read in the lab time zone.
  if (f.from) add("s.time_in >= (?::date)::timestamp AT TIME ZONE $1", f.from);
  if (f.to) add("s.time_in < ((?::date + 1)::timestamp AT TIME ZONE $1)", f.to);
  return { params, where: where.length ? `WHERE ${where.join(" AND ")}` : "" };
}

const SESSION_SORT: Record<string, string> = {
  time_in: "s.time_in",
  time_out: "s.time_out",
  student: "lower(u.l_name || ', ' || u.f_name || ' ' || coalesce(u.m_name, ''))",
  pc_number: "w.pc_number",
  subject: "sj.code",
  status: "s.status",
  result: "s.result",
  review_status: "s.review_status",
};

export async function listSessions(deps: AttendanceDeps, who: Principal, f: SessionFilters) {
  if (who.role === "ADMIN") return { items: [], total: 0 };
  const { params, where } = sessionWhere(who, f, deps.labTz);
  const items = await deps.db.query<SessionView>(`${SESSION_VIEW} ${where} ${orderBy(SESSION_SORT, f.sort, f.order, "s.time_in DESC, s.id", "s.id")} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, f.limit, f.offset]);
  const total = await deps.db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM (SELECT $1::text AS tz) t, attendance_sessions s JOIN class_schedules cs ON cs.id = s.schedule_id ${where}`,
    params,
  );
  return { items: items.rows, total: total.rows[0].n };
}

export interface ExportRow {
  student_id: string | null;
  full_name: string;
  date: string;
  time_in: string;
  time_out: string | null;
  pc_number: number | null;
  status: string;
  result: string;
  review_status: string;
  notes: string;
}

/** Same scoping and filters as listSessions, no pagination, dates and times in LAB_TZ. */
export async function exportSessions(deps: AttendanceDeps, who: Principal, f: Omit<SessionFilters, "limit" | "offset">): Promise<ExportRow[]> {
  if (who.role === "ADMIN") return [];
  const { params, where } = sessionWhere(who, { ...f, limit: 0, offset: 0 }, deps.labTz);
  const { rows } = await deps.db.query<ExportRow>(
    `SELECT u.student_id, u.full_name,
            to_char(s.time_in AT TIME ZONE $1, 'YYYY-MM-DD') AS date,
            to_char(s.time_in AT TIME ZONE $1, 'HH24:MI:SS') AS time_in,
            to_char(s.time_out AT TIME ZONE $1, 'HH24:MI:SS') AS time_out,
            w.pc_number, s.status, s.result, s.review_status, array_to_string(s.notes, ';') AS notes
     FROM attendance_sessions s
     JOIN users u ON u.id = s.user_id
     JOIN class_schedules cs ON cs.id = s.schedule_id
     LEFT JOIN workstations w ON w.id = s.workstation_id
     ${where} ORDER BY s.time_in, lower(u.l_name), lower(u.f_name)`,
    params,
  );
  return rows;
}

export interface AbsenceReport {
  date: string;
  absent: {
    user_id: string;
    f_name: string;
    m_name: string | null;
    l_name: string;
    suffix: string | null;
    full_name: string;
    student_id: string | null;
    reason: "NO_TAP" | "ABSENT_RESULT";
  }[];
}

/** FR-14: roster students with no session that day, plus students whose sessions that day are all ABSENT. */
export async function absences(deps: AttendanceDeps, who: Principal, scheduleId: string, date?: string): Promise<Result<AbsenceReport, Failure>> {
  const sched = (await deps.db.query<{ instructor_id: string; day_of_week: number }>("SELECT instructor_id, day_of_week FROM class_schedules WHERE id = $1", [scheduleId])).rows[0];
  if (!sched) return fail("NOT_FOUND", "schedule not found");
  if (!(who.role === "CUSTODIAN" || (who.role === "INSTRUCTOR" && sched.instructor_id === who.id))) return fail("FORBIDDEN", "not your class");

  const day = (await deps.db.query<{ day: string; dow: number }>("SELECT d::text AS day, EXTRACT(DOW FROM d)::int AS dow FROM (SELECT COALESCE($1::date, ($2::timestamptz AT TIME ZONE $3)::date) AS d) x", [date ?? null, deps.clock.now(), deps.labTz])).rows[0];
  if (day.dow !== sched.day_of_week) return fail("VALIDATION_ERROR", "date is not a day this class meets", { day_of_week: sched.day_of_week });

  const sessionsThatDay = `SELECT 1 FROM attendance_sessions s WHERE s.schedule_id = $1 AND s.user_id = u.id
    AND s.time_in >= $2::date::timestamp AT TIME ZONE $3 AND s.time_in < ($2::date + 1)::timestamp AT TIME ZONE $3`;
  const { rows } = await deps.db.query<AbsenceReport["absent"][number]>(
    `SELECT * FROM (
       SELECT u.id AS user_id, u.f_name, u.m_name, u.l_name, u.suffix, u.full_name, u.student_id, 'NO_TAP' AS reason
       FROM class_enrollments e JOIN users u ON u.id = e.user_id
       WHERE e.schedule_id = $1 AND NOT EXISTS (${sessionsThatDay})
       UNION ALL
       SELECT u.id, u.f_name, u.m_name, u.l_name, u.suffix, u.full_name, u.student_id, 'ABSENT_RESULT'
       FROM users u
       WHERE EXISTS (${sessionsThatDay}) AND NOT EXISTS (${sessionsThatDay} AND s.result <> 'ABSENT')
     ) q
     ORDER BY lower(l_name), lower(f_name), lower(coalesce(m_name, '')), user_id`,
    [scheduleId, day.day, deps.labTz],
  );
  return ok({ date: day.day, absent: rows });
}

export type SheetMark = "P" | "L" | "A";
export interface AttendanceSheet {
  schedule: {
    subject_code: string;
    subject_title: string;
    section_name: string;
    semester_name: string;
    instructor_name: string;
    room_name: string;
    day_of_week: number;
    start_time: string;
    end_time: string;
  };
  /** YYYY-MM-DD in LAB_TZ, ascending: the days this class has at least one session. */
  dates: string[];
  students: {
    user_id: string;
    student_id: string | null;
    f_name: string;
    m_name: string | null;
    l_name: string;
    suffix: string | null;
    /** One key per entry of `dates`; best result that day, `A` when there is no session. */
    marks: Record<string, SheetMark>;
  }[];
}

/** Class attendance sheet (form CMU-F-1-ACA-002a): roster x meeting days. Works for archived semesters. */
export async function attendanceSheet(deps: AttendanceDeps, who: Principal, scheduleId: string): Promise<Result<AttendanceSheet, Failure>> {
  const sched = (
    await deps.db.query<AttendanceSheet["schedule"] & { instructor_id: string }>(
      `SELECT cs.instructor_id, sub.code AS subject_code, sub.title AS subject_title, sec.name AS section_name,
              sem.name AS semester_name, ins.full_name AS instructor_name, lab.room_name,
              cs.day_of_week, cs.start_time::text AS start_time, cs.end_time::text AS end_time
       FROM class_schedules cs
       JOIN subjects sub ON sub.id = cs.subject_id
       JOIN sections sec ON sec.id = cs.section_id
       JOIN semesters sem ON sem.id = cs.semester_id
       JOIN users ins ON ins.id = cs.instructor_id
       JOIN laboratories lab ON lab.id = cs.lab_id
       WHERE cs.id = $1`,
      [scheduleId],
    )
  ).rows[0];
  if (!sched) return fail("NOT_FOUND", "schedule not found");
  if (!(who.role === "CUSTODIAN" || (who.role === "INSTRUCTOR" && sched.instructor_id === who.id))) return fail("FORBIDDEN", "not your class");
  const { instructor_id: _, ...schedule } = sched;

  const [students, days] = await Promise.all([
    deps.db.query<Omit<AttendanceSheet["students"][number], "marks">>(
      `SELECT u.id AS user_id, u.student_id, u.f_name, u.m_name, u.l_name, u.suffix
       FROM class_enrollments e JOIN users u ON u.id = e.user_id
       WHERE e.schedule_id = $1
       ORDER BY lower(u.l_name), lower(u.f_name), lower(coalesce(u.m_name, '')), u.id`,
      [scheduleId],
    ),
    // Best result per student per local day: PRESENT > LATE > ABSENT.
    deps.db.query<{ user_id: string; day: string; mark: SheetMark }>(
      `SELECT s.user_id, (s.time_in AT TIME ZONE $2)::date::text AS day,
              (ARRAY['P','L','A'])[min(CASE s.result WHEN 'PRESENT' THEN 1 WHEN 'LATE' THEN 2 ELSE 3 END)] AS mark
       FROM attendance_sessions s
       WHERE s.schedule_id = $1
       GROUP BY 1, 2`,
      [scheduleId, deps.labTz],
    ),
  ]);
  const dates = [...new Set(days.rows.map((d) => d.day))].sort();
  const best = new Map(days.rows.map((d) => [`${d.user_id}|${d.day}`, d.mark]));
  return ok({
    schedule,
    dates,
    students: students.rows.map((u) => ({ ...u, marks: Object.fromEntries(dates.map((d) => [d, best.get(`${u.user_id}|${d}`) ?? "A"])) })),
  });
}

export type ClassPhase = "OPEN" | "RUNNING" | "GRACE";

/**
 * Classes behind the instructor live map. "current": today's classes whose window is open now, from
 * start - EARLY to end + GRACE (the tap-in window plus the Remote Time-Out grace window), with their phase.
 * "upcoming": the rest of today's classes, which start later. Instructors get their own, custodians all.
 * shortcut: a class that ends before midnight never matches its grace window after 00:00 (same day-bound as tap-in), fine for daytime labs.
 */
export async function classesForLiveMap(deps: AttendanceDeps, who: Principal, kind: "current" | "upcoming") {
  if (who.role === "ADMIN") return { items: [], total: 0 };
  const params: unknown[] = [deps.clock.now(), deps.labTz];
  const where = [
    "sem.is_active = TRUE",
    "cs.day_of_week = EXTRACT(DOW FROM x.lt)::int",
    kind === "current"
      ? `x.lt >= (x.lt::date + cs.start_time) - interval '${EARLY_WINDOW_MIN} minutes' AND x.lt < (x.lt::date + cs.end_time) + interval '${GRACE_MINUTES} minutes'`
      : `x.lt < (x.lt::date + cs.start_time) - interval '${EARLY_WINDOW_MIN} minutes'`,
  ];
  if (who.role === "INSTRUCTOR") where.push(`cs.instructor_id = $${params.push(who.id)}`);
  const phase = `CASE WHEN x.lt < x.lt::date + cs.start_time THEN 'OPEN' WHEN x.lt < x.lt::date + cs.end_time THEN 'RUNNING' ELSE 'GRACE' END`;
  const { rows } = await deps.db.query<Schedule & { phase?: ClassPhase }>(
    `WITH x AS (SELECT $1::timestamptz AT TIME ZONE $2 AS lt)
     SELECT s.*${kind === "current" ? `, ${phase} AS phase` : ""} FROM (${SCHEDULE_SELECT}) s
     JOIN class_schedules cs ON cs.id = s.id
     JOIN semesters sem ON sem.id = cs.semester_id, x
     WHERE ${where.join(" AND ")} ORDER BY cs.start_time`,
    params,
  );
  return { items: rows, total: rows.length };
}
