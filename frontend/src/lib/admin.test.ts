import { describe, expect, it } from 'vitest';
import type { AttendanceSession, ClassSchedule, Laboratory, User } from '../types/domain';
import {
  inDateRange,
  isActive,
  labDeleteBlock,
  lastActiveLabBlock,
  rosterEditBlock,
  userDeleteBlock,
  validateLab,
  validateRfidUid,
  validateRoster,
  validateUser,
  type LabInput,
  type UserInput,
} from './admin';

const user = (id: string, over: Partial<User> = {}): User => ({
  id, full_name: `Name ${id}`, email: `${id}@x.edu`, role: 'STUDENT', student_id: id, created_at: '2026-01-01T00:00:00Z', ...over,
});

describe('isActive', () => {
  it('treats a missing flag as active', () => {
    expect(isActive({})).toBe(true);
    expect(isActive({ is_active: true })).toBe(true);
    expect(isActive({ is_active: false })).toBe(false);
  });
});

describe('validateRfidUid', () => {
  const users = [user('a', { rfid_uid_hash: '04A1B2C1' }), user('b')];
  it('rejects empty, short and overlong UIDs', () => {
    expect(validateRfidUid('', users)).toMatch(/Enter the card UID/);
    expect(validateRfidUid('zz-!', users)).toMatch(/Enter the card UID/);
    expect(validateRfidUid('AB', users)).toMatch(/at least 4/);
    expect(validateRfidUid('A'.repeat(21), users)).toMatch(/too long/);
  });
  it('rejects a card bound to someone else, ignoring case and separators', () => {
    expect(validateRfidUid('04:a1:b2:c1', users, 'b')).toMatch(/already bound to Name a/);
  });
  it('allows rebinding the same card to its holder, and unused cards', () => {
    expect(validateRfidUid('04A1B2C1', users, 'a')).toBeNull();
    expect(validateRfidUid('FFEE0011', users, 'b')).toBeNull();
  });
});

describe('inDateRange', () => {
  const at = (d: number, h: number) => new Date(2026, 10, d, h, 30).toISOString();
  it('is inclusive on both whole local days', () => {
    expect(inDateRange(at(16, 0), '2026-11-16', '2026-11-16')).toBe(true);
    expect(inDateRange(at(16, 23), '2026-11-16', '2026-11-16')).toBe(true);
    expect(inDateRange(at(15, 23), '2026-11-16', '')).toBe(false);
    expect(inDateRange(at(17, 0), '', '2026-11-16')).toBe(false);
  });
  it('empty bounds are open', () => {
    expect(inDateRange(at(1, 5), '', '')).toBe(true);
  });
});

describe('validateLab', () => {
  const labs: Laboratory[] = [
    { id: 'a', kiosk_id: 'kiosk-a', room_name: 'A', location_lat: 1, location_lng: 1, geofence_radius_m: 50 },
  ];
  const ok: LabInput = { room_name: 'Lab B', kiosk_id: 'kiosk-b', location_lat: 7.8, location_lng: 125.05, geofence_radius_m: 40 };
  it('accepts a valid lab', () => expect(validateLab(ok, labs)).toBeNull());
  it('requires names and a safe kiosk id', () => {
    expect(validateLab({ ...ok, room_name: ' ' }, labs)).toMatch(/Room name/);
    expect(validateLab({ ...ok, room_name: 'x'.repeat(101) }, labs)).toMatch(/100/);
    expect(validateLab({ ...ok, kiosk_id: '' }, labs)).toMatch(/Kiosk ID is required/);
    expect(validateLab({ ...ok, kiosk_id: 'a b' }, labs)).toMatch(/letters, numbers/);
    expect(validateLab({ ...ok, kiosk_id: 'k'.repeat(51) }, labs)).toMatch(/50/);
  });
  it('kiosk id is unique ignoring case, except for the lab being edited', () => {
    expect(validateLab({ ...ok, kiosk_id: 'KIOSK-A' }, labs)).toMatch(/already used/);
    expect(validateLab({ ...ok, kiosk_id: 'KIOSK-A' }, labs, 'a')).toBeNull();
  });
  it('geofence radius must be 30 to 50 m and coordinates in range', () => {
    expect(validateLab({ ...ok, geofence_radius_m: 29.9 }, labs)).toMatch(/30 and 50/);
    expect(validateLab({ ...ok, geofence_radius_m: 50.1 }, labs)).toMatch(/30 and 50/);
    expect(validateLab({ ...ok, geofence_radius_m: 30 }, labs)).toBeNull();
    expect(validateLab({ ...ok, location_lat: 91 }, labs)).toMatch(/Latitude/);
    expect(validateLab({ ...ok, location_lng: Number.NaN }, labs)).toMatch(/Longitude/);
  });
});

describe('lab delete and deactivate rules', () => {
  const mk = (id: string, over: Partial<Laboratory> = {}): Laboratory => ({
    id, kiosk_id: id, room_name: id, location_lat: 0, location_lng: 0, geofence_radius_m: 50, ...over,
  });
  it('history blocks delete', () => {
    expect(labDeleteBlock('a', [{ lab_id: 'a' }] as AttendanceSession[])).toMatch(/Deactivate/);
    expect(labDeleteBlock('a', [{ lab_id: 'b' }] as AttendanceSession[])).toBeNull();
  });
  it('the last active lab is protected', () => {
    expect(lastActiveLabBlock('a', [mk('a')])).toMatch(/At least one/);
    expect(lastActiveLabBlock('a', [mk('a'), mk('b', { is_active: false })])).toMatch(/At least one/);
    expect(lastActiveLabBlock('a', [mk('a'), mk('b')])).toBeNull();
  });
});

describe('validateUser', () => {
  const users = [user('a', { email: 'A@x.edu', student_id: '100', rfid_uid_hash: '04A1B2C1' })];
  const ok: UserInput = { full_name: 'New Student', email: 'new@x.edu', role: 'STUDENT', student_id: '200', rfid_uid: '' };
  it('accepts a valid student and instructor', () => {
    expect(validateUser(ok, users)).toBeNull();
    expect(validateUser({ ...ok, role: 'INSTRUCTOR', student_id: '' }, users)).toBeNull();
  });
  it('requires name, valid email and (for students) a student ID', () => {
    expect(validateUser({ ...ok, full_name: ' ' }, users)).toMatch(/Full name/);
    expect(validateUser({ ...ok, full_name: 'x'.repeat(151) }, users)).toMatch(/150/);
    expect(validateUser({ ...ok, email: 'nope' }, users)).toMatch(/valid email/);
    expect(validateUser({ ...ok, student_id: '' }, users)).toMatch(/Student ID is required/);
  });
  it('email and student ID are unique, ignoring case, except for the account being edited', () => {
    expect(validateUser({ ...ok, email: 'a@X.EDU' }, users)).toMatch(/already in use/);
    expect(validateUser({ ...ok, student_id: '100' }, users)).toMatch(/already in use/);
    expect(validateUser({ ...ok, email: 'a@x.edu', student_id: '100' }, users, 'a')).toBeNull();
  });
  it('checks the optional card for duplicates', () => {
    expect(validateUser({ ...ok, rfid_uid: '04a1b2c1' }, users)).toMatch(/already bound/);
    expect(validateUser({ ...ok, rfid_uid: '04FF0001' }, users)).toBeNull();
  });
  it('instructors cannot have a student ID or card', () => {
    expect(validateUser({ ...ok, role: 'INSTRUCTOR' }, users)).toMatch(/do not have/);
    expect(validateUser({ ...ok, role: 'INSTRUCTOR', student_id: '', rfid_uid: '04FF0001' }, users)).toMatch(/do not have/);
  });
});

describe('userDeleteBlock', () => {
  const sessions = [{ user_id: 's1' }] as AttendanceSession[];
  const schedules = [{ instructor_id: 'i1' }] as ClassSchedule[];
  it('history blocks students', () => {
    expect(userDeleteBlock(user('s1'), sessions, schedules)).toMatch(/attendance history/);
    expect(userDeleteBlock(user('s2'), sessions, schedules)).toBeNull();
  });
  it('an instructor with schedules is blocked until they are reassigned', () => {
    expect(userDeleteBlock(user('i1', { role: 'INSTRUCTOR' }), [], schedules)).toMatch(/class schedules/);
    expect(userDeleteBlock(user('i2', { role: 'INSTRUCTOR' }), [], schedules)).toBeNull();
  });
});

describe('validateRoster', () => {
  const users = [user('s1'), user('s2', { is_active: false }), user('i1', { role: 'INSTRUCTOR' })];
  it('accepts active students only', () => {
    expect(validateRoster(['s1', 's1'], users)).toBeNull();
    expect(validateRoster(['s2'], users)).toMatch(/inactive/);
    expect(validateRoster(['i1'], users)).toMatch(/Only students/);
    expect(validateRoster(['ghost'], users)).toMatch(/Only students/);
  });
});

describe('rosterEditBlock', () => {
  const sched = { id: 's', instructor_id: 'i1' } as ClassSchedule;
  it('custodians can edit any roster', () => {
    expect(rosterEditBlock(user('c', { role: 'CUSTODIAN' }), sched)).toBeNull();
  });
  it('instructors can edit only their own classes', () => {
    expect(rosterEditBlock(user('i1', { role: 'INSTRUCTOR' }), sched)).toBeNull();
    expect(rosterEditBlock(user('i2', { role: 'INSTRUCTOR' }), sched)).toMatch(/your own classes/);
  });
  it('students and signed-out users cannot, and a missing schedule is reported', () => {
    expect(rosterEditBlock(user('s1'), sched)).toMatch(/your own classes/);
    expect(rosterEditBlock(null, sched)).toMatch(/your own classes/);
    expect(rosterEditBlock(user('c', { role: 'CUSTODIAN' }), undefined)).toMatch(/not found/);
  });
});
