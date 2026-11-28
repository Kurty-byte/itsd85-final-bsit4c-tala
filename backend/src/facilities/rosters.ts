import { recordAudit } from "../audit/record.js";
import type { Conn, Db } from "../db/pool.js";
import { tx } from "../db/tx.js";
import type { Principal } from "../shared/principal.js";
import { fail, ok, type Failure, type Result } from "../shared/result.js";
import { scheduleLabel } from "./schedules.js";
import type { RosterStudent } from "./types.js";

type R<T> = Promise<Result<T, Failure>>;

/**
 * A class always keeps at least one student, and only active students. Call this before any write:
 * tx() commits whatever the callback returns, so a failure Result must not follow an INSERT.
 */
export async function checkRoster(c: Conn, userIds: string[]): Promise<Result<string[], Failure>> {
  const ids = [...new Set(userIds)];
  if (!ids.length) return fail("INVALID_ROSTER", "a class roster needs at least one student");
  const good = await c.query<{ id: string }>("SELECT id FROM users WHERE id = ANY($1::uuid[]) AND role = 'STUDENT' AND is_active", [ids]);
  const goodIds = new Set(good.rows.map((r) => r.id));
  const bad = ids.filter((i) => !goodIds.has(i));
  if (bad.length) return fail("INVALID_ROSTER", "roster accepts active students only", { user_ids: bad });
  return ok(ids);
}

/** Replaces a roster, keeping `enrolled_at` for students who stay (the student calendar hides meetings before it). */
export async function setRoster(c: Conn, scheduleId: string, ids: string[]) {
  await c.query("DELETE FROM class_enrollments WHERE schedule_id = $1 AND NOT (user_id = ANY($2::uuid[]))", [scheduleId, ids]);
  await c.query("INSERT INTO class_enrollments (schedule_id, user_id) SELECT $1::uuid, unnest($2::uuid[]) ON CONFLICT DO NOTHING", [scheduleId, ids]);
}

export function createRosters(db: Db) {
  /** Custodian, or the instructor who owns the schedule. */
  async function authorize(scheduleId: string, who: Principal, requireActiveSemester = false): R<null> {
    const { rows } = await db.query<{ instructor_id: string; is_active: boolean }>(
      "SELECT cs.instructor_id, sem.is_active FROM class_schedules cs JOIN semesters sem ON sem.id = cs.semester_id WHERE cs.id = $1",
      [scheduleId],
    );
    if (!rows[0]) return fail("NOT_FOUND", "schedule not found");
    if (!(who.role === "CUSTODIAN" || (who.role === "INSTRUCTOR" && rows[0].instructor_id === who.id))) return fail("FORBIDDEN", "not your class");
    if (requireActiveSemester && !rows[0].is_active) return fail("SCHEDULE_ARCHIVED", "archived-semester rosters are read-only");
    return ok(null);
  }

  const read = async (scheduleId: string, conn: Conn = db) =>
    (
      await conn.query<RosterStudent>(
        `SELECT u.id, u.f_name, u.m_name, u.l_name, u.suffix, u.full_name, u.student_id, u.email
         FROM class_enrollments e JOIN users u ON u.id = e.user_id
         WHERE e.schedule_id = $1
         ORDER BY lower(u.l_name), lower(u.f_name), lower(coalesce(u.m_name, '')), u.id`,
        [scheduleId],
      )
    ).rows;

  return {
    async get(scheduleId: string, who: Principal): R<RosterStudent[]> {
      const auth = await authorize(scheduleId, who);
      return auth.ok ? ok(await read(scheduleId)) : auth;
    },

    /** Replaces the roster. It can never be emptied: every class needs at least one student. */
    async replace(scheduleId: string, who: Principal, userIds: string[]): R<RosterStudent[]> {
      const auth = await authorize(scheduleId, who, true);
      if (!auth.ok) return auth;
      return tx(db, async (c) => {
        const checked = await checkRoster(c, userIds);
        if (!checked.ok) return checked;
        const prevRows = (await c.query<{ user_id: string }>("SELECT user_id FROM class_enrollments WHERE schedule_id = $1", [scheduleId])).rows;
        const prevSet = new Set(prevRows.map((r) => r.user_id));
        const nextSet = new Set(checked.value);
        const added = checked.value.filter((id) => !prevSet.has(id)).sort();
        const removed = [...prevSet].filter((id) => !nextSet.has(id)).sort();
        await setRoster(c, scheduleId, checked.value);
        const schedInfo = (
          await c.query<{ subject_code: string; section: string; day_of_week: number; start_time: string }>(
            `SELECT sj.code AS subject_code, sc.name AS section, cs.day_of_week, cs.start_time::text AS start_time
             FROM class_schedules cs JOIN subjects sj ON sj.id = cs.subject_id JOIN sections sc ON sc.id = cs.section_id
             WHERE cs.id = $1`,
            [scheduleId],
          )
        ).rows[0];
        await recordAudit(c, who, {
          action: "ROSTER_REPLACED",
          target_type: "schedule",
          target_id: scheduleId,
          target_label: schedInfo ? scheduleLabel(schedInfo) : null,
          details: { added, removed },
        });
        return ok(await read(scheduleId, c)); // the pool cannot see this transaction's uncommitted rows
      });
    },
  };
}
