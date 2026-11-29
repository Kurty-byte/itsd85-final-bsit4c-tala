import { recordAudit } from "../audit/record.js";
import { bulk } from "../db/bulk.js";
import { orderBy } from "../db/order.js";
import type { Conn, Db } from "../db/pool.js";
import { tx } from "../db/tx.js";
import type { Principal } from "../shared/principal.js";
import { fail, ok, type Failure, type Result } from "../shared/result.js";
import { checkRoster, setRoster } from "./rosters.js";
import type { Schedule, ScheduleCreateInput, ScheduleInput } from "./types.js";

export const SCHEDULE_SELECT = `
  SELECT cs.id, cs.semester_id, sem.name AS semester_name, sem.is_active AS semester_is_active,
         cs.instructor_id, u.full_name AS instructor_name, cs.lab_id, l.room_name,
         cs.subject_id, sj.code AS subject_code, sj.title AS subject_title, cs.section_id, sc.name AS section,
         cs.day_of_week, cs.start_time::text AS start_time, cs.end_time::text AS end_time,
         (SELECT count(*)::int FROM class_enrollments e WHERE e.schedule_id = cs.id) AS roster_size
  FROM class_schedules cs
  JOIN semesters sem ON sem.id = cs.semester_id
  JOIN users u ON u.id = cs.instructor_id
  JOIN laboratories l ON l.id = cs.lab_id
  JOIN subjects sj ON sj.id = cs.subject_id
  JOIN sections sc ON sc.id = cs.section_id`;

const SCHEDULE_SORT: Record<string, string> = {
  day: "cs.day_of_week, cs.start_time",
  subject: "lower(sj.code)",
  instructor: "lower(u.l_name || ', ' || u.f_name)",
};

type R = Promise<Result<Schedule, Failure>>;

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
export const scheduleLabel = (s: { subject_code: string; section: string; day_of_week: number; start_time: string }) =>
  `${s.subject_code} · ${s.section} · ${DAY_NAMES[s.day_of_week] ?? s.day_of_week} ${s.start_time.slice(0, 5)}`;

const SCHEDULE_DIFF_COLS = ["lab_id", "instructor_id", "subject_id", "section_id", "day_of_week", "start_time", "end_time"] as const;

export function createSchedules(db: Db) {
  const get = async (id: string, conn: Conn = db): Promise<Schedule | null> => (await conn.query<Schedule>(`${SCHEDULE_SELECT} WHERE cs.id = $1`, [id])).rows[0] ?? null;

  /** Validates and writes under a per-lab advisory lock so two overlapping creates cannot both pass the check. */
  async function write(who: Principal, id: string | null, raw: ScheduleInput, roster?: string[]): R {
    const hms = (t: string) => (t.length === 5 ? `${t}:00` : t); // "09:00" and "09:00:00" must compare equal
    const input = { ...raw, start_time: hms(raw.start_time), end_time: hms(raw.end_time) };
    if (input.end_time <= input.start_time) return fail("VALIDATION_ERROR", "end_time must be after start_time");
    return tx(db, async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [input.lab_id]);
      let semesterId: string;
      let prev: Schedule | null = null;
      if (id) {
        const cur = (
          await c.query<{ semester_id: string; is_active: boolean }>(
            "SELECT cs.semester_id, sem.is_active FROM class_schedules cs JOIN semesters sem ON sem.id = cs.semester_id WHERE cs.id = $1 FOR UPDATE OF cs",
            [id],
          )
        ).rows[0];
        if (!cur) return fail("NOT_FOUND", "schedule not found");
        if (!cur.is_active) return fail("SCHEDULE_ARCHIVED", "archived-semester schedules are read-only");
        semesterId = cur.semester_id;
        prev = await get(id, c);
      } else {
        const active = (await c.query<{ id: string }>("SELECT id FROM semesters WHERE is_active = TRUE LIMIT 1")).rows[0];
        if (!active) return fail("VALIDATION_ERROR", "no active semester configured");
        semesterId = active.id;
      }

      const lab = await c.query("SELECT 1 FROM laboratories WHERE id = $1", [input.lab_id]);
      if (!lab.rowCount) return fail("NOT_FOUND", "laboratory not found");
      const instructor = await c.query("SELECT 1 FROM users WHERE id = $1 AND role = 'INSTRUCTOR' AND is_active", [input.instructor_id]);
      if (!instructor.rowCount) return fail("VALIDATION_ERROR", "instructor_id must be an active instructor");
      const clash = await c.query(
        `SELECT 1 FROM class_schedules WHERE semester_id = $6 AND lab_id = $1 AND day_of_week = $2 AND start_time < $4::time AND end_time > $3::time AND id IS DISTINCT FROM $5::uuid`,
        [input.lab_id, input.day_of_week, input.start_time, input.end_time, id, semesterId],
      );
      if (clash.rowCount) return fail("SCHEDULE_OVERLAP", "another class already uses this lab at that time");
      const subject = await c.query("SELECT 1 FROM subjects WHERE id = $1", [input.subject_id]);
      if (!subject.rowCount) return fail("VALIDATION_ERROR", "subject_id must be an existing subject");
      const section = await c.query("SELECT 1 FROM sections WHERE id = $1", [input.section_id]);
      if (!section.rowCount) return fail("VALIDATION_ERROR", "section_id must be an existing section");
      const checked = roster ? await checkRoster(c, roster) : null; // before the INSERT: a failure Result would still commit it
      if (checked && !checked.ok) return checked;
      const cols = [input.lab_id, input.instructor_id, input.subject_id, input.section_id, input.day_of_week, input.start_time, input.end_time];
      const { rows } = id
        ? await c.query<{ id: string }>(
            "UPDATE class_schedules SET lab_id=$1, instructor_id=$2, subject_id=$3, section_id=$4, day_of_week=$5, start_time=$6, end_time=$7 WHERE id=$8 RETURNING id",
            [...cols, id],
          )
        : await c.query<{ id: string }>(
            "INSERT INTO class_schedules (semester_id, lab_id, instructor_id, subject_id, section_id, day_of_week, start_time, end_time) VALUES ($8,$1,$2,$3,$4,$5,$6,$7) RETURNING id",
            [...cols, semesterId],
          );
      if (!rows[0]) return fail("NOT_FOUND", "schedule not found");
      if (checked?.ok) await setRoster(c, rows[0].id, checked.value);
      const after = (await get(rows[0].id, c))!;
      if (id && prev) {
        const beforeObj: Record<string, unknown> = {};
        const afterObj: Record<string, unknown> = {};
        for (const k of SCHEDULE_DIFF_COLS) {
          if (prev[k] !== after[k]) { beforeObj[k] = prev[k]; afterObj[k] = after[k]; }
        }
        await recordAudit(c, who, {
          action: "SCHEDULE_UPDATED",
          target_type: "schedule",
          target_id: after.id,
          target_label: scheduleLabel(after),
          details: { before: beforeObj, after: afterObj },
        });
      } else {
        await recordAudit(c, who, {
          action: "SCHEDULE_CREATED",
          target_type: "schedule",
          target_id: after.id,
          target_label: scheduleLabel(after),
          details: { roster_count: after.roster_size },
        });
      }
      return ok(after);
    });
  }

  async function removeIn(c: Conn, who: Principal, id: string): Promise<Result<null, Failure>> {
    const cur = await get(id, c);
    if (!cur) return fail("NOT_FOUND", "schedule not found");
    if (!cur.semester_is_active) return fail("SCHEDULE_ARCHIVED", "archived-semester schedules are read-only");
    try {
      const r = await c.query("DELETE FROM class_schedules WHERE id = $1", [id]);
      if (!r.rowCount) return fail("NOT_FOUND", "schedule not found");
      await recordAudit(c, who, {
        action: "SCHEDULE_DELETED",
        target_type: "schedule",
        target_id: id,
        target_label: scheduleLabel(cur),
      });
      return ok(null);
    } catch (err) {
      if ((err as { code?: string }).code === "23503") return fail("HAS_HISTORY", "schedule has attendance history");
      throw err;
    }
  }

  return {
    get,

    async getById(id: string, who: Principal): Promise<Result<Schedule, Failure>> {
      const s = await get(id);
      if (!s) return fail("NOT_FOUND", "schedule not found");
      if (who.role === "INSTRUCTOR" && s.instructor_id !== who.id) return fail("FORBIDDEN", "not your class");
      return ok(s);
    },

    async list(f: { lab_id?: string; instructor_id?: string; semester_id?: string; day_of_week?: number[]; sort?: string; order?: "asc" | "desc"; limit: number; offset: number }) {
      const where: string[] = [];
      const params: unknown[] = [];
      if (f.semester_id && f.semester_id !== "all") {
        where.push(`cs.semester_id = $${params.push(f.semester_id)}`);
      } else if (!f.semester_id) {
        where.push("sem.is_active = TRUE");
      }
      if (f.lab_id) where.push(`cs.lab_id = $${params.push(f.lab_id)}`);
      if (f.instructor_id) where.push(`cs.instructor_id = $${params.push(f.instructor_id)}`);
      if (f.day_of_week?.length) where.push(`cs.day_of_week = ANY($${params.push(f.day_of_week)}::int[])`);
      const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
      const items = await db.query<Schedule>(
        `${SCHEDULE_SELECT} ${w} ${orderBy(SCHEDULE_SORT, f.sort, f.order, "cs.day_of_week, cs.start_time, cs.id", "cs.id")} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, f.limit, f.offset],
      );
      const total = await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM class_schedules cs JOIN semesters sem ON sem.id = cs.semester_id ${w}`,
        params,
      );
      return { items: items.rows, total: total.rows[0].n };
    },

    create: (who: Principal, { user_ids, ...input }: ScheduleCreateInput) => write(who, null, input, user_ids ?? []), // a missing roster is as invalid as an empty one
    update: (who: Principal, id: string, input: ScheduleInput) => write(who, id, input),

    /** All-or-nothing delete: one schedule with attendance history or archived term rejects the whole batch. */
    bulkRemove: (who: Principal, ids: string[]) => bulk(db, ids, (c, id) => removeIn(c, who, id)),

    remove: (who: Principal, id: string) => tx(db, (c) => removeIn(c, who, id)),
  };
}
