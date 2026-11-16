import { describe, expect, it } from 'vitest';
import type { AttendanceSession, ClassSchedule, Workstation } from '../types/domain';
import {
  findActiveSchedule,
  scheduleDeleteBlock,
  validatePcNumber,
  validateSchedule,
  workstationDeleteBlock,
} from './schedule';

// 2026-11-16 is a Monday.
const at = (day: number, h: number, m: number) => new Date(2026, 10, 15 + day, h, m).getTime();
const sched = (over: Partial<ClassSchedule> = {}): ClassSchedule => ({
  id: 'a', lab_id: 'L', instructor_id: 'i', subject_code: 'X', day_of_week: 1, start_time: '08:00', end_time: '12:00', ...over,
});
const input = { instructor_id: 'i', subject_code: 'Y', day_of_week: 1, start_time: '12:00', end_time: '13:00' };

describe('findActiveSchedule', () => {
  const list = [sched()];
  it('start is inclusive, end is exclusive', () => {
    expect(findActiveSchedule(list, 'L', at(1, 8, 0))?.id).toBe('a');
    expect(findActiveSchedule(list, 'L', at(1, 11, 59))?.id).toBe('a');
    expect(findActiveSchedule(list, 'L', at(1, 12, 0))).toBeUndefined();
    expect(findActiveSchedule(list, 'L', at(1, 7, 59))).toBeUndefined();
  });
  it('requires matching day and lab', () => {
    expect(findActiveSchedule(list, 'L', at(2, 9, 0))).toBeUndefined();
    expect(findActiveSchedule(list, 'M', at(1, 9, 0))).toBeUndefined();
  });
});

describe('validateSchedule', () => {
  it('accepts back-to-back slots', () => expect(validateSchedule(input, [sched()])).toBeNull());
  it('rejects overlap on the same day only', () => {
    expect(validateSchedule({ ...input, start_time: '11:00' }, [sched()])).toMatch(/Overlaps/);
    expect(validateSchedule({ ...input, start_time: '11:00', day_of_week: 2 }, [sched()])).toBeNull();
  });
  it('ignores itself when editing', () => {
    expect(validateSchedule({ ...input, start_time: '11:00' }, [sched()], 'a')).toBeNull();
  });
  it('rejects bad input', () => {
    expect(validateSchedule({ ...input, end_time: '12:00' }, [])).toMatch(/after start/);
    expect(validateSchedule({ ...input, subject_code: '  ' }, [])).toMatch(/required/);
    expect(validateSchedule({ ...input, subject_code: 'x'.repeat(51) }, [])).toMatch(/50/);
    expect(validateSchedule({ ...input, start_time: '' }, [])).toMatch(/time/);
    expect(validateSchedule({ ...input, day_of_week: 7 }, [])).toMatch(/day/);
    expect(validateSchedule({ ...input, instructor_id: '' }, [])).toMatch(/instructor/);
  });
});

describe('validatePcNumber', () => {
  const w = [{ id: 'w1', lab_id: 'L', pc_number: 1, qr_token: 't', status: 'AVAILABLE' }] as Workstation[];
  it('rejects duplicates, accepts own number when editing', () => {
    expect(validatePcNumber(1, w)).toMatch(/already exists/);
    expect(validatePcNumber(1, w, 'w1')).toBeNull();
    expect(validatePcNumber(2, w)).toBeNull();
  });
  it('rejects non-positive and fractional numbers', () => {
    expect(validatePcNumber(0, w)).toMatch(/whole number/);
    expect(validatePcNumber(1.5, w)).toMatch(/whole number/);
    expect(validatePcNumber(Number.NaN, w)).toMatch(/whole number/);
  });
});

describe('delete blocks', () => {
  const ws = { id: 'w1', lab_id: 'L', pc_number: 1, qr_token: 't', status: 'AVAILABLE' } as Workstation;
  const used = [{ workstation_id: 'w1', schedule_id: 'a' }] as AttendanceSession[];
  it('workstation', () => {
    expect(workstationDeleteBlock({ ...ws, status: 'OCCUPIED' }, [])).toMatch(/in use/);
    expect(workstationDeleteBlock(ws, used)).toMatch(/Maintenance/);
    expect(workstationDeleteBlock(ws, [])).toBeNull();
  });
  it('schedule', () => {
    expect(scheduleDeleteBlock('a', used)).toMatch(/cannot be deleted/);
    expect(scheduleDeleteBlock('a', [])).toBeNull();
  });
});
