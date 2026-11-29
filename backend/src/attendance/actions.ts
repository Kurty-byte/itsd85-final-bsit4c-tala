import type pg from "pg";
import { recordAudit } from "../audit/record.js";
import { bulk } from "../db/bulk.js";
import { tx } from "../db/tx.js";
import type { LiveEvent } from "../shared/events.js";
import type { Principal } from "../shared/principal.js";
import { fail, ok, type Failure, type Result } from "../shared/result.js";
import { haversineMeters, round2 } from "./geo.js";
import { EARLY_WINDOW_MIN, loadViews, logAttempt } from "./sql.js";
import { classify, reentryResult } from "./tap.js";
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

async function logAudit(
  c: pg.PoolClient,
  lab: { kiosk_id: string | null; lab_id: string },
  eventType: "MANUAL_OVERRIDE" | "PC_REASSIGNED",
  recordedAt: Date,
  payload: Record<string, unknown>,
) {
  await c.query(
    "INSERT INTO telemetry_logs (kiosk_id, lab_id, event_type, payload, recorded_at) VALUES ($1, $2, $3, $4, $5)",
    [lab.kiosk_id, lab.lab_id, eventType, payload, recordedAt],
  );
}

/** Student QR seat claim: PENDING_SEAT -> OCCUPIED (SPEC rule 2). */
export function claimSeat(deps: AttendanceDeps, who: Principal, sessionId: string, input: { qrToken: string; lat: number; lng: number; accuracyM?: number }): R {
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
    const trace = {
      session_id: sessionId,
      workstation_id: pc.id,
      user_id: who.id,
      version: deps.appVersion ?? "dev",
      ...(input.accuracyM !== undefined ? { accuracy_m: round2(input.accuracyM) } : {}),
    };
    if (distance > s.radius) {
      await logAttempt(c, s, "QR_CLAIM", now, distance, { outcome: "BLOCKED", ...trace });
      return fail("OUT_OF_GEOFENCE", "you are too far from the laboratory", { distance_m: distance });
    }
    if (pc.status !== "AVAILABLE") return fail("WORKSTATION_UNAVAILABLE", "this PC is not available");

    const taken = await c.query<{ id: string; lab_id: string; pc_number: number; status: string }>(
      "UPDATE workstations SET status = 'OCCUPIED' WHERE id = $1 AND status = 'AVAILABLE' RETURNING id, lab_id, pc_number, status",
      [pc.id],
    );
    if (!taken.rowCount) return fail("WORKSTATION_UNAVAILABLE", "this PC is not available");
    await c.query("UPDATE attendance_sessions SET status = 'OCCUPIED', workstation_id = $2, claim_lat = $3, claim_lng = $4 WHERE id = $1", [sessionId, pc.id, input.lat, input.lng]);
    await logAttempt(c, s, "QR_CLAIM", now, distance, { outcome: "OK", ...trace });

    events.push({ event: "WORKSTATION_UPDATED", payload: taken.rows[0] });
    return ok(await emitView(deps, c, sessionId, events));
  });
}

/** Student remote time-out inside the grace window: AWAITING_TIMEOUT -> COMPLETED (SPEC rule 6). */
export function remoteTimeout(deps: AttendanceDeps, who: Principal, sessionId: string, input: { lat: number; lng: number; accuracyM?: number }): R {
  return withEvents(deps, async (c, events) => {
    const s = (
      await c.query<{ user_id: string; status: string } & Lab>(`SELECT s.user_id, s.status, ${LAB_COLUMNS} ${SESSION_JOIN} WHERE s.id = $1 FOR UPDATE OF s`, [sessionId])
    ).rows[0];
    if (!s) return fail("NOT_FOUND", "session not found");
    if (s.user_id !== who.id) return fail("FORBIDDEN", "not your session");
    if (s.status !== "AWAITING_TIMEOUT") return fail("INVALID_STATE", "session is not awaiting time-out");

    const now = deps.clock.now();
    const distance = round2(haversineMeters(input.lat, input.lng, s.lat, s.lng));
    const trace = {
      session_id: sessionId,
      user_id: who.id,
      version: deps.appVersion ?? "dev",
      ...(input.accuracyM !== undefined ? { accuracy_m: round2(input.accuracyM) } : {}),
    };
    if (distance > s.radius) {
      await logAttempt(c, s, "REMOTE_TIMEOUT", now, distance, { outcome: "BLOCKED", ...trace });
      return fail("OUT_OF_GEOFENCE", "you are too far from the laboratory", { distance_m: distance });
    }
    await c.query("UPDATE attendance_sessions SET status = 'COMPLETED', time_out = $2, timeout_lat = $3, timeout_lng = $4 WHERE id = $1", [sessionId, now, input.lat, input.lng]);
    await logAttempt(c, s, "REMOTE_TIMEOUT", now, distance, { outcome: "OK", ...trace });
    return ok(await emitView(deps, c, sessionId, events));
  });
}

/** Owning instructor, or any custodian when `custodianAllowed`. */
async function loadOwned(c: pg.PoolClient, who: Principal, sessionId: string, custodianAllowed: boolean) {
  const s = (
    await c.query<{ status: string; user_id: string; result: Result3; instructor_id: string; workstation_id: string | null; lab_id: string; kiosk_id: string | null }>(
      `SELECT s.status, s.user_id, s.result, cs.instructor_id, s.workstation_id, cs.lab_id, l.kiosk_id
       ${SESSION_JOIN}
       WHERE s.id = $1 FOR UPDATE OF s`,
      [sessionId],
    )
  ).rows[0];
  if (!s) return fail("NOT_FOUND", "session not found");
  const allowed = (who.role === "INSTRUCTOR" && s.instructor_id === who.id) || (custodianAllowed && who.role === "CUSTODIAN");
  return allowed ? ok(s) : fail("FORBIDDEN", "not allowed to change this session");
}

/**
 * 1-step Manual Check-In (SPEC rule 15): owning INSTRUCTOR or CUSTODIAN.
 * Leaves PC blank -> PENDING_SEAT (MANUAL_CHECKIN); picks an AVAILABLE PC -> OCCUPIED (MANUAL_CHECKIN, MANUAL_SEAT).
 */
export function manualCheckIn(
  deps: AttendanceDeps,
  who: Principal,
  input: { scheduleId: string; userId: string; workstationId?: string | null },
): R {
  return withEvents(deps, async (c, events) => {
    const now = deps.clock.now();
    const sched = (
      await c.query<{
        id: string;
        instructor_id: string;
        lab_id: string;
        kiosk_id: string | null;
        lab_active: boolean;
        sem_active: boolean;
        in_window: boolean;
        start_at: Date;
      }>(
        `WITH x AS (SELECT $2::timestamptz AT TIME ZONE $3 AS lt)
         SELECT cs.id, cs.instructor_id, cs.lab_id, l.kiosk_id, l.is_active AS lab_active, sem.is_active AS sem_active,
                (cs.day_of_week = EXTRACT(DOW FROM x.lt)::int
                 AND x.lt >= (x.lt::date + cs.start_time) - interval '${EARLY_WINDOW_MIN} minutes'
                 AND x.lt < (x.lt::date + cs.end_time)) AS in_window,
                ((x.lt::date + cs.start_time) AT TIME ZONE $3) AS start_at
         FROM class_schedules cs
         JOIN semesters sem ON sem.id = cs.semester_id
         JOIN laboratories l ON l.id = cs.lab_id, x
         WHERE cs.id = $1`,
        [input.scheduleId, now, deps.labTz],
      )
    ).rows[0];

    if (!sched) return fail("NOT_FOUND", "schedule not found");
    const allowed = who.role === "CUSTODIAN" || (who.role === "INSTRUCTOR" && sched.instructor_id === who.id);
    if (!allowed) return fail("FORBIDDEN", "not allowed to check in students for this class");
    if (!sched.sem_active) return fail("SCHEDULE_ARCHIVED", "cannot manually check in to an archived-semester schedule");
    if (!sched.lab_active) return fail("LAB_INACTIVE", "laboratory is inactive");
    if (!sched.in_window) return fail("OUTSIDE_CLASS_WINDOW", "manual check-in is only allowed during the active class window");

    // Lock the student row to serialize concurrent check-ins.
    const student = (
      await c.query<{ id: string; role: string; is_active: boolean }>(
        "SELECT id, role, is_active FROM users WHERE id = $1 FOR UPDATE",
        [input.userId],
      )
    ).rows[0];
    if (!student || student.role !== "STUDENT" || !student.is_active) {
      return fail("NOT_ON_ROSTER", "only active students on this class roster can be checked in");
    }

    const onRoster = await c.query(
      "SELECT 1 FROM class_enrollments WHERE schedule_id = $1 AND user_id = $2",
      [input.scheduleId, input.userId],
    );
    if (!onRoster.rowCount) return fail("NOT_ON_ROSTER", "student is not enrolled in this class schedule");

    const openSession = await c.query(
      "SELECT 1 FROM attendance_sessions WHERE user_id = $1 AND status IN ('PENDING_SEAT', 'OCCUPIED')",
      [input.userId],
    );
    if (openSession.rowCount) return fail("ALREADY_IN_SESSION", "student already has an active in-room session");

    const result = (await reentryResult(c, input.userId, input.scheduleId, now, deps.labTz)) ?? classify(now, sched.start_at);

    let workstationId: string | null = null;
    const notes = ["MANUAL_CHECKIN"];
    let status: "PENDING_SEAT" | "OCCUPIED" = "PENDING_SEAT";

    if (input.workstationId) {
      const pc = (
        await c.query<{ id: string; lab_id: string; status: string }>(
          "SELECT id, lab_id, status FROM workstations WHERE id = $1 FOR UPDATE",
          [input.workstationId],
        )
      ).rows[0];
      if (!pc || pc.lab_id !== sched.lab_id || pc.status !== "AVAILABLE") {
        return fail("WORKSTATION_UNAVAILABLE", "selected PC is not available in this laboratory");
      }
      const taken = await c.query<{ id: string; lab_id: string; pc_number: number; status: string }>(
        "UPDATE workstations SET status = 'OCCUPIED' WHERE id = $1 AND status = 'AVAILABLE' RETURNING id, lab_id, pc_number, status",
        [pc.id],
      );
      if (!taken.rowCount) return fail("WORKSTATION_UNAVAILABLE", "selected PC is not available");
      workstationId = pc.id;
      status = "OCCUPIED";
      notes.push("MANUAL_SEAT");
      events.push({ event: "WORKSTATION_UPDATED", payload: taken.rows[0] });
    }

    const created = await c.query<{ id: string }>(
      `INSERT INTO attendance_sessions (user_id, schedule_id, workstation_id, time_in, status, result, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [input.userId, input.scheduleId, workstationId, now, status, result, notes],
    );
    const sessionId = created.rows[0].id;
    await logAudit(c, sched, "MANUAL_OVERRIDE", now, {
      action: "manual_checkin",
      actor_id: who.id,
      session_id: sessionId,
      workstation_id: workstationId,
    });
    return ok(await emitView(deps, c, sessionId, events));
  });
}

/** Manual PC assignment for a PENDING_SEAT session (SPEC rule 15). */
export function manualSeat(deps: AttendanceDeps, who: Principal, sessionId: string, workstationId: string): R {
  return withEvents(deps, async (c, events) => {
    const owned = await loadOwned(c, who, sessionId, true);
    if (!owned.ok) return owned;
    const s = owned.value;
    if (s.status !== "PENDING_SEAT") return fail("INVALID_STATE", "session is not waiting for a seat");

    const pc = (
      await c.query<{ id: string; lab_id: string; status: string }>(
        "SELECT id, lab_id, status FROM workstations WHERE id = $1 FOR UPDATE",
        [workstationId],
      )
    ).rows[0];
    if (!pc || pc.lab_id !== s.lab_id || pc.status !== "AVAILABLE") {
      return fail("WORKSTATION_UNAVAILABLE", "selected PC is not available in this laboratory");
    }

    const taken = await c.query<{ id: string; lab_id: string; pc_number: number; status: string }>(
      "UPDATE workstations SET status = 'OCCUPIED' WHERE id = $1 AND status = 'AVAILABLE' RETURNING id, lab_id, pc_number, status",
      [pc.id],
    );
    if (!taken.rowCount) return fail("WORKSTATION_UNAVAILABLE", "selected PC is not available");

    await c.query(
      "UPDATE attendance_sessions SET status = 'OCCUPIED', workstation_id = $2, notes = array_append(notes, 'MANUAL_SEAT') WHERE id = $1",
      [sessionId, pc.id],
    );
    await logAudit(c, s, "MANUAL_OVERRIDE", deps.clock.now(), {
      action: "manual_seat",
      actor_id: who.id,
      session_id: sessionId,
      workstation_id: pc.id,
    });
    events.push({ event: "WORKSTATION_UPDATED", payload: taken.rows[0] });
    return ok(await emitView(deps, c, sessionId, events));
  });
}

/** Manual check-out for OCCUPIED or AWAITING_TIMEOUT sessions (SPEC rule 15). */
export function manualCheckout(deps: AttendanceDeps, who: Principal, sessionId: string): R {
  return withEvents(deps, async (c, events) => {
    const owned = await loadOwned(c, who, sessionId, true);
    if (!owned.ok) return owned;
    const s = owned.value;
    if (s.status !== "OCCUPIED" && s.status !== "AWAITING_TIMEOUT") {
      return fail("INVALID_STATE", "only OCCUPIED or AWAITING_TIMEOUT sessions can be checked out manually");
    }

    const now = deps.clock.now();
    await c.query(
      "UPDATE attendance_sessions SET status = 'COMPLETED', time_out = $2, notes = array_append(notes, 'MANUAL_CHECKOUT') WHERE id = $1",
      [sessionId, now],
    );
    if (s.status === "OCCUPIED" && s.workstation_id) {
      const freed = await c.query<{ id: string; lab_id: string; pc_number: number; status: string }>(
        "UPDATE workstations SET status = 'AVAILABLE' WHERE id = $1 AND status = 'OCCUPIED' RETURNING id, lab_id, pc_number, status",
        [s.workstation_id],
      );
      if (freed.rows[0]) events.push({ event: "WORKSTATION_UPDATED", payload: freed.rows[0] });
    }
    await logAudit(c, s, "MANUAL_OVERRIDE", now, {
      action: "manual_checkout",
      actor_id: who.id,
      session_id: sessionId,
      workstation_id: s.workstation_id,
    });
    return ok(await emitView(deps, c, sessionId, events));
  });
}

/** Direct mid-class PC reassignment (SPEC rule 16) with deterministic lock ordering and hardware audit. */
export function reassignPc(
  deps: AttendanceDeps,
  who: Principal,
  sessionId: string,
  input: { workstationId: string; markPreviousMaintenance?: boolean },
): R {
  return withEvents(deps, async (c, events) => {
    if (input.markPreviousMaintenance && who.role !== "CUSTODIAN") {
      return fail("FORBIDDEN", "only custodians can mark the previous PC as MAINTENANCE");
    }
    const owned = await loadOwned(c, who, sessionId, true);
    if (!owned.ok) return owned;
    const s = owned.value;
    if (s.status !== "OCCUPIED" || !s.workstation_id) return fail("INVALID_STATE", "only an OCCUPIED session can be reassigned");
    if (input.workstationId === s.workstation_id) return fail("WORKSTATION_UNAVAILABLE", "student is already seated at that PC");

    const lockIds = [s.workstation_id, input.workstationId].sort();
    const locked = (
      await c.query<{ id: string; lab_id: string; pc_number: number; status: string }>(
        "SELECT id, lab_id, pc_number, status FROM workstations WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE",
        [lockIds],
      )
    ).rows;
    const oldPc = locked.find((w) => w.id === s.workstation_id);
    const newPc = locked.find((w) => w.id === input.workstationId);
    if (!newPc || newPc.lab_id !== s.lab_id || newPc.status !== "AVAILABLE") {
      return fail("WORKSTATION_UNAVAILABLE", "target PC is not available in this laboratory");
    }

    const prevStatus = input.markPreviousMaintenance ? "MAINTENANCE" : "AVAILABLE";
    if (oldPc) {
      const updatedOld = (
        await c.query<{ id: string; lab_id: string; pc_number: number; status: string }>(
          "UPDATE workstations SET status = $2 WHERE id = $1 RETURNING id, lab_id, pc_number, status",
          [oldPc.id, prevStatus],
        )
      ).rows[0];
      if (updatedOld) events.push({ event: "WORKSTATION_UPDATED", payload: updatedOld });
    }
    const updatedNew = (
      await c.query<{ id: string; lab_id: string; pc_number: number; status: string }>(
        "UPDATE workstations SET status = 'OCCUPIED' WHERE id = $1 RETURNING id, lab_id, pc_number, status",
        [newPc.id],
      )
    ).rows[0];
    events.push({ event: "WORKSTATION_UPDATED", payload: updatedNew });

    await c.query(
      "UPDATE attendance_sessions SET workstation_id = $2, notes = array_append(notes, 'PC_REASSIGNED') WHERE id = $1",
      [sessionId, newPc.id],
    );
    await logAudit(c, s, "PC_REASSIGNED", deps.clock.now(), {
      session_id: sessionId,
      actor_id: who.id,
      from_workstation_id: s.workstation_id,
      to_workstation_id: newPc.id,
      previous_status: prevStatus,
    });
    return ok(await emitView(deps, c, sessionId, events));
  });
}

type Decision = Extract<ReviewState, "APPROVED" | "REJECTED">;
type Result3 = "PRESENT" | "LATE" | "ABSENT";

/** Approve or reject an UNVERIFIED_EXIT inside the caller's transaction. Rejecting also marks the student ABSENT (SPEC rule 12). */
async function reviewIn(deps: AttendanceDeps, c: pg.PoolClient, events: LiveEvent[], who: Principal, sessionId: string, decision: Decision) {
  const s = await loadOwned(c, who, sessionId, true);
  if (!s.ok) return s;
  if (s.value.status !== "UNVERIFIED_EXIT") return fail("INVALID_STATE", "only an UNVERIFIED_EXIT can be reviewed");
  const resultAfter: Result3 = decision === "REJECTED" ? "ABSENT" : s.value.result;
  await c.query("UPDATE attendance_sessions SET review_status = $2::review_state, result = CASE WHEN $2::review_state = 'REJECTED' THEN 'ABSENT'::attendance_result ELSE result END WHERE id = $1", [sessionId, decision]);
  await recordAudit(c, who, {
    action: "SESSION_REVIEWED",
    target_type: "attendance_session",
    target_id: sessionId,
    target_label: null,
    details: { student_id: s.value.user_id, decision, result_after: resultAfter },
  });
  return ok(await emitView(deps, c, sessionId, events));
}

/** Instructor override of PRESENT / LATE / ABSENT inside the caller's transaction; custodians cannot. */
async function setResultIn(deps: AttendanceDeps, c: pg.PoolClient, events: LiveEvent[], who: Principal, sessionId: string, result: Result3) {
  const s = await loadOwned(c, who, sessionId, false);
  if (!s.ok) return s;
  await c.query("UPDATE attendance_sessions SET result = $2 WHERE id = $1", [sessionId, result]);
  await recordAudit(c, who, {
    action: "RESULT_OVERRIDDEN",
    target_type: "attendance_session",
    target_id: sessionId,
    target_label: null,
    details: { student_id: s.value.user_id, from: s.value.result, to: result },
  });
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
