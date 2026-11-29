import { describe, expect, it } from 'vitest';
import {
  LAB_ATTENDANCE_PDF_MAX_ROWS,
  formatLabDuration,
  labAttendancePdfFileName,
  slugifyRoomLabel,
} from './lab-attendance-pdf';

describe('lab attendance pdf helpers', () => {
  it('caps PDF generation at 200 rows', () => {
    expect(LAB_ATTENDANCE_PDF_MAX_ROWS).toBe(200);
  });

  it('formats durations cleanly across minutes and hours', () => {
    expect(formatLabDuration('2026-11-16T08:00:00+08:00', null)).toBe('—');
    expect(formatLabDuration('2026-11-16T08:00:00+08:00', '2026-11-16T08:45:00+08:00')).toBe('45m');
    expect(formatLabDuration('2026-11-16T08:00:00+08:00', '2026-11-16T09:00:00+08:00')).toBe('1h');
    expect(formatLabDuration('2026-11-16T08:00:00+08:00', '2026-11-16T09:15:00+08:00')).toBe('1h 15m');
  });

  it('slugifies room labels and builds dated PDF filenames', () => {
    expect(slugifyRoomLabel('Lab 25 – Main')).toBe('lab-25-main');
    expect(slugifyRoomLabel('All Laboratories')).toBe('all-laboratories');
    expect(slugifyRoomLabel('   ')).toBe('all-labs');
    expect(labAttendancePdfFileName('Lab 25', new Date('2026-11-30T08:00:00Z'))).toBe(
      'tala-lab-attendance-lab-25-2026-11-30.pdf',
    );
  });
});
