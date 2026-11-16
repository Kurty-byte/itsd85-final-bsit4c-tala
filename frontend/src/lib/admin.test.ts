import { describe, expect, it } from 'vitest';
import type { AttendanceSession, Laboratory, User } from '../types/domain';
import { inDateRange, isActive, labDeleteBlock, lastActiveLabBlock, validateLab, validateRfidUid, type LabInput } from './admin';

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
