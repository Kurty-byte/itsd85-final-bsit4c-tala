import type pg from "pg";
import type { SessionView } from "./types.js";

/** Local wall-clock instant of the class end for the day of `s.time_in`, as timestamptz. `tz` is a "$n" placeholder. */
export const classEnd = (s: string, cs: string, tz: string) => `(((${s}.time_in AT TIME ZONE ${tz})::date + ${cs}.end_time) AT TIME ZONE ${tz})`;

export const GRACE_MINUTES = 30;
export const EARLY_WINDOW_MIN = 15;
export const PENDING_SEAT_MINUTES = 10;

/** One row per session, in the shape clients see. `$1` must be the lab time zone. */
export const SESSION_VIEW = `
  SELECT s.id, s.user_id, u.full_name, u.student_id, s.schedule_id, sj.code AS subject_code, s.workstation_id, w.pc_number,
         s.time_in, s.time_out, s.status, s.result, s.notes, s.review_status,
         CASE WHEN s.status = 'AWAITING_TIMEOUT' THEN ${classEnd("s", "cs", "$1")} + interval '${GRACE_MINUTES} minutes' END AS grace_expires_at
  FROM attendance_sessions s
  JOIN users u ON u.id = s.user_id
  JOIN class_schedules cs ON cs.id = s.schedule_id
  JOIN subjects sj ON sj.id = cs.subject_id
  LEFT JOIN workstations w ON w.id = s.workstation_id`;

export async function loadViews(c: pg.Pool | pg.PoolClient, tz: string, ids: string[]): Promise<SessionView[]> {
  if (!ids.length) return [];
  return (await c.query<SessionView>(`${SESSION_VIEW} WHERE s.id = ANY($2::uuid[]) ORDER BY s.time_in`, [tz, ids])).rows;
}

// telemetry_logs.distance_m is numeric(8,2); farther attempts (> ~1000 km) must not crash the log.
const MAX_LOGGED_DISTANCE_M = 999_999.99;

/** Geofence attempts are logged without coordinates (RA 10173): outcome and distance only. */
export async function logAttempt(
  c: pg.PoolClient,
  lab: { kiosk_id: string | null; lab_id: string },
  event: "QR_CLAIM" | "REMOTE_TIMEOUT",
  recordedAt: Date,
  distance: number,
  payload: Record<string, unknown>,
) {
  await c.query("INSERT INTO telemetry_logs (kiosk_id, lab_id, event_type, payload, distance_m, recorded_at) VALUES ($1, $2, $3, $4, $5, $6)", [
    lab.kiosk_id,
    lab.lab_id,
    event,
    payload,
    Math.min(distance, MAX_LOGGED_DISTANCE_M),
    recordedAt,
  ]);
}
