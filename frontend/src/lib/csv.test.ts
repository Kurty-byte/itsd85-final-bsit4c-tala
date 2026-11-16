import { describe, expect, it } from 'vitest';
import type { User } from '../types/domain';
import { parseCsv, validateImport } from './csv';

const existing: User[] = [
  { id: 'e1', full_name: 'Existing One', email: 'one@x.edu', role: 'STUDENT', student_id: '111', rfid_uid_hash: '04A1B2C1', created_at: '' },
];
const H = 'full_name,email,student_id,rfid_uid';

describe('parseCsv', () => {
  it('handles quotes, commas, escaped quotes, CRLF and BOM', () => {
    const out = parseCsv('\uFEFFa,b\r\n"x, y","say ""hi"""\r\n');
    expect(out).toEqual([['a', 'b'], ['x, y', 'say "hi"']]);
  });
  it('keeps newlines inside quotes and drops blank lines', () => {
    expect(parseCsv('a,b\n\n"l1\nl2",c\n')).toEqual([['a', 'b'], ['l1\nl2', 'c']]);
  });
  it('keeps empty trailing fields and parses a file without trailing newline', () => {
    expect(parseCsv('a,b,c\n1,,')).toEqual([['a', 'b', 'c'], ['1', '', '']]);
  });
});

describe('validateImport', () => {
  it('accepts valid rows with and without the card column', () => {
    const r = validateImport(`${H}\nAna Cruz,ana@x.edu,201,04FF0001\nBen Lee,ben@x.edu,202,`, existing);
    expect(r.errors).toEqual([]);
    expect(r.rows).toHaveLength(2);
    expect(validateImport('full_name,email,student_id\nAna Cruz,ana@x.edu,201', existing).errors).toEqual([]);
  });

  it('rejects a wrong header, empty file, and header-only file', () => {
    expect(validateImport('name,email', existing).errors[0].message).toMatch(/Header must be/);
    expect(validateImport('', existing).errors[0].message).toMatch(/empty/);
    expect(validateImport(H, existing).errors[0].message).toMatch(/no student rows/);
  });

  it('reports duplicates against existing users with line numbers and fields', () => {
    const r = validateImport(`${H}\nA,a@x.edu,201,\nB,ONE@x.edu,202,\nC,c@x.edu,111,\nD,d@x.edu,204,04a1b2c1`, existing);
    expect(r.errors.map((e) => [e.row, e.field])).toEqual([[3, 'email'], [4, 'student_id'], [5, 'rfid_uid']]);
  });

  it('reports duplicates within the file itself', () => {
    const r = validateImport(`${H}\nA,a@x.edu,201,AA110000\nB,a@x.edu,202,\nC,c@x.edu,201,\nD,d@x.edu,204,aa11:0000`, existing);
    expect(r.errors.map((e) => [e.row, e.field])).toEqual([[3, 'email'], [4, 'student_id'], [5, 'rfid_uid']]);
  });

  it('an invalid row does not block later rows from being reported correctly', () => {
    const r = validateImport(`${H}\n,bad,,\nOk,ok@x.edu,300,`, existing);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0].row).toBe(2);
    expect(r.rows).toHaveLength(1);
  });

  it('rejects rows with too many columns', () => {
    expect(validateImport(`${H}\nA,a@x.edu,201,,extra`, existing).errors[0].message).toMatch(/Expected 4 columns/);
  });
});
