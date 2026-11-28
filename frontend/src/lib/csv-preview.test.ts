import { describe, expect, it } from 'vitest';
import { parseCsvPreview } from './csv-preview';

describe('parseCsvPreview', () => {
  it('ignores * markers and (...) hints in template headers', () => {
    const res = parseCsvPreview(
      'First Name *,Middle Name (optional),Last Name *,Student ID *\nJuan,,Dela Cruz,1\n',
      ['f_name', 'l_name', 'student_id'],
    );
    expect(res.normalizedHeaders).toEqual(['f_name', 'm_name', 'l_name', 'student_id']);
    expect(res.missingRequired).toEqual([]);
  });

  it('parses plain-English headers, quoted commas, and row counts', () => {
    const csv = [
      'Room Name,Latitude,Longitude,Kiosk Name',
      '"CISC - Lab 25, Main",7.8596,125.0515,"Lab 25 – Entrance"',
      'CISC - Lab 26,7.8598,125.0518,',
      'CISC - Lab 27,7.8600,125.0520,Kiosk 3',
      'CISC - Lab 28,7.8602,125.0522,Kiosk 4',
    ].join('\n');

    const res = parseCsvPreview(csv, ['room_name', 'location_lat', 'location_lng']);
    expect(res.totalRows).toBe(4);
    expect(res.rows).toHaveLength(3);
    expect(res.rows[0][0]).toBe('CISC - Lab 25, Main');
    expect(res.missingRequired).toEqual([]);
  });

  it('reports missing required columns', () => {
    const csv = 'First Name,Email\nKurt,kurt@example.com';
    const res = parseCsvPreview(csv, ['f_name', 'l_name', 'email']);
    expect(res.missingRequired).toEqual(['l_name']);
  });
});
