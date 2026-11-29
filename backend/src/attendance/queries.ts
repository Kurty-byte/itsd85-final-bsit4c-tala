import type { Principal } from "../shared/principal.js";
import { fail, ok, type Failure, type Result } from "../shared/result.js";
import { orderBy } from "../db/order.js";
import { SCHEDULE_SELECT } from "../facilities/schedules.js";
import type { Schedule } from "../facilities/types.js";
import { EARLY_WINDOW_MIN, GRACE_MINUTES, SESSION_VIEW } from "./sql.js";
import type { AttendanceDeps, LabAttendanceFilters, LabAttendanceRow, SessionFilters, SessionView } from "./types.js";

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

export async function getSession(deps: AttendanceDeps, who: Principal, id: string): Promise<Result<SessionView, Failure>> {
  if (who.role === "ADMIN") return fail("FORBIDDEN", "your role cannot do this");
  const row = (
    await deps.db.query<SessionView & { instructor_id: string }>(
      `SELECT v.*, cs.instructor_id FROM (${SESSION_VIEW}) v JOIN class_schedules cs ON cs.id = v.schedule_id WHERE v.id = $2`,
      [deps.labTz, id],
    )
  ).rows[0];
  if (!row) return fail("NOT_FOUND", "session not found");
  if (who.role === "STUDENT" && row.user_id !== who.id) return fail("FORBIDDEN", "not your session");
  if (who.role === "INSTRUCTOR" && row.instructor_id !== who.id) return fail("FORBIDDEN", "not your class");
  const { instructor_id: _, ...view } = row;
  void _;
  return ok(view);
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

const LAB_ATTENDANCE_FROM = `
  FROM (SELECT $1::text AS tz) t, attendance_sessions s
  JOIN users u ON u.id = s.user_id
  JOIN class_schedules cs ON cs.id = s.schedule_id
  JOIN laboratories l ON l.id = cs.lab_id
  JOIN subjects sj ON sj.id = cs.subject_id
  JOIN sections sc ON sc.id = cs.section_id
  JOIN users ins ON ins.id = cs.instructor_id
  LEFT JOIN workstations w ON w.id = s.workstation_id`;

function labAttendanceWhere(f: Omit<LabAttendanceFilters, "limit" | "offset">, tz: string) {
  const params: unknown[] = [tz];
  const where: string[] = [];
  const add = (sql: string, v: unknown) => where.push(sql.replace("?", `$${params.push(v)}`));

  if (f.lab_id) add("cs.lab_id = ?", f.lab_id);
  if (f.semester_id && f.semester_id !== "all") add("cs.semester_id = ?", f.semester_id);
  if (f.status?.length) add("s.status = ANY(?::session_status[])", f.status);
  if (f.from) add("s.time_in >= (?::date)::timestamp AT TIME ZONE $1", f.from);
  if (f.to) add("s.time_in < ((?::date + 1)::timestamp AT TIME ZONE $1)", f.to);
  if (f.q?.trim()) {
    const p = params.push(`%${f.q.trim()}%`);
    where.push(`(u.full_name ILIKE $${p} OR u.f_name ILIKE $${p} OR u.l_name ILIKE $${p} OR u.student_id ILIKE $${p})`);
  }
  return { params, where: where.length ? `WHERE ${where.join(" AND ")}` : "" };
}

const LAB_ATTENDANCE_SORT: Record<string, string> = {
  time_in: "s.time_in",
  time_out: "s.time_out",
  student: "lower(u.l_name || ', ' || u.f_name || ' ' || coalesce(u.m_name, ''))",
  room_name: "lower(l.room_name)",
  pc_number: "w.pc_number",
  status: "s.status",
};

/** Custodian-only room-level attendance log across all entries (including unseated/expired). */
export async function listLabAttendance(deps: AttendanceDeps, who: Principal, f: LabAttendanceFilters) {
  if (who.role !== "CUSTODIAN") return { items: [], total: 0 };
  const { params, where } = labAttendanceWhere(f, deps.labTz);
  const items = await deps.db.query<LabAttendanceRow>(
    `SELECT s.id, cs.lab_id, l.room_name, s.user_id, u.full_name, u.student_id,
            s.schedule_id, sj.code AS subject_code, sc.name AS section, ins.full_name AS instructor_name,
            s.workstation_id, w.pc_number, s.time_in, s.time_out, s.status, s.notes, s.review_status
     ${LAB_ATTENDANCE_FROM}
     ${where} ${orderBy(LAB_ATTENDANCE_SORT, f.sort, f.order, "s.time_in DESC, s.id", "s.id")}
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, f.limit, f.offset],
  );
  const total = await deps.db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM (SELECT $1::text AS tz) t, attendance_sessions s
     JOIN users u ON u.id = s.user_id
     JOIN class_schedules cs ON cs.id = s.schedule_id
     ${where}`,
    params,
  );
  return { items: items.rows, total: total.rows[0].n };
}

export interface LabAttendanceExportRow {
  date: string;
  room_name: string;
  student_id: string | null;
  full_name: string;
  time_in: string;
  time_out: string | null;
  duration_mins: number | null;
  pc_number: number | null;
  subject_code: string;
  section: string;
  instructor_name: string;
  status: string;
  notes: string;
}

/** Custodian-only CSV export for per-lab attendance, dates and times in LAB_TZ. */
export async function exportLabAttendance(
  deps: AttendanceDeps,
  who: Principal,
  f: Omit<LabAttendanceFilters, "limit" | "offset">,
): Promise<LabAttendanceExportRow[]> {
  if (who.role !== "CUSTODIAN") return [];
  const { params, where } = labAttendanceWhere(f, deps.labTz);
  const { rows } = await deps.db.query<LabAttendanceExportRow>(
    `SELECT to_char(s.time_in AT TIME ZONE $1, 'YYYY-MM-DD') AS date,
            l.room_name, u.student_id, u.full_name,
            to_char(s.time_in AT TIME ZONE $1, 'HH24:MI:SS') AS time_in,
            to_char(s.time_out AT TIME ZONE $1, 'HH24:MI:SS') AS time_out,
            CASE WHEN s.time_out IS NOT NULL THEN round(extract(epoch FROM (s.time_out - s.time_in)) / 60)::int END AS duration_mins,
            w.pc_number, sj.code AS subject_code, sc.name AS section, ins.full_name AS instructor_name,
            s.status, array_to_string(s.notes, ';') AS notes
     ${LAB_ATTENDANCE_FROM}
     ${where} ORDER BY s.time_in DESC, lower(u.l_name), lower(u.f_name)`,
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

/** Where a student stands with one class meeting (computed from the clock and their own session). */
export type MyClassState = "UPCOMING" | "OPEN" | "NOT_CHECKED_IN" | "CHECKED_IN" | "DONE" | "MISSED";

export interface MyClass {
  schedule_id: string;
  /** Lab-local date of this meeting (YYYY-MM-DD): today, or tomorrow for a meeting inside the next 24 hours. */
  date: string;
  subject_code: string;
  subject_title: string;
  section: string;
  room_name: string;
  instructor_name: string;
  start_at: string;
  end_at: string;
  /** Tap-in results by time (SPEC rule 12): PRESENT until present_until, LATE until late_until, ABSENT after. */
  present_until: string;
  late_until: string;
  state: MyClassState;
  session: { id: string; status: string; result: string; time_in: string } | null;
}

const LIVE_STATUSES = new Set(["PENDING_SEAT", "OCCUPIED", "AWAITING_TIMEOUT"]);

/**
 * A student's active-semester class meetings from the start of today (LAB_TZ) to 24 hours from now:
 * all of today's, plus tomorrow's that start within 24 hours. Roster membership only, each with the
 * latest session they have for it on that date. Only the caller's own data: no roster or other students.
 */
export async function myClasses(deps: AttendanceDeps, who: Principal): Promise<{ items: MyClass[] }> {
  if (who.role !== "STUDENT") return { items: [] };
  const now = deps.clock.now();
  const { rows } = await deps.db.query<{
    schedule_id: string; date: string; subject_code: string; subject_title: string; section: string; room_name: string; instructor_name: string;
    start_at: Date; end_at: Date; session_id: string | null; session_status: string | null; session_result: string | null; time_in: Date | null;
  }>(
    `WITH x AS (SELECT $1::timestamptz AT TIME ZONE $2 AS lt),
          d AS (SELECT (x.lt::date + n) AS day FROM x, generate_series(0, 1) AS n)
     SELECT cs.id AS schedule_id, d.day::text AS date, sj.code AS subject_code, sj.title AS subject_title, sc.name AS section, l.room_name,
            u.full_name AS instructor_name,
            (d.day + cs.start_time) AT TIME ZONE $2 AS start_at,
            (d.day + cs.end_time) AT TIME ZONE $2 AS end_at,
            ss.id AS session_id, ss.status::text AS session_status, ss.result::text AS session_result, ss.time_in
     FROM x
     CROSS JOIN d
     JOIN class_enrollments e ON e.user_id = $3
     JOIN class_schedules cs ON cs.id = e.schedule_id AND cs.day_of_week = EXTRACT(DOW FROM d.day)::int
     JOIN semesters sem ON sem.id = cs.semester_id AND sem.is_active = TRUE
     JOIN subjects sj ON sj.id = cs.subject_id
     JOIN sections sc ON sc.id = cs.section_id
     JOIN laboratories l ON l.id = cs.lab_id
     JOIN users u ON u.id = cs.instructor_id
     LEFT JOIN LATERAL (
       SELECT s.id, s.status, s.result, s.time_in FROM attendance_sessions s
       WHERE s.user_id = $3 AND s.schedule_id = cs.id
         AND s.time_in >= d.day::timestamp AT TIME ZONE $2 AND s.time_in < (d.day + 1)::timestamp AT TIME ZONE $2
       ORDER BY s.time_in DESC LIMIT 1
     ) ss ON TRUE
     WHERE d.day = x.lt::date OR (d.day + cs.start_time) < x.lt + interval '24 hours'
     ORDER BY d.day, cs.start_time, sj.code`,
    [now, deps.labTz, who.id],
  );
  const t = now.getTime();
  const plus = (d: Date, min: number) => new Date(d.getTime() + min * 60_000).toISOString();
  return {
    items: rows.map((r) => {
      const start = r.start_at.getTime();
      const state: MyClassState = r.session_id
        ? LIVE_STATUSES.has(r.session_status!) ? "CHECKED_IN" : "DONE"
        : t < start - EARLY_WINDOW_MIN * 60_000 ? "UPCOMING"
        : t < start ? "OPEN"
        : t < r.end_at.getTime() ? "NOT_CHECKED_IN"
        : "MISSED";
      return {
        schedule_id: r.schedule_id,
        date: r.date,
        subject_code: r.subject_code,
        subject_title: r.subject_title,
        section: r.section,
        room_name: r.room_name,
        instructor_name: r.instructor_name,
        start_at: r.start_at.toISOString(),
        end_at: r.end_at.toISOString(),
        present_until: plus(r.start_at, 10),
        late_until: plus(r.start_at, 30),
        state,
        session: r.session_id ? { id: r.session_id, status: r.session_status!, result: r.session_result!, time_in: r.time_in!.toISOString() } : null,
      };
    }),
  };
}

/** One scheduled meeting on the student calendar. NO_CLASS: nobody in the class tapped that day (likely no meeting). */
export type CalendarMark = "PRESENT" | "LATE" | "ABSENT" | "NO_CLASS" | "PENDING";

export interface AttendanceCalendar {
  month: string;
  classes: { schedule_id: string; subject_code: string; subject_title: string; section: string }[];
  meetings: { date: string; schedule_id: string; subject_code: string; section: string; start_at: string; end_at: string; mark: CalendarMark }[];
}

/**
 * A student's class meetings in one month (`YYYY-MM`, LAB_TZ): every date whose weekday matches a class
 * they are on the roster of, inside that class's semester (start .. ended_at) and from the day they joined
 * the roster. Start and join dates fall back to the first recorded session when that is earlier. Each gets their best result
 * that day; with no session it is PENDING until the class ends, then ABSENT if anyone in the class
 * tapped that day, else NO_CLASS. Only the caller's own data leaves the query.
 */
export async function myAttendanceCalendar(deps: AttendanceDeps, who: Principal, month: string, scheduleId?: string): Promise<AttendanceCalendar> {
  if (who.role !== "STUDENT") return { month, classes: [], meetings: [] };
  const params = [deps.labTz, `${month}-01`, who.id, scheduleId ?? null];
  const classesSql = `
    SELECT cs.id, cs.day_of_week, cs.start_time, cs.end_time, sj.code AS subject_code, sj.title AS subject_title, sc.name AS section,
           -- Backdated or imported sessions can predate the rows that record when a roster or term began.
           least((e.enrolled_at AT TIME ZONE $1)::date,
                 (SELECT min(s.time_in AT TIME ZONE $1)::date FROM attendance_sessions s WHERE s.schedule_id = cs.id AND s.user_id = e.user_id)) AS joined,
           least((sem.created_at AT TIME ZONE $1)::date,
                 (SELECT min(s.time_in AT TIME ZONE $1)::date FROM attendance_sessions s JOIN class_schedules x ON x.id = s.schedule_id
                  WHERE x.semester_id = sem.id)) AS sem_start,
           coalesce((sem.ended_at AT TIME ZONE $1)::date, 'infinity'::date) AS sem_end
    FROM class_enrollments e
    JOIN class_schedules cs ON cs.id = e.schedule_id
    JOIN semesters sem ON sem.id = cs.semester_id
    JOIN subjects sj ON sj.id = cs.subject_id
    JOIN sections sc ON sc.id = cs.section_id
    WHERE e.user_id = $3`;
  const monthSql = `m AS (SELECT $2::date AS first, ($2::date + interval '1 month')::date AS next)`;

  const [classes, meetings] = await Promise.all([
    // Chips: every class whose semester overlaps the month (not narrowed by the chosen class).
    deps.db.query<{ schedule_id: string; subject_code: string; subject_title: string; section: string }>(
      `WITH ${monthSql}, c AS (${classesSql})
       SELECT c.id AS schedule_id, c.subject_code, c.subject_title, c.section FROM c, m
       WHERE c.sem_start < m.next AND c.sem_end >= m.first
       ORDER BY c.subject_code, c.section, c.id`,
      params.slice(0, 3),
    ),
    deps.db.query<{ schedule_id: string; date: string; subject_code: string; section: string; start_at: Date; end_at: Date; best: number | null; anyone: boolean }>(
      `WITH ${monthSql},
            c AS (${classesSql} AND ($4::uuid IS NULL OR cs.id = $4::uuid)),
            meet AS (
              SELECT c.*, d::date AS day
              FROM c, m, generate_series(m.first, m.next - 1, interval '1 day') AS d
              WHERE EXTRACT(DOW FROM d)::int = c.day_of_week AND d::date BETWEEN c.sem_start AND c.sem_end
            ),
            scored AS (
              SELECT meet.*,
                     (SELECT min(CASE s.result WHEN 'PRESENT' THEN 1 WHEN 'LATE' THEN 2 ELSE 3 END)
                      FROM attendance_sessions s
                      WHERE s.user_id = $3 AND s.schedule_id = meet.id
                        AND s.time_in >= meet.day::timestamp AT TIME ZONE $1 AND s.time_in < (meet.day + 1)::timestamp AT TIME ZONE $1) AS best,
                     EXISTS (SELECT 1 FROM attendance_sessions s
                             WHERE s.schedule_id = meet.id
                               AND s.time_in >= meet.day::timestamp AT TIME ZONE $1 AND s.time_in < (meet.day + 1)::timestamp AT TIME ZONE $1) AS anyone
              FROM meet
            )
       SELECT id AS schedule_id, day::text AS date, subject_code, section,
              (day + start_time) AT TIME ZONE $1 AS start_at, (day + end_time) AT TIME ZONE $1 AS end_at, best, anyone
       FROM scored
       WHERE day >= joined
       ORDER BY day, start_time, subject_code`,
      params,
    ),
  ]);

  const now = deps.clock.now().getTime();
  const MARKS: CalendarMark[] = ["PRESENT", "LATE", "ABSENT"];
  return {
    month,
    classes: classes.rows,
    meetings: meetings.rows.map((r) => ({
      date: r.date,
      schedule_id: r.schedule_id,
      subject_code: r.subject_code,
      section: r.section,
      start_at: r.start_at.toISOString(),
      end_at: r.end_at.toISOString(),
      mark: r.best !== null ? MARKS[r.best - 1] : now < r.end_at.getTime() ? "PENDING" : r.anyone ? "ABSENT" : "NO_CLASS",
    })),
  };
}
