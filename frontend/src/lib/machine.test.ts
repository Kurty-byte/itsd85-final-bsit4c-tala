import { describe, expect, it } from 'vitest';
import type { AttendanceSession, SmartLabState } from '../types/domain';
import { applyClaim, applyRemoteTimeout, applyReview, applyTap, applyTicker } from './machine';

const MIN = 60_000;
// Monday 10:00 local, inside the 08:00-12:00 schedule below.
const T0 = new Date(2026, 10, 16, 10, 0, 0).getTime();
const LAB = { lat: 7.8596, lng: 125.0515 };
const INSIDE = { lat: LAB.lat, lng: LAB.lng };
const OUTSIDE = { lat: LAB.lat + 0.001, lng: LAB.lng }; // about 111 m away, radius is 50 m

function makeState(): SmartLabState {
  const student = (n: number) => ({
    id: `u${n}`,
    full_name: `First${n} Last${n}`,
    email: `u${n}@x.edu`,
    role: 'STUDENT' as const,
    student_id: `2026000${n}`,
    rfid_uid_hash: `04A1B2C${n}`,
    created_at: '2026-01-01T00:00:00Z',
  });
  const pc = (n: number) => ({
    id: `ws${n}`,
    lab_id: 'lab',
    pc_number: n,
    qr_token: `qr-${n}`,
    status: 'AVAILABLE' as const,
  });
  return {
    currentUser: null,
    users: [student(1), student(2), student(3)],
    labs: [
      { id: 'lab', kiosk_id: 'kiosk', room_name: 'Lab', location_lat: LAB.lat, location_lng: LAB.lng, geofence_radius_m: 50 },
    ],
    workstations: [pc(1), pc(2), pc(3)],
    enrollments: [],
    schedules: [
      { id: 'sch', instructor_id: 'i', lab_id: 'lab', subject_code: 'CISC', day_of_week: 1, start_time: '08:00', end_time: '12:00' },
    ],
    sessions: [],
    telemetryLogs: [],
    lastKioskAck: null,
    lastTapRecord: null,
    selectedLabId: 'lab',
  };
}

const tap = (s: SmartLabState, uid: string, nowMs: number, opts: { kiosk?: string; ignore?: boolean } = {}) =>
  applyTap(s, { kioskId: opts.kiosk ?? 'kiosk', rawUid: uid, nowMs, ignoreSchedule: opts.ignore ?? false, newSessionId: `s${s.sessions.length + 1}` });

const claimOk = (s: SmartLabState, id: string, token: string, at = INSIDE) => {
  const r = applyClaim(s, id, token, at.lat, at.lng);
  if (!r.ok) throw new Error(r.error);
  return r.state;
};

const sess = (s: SmartLabState, id: string): AttendanceSession => s.sessions.find((x) => x.id === id)!;
const ws = (s: SmartLabState, id: string) => s.workstations.find((x) => x.id === id)!;

describe('kiosk tap: check-in', () => {
  it('creates a PENDING_SEAT session inside the schedule window', () => {
    const { state, ack } = tap(makeState(), '04A1B2C1', T0);
    expect(ack.status).toBe('CHECKED_IN');
    expect(ack.student_name).toBe('Last1, F.');
    expect(state.sessions).toHaveLength(1);
    expect(state.sessions[0]).toMatchObject({ status: 'PENDING_SEAT', schedule_id: 'sch', is_flagged: false, review_status: 'NONE' });
  });

  it('matches the card after normalising case and separators', () => {
    expect(tap(makeState(), '04:a1:b2:c1', T0).ack.status).toBe('CHECKED_IN');
  });

  it('rejects an unknown card', () => {
    const { state, ack } = tap(makeState(), 'DEADBEEF', T0);
    expect(ack.status).toBe('INVALID_CARD');
    expect(state.sessions).toHaveLength(0);
  });

  it('answers NO_SCHEDULE outside the window, on another day, and at the exclusive end', () => {
    const s = makeState();
    expect(tap(s, '04A1B2C1', new Date(2026, 10, 16, 7, 59).getTime()).ack.status).toBe('NO_SCHEDULE');
    expect(tap(s, '04A1B2C1', new Date(2026, 10, 17, 10, 0).getTime()).ack.status).toBe('NO_SCHEDULE');
    expect(tap(s, '04A1B2C1', new Date(2026, 10, 16, 12, 0).getTime()).ack.status).toBe('NO_SCHEDULE');
    expect(tap(s, '04A1B2C1', new Date(2026, 10, 16, 8, 0).getTime()).ack.status).toBe('CHECKED_IN');
  });

  it('ignoreSchedule accepts any time', () => {
    const night = new Date(2026, 10, 17, 3, 0).getTime();
    expect(tap(makeState(), '04A1B2C1', night, { ignore: true }).ack.status).toBe('CHECKED_IN');
  });

  it('judges a late-flushed offline tap by when it happened, not when it arrived', () => {
    const s = makeState();
    expect(tap(s, '04A1B2C1', new Date(2026, 10, 16, 9, 0).getTime()).ack.status).toBe('CHECKED_IN');
  });
});

describe('kiosk tap: unknown or inactive kiosk, lab and user', () => {
  it('rejects an unknown kiosk instead of falling back to another lab', () => {
    const r = tap(makeState(), '04A1B2C1', T0, { kiosk: 'nope' });
    expect(r.ack).toMatchObject({ status: 'NO_SCHEDULE', lcd_line_1: 'UNKNOWN KIOSK' });
    expect(r.state.sessions).toHaveLength(0);
  });

  it('rejects taps on an inactive lab', () => {
    const s = makeState();
    s.labs[0].is_active = false;
    const r = tap(s, '04A1B2C1', T0);
    expect(r.ack).toMatchObject({ status: 'NO_SCHEDULE', lcd_line_1: 'LAB INACTIVE' });
    expect(r.state.sessions).toHaveLength(0);
  });

  it('rejects an inactive user with INVALID_CARD', () => {
    const s = makeState();
    s.users[0].is_active = false;
    const r = tap(s, '04A1B2C1', T0);
    expect(r.ack).toMatchObject({ status: 'INVALID_CARD', lcd_line_2: 'ACCOUNT INACTIVE' });
    expect(r.state.sessions).toHaveLength(0);
  });
});

describe('class roster check', () => {
  const withRoster = (...userIds: string[]) => {
    const s = makeState();
    s.enrollments = userIds.map((user_id) => ({ schedule_id: 'sch', user_id, enrolled_at: '2026-01-01T00:00:00Z' }));
    return s;
  };

  it('flags an off-roster student but still checks them in', () => {
    const r = tap(withRoster('u2'), '04A1B2C1', T0);
    expect(r.ack.status).toBe('CHECKED_IN');
    expect(r.state.sessions[0]).toMatchObject({
      status: 'PENDING_SEAT',
      is_flagged: true,
      flag_reason: 'NOT_ON_ROSTER',
      review_status: 'PENDING_REVIEW',
    });
  });

  it('does not flag a student who is on the roster', () => {
    expect(tap(withRoster('u1'), '04A1B2C1', T0).state.sessions[0].is_flagged).toBe(false);
  });

  it('an empty roster is an open class', () => {
    expect(tap(makeState(), '04A1B2C1', T0).state.sessions[0].is_flagged).toBe(false);
  });

  it('only the matched schedule roster counts', () => {
    const s = withRoster('u2');
    s.enrollments[0].schedule_id = 'other-schedule';
    expect(tap(s, '04A1B2C1', T0).state.sessions[0].is_flagged).toBe(false);
  });

  it('keeps the cadence flag when the tap is also off-roster', () => {
    let s = tap(withRoster('u1'), '04A1B2C1', T0).state;
    s = tap(s, '04A1B2C2', T0 + 500).state; // u2 is off-roster and too fast
    const flagged = s.sessions.find((x) => x.user_id === 'u2')!;
    expect(flagged.flag_reason).toBe('RAPID_CADENCE_PROXY');
  });
});

describe('kiosk tap: PENDING_SEAT re-taps (FR-01)', () => {
  const checkedIn = () => tap(makeState(), '04A1B2C1', T0).state;

  it('re-confirms check-in without logging out, up to and including 10 minutes', () => {
    for (const mins of [1, 10]) {
      const r = tap(checkedIn(), '04A1B2C1', T0 + mins * MIN);
      expect(r.ack.status).toBe('ALREADY_CHECKED_IN');
      expect(r.state.sessions).toHaveLength(1);
      expect(r.state.sessions[0].status).toBe('PENDING_SEAT');
    }
  });

  it('after 10 minutes a door tap becomes an unverified exit for review', () => {
    const r = tap(checkedIn(), '04A1B2C1', T0 + 10 * MIN + 1);
    expect(r.ack.status).toBe('CHECKED_OUT');
    expect(r.state.sessions[0]).toMatchObject({
      status: 'UNVERIFIED_EXIT',
      is_flagged: true,
      flag_reason: 'UNCLAIMED_SEAT_EXIT',
      review_status: 'PENDING_REVIEW',
    });
    expect(r.state.sessions[0].time_out).toBeDefined();
  });
});

describe('kiosk tap: tap-out is state-gated', () => {
  it('OCCUPIED door tap completes the session and frees the PC', () => {
    let s = tap(makeState(), '04A1B2C1', T0).state;
    s = claimOk(s, 's1', 'qr-1');
    const r = tap(s, '04A1B2C1', T0 + 30 * MIN);
    expect(r.ack.status).toBe('CHECKED_OUT');
    expect(sess(r.state, 's1').status).toBe('COMPLETED');
    expect(ws(r.state, 'ws1')).toMatchObject({ status: 'AVAILABLE', current_user_name: undefined });
  });

  it('AWAITING_TIMEOUT door tap completes the session', () => {
    let s = claimOk(tap(makeState(), '04A1B2C1', T0).state, 's1', 'qr-1');
    s = applyTicker(s, 'class_end_release');
    const r = tap(s, '04A1B2C1', T0 + 120 * MIN, { ignore: true });
    expect(r.ack.status).toBe('CHECKED_OUT');
    expect(sess(r.state, 's1').status).toBe('COMPLETED');
  });

  it('a finished student can check in again', () => {
    let s = claimOk(tap(makeState(), '04A1B2C1', T0).state, 's1', 'qr-1');
    s = tap(s, '04A1B2C1', T0 + 30 * MIN).state;
    const r = tap(s, '04A1B2C1', T0 + 40 * MIN);
    expect(r.ack.status).toBe('CHECKED_IN');
    expect(r.state.sessions).toHaveLength(2);
  });
});

describe('anti-proxy cadence heuristic (FR-02)', () => {
  const first = () => tap(makeState(), '04A1B2C1', T0).state;

  it('flags a different card on the same kiosk under 2000 ms', () => {
    const r = tap(first(), '04A1B2C2', T0 + 1999);
    const flagged = r.state.sessions.find((x) => x.user_id === 'u2')!;
    expect(flagged).toMatchObject({
      is_flagged: true,
      flag_reason: 'RAPID_CADENCE_PROXY',
      review_status: 'PENDING_REVIEW',
      cadence_delta_ms: 1999,
      status: 'PENDING_SEAT', // flag never blocks check-in
    });
  });

  it('does not flag at exactly 2000 ms, or on another kiosk', () => {
    expect(tap(first(), '04A1B2C2', T0 + 2000).state.sessions[0].is_flagged).toBe(false);
    const other = tap(first(), '04A1B2C2', T0 + 500, { kiosk: 'other-kiosk' });
    expect(other.state.sessions[0].is_flagged).toBe(false);
  });

  it('does not flag the same card checking in again right after checking out', () => {
    let s = claimOk(first(), 's1', 'qr-1');
    s = tap(s, '04A1B2C1', T0 + 1000).state; // door tap-out
    const r = tap(s, '04A1B2C1', T0 + 1500); // new tap-in 500 ms later, same card
    expect(r.ack.status).toBe('CHECKED_IN');
    expect(r.state.sessions[0].is_flagged).toBe(false);
  });
});

describe('QR claim + geofence (FR-03)', () => {
  const pending = () => tap(makeState(), '04A1B2C1', T0).state;

  it('inside the geofence: OCCUPIED, PC linked, no flag', () => {
    const s = claimOk(pending(), 's1', 'qr-2');
    expect(sess(s, 's1')).toMatchObject({ status: 'OCCUPIED', workstation_id: 'ws2', pc_number: 2, is_flagged: false, review_status: 'NONE' });
    expect(ws(s, 'ws2')).toMatchObject({ status: 'OCCUPIED', current_session_id: 's1', current_user_name: 'First1 Last1' });
  });

  it('outside the geofence: claim still succeeds but is flagged for review', () => {
    const s = claimOk(pending(), 's1', 'qr-1', OUTSIDE);
    expect(sess(s, 's1')).toMatchObject({ status: 'OCCUPIED', is_flagged: true, flag_reason: 'GEOFENCE_CLAIM_EXCEEDED', review_status: 'PENDING_REVIEW' });
    expect(sess(s, 's1').distance_m).toBeGreaterThan(50);
  });

  it('keeps an earlier cadence flag instead of overwriting it', () => {
    let s = tap(makeState(), '04A1B2C1', T0).state;
    s = tap(s, '04A1B2C2', T0 + 500).state;
    const flaggedId = s.sessions.find((x) => x.user_id === 'u2')!.id;
    s = claimOk(s, flaggedId, 'qr-1', OUTSIDE);
    expect(sess(s, flaggedId)).toMatchObject({ flag_reason: 'RAPID_CADENCE_PROXY', review_status: 'PENDING_REVIEW' });
  });

  it('rejects bad claims and leaves state untouched', () => {
    const s = pending();
    const bad = (id: string, token: string) => {
      const r = applyClaim(s, id, token, INSIDE.lat, INSIDE.lng);
      expect(r.ok).toBe(false);
      return r.ok ? '' : r.error;
    };
    expect(bad('nope', 'qr-1')).toMatch(/Session not found/);
    expect(bad('s1', 'nope')).toMatch(/Invalid workstation/);

    const occupied = { ...s, workstations: s.workstations.map((w) => (w.id === 'ws1' ? { ...w, status: 'OCCUPIED' as const } : w)) };
    const r1 = applyClaim(occupied, 's1', 'qr-1', INSIDE.lat, INSIDE.lng);
    expect(r1).toMatchObject({ ok: false });
    expect((r1 as { error: string }).error).toMatch(/already occupied/);

    const maint = { ...s, workstations: s.workstations.map((w) => (w.id === 'ws1' ? { ...w, status: 'MAINTENANCE' as const } : w)) };
    const r2 = applyClaim(maint, 's1', 'qr-1', INSIDE.lat, INSIDE.lng);
    expect((r2 as { error: string }).error).toMatch(/under maintenance/);
  });
});

describe('remote time-out (FR-04, FR-10)', () => {
  const awaiting = () => applyTicker(claimOk(tap(makeState(), '04A1B2C1', T0).state, 's1', 'qr-1'), 'class_end_release');

  it('is only allowed while AWAITING_TIMEOUT', () => {
    const occupied = claimOk(tap(makeState(), '04A1B2C1', T0).state, 's1', 'qr-1');
    expect(applyRemoteTimeout(occupied, 's1', INSIDE.lat, INSIDE.lng, T0)).toMatchObject({ ok: false });
    expect(applyRemoteTimeout(awaiting(), 'missing', INSIDE.lat, INSIDE.lng, T0)).toMatchObject({ ok: false });
  });

  it('inside the geofence completes the session cleanly', () => {
    const r = applyRemoteTimeout(awaiting(), 's1', INSIDE.lat, INSIDE.lng, T0 + 180 * MIN);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(sess(r.state, 's1')).toMatchObject({ status: 'COMPLETED', is_flagged: false, timeout_lat: INSIDE.lat });
      expect(sess(r.state, 's1').time_out).toBe(new Date(T0 + 180 * MIN).toISOString());
    }
  });

  it('outside the geofence completes but flags GEOFENCE_TIMEOUT_EXCEEDED', () => {
    const r = applyRemoteTimeout(awaiting(), 's1', OUTSIDE.lat, OUTSIDE.lng, T0);
    expect(r.ok && sess(r.state, 's1')).toMatchObject({
      status: 'COMPLETED',
      is_flagged: true,
      flag_reason: 'GEOFENCE_TIMEOUT_EXCEEDED',
      review_status: 'PENDING_REVIEW',
    });
  });
});

describe('ticker steps (FR-04)', () => {
  it('expire_pending_10m expires only PENDING_SEAT sessions', () => {
    let s = tap(makeState(), '04A1B2C1', T0).state;
    s = tap(s, '04A1B2C2', T0 + 5000).state;
    s = claimOk(s, 's2', 'qr-1');
    s = applyTicker(s, 'expire_pending_10m');
    expect(sess(s, 's1').status).toBe('EXPIRED');
    expect(sess(s, 's2').status).toBe('OCCUPIED');
  });

  it('class_end_release frees OCCUPIED PCs and moves sessions to AWAITING_TIMEOUT', () => {
    let s = claimOk(tap(makeState(), '04A1B2C1', T0).state, 's1', 'qr-1');
    s = applyTicker(s, 'class_end_release');
    expect(sess(s, 's1').status).toBe('AWAITING_TIMEOUT');
    expect(ws(s, 'ws1')).toMatchObject({ status: 'AVAILABLE', current_session_id: undefined });
  });

  it('class_end_release leaves MAINTENANCE PCs alone', () => {
    const base = makeState();
    const s = applyTicker(
      { ...base, workstations: base.workstations.map((w) => (w.id === 'ws3' ? { ...w, status: 'MAINTENANCE' as const } : w)) },
      'class_end_release',
    );
    expect(ws(s, 'ws3').status).toBe('MAINTENANCE');
  });

  it('expire_grace_30m sends AWAITING_TIMEOUT to UNVERIFIED_EXIT for review, keeping an earlier flag reason', () => {
    let s = claimOk(tap(makeState(), '04A1B2C1', T0).state, 's1', 'qr-1');
    s = applyTicker(applyTicker(s, 'class_end_release'), 'expire_grace_30m');
    expect(sess(s, 's1')).toMatchObject({ status: 'UNVERIFIED_EXIT', is_flagged: true, flag_reason: 'GRACE_TIMEOUT_EXPIRED', review_status: 'PENDING_REVIEW' });

    let f = claimOk(tap(makeState(), '04A1B2C1', T0).state, 's1', 'qr-1', OUTSIDE);
    f = applyTicker(applyTicker(f, 'class_end_release'), 'expire_grace_30m');
    expect(sess(f, 's1').flag_reason).toBe('GEOFENCE_CLAIM_EXCEEDED');
  });
});

describe('instructor review (FR-07)', () => {
  const flagged = () => {
    let s = tap(makeState(), '04A1B2C1', T0).state;
    s = claimOk(s, 's1', 'qr-1', OUTSIDE);
    return s;
  };

  it('approve and reject set review_status and keep the flag and status', () => {
    const approved = sess(applyReview(flagged(), 's1', 'APPROVED'), 's1');
    expect(approved).toMatchObject({ review_status: 'APPROVED', is_flagged: true, status: 'OCCUPIED' });
    expect(sess(applyReview(flagged(), 's1', 'REJECTED'), 's1').review_status).toBe('REJECTED');
  });

  it('unknown session id changes nothing', () => {
    const s = flagged();
    expect(applyReview(s, 'nope', 'APPROVED')).toBe(s);
  });

  it('PC override frees the old PC and occupies the new one', () => {
    const s = applyReview(flagged(), 's1', 'APPROVED', 'ws3');
    expect(sess(s, 's1')).toMatchObject({ workstation_id: 'ws3', pc_number: 3 });
    expect(ws(s, 'ws1')).toMatchObject({ status: 'AVAILABLE', current_user_name: undefined });
    expect(ws(s, 'ws3')).toMatchObject({ status: 'OCCUPIED', current_session_id: 's1' });
  });
});

describe('full lifecycle', () => {
  it('tap, claim, class end, remote time-out', () => {
    let s = tap(makeState(), '04A1B2C1', T0).state;
    s = claimOk(s, 's1', 'qr-1');
    s = applyTicker(s, 'class_end_release');
    const r = applyRemoteTimeout(s, 's1', INSIDE.lat, INSIDE.lng, T0 + 150 * MIN);
    expect(r.ok && sess(r.state, 's1').status).toBe('COMPLETED');
    expect(r.ok && ws(r.state, 'ws1').status).toBe('AVAILABLE');
  });

  it('never mutates the input state', () => {
    const s = makeState();
    const frozen = JSON.stringify(s);
    tap(s, '04A1B2C1', T0);
    applyTicker(s, 'class_end_release');
    expect(JSON.stringify(s)).toBe(frozen);
  });
});
