import { describe, expect, it } from 'vitest';
import type { User } from '../types/domain';
import { inDateRange, isActive, validateRfidUid } from './admin';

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
