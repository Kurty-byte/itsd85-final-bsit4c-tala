import type pg from "pg";
import { bulk } from "../db/bulk.js";
import { tx } from "../db/tx.js";
import type { LiveEvent } from "../shared/events.js";
import type { Principal } from "../shared/principal.js";
import { fail, ok, type Failure, type Result } from "../shared/result.js";
import { haversineMeters, round2 } from "./geo.js";
import { loadViews, logAttempt } from "./sql.js";
import type { AttendanceDeps, ReviewState, SessionView } from "./types.js";

type R = Promise<Result<SessionView, Failure>>;

interface Lab {
  lab_id: string;
  kiosk_id: string | null;
  lat: number;
  lng: number;
  radius: number;
}

const LAB_COLUMNS = `cs.lab_id, l.kiosk_id, l.location_lat::float8 AS lat, l.location_lng::float8 AS lng, l.geofence_radius_m::float8 AS radius`;
const SESSION_JOIN = `FROM attendance_sessions s JOIN class_schedules cs ON cs.id = s.schedule_id JOIN laboratories l ON l.id = cs.lab_id`;

/** Runs fn in a transaction and emits its events only after COMMIT. */
async function withEvents(deps: AttendanceDeps, fn: (c: pg.PoolClient, events: LiveEvent[]) => R): R {
  const events: LiveEvent[] = [];
  const result = await tx(deps.db, (c) => fn(c, events));
  events.forEach((e) => deps.events.emit(e));
  return result;
}

async function emitView(deps: AttendanceDeps, c: pg.PoolClient, id: string, events: LiveEvent[]): Promise<SessionView> {
  const [view] = await loadViews(c, deps.labTz, [id]);
  events.push({ event: "SESSION_UPDATED", payload: { ...view } });
  return view;
}

/** Student QR seat claim: PENDING_SEAT -> OCCUPIED (SPEC rule 2). */
export function claimSeat(deps: AttendanceDeps, who: Principal, sessionId: string, input: { qrToken: string; lat: number; lng: number }): R {
  return withEvents(deps, async (c, events) => {
    const s = (
      await c.query<{ user_id: string; status: string } & Lab>(
        `SELECT s.user_id, s.status, ${LAB_COLUMNS} ${SESSION_JOIN} WHERE s.id = $1 FOR UPDATE OF s`,
        [sessionId],
      )
    ).rows[0];
    if (!s) return fail("NOT_FOUND", "session not found");
    if (s.user_id !== who.id) return fail("FORBIDDEN", "not your session");
    if (s.status !== "PENDING_SEAT") return fail("INVALID_STATE", "session is not waiting for a seat");

    // The row lock on the PC makes the availability check reliable; the partial unique index is the backstop.
    const pc = (await c.query<{ id: string; lab_id: string; status: string }>("SELECT id, lab_id, status FROM workstations WHERE qr_token = $1 FOR UPDATE", [input.qrToken])).rows[0];
    if (!pc || pc.lab_id !== s.lab_id) return fail("INVALID_QR", "unknown QR code");

    const now = deps.clock.now();
    const distance = round2(haversineMeters(input.lat, input.lng, s.lat, s.lng));
    if (distance > s.radius) {
      await logAttempt(c, s, "QR_CLAIM", now, distance, { outcome: "BLOCKED", session_id: sessionId, workstation_id: pc.id });
      return fail("OUT_OF_GEOFENCE", "you are too far from the laboratory", { distance_m: distance });
    }
    if (pc.status !== "AVAILABLE") return fail("WORKSTATION_UNAVAILABLE", "this PC is not available");

    const taken = await c.query<{ id: string; lab_id: string; pc_number: number; status: string }>(
      "UPDATE workstations SET status = 'OCCUPIED' WHERE id = $1 AND status = 'AVAILABLE' RETURNING id, lab_id, pc_number, status",
      [pc.id],
    );
    if (!taken.rowCount) return fail("WORKSTATION_UNAVAILABLE", "this PC is not available");
    await c.query("UPDATE attendance_sessions SET status = 'OCCUPIED', workstation_id = $2, claim_lat = $3, claim_lng = $4 WHERE id = $1", [sessionId, pc.id, input.lat, input.lng]);
    await logAttempt(c, s, "QR_CLAIM", now, distance, { outcome: "OK", session_id: sessionId, workstation_id: pc.id });

    events.push({ event: "WORKSTATION_UPDATED", payload: taken.rows[0] });
    return ok(await emitView(deps, c, sessionId, events));
  });
}

/** Student remote time-out inside the grace window: AWAITING_TIMEOUT -> COMPLETED (SPEC rule 6). */
export function remoteTimeout(deps: AttendanceDeps, who: Principal, sessionId: string, input: { lat: number; lng: number }): R {
  return withEvents(deps, async (c, events) => {
    const s = (
      await c.query<{ user_id: string; status: string } & Lab>(`SELECT s.user_id, s.status, ${LAB_COLUMNS} ${SESSION_JOIN} WHERE s.id = $1 FOR UPDATE OF s`, [sessionId])
    ).rows[0];
    if (!s) return fail("NOT_FOUND", "session not found");
    if (s.user_id !== who.id) return fail("FORBIDDEN", "not your session");
    if (s.status !== "AWAITING_TIMEOUT") return fail("INVALID_STATE", "session is not awaiting time-out");

    const now = deps.clock.now();
    const distance = round2(haversineMeters(input.lat, input.lng, s.lat, s.lng));
    if (distance > s.radius) {
      await logAttempt(c, s, "REMOTE_TIMEOUT", now, distance, { outcome: "BLOCKED", session_id: sessionId });
      return fail("OUT_OF_GEOFENCE", "you are too far from the laboratory", { distance_m: distance });
    }
    await c.query("UPDATE attendance_sessions SET status = 'COMPLETED', time_out = $2, timeout_lat = $3, timeout_lng = $4 WHERE id = $1", [sessionId, now, input.lat, input.lng]);
    await logAttempt(c, s, "REMOTE_TIMEOUT", now, distance, { outcome: "OK", session_id: sessionId });
    return ok(await emitView(deps, c, sessionId, events));
  });
}

/** Owning instructor, or any custodian when `custodianAllowed`. */
async function loadOwned(c: pg.PoolClient, who: Principal, sessionId: string, custodianAllowed: boolean) {
  const s = (
    await c.query<{ status: string; instructor_id: string }>("SELECT s.status, cs.instructor_id FROM attendance_sessions s JOIN class_schedules cs ON cs.id = s.schedule_id WHERE s.id = $1 FOR UPDATE OF s", [sessionId])
  ).rows[0];
  if (!s) return fail("NOT_FOUND", "session not found");
  const allowed = (who.role === "INSTRUCTOR" && s.instructor_id === who.id) || (custodianAllowed && who.role === "CUSTODIAN");
  return allowed ? ok(s) : fail("FORBIDDEN", "not allowed to change this session");
}

type Decision = Extract<ReviewState, "APPROVED" | "REJECTED">;
type Result3 = "PRESENT" | "LATE" | "ABSENT";

/** Approve or reject an UNVERIFIED_EXIT inside the caller's transaction. Rejecting also marks the student ABSENT (SPEC rule 12). */
async function reviewIn(deps: AttendanceDeps, c: pg.PoolClient, events: LiveEvent[], who: Principal, sessionId: string, decision: Decision) {
  const s = await loadOwned(c, who, sessionId, true);
  if (!s.ok) return s;
  if (s.value.status !== "UNVERIFIED_EXIT") return fail("INVALID_STATE", "only an UNVERIFIED_EXIT can be reviewed");
  await c.query("UPDATE attendance_sessions SET review_status = $2::review_state, result = CASE WHEN $2::review_state = 'REJECTED' THEN 'ABSENT'::attendance_result ELSE result END WHERE id = $1", [sessionId, decision]);
  return ok(await emitView(deps, c, sessionId, events));
}

/** Instructor override of PRESENT / LATE / ABSENT inside the caller's transaction; custodians cannot. */
async function setResultIn(deps: AttendanceDeps, c: pg.PoolClient, events: LiveEvent[], who: Principal, sessionId: string, result: Result3) {
  const s = await loadOwned(c, who, sessionId, false);
  if (!s.ok) return s;
  await c.query("UPDATE attendance_sessions SET result = $2 WHERE id = $1", [sessionId, result]);
  return ok(await emitView(deps, c, sessionId, events));
}

export const review = (deps: AttendanceDeps, who: Principal, sessionId: string, decision: Decision): R =>
  withEvents(deps, (c, events) => reviewIn(deps, c, events, who, sessionId, decision));

export const setResult = (deps: AttendanceDeps, who: Principal, sessionId: string, result: Result3): R =>
  withEvents(deps, (c, events) => setResultIn(deps, c, events, who, sessionId, result));

/** All-or-nothing review / result override for several sessions; events go out only after COMMIT. */
export async function bulkAction(
  deps: AttendanceDeps,
  who: Principal,
  input: { action: "instructor_review"; review_status: Decision; ids: string[] } | { action: "set_result"; result: Result3; ids: string[] },
): Promise<Result<number, Failure>> {
  const events: LiveEvent[] = [];
  const r = await bulk(deps.db, input.ids, (c, id) =>
    input.action === "instructor_review" ? reviewIn(deps, c, events, who, id, input.review_status) : setResultIn(deps, c, events, who, id, input.result),
  );
  if (!r.ok) return r;
  events.forEach((e) => deps.events.emit(e));
  return ok(r.value.length);
}
