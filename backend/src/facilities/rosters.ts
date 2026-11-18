import type { Conn, Db } from "../db/pool.js";
import { tx } from "../db/tx.js";
import type { Principal } from "../shared/principal.js";
import { fail, ok, type Failure, type Result } from "../shared/result.js";
import type { RosterStudent } from "./types.js";

type R<T> = Promise<Result<T, Failure>>;

export function createRosters(db: Db) {
  /** Custodian, or the instructor who owns the schedule. */
  async function authorize(scheduleId: string, who: Principal): R<null> {
    const { rows } = await db.query<{ instructor_id: string }>("SELECT instructor_id FROM class_schedules WHERE id = $1", [scheduleId]);
    if (!rows[0]) return fail("NOT_FOUND", "schedule not found");
    if (who.role === "CUSTODIAN" || (who.role === "INSTRUCTOR" && rows[0].instructor_id === who.id)) return ok(null);
    return fail("FORBIDDEN", "not your class");
  }

  const read = async (scheduleId: string, conn: Conn = db) =>
    (
      await conn.query<RosterStudent>(
        `SELECT u.id, u.full_name, u.student_id, u.email FROM class_enrollments e JOIN users u ON u.id = e.user_id
         WHERE e.schedule_id = $1 ORDER BY u.full_name`,
        [scheduleId],
      )
    ).rows;

  return {
    async get(scheduleId: string, who: Principal): R<RosterStudent[]> {
      const auth = await authorize(scheduleId, who);
      return auth.ok ? ok(await read(scheduleId)) : auth;
    },

    /** Replaces the roster. An empty list makes the class open (nobody is tagged NOT_ON_ROSTER). */
    async replace(scheduleId: string, who: Principal, userIds: string[]): R<RosterStudent[]> {
      const auth = await authorize(scheduleId, who);
      if (!auth.ok) return auth;
      const ids = [...new Set(userIds)];
      return tx(db, async (c) => {
        if (ids.length) {
          const good = await c.query<{ id: string }>("SELECT id FROM users WHERE id = ANY($1::uuid[]) AND role = 'STUDENT' AND is_active", [ids]);
          const goodIds = new Set(good.rows.map((r) => r.id));
          const bad = ids.filter((i) => !goodIds.has(i));
          if (bad.length) return fail("INVALID_ROSTER", "roster accepts active students only", { user_ids: bad });
        }
        await c.query("DELETE FROM class_enrollments WHERE schedule_id = $1", [scheduleId]);
        if (ids.length) await c.query("INSERT INTO class_enrollments (schedule_id, user_id) SELECT $1::uuid, unnest($2::uuid[])", [scheduleId, ids]);
        return ok(await read(scheduleId, c)); // the pool cannot see this transaction's uncommitted rows
      });
    },
  };
}
