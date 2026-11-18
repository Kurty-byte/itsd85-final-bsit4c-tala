import { tx } from "../db/tx.js";
import type { LiveEvent } from "../shared/events.js";
import { classEnd, GRACE_MINUTES, loadViews, PENDING_SEAT_MINUTES } from "./sql.js";
import type { AttendanceDeps } from "./types.js";

export interface TickReport {
  expired: number;
  awaiting: number;
  unverified: number;
}

/**
 * The 1-minute ticker (SPEC rules 4 to 6). Set-based and idempotent: a missed or late tick is caught up by the next one.
 * Order matters: a session whose class ended more than 30 minutes ago moves OCCUPIED -> AWAITING -> UNVERIFIED in one run.
 */
export async function tick(deps: AttendanceDeps, now: Date): Promise<TickReport> {
  const { events, report } = await tx(deps.db, async (c) => {
    const events: LiveEvent[] = [];
    const touched = new Set<string>();

    const expired = await c.query<{ id: string }>(
      `UPDATE attendance_sessions SET status = 'EXPIRED'
       WHERE status = 'PENDING_SEAT' AND time_in < $1::timestamptz - interval '${PENDING_SEAT_MINUTES} minutes' RETURNING id`,
      [now],
    );

    const awaiting = await c.query<{ id: string; workstation_id: string | null }>(
      `UPDATE attendance_sessions s SET status = 'AWAITING_TIMEOUT'
       FROM class_schedules cs
       WHERE cs.id = s.schedule_id AND s.status = 'OCCUPIED' AND ${classEnd("s", "cs", "$2")} <= $1::timestamptz
       RETURNING s.id, s.workstation_id`,
      [now, deps.labTz],
    );
    const pcIds = awaiting.rows.map((r) => r.workstation_id).filter((id): id is string => !!id);
    if (pcIds.length) {
      const freed = await c.query("UPDATE workstations SET status = 'AVAILABLE' WHERE id = ANY($1::uuid[]) AND status = 'OCCUPIED' RETURNING id, lab_id, pc_number, status", [pcIds]);
      for (const pc of freed.rows) events.push({ event: "WORKSTATION_UPDATED", payload: pc });
    }

    const unverified = await c.query<{ id: string }>(
      `UPDATE attendance_sessions s SET status = 'UNVERIFIED_EXIT', review_status = 'PENDING_REVIEW'
       FROM class_schedules cs
       WHERE cs.id = s.schedule_id AND s.status = 'AWAITING_TIMEOUT'
         AND ${classEnd("s", "cs", "$2")} + interval '${GRACE_MINUTES} minutes' <= $1::timestamptz
       RETURNING s.id`,
      [now, deps.labTz],
    );

    for (const r of [...expired.rows, ...awaiting.rows, ...unverified.rows]) touched.add(r.id);
    for (const v of await loadViews(c, deps.labTz, [...touched])) events.push({ event: "SESSION_UPDATED", payload: { ...v } });
    return { events, report: { expired: expired.rowCount ?? 0, awaiting: awaiting.rowCount ?? 0, unverified: unverified.rowCount ?? 0 } };
  });
  events.forEach((e) => deps.events.emit(e));
  return report;
}
