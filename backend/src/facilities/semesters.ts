import { recordAudit } from "../audit/record.js";
import type { Conn, Db } from "../db/pool.js";
import { isUniqueViolation, tx } from "../db/tx.js";
import type { Principal } from "../shared/principal.js";
import { fail, ok, type Failure, type Result } from "../shared/result.js";
import type { Semester } from "./types.js";

const SEMESTER_SELECT = `
  SELECT s.id, s.name, s.is_active, s.created_at, s.ended_at,
         (SELECT count(*)::int FROM class_schedules cs WHERE cs.semester_id = s.id) AS schedule_count
  FROM semesters s`;

export function createSemesters(db: Db) {
  return {
    async list(): Promise<{ items: Semester[]; active_semester_id: string | null }> {
      const { rows } = await db.query<Semester>(`${SEMESTER_SELECT} ORDER BY s.is_active DESC, s.created_at DESC, s.id`);
      const active = rows.find((r) => r.is_active)?.id ?? null;
      return { items: rows, active_semester_id: active };
    },

    async getActive(conn: Conn = db): Promise<Semester | null> {
      return (await conn.query<Semester>(`${SEMESTER_SELECT} WHERE s.is_active = TRUE LIMIT 1`)).rows[0] ?? null;
    },

    /**
     * Atomically advances to a new active semester:
     * 1. Rejects if any live session (PENDING_SEAT, OCCUPIED, AWAITING_TIMEOUT) is open.
     * 2. Archives the current active semester and activates the new one.
     * 3. Clears all student-section bindings (section_members) while keeping section labels.
     * 4. Archives all ACTIVE enrollment_batches.
     */
    async advance(who: Principal, rawName: string): Promise<
      Result<{ semester: Semester; cleared_section_bindings: number; archived_batches: number }, Failure>
    > {
      const name = rawName.trim();
      if (!name || name.length > 100) return fail("VALIDATION_ERROR", "semester name is required, at most 100 characters");
      try {
        return await tx(db, async (c) => {
          await c.query("SELECT pg_advisory_xact_lock(hashtext('semesters_advance'))");
          const open = await c.query<{ n: number }>(
            "SELECT count(*)::int AS n FROM attendance_sessions WHERE status IN ('PENDING_SEAT', 'OCCUPIED', 'AWAITING_TIMEOUT')",
          );
          if (open.rows[0].n > 0) {
            return fail(
              "ACTIVE_SESSIONS_EXIST",
              `cannot advance semester while ${open.rows[0].n} live attendance session(s) are still open`,
              { active_sessions: open.rows[0].n },
            );
          }

          const prev = (await c.query<{ id: string }>("UPDATE semesters SET is_active = FALSE, ended_at = NOW() WHERE is_active = TRUE RETURNING id")).rows[0];
          const { rows } = await c.query<{ id: string }>(
            "INSERT INTO semesters (name, is_active) VALUES ($1, TRUE) RETURNING id",
            [name],
          );
          const cleared = await c.query("DELETE FROM section_members");
          const archived = await c.query(
            "UPDATE enrollment_batches SET status = 'ARCHIVED', updated_at = NOW() WHERE status = 'ACTIVE'",
          );
          const sem = (await c.query<Semester>(`${SEMESTER_SELECT} WHERE s.id = $1`, [rows[0].id])).rows[0];
          const clearedCount = cleared.rowCount ?? 0;
          const archivedCount = archived.rowCount ?? 0;
          await recordAudit(c, who, {
            action: "SEMESTER_ADVANCED",
            target_type: "semester",
            target_id: sem.id,
            target_label: sem.name,
            details: {
              previous_semester_id: prev?.id ?? null,
              cleared_section_bindings: clearedCount,
              archived_batches: archivedCount,
            },
          });
          return ok({
            semester: sem,
            cleared_section_bindings: clearedCount,
            archived_batches: archivedCount,
          });
        });
      } catch (err) {
        if (isUniqueViolation(err)) return fail("SEMESTER_TAKEN", "a semester with this name already exists");
        throw err;
      }
    },
  };
}
