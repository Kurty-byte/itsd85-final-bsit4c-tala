// Pure session / workstation state machine (docs/SPEC.md section 2). No React, no clock, no randomness:
// callers pass time and ids in, so every transition can be tested directly.
import type {
  AttendanceSession,
  KioskAckPayload,
  ReviewState,
  SmartLabState,
} from '../types/domain';
import { calculateHaversineMeters } from './geo';
import { normalizeRfidUid } from './crypto';
import { findActiveSchedule } from './schedule';

export const PENDING_SEAT_MINUTES = 10;
export const CADENCE_THRESHOLD_MS = 2000;

const freed = { status: 'AVAILABLE' as const, current_session_id: undefined, current_user_name: undefined };

export interface TapInput {
  kioskId: string;
  rawUid: string;
  nowMs: number;
  ignoreSchedule: boolean;
  newSessionId: string;
}

export function applyTap(prev: SmartLabState, input: TapInput): { state: SmartLabState; ack: KioskAckPayload } {
  const { kioskId, nowMs } = input;
  const normUid = normalizeRfidUid(input.rawUid);
  const record = { kioskId, rfidUid: normUid, timestampMs: nowMs };
  const done = (ack: KioskAckPayload, patch: Partial<SmartLabState> = {}) => ({
    ack,
    state: { ...prev, ...patch, lastKioskAck: ack, lastTapRecord: record },
  });

  const lab = prev.labs.find((l) => l.kiosk_id === kioskId);
  if (!lab || lab.is_active === false) {
    return done({
      status: 'NO_SCHEDULE',
      student_name: 'NO ACTIVE CLASS',
      lcd_line_1: lab ? 'LAB INACTIVE' : 'UNKNOWN KIOSK',
      lcd_line_2: 'CONTACT CUSTODIAN',
      beep_pattern: 'ERROR_TRIPLE',
    });
  }

  // 1. Active schedule for this lab
  const activeSched = input.ignoreSchedule
    ? prev.schedules.find((s) => s.lab_id === lab.id)
    : findActiveSchedule(prev.schedules, lab.id, nowMs);
  if (!activeSched) {
    return done({
      status: 'NO_SCHEDULE',
      student_name: 'NO ACTIVE CLASS',
      lcd_line_1: 'NO ACTIVE CLASS',
      lcd_line_2: 'SCHEDULE VACANT',
      beep_pattern: 'ERROR_TRIPLE',
    });
  }

  // 2. Identify user by RFID UID
  const student = prev.users.find(
    (u) => u.rfid_uid_hash && normalizeRfidUid(u.rfid_uid_hash) === normUid,
  );
  if (!student) {
    return done({
      status: 'INVALID_CARD',
      student_name: 'UNKNOWN CARD',
      lcd_line_1: 'ACCESS DENIED',
      lcd_line_2: 'UNREGISTERED UID',
      beep_pattern: 'ERROR_TRIPLE',
    });
  }

  if (student.is_active === false) {
    return done({
      status: 'INVALID_CARD',
      student_name: 'INACTIVE CARD',
      lcd_line_1: 'ACCESS DENIED',
      lcd_line_2: 'ACCOUNT INACTIVE',
      beep_pattern: 'ERROR_TRIPLE',
    });
  }

  // Student name formatted for 16x2 LCD (e.g. "Velasco, K.")
  const nameParts = student.full_name.split(' ');
  const lcdName = `${nameParts[nameParts.length - 1]}, ${nameParts[0].charAt(0)}.`;

  // 3. Existing active session
  const idx = prev.sessions.findIndex(
    (s) =>
      s.user_id === student.id &&
      (s.status === 'PENDING_SEAT' || s.status === 'OCCUPIED' || s.status === 'AWAITING_TIMEOUT'),
  );

  if (idx !== -1) {
    const session = prev.sessions[idx];
    const withSession = (updated: AttendanceSession) => {
      const sessions = [...prev.sessions];
      sessions[idx] = updated;
      return sessions;
    };

    if (session.status === 'PENDING_SEAT') {
      const elapsedMins = (nowMs - new Date(session.time_in).getTime()) / 60000;
      if (elapsedMins <= PENDING_SEAT_MINUTES) {
        // Idempotent re-tap: re-confirm check-in, never log out
        return done({
          status: 'ALREADY_CHECKED_IN',
          student_name: lcdName,
          lcd_line_1: 'ALREADY CHECKED IN',
          lcd_line_2: 'CLAIM PC VIA QR',
          beep_pattern: 'SHORT_DOUBLE',
        });
      }
      // Door tap after 10 min without ever claiming a PC
      return done(
        {
          status: 'CHECKED_OUT',
          student_name: lcdName,
          lcd_line_1: 'UNCLAIMED EXIT',
          lcd_line_2: 'FLAGGED FOR REVIEW',
          beep_pattern: 'ERROR_TRIPLE',
        },
        {
          sessions: withSession({
            ...session,
            status: 'UNVERIFIED_EXIT',
            time_out: new Date(nowMs).toISOString(),
            is_flagged: true,
            flag_reason: 'UNCLAIMED_SEAT_EXIT',
            review_status: 'PENDING_REVIEW',
          }),
        },
      );
    }

    if (session.status === 'OCCUPIED') {
      // Normal door tap-out frees the PC
      return done(
        {
          status: 'CHECKED_OUT',
          student_name: lcdName,
          lcd_line_1: 'CHECKED OUT',
          lcd_line_2: 'HAVE A GREAT DAY',
          beep_pattern: 'LONG_DOUBLE',
        },
        {
          sessions: withSession({ ...session, status: 'COMPLETED', time_out: new Date(nowMs).toISOString() }),
          workstations: prev.workstations.map((ws) =>
            ws.id === session.workstation_id ? { ...ws, ...freed } : ws,
          ),
        },
      );
    }

    // AWAITING_TIMEOUT: tap-out inside the grace window
    return done(
      {
        status: 'CHECKED_OUT',
        student_name: lcdName,
        lcd_line_1: 'CHECKED OUT (GRACE)',
        lcd_line_2: 'ATTENDANCE SAVED',
        beep_pattern: 'LONG_DOUBLE',
      },
      { sessions: withSession({ ...session, status: 'COMPLETED', time_out: new Date(nowMs).toISOString() }) },
    );
  }

  // 4. New tap-in. Anti-proxy cadence: distinct card on the same kiosk within 2000 ms
  let isFlagged = false;
  let flagReason: string | undefined;
  let reviewStatus: ReviewState = 'NONE';
  let cadenceDeltaMs: number | undefined;

  if (prev.lastTapRecord && prev.lastTapRecord.kioskId === kioskId) {
    const delta = nowMs - prev.lastTapRecord.timestampMs;
    if (delta >= 0 && delta < CADENCE_THRESHOLD_MS && prev.lastTapRecord.rfidUid !== normUid) {
      isFlagged = true;
      flagReason = 'RAPID_CADENCE_PROXY';
      reviewStatus = 'PENDING_REVIEW';
      cadenceDeltaMs = delta;
    }
  }

  // Roster check: a non-empty roster that excludes the student flags the tap, never blocks it.
  // A cadence flag already set keeps priority (one flag_reason per session).
  const roster = prev.enrollments.filter((e) => e.schedule_id === activeSched.id);
  if (!isFlagged && roster.length > 0 && !roster.some((e) => e.user_id === student.id)) {
    isFlagged = true;
    flagReason = 'NOT_ON_ROSTER';
    reviewStatus = 'PENDING_REVIEW';
  }

  const newSession: AttendanceSession = {
    id: input.newSessionId,
    user_id: student.id,
    user_name: student.full_name,
    student_id: student.student_id,
    schedule_id: activeSched.id,
    subject_code: activeSched.subject_code,
    lab_id: lab.id,
    room_name: lab.room_name,
    time_in: new Date(nowMs).toISOString(),
    status: 'PENDING_SEAT',
    is_flagged: isFlagged,
    flag_reason: flagReason,
    review_status: reviewStatus,
    cadence_delta_ms: cadenceDeltaMs,
  };

  return done(
    {
      status: 'CHECKED_IN',
      student_name: lcdName,
      lcd_line_1: 'CHECKED IN',
      lcd_line_2: 'SCAN PC QR CODE',
      beep_pattern: 'SHORT_DOUBLE',
    },
    { sessions: [newSession, ...prev.sessions] },
  );
}

export type MachineResult = { ok: true; state: SmartLabState } | { ok: false; error: string };

// Geofence flag is orthogonal to status: keep an earlier flag, otherwise set the geofence one.
function geofenceFlags(session: AttendanceSession, breached: boolean, reason: string) {
  const reviewStatus: ReviewState =
    session.review_status !== 'NONE' ? session.review_status : breached ? 'PENDING_REVIEW' : 'NONE';
  return {
    is_flagged: session.is_flagged || breached,
    flag_reason: session.flag_reason || (breached ? reason : undefined),
    review_status: reviewStatus,
  };
}

export function applyClaim(
  prev: SmartLabState,
  sessionId: string,
  qrToken: string,
  lat: number,
  lng: number,
): MachineResult {
  const session = prev.sessions.find((s) => s.id === sessionId);
  if (!session) return { ok: false, error: 'Session not found' };

  const workstation = prev.workstations.find((w) => w.qr_token === qrToken);
  if (!workstation) return { ok: false, error: 'Invalid workstation QR token' };
  if (workstation.status === 'OCCUPIED') {
    return { ok: false, error: `PC-${workstation.pc_number} is already occupied by another student` };
  }
  if (workstation.status === 'MAINTENANCE') {
    return { ok: false, error: `PC-${workstation.pc_number} is currently under maintenance` };
  }

  const lab = prev.labs.find((l) => l.id === workstation.lab_id) || prev.labs[0];
  const distanceM = calculateHaversineMeters(lat, lng, lab.location_lat, lab.location_lng);
  const breached = distanceM > lab.geofence_radius_m;

  const updatedSession: AttendanceSession = {
    ...session,
    workstation_id: workstation.id,
    pc_number: workstation.pc_number,
    claim_lat: lat,
    claim_lng: lng,
    distance_m: distanceM,
    status: 'OCCUPIED',
    ...geofenceFlags(session, breached, 'GEOFENCE_CLAIM_EXCEEDED'),
  };

  return {
    ok: true,
    state: {
      ...prev,
      sessions: prev.sessions.map((s) => (s.id === session.id ? updatedSession : s)),
      workstations: prev.workstations.map((ws) =>
        ws.id === workstation.id
          ? { ...ws, status: 'OCCUPIED' as const, current_session_id: session.id, current_user_name: session.user_name }
          : ws,
      ),
    },
  };
}

export function applyRemoteTimeout(
  prev: SmartLabState,
  sessionId: string,
  lat: number,
  lng: number,
  nowMs: number,
): MachineResult {
  const session = prev.sessions.find((s) => s.id === sessionId);
  if (!session) return { ok: false, error: 'Session not found' };
  if (session.status !== 'AWAITING_TIMEOUT') {
    return { ok: false, error: 'Remote time-out is only allowed during the Awaiting Time-Out grace window' };
  }

  const lab = prev.labs.find((l) => l.id === session.lab_id) || prev.labs[0];
  const distanceM = calculateHaversineMeters(lat, lng, lab.location_lat, lab.location_lng);
  const breached = distanceM > lab.geofence_radius_m;

  const updatedSession: AttendanceSession = {
    ...session,
    time_out: new Date(nowMs).toISOString(),
    timeout_lat: lat,
    timeout_lng: lng,
    status: 'COMPLETED',
    distance_m: distanceM,
    ...geofenceFlags(session, breached, 'GEOFENCE_TIMEOUT_EXCEEDED'),
  };

  return {
    ok: true,
    state: { ...prev, sessions: prev.sessions.map((s) => (s.id === session.id ? updatedSession : s)) },
  };
}

export function applyReview(
  prev: SmartLabState,
  sessionId: string,
  newReviewStatus: 'APPROVED' | 'REJECTED',
  overrideWorkstationId?: string,
): SmartLabState {
  const session = prev.sessions.find((s) => s.id === sessionId);
  if (!session) return prev;

  let workstations = prev.workstations;
  let pcNumber = session.pc_number;
  let workstationId = session.workstation_id;

  if (overrideWorkstationId && overrideWorkstationId !== session.workstation_id) {
    const target = prev.workstations.find((w) => w.id === overrideWorkstationId);
    if (target) {
      workstations = prev.workstations.map((w) => {
        if (w.id === session.workstation_id) return { ...w, ...freed };
        if (w.id === target.id) {
          return { ...w, status: 'OCCUPIED' as const, current_session_id: session.id, current_user_name: session.user_name };
        }
        return w;
      });
      pcNumber = target.pc_number;
      workstationId = target.id;
    }
  }

  return {
    ...prev,
    sessions: prev.sessions.map((s) =>
      s.id === session.id
        ? { ...session, workstation_id: workstationId, pc_number: pcNumber, review_status: newReviewStatus }
        : s,
    ),
    workstations,
  };
}

export type TickerAction = 'expire_pending_10m' | 'class_end_release' | 'expire_grace_30m';

// The simulator triggers these on demand, so they act on every matching session (no per-session clock check).
export function applyTicker(prev: SmartLabState, action: TickerAction): SmartLabState {
  if (action === 'expire_pending_10m') {
    return {
      ...prev,
      sessions: prev.sessions.map((s) => (s.status === 'PENDING_SEAT' ? { ...s, status: 'EXPIRED' as const } : s)),
    };
  }
  if (action === 'class_end_release') {
    return {
      ...prev,
      sessions: prev.sessions.map((s) =>
        s.status === 'OCCUPIED' ? { ...s, status: 'AWAITING_TIMEOUT' as const } : s,
      ),
      workstations: prev.workstations.map((ws) => (ws.status === 'OCCUPIED' ? { ...ws, ...freed } : ws)),
    };
  }
  return {
    ...prev,
    sessions: prev.sessions.map((s) =>
      s.status === 'AWAITING_TIMEOUT'
        ? {
            ...s,
            status: 'UNVERIFIED_EXIT' as const,
            is_flagged: true,
            flag_reason: s.flag_reason || 'GRACE_TIMEOUT_EXPIRED',
            review_status: 'PENDING_REVIEW' as const,
          }
        : s,
    ),
  };
}
