import { describe, expect, it } from 'vitest';
import { paginate, scheduleLabel, sheetName } from './attendance-sheet-pdf';

describe('attendance sheet helpers', () => {
  it('formats names as SURNAME[ SUFFIX], GIVEN NAMES MI', () => {
    expect(sheetName({ f_name: 'Kurt Vincent', m_name: 'Mendoza', l_name: 'Velasco', suffix: null })).toBe('VELASCO, KURT VINCENT M');
    expect(sheetName({ f_name: 'Juan', m_name: 'Santos', l_name: 'Dela Cruz', suffix: 'Jr.' })).toBe('DELA CRUZ JR., JUAN S');
    expect(sheetName({ f_name: 'Lea', m_name: null, l_name: 'Lim', suffix: null })).toBe('LIM, LEA');
  });

  it('formats the schedule like the paper form', () => {
    expect(scheduleLabel(4, '13:00:00', '15:00:00')).toBe('Th 1:00 PM - 3:00 PM');
    expect(scheduleLabel(1, '08:00:00', '12:30:00')).toBe('M 8:00 AM - 12:30 PM');
    expect(scheduleLabel(0, '00:15:00', '12:00:00')).toBe('Su 12:15 AM - 12:00 PM');
  });

  it('splits into 44 students x 5 dates per page, date chunk major', () => {
    const p = paginate(Array.from({ length: 45 }, (_, i) => i), Array.from({ length: 6 }, (_, i) => `d${i}`));
    expect(p.map((c) => [c.students.length, c.dates.length, c.firstNo])).toEqual([[44, 5, 1], [1, 5, 45], [44, 1, 1], [1, 1, 45]]);
    expect(paginate([1, 2], [])).toEqual([{ students: [1, 2], dates: [], firstNo: 1 }]);
    expect(paginate([], ['d0'])).toEqual([{ students: [], dates: ['d0'], firstNo: 1 }]);
    // Letter paper: 32 rows per page.
    expect(paginate(Array.from({ length: 33 }, (_, i) => i), ['d0'], 32).map((c) => [c.students.length, c.firstNo])).toEqual([[32, 1], [1, 33]]);
  });
});
