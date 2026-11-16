import type { User } from '../types/domain';
import { validateUser } from './admin';

export const MAX_IMPORT_ROWS = 1000;

// Minimal RFC 4180 parser: quoted fields, "" escapes, CRLF or LF, newlines inside quotes. Blank lines are dropped.
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const src = text.replace(/^\uFEFF/, '');

  const endField = () => {
    row.push(field);
    field = '';
  };
  const endRow = () => {
    endField();
    if (row.some((c) => c.trim() !== '')) rows.push(row);
    row = [];
  };

  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') endField();
    else if (c === '\n') endRow();
    else if (c === '\r') {
      if (src[i + 1] === '\n') i++;
      endRow();
    } else field += c;
  }
  if (field !== '' || row.length > 0) endRow();
  return rows;
}

export interface ImportRow {
  full_name: string;
  email: string;
  student_id: string;
  rfid_uid: string;
}

export interface ImportError {
  row: number; // line number in the file, header is line 1
  field: string;
  message: string;
}

const HEADER = ['full_name', 'email', 'student_id'];

const fieldOf = (message: string): string =>
  /email/i.test(message) ? 'email' : /student id/i.test(message) ? 'student_id' : /card|rfid/i.test(message) ? 'rfid_uid' : 'full_name';

// Checks every row against existing users and against earlier rows in the same file.
// The import is only allowed when `errors` is empty (all-or-nothing).
export function validateImport(text: string, existing: User[]): { rows: ImportRow[]; errors: ImportError[] } {
  const parsed = parseCsv(text);
  const errors: ImportError[] = [];
  const rows: ImportRow[] = [];

  if (parsed.length === 0) return { rows, errors: [{ row: 1, field: 'header', message: 'The file is empty.' }] };

  const header = parsed[0].map((h) => h.trim().toLowerCase());
  const hasCard = header[3] === 'rfid_uid';
  const headerOk = HEADER.every((h, i) => header[i] === h) && (header.length === 3 || (header.length === 4 && hasCard));
  if (!headerOk) {
    return { rows, errors: [{ row: 1, field: 'header', message: 'Header must be: full_name,email,student_id[,rfid_uid]' }] };
  }
  if (parsed.length - 1 > MAX_IMPORT_ROWS) {
    return { rows, errors: [{ row: 1, field: 'header', message: `Import at most ${MAX_IMPORT_ROWS} students at a time.` }] };
  }
  if (parsed.length === 1) return { rows, errors: [{ row: 1, field: 'header', message: 'The file has no student rows.' }] };

  const known: User[] = [...existing];
  parsed.slice(1).forEach((cells, i) => {
    const line = i + 2;
    if (cells.length > header.length) {
      errors.push({ row: line, field: 'header', message: `Expected ${header.length} columns but found ${cells.length}.` });
      return;
    }
    const row: ImportRow = {
      full_name: (cells[0] ?? '').trim(),
      email: (cells[1] ?? '').trim(),
      student_id: (cells[2] ?? '').trim(),
      rfid_uid: (cells[3] ?? '').trim(),
    };
    const message = validateUser({ ...row, role: 'STUDENT' }, known);
    if (message) {
      errors.push({ row: line, field: fieldOf(message), message });
      return;
    }
    rows.push(row);
    known.push({
      id: `import-${line}`,
      full_name: row.full_name,
      email: row.email,
      role: 'STUDENT',
      student_id: row.student_id,
      rfid_uid_hash: row.rfid_uid ? row.rfid_uid.replace(/[^a-fA-F0-9]/g, '').toUpperCase() : undefined,
      created_at: '',
    });
  });

  return { rows, errors };
}

export const IMPORT_TEMPLATE = 'full_name,email,student_id,rfid_uid\nJuan Dela Cruz,dela.cruz.juan@university.edu,202600101,04A1B2D1\n';
