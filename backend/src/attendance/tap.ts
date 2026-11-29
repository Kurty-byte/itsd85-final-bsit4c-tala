import type pg from "pg";
import { tx } from "../db/tx.js";
import { hashUid, maskUid, normalizeUid } from "../identity/rfid.js";
import type { LiveEvent } from "../shared/events.js";
import { acks, shortName } from "./acks.js";
import { decide, type SessionRow } from "./decide.js";
import { classEnd, EARLY_WINDOW_MIN, loadViews, PENDING_SEAT_MINUTES } from "./sql.js";
import type { Ack, AttendanceDeps, AttendanceResult, TapInput } from "./types.js";

const MIN = 60_000;
const CLOCK_SKEW_LIMIT_MS = 5 * MIN;

interface TapOutcome {
  ack: Ack;
  events: LiveEvent[];
}

const errMessage = (err: unknown) => (err instanceof Error ? err.message : "unknown");

/** One live tap in its own transaction. Never throws: a failure still yields an ack (rule 11). */
export async function tap(deps: AttendanceDeps, input: TapInput): Promise<Ack> {
  try {
    const { ack, events } = await tx(deps.db, (c) => tapInTx(deps, c, input));
    events.forEach((e) => deps.events.emit(e));
    return ack;
  } catch (err) {
    deps.log.warn({ kiosk: input.kioskId, reason: errMessage(err) }, "tap failed");
    return acks.failure();
  }
}

/** Offline batch: scans processed in recorded order, one short transaction each so a bad scan cannot sink the rest. */
export async function ingestBatch(deps: AttendanceDeps, kioskId: string, scans: { rfidUid: unknown; recordedAtMs: number }[]): Promise<Ack[]> {
  const sorted = [...scans].sort((a, b) => a.recordedAtMs - b.recordedAtMs);
  const acksOut: Ack[] = [];
  for (const s of sorted) {
    try {
      const out = await tx(deps.db, (c) => tapInTx(deps, c, { kioskId, rawUid: s.rfidUid, recordedAtMs: s.recordedAtMs, mode: "BATCH" }));
      acksOut.push(out.ack);
      out.events.forEach((e) => deps.events.emit(e));
    } catch (err) {
      deps.log.warn({ kiosk: kioskId, reason: errMessage(err) }, "batch scan failed");
      acksOut.push(acks.failure());
    }
  }
  return acksOut;
}

async function tapInTx(deps: AttendanceDeps, c: pg.PoolClient, input: TapInput): Promise<TapOutcome> {
  const { clock, log, rfidSecret, labTz } = deps;
  const uid = normalizeUid(input.rawUid);
  if (!uid) return { ack: acks.invalidCard("BAD CARD"), events: [] };

  const lab = (await c.query<{ id: string; is_active: boolean }>("SELECT id, is_active FROM laboratories WHERE kiosk_id = $1", [input.kioskId])).rows[0];
  if (!lab) {
    const known = await c.query("SELECT 1 FROM kiosks WHERE kiosk_id = $1", [input.kioskId]);
    return { ack: acks.noSchedule(known.rowCount ? "UNASSIGNED KIOSK" : "UNKNOWN KIOSK"), events: [] };
  }

  const uidHash = await hashUid(uid, rfidSecret);
  const recordedAt = new Date(input.recordedAtMs);
  const now = clock.now();
  // Live taps from a drifting kiosk clock are processed at server time; batch taps keep their recorded time.
  const skewed = input.mode === "LIVE" && Math.abs(recordedAt.getTime() - now.getTime()) > CLOCK_SKEW_LIMIT_MS;
  const t = skewed ? now : recordedAt;

  const version = deps.appVersion ?? "dev";
  // Rule 9: the unique index on (kiosk_id, uid_hash, recorded_at) decides, so concurrent duplicates are safe.
  const inserted = await c.query<{ id: string }>(
    `INSERT INTO telemetry_logs (kiosk_id, lab_id, event_type, payload, uid_hash, recorded_at)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (kiosk_id, uid_hash, recorded_at) WHERE uid_hash IS NOT NULL DO NOTHING
     RETURNING id`,
    [input.kioskId, lab.id, input.mode === "LIVE" ? "LIVE_TAP" : "OFFLINE_BATCH", { recorded_at_ms: input.recordedAtMs, version }, uidHash, recordedAt],
  );
  if (!inserted.rowCount) {
    const prev = await c.query<{ ack: Ack | null }>("SELECT ack FROM telemetry_logs WHERE kiosk_id = $1 AND uid_hash = $2 AND recorded_at = $3", [
      input.kioskId,
      uidHash,
      recordedAt,
    ]);
    log.info({ kiosk: input.kioskId, uid: maskUid(uid) }, "duplicate tap");
    return { ack: prev.rows[0]?.ack ?? acks.failure(), events: [] };
  }
  const telemetryId = inserted.rows[0].id;
  const events: LiveEvent[] = [];
  let resolvedUserId: string | undefined;
  const done = async (ack: Ack): Promise<TapOutcome> => {
    if (resolvedUserId) {
      await c.query("UPDATE telemetry_logs SET ack = $1, payload = payload || $2::jsonb WHERE id = $3", [
        JSON.stringify(ack),
        JSON.stringify({ user_id: resolvedUserId }),
        telemetryId,
      ]);
    } else {
      await c.query("UPDATE telemetry_logs SET ack = $1 WHERE id = $2", [JSON.stringify(ack), telemetryId]);
    }
    return { ack, events };
  };

  // FOR UPDATE serializes one student's concurrent taps.
  const user = (
    await c.query<{ id: string; f_name: string; l_name: string; role: string; is_active: boolean; rfid_blocked_at: Date | null }>(
      "SELECT id, f_name, l_name, role, is_active, rfid_blocked_at FROM users WHERE rfid_uid_hash = $1 FOR UPDATE",
      [uidHash],
    )
  ).rows[0];

  if (!lab.is_active) return done(acks.noSchedule("LAB INACTIVE"));
  if (!user) return done(acks.invalidCard("UNKNOWN CARD"));
  resolvedUserId = user.id;
  const name = shortName(user);
  if (!user.is_active) return done(acks.invalidCard("ACCOUNT INACTIVE", name));
  if (user.role === "CUSTODIAN") return done(acks.invalidCard("NOT PERMITTED", name));
  if (user.rfid_blocked_at) return done(acks.invalidCard("CARD BLOCKED", name));

  if (user.role === "INSTRUCTOR") {
    const rurAck = await tryRoomUseTap(c, lab.id, user.id, name, t, labTz);
    return done(rurAck ?? acks.noSchedule("NO ROOM REQUEST", name));
  }

  const sessions = (
    await c.query<SessionRow>(
      `SELECT s.id, s.status, s.time_in, s.workstation_id, s.notes, s.review_status, ${classEnd("s", "cs", "$2")} AS class_end
       FROM attendance_sessions s JOIN class_schedules cs ON cs.id = s.schedule_id
       WHERE s.user_id = $1 AND s.time_in <= $3::timestamptz AND s.time_in > $3::timestamptz - interval '1 day'
       ORDER BY s.time_in DESC
       FOR UPDATE OF s`,
      [user.id, labTz, t],
    )
  ).rows;

  const decision = decide(sessions, t);
  const touched: string[] = [];

  switch (decision.kind) {
    case "CLOSE": {
      const s = decision.session;
      // A rejected or approved review stands; only a still-pending one is cleared by the late proof of exit.
      await c.query(
        `UPDATE attendance_sessions
         SET status = 'COMPLETED', time_out = $2,
             review_status = CASE WHEN review_status = 'PENDING_REVIEW' THEN 'NONE'::review_state ELSE review_status END
         WHERE id = $1`,
        [s.id, t],
      );
      if (decision.freePc && s.workstation_id) await releasePc(c, s.workstation_id, events);
      touched.push(s.id);
      await pushViews(deps, c, touched, events);
      return done(acks.checkedOut(name));
    }

    case "CONFIRM":
      return done(acks.alreadyCheckedIn(name));

    case "UNCLAIMED_EXIT": {
      const s = decision.session;
      await c.query(
        `UPDATE attendance_sessions
         SET status = 'UNVERIFIED_EXIT', time_out = $2, review_status = 'PENDING_REVIEW', notes = array_append(notes, 'UNCLAIMED_SEAT_EXIT')
         WHERE id = $1`,
        [s.id, t],
      );
      await pushViews(deps, c, [s.id], events);
      return done(acks.checkedOut(name, "NO PC CLAIMED"));
    }

    case "TAP_IN": {
      // Class window: [start - 15 min, end) within the active semester (or as-of semester for offline batch taps).
      // On overlap the roster that has the student wins, else the later class.
      const semClause =
        input.mode === "BATCH"
          ? `AND (
               (sem.ended_at IS NOT NULL AND sem.created_at <= $3::timestamptz AND $3::timestamptz < sem.ended_at)
               OR (sem.is_active = TRUE AND NOT EXISTS (
                 SELECT 1 FROM semesters prev WHERE prev.ended_at IS NOT NULL AND prev.created_at <= $3::timestamptz AND $3::timestamptz < prev.ended_at
               ))
             )`
          : "AND sem.is_active = TRUE";
      const cls = (
        await c.query<{ id: string; start_at: Date; on_roster: boolean }>(
          `WITH x AS (SELECT $3::timestamptz AT TIME ZONE $2 AS lt)
           SELECT cs.id, ((x.lt::date + cs.start_time) AT TIME ZONE $2) AS start_at,
                  EXISTS (SELECT 1 FROM class_enrollments e WHERE e.schedule_id = cs.id AND e.user_id = $4) AS on_roster
           FROM class_schedules cs
           JOIN semesters sem ON sem.id = cs.semester_id, x
           WHERE cs.lab_id = $1 ${semClause} AND cs.day_of_week = EXTRACT(DOW FROM x.lt)::int
             AND x.lt >= (x.lt::date + cs.start_time) - interval '${EARLY_WINDOW_MIN} minutes'
             AND x.lt < (x.lt::date + cs.end_time)
           ORDER BY on_roster DESC, cs.start_time DESC
           LIMIT 1`,
          [lab.id, labTz, t, user.id],
        )
      ).rows[0];
      if (!cls) {
        const rurAck = await tryRoomUseTap(c, lab.id, user.id, name, t, labTz);
        if (rurAck) return done(rurAck);
        return done(acks.noSchedule("NO CLASS NOW", name));
      }
      // Rosters are required: a class is only open to the students listed on it.
      if (!cls.on_roster) return done(acks.noSchedule("NOT ON ROSTER", name));

      // Re-entry keeps the day's first result: a restroom break must not turn into LATE or ABSENT.
      const result = (await reentryResult(c, user.id, cls.id, t, labTz)) ?? classify(t, cls.start_at);

      const notes: string[] = [];
      if (skewed) notes.push("CLOCK_SKEW");

      // A batch tap-in already past the seat window goes in expired, so it cannot collide with a live PENDING_SEAT session.
      const status = input.mode === "BATCH" && now.getTime() - t.getTime() > PENDING_SEAT_MINUTES * MIN ? "EXPIRED" : "PENDING_SEAT";
      const created = await c.query<{ id: string }>(
        "INSERT INTO attendance_sessions (user_id, schedule_id, time_in, status, result, notes) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id",
        [user.id, cls.id, t, status, result, notes],
      );
      await pushViews(deps, c, [created.rows[0].id], events);
      return done(acks.checkedIn(name, result));
    }
  }
}

/** SPEC rule 12: PRESENT up to start + 10 min, LATE up to start + 30 min, ABSENT after. */
export function classify(t: Date, startAt: Date): AttendanceResult {
  const late = (t.getTime() - startAt.getTime()) / MIN;
  return late <= 10 ? "PRESENT" : late <= 30 ? "LATE" : "ABSENT";
}

/** Looks up the student's first session result for this class today in `labTz` (so breaks/re-entries keep it). */
export async function reentryResult(c: pg.PoolClient, userId: string, scheduleId: string, t: Date, labTz: string): Promise<AttendanceResult | null> {
  const first = (
    await c.query<{ result: AttendanceResult }>(
      `SELECT result FROM attendance_sessions
       WHERE user_id = $1 AND schedule_id = $2
         AND time_in >= (($3::timestamptz AT TIME ZONE $4)::date)::timestamp AT TIME ZONE $4
         AND time_in < ((($3::timestamptz AT TIME ZONE $4)::date + 1)::timestamp AT TIME ZONE $4)
       ORDER BY time_in LIMIT 1`,
      [userId, scheduleId, t, labTz],
    )
  ).rows[0];
  return first?.result ?? null;
}

async function releasePc(c: pg.PoolClient, workstationId: string, events: LiveEvent[]) {
  const { rows } = await c.query("UPDATE workstations SET status = 'AVAILABLE' WHERE id = $1 AND status = 'OCCUPIED' RETURNING id, lab_id, pc_number, status", [workstationId]);
  if (rows[0]) events.push({ event: "WORKSTATION_UPDATED", payload: rows[0] });
}

async function pushViews(deps: AttendanceDeps, c: pg.PoolClient, ids: string[], events: LiveEvent[]) {
  for (const view of await loadViews(c, deps.labTz, ids)) events.push({ event: "SESSION_UPDATED", payload: { ...view } });
}

async function tryRoomUseTap(
  c: pg.PoolClient,
  labId: string,
  userId: string,
  name: string,
  t: Date,
  labTz: string,
): Promise<Ack | null> {
  const req = (
    await c.query<{ id: string }>(
      `WITH x AS (SELECT $3::timestamptz AT TIME ZONE $4 AS lt)
       SELECT r.id
       FROM room_use_requests r, x
       WHERE r.lab_id = $1
         AND r.requester_id = $2
         AND r.status = 'APPROVED'
         AND r.request_date = x.lt::date
         AND x.lt >= (r.request_date + r.start_time) - interval '${EARLY_WINDOW_MIN} minutes'
         AND x.lt < (r.request_date + r.end_time)
       ORDER BY r.start_time DESC
       LIMIT 1`,
      [labId, userId, t, labTz],
    )
  ).rows[0];
  if (!req) return null;

  const open = (
    await c.query<{ id: string }>(
      "SELECT id FROM room_use_logs WHERE request_id = $1 AND user_id = $2 AND time_out IS NULL FOR UPDATE",
      [req.id, userId],
    )
  ).rows[0];
  if (open) {
    await c.query("UPDATE room_use_logs SET time_out = $2 WHERE id = $1", [open.id, t]);
    return acks.roomUseOut(name);
  }
  await c.query("INSERT INTO room_use_logs (request_id, user_id, time_in) VALUES ($1, $2, $3)", [req.id, userId, t]);
  return acks.roomUseIn(name);
}
