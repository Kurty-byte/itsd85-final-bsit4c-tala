export interface CsvPreviewData {
  headers: string[];
  normalizedHeaders: string[];
  rows: string[][];
  totalRows: number;
  missingRequired: string[];
}

const HEADER_ALIASES: Record<string, string> = {
  room_name: 'room_name',
  roomname: 'room_name',
  room: 'room_name',
  location_lat: 'location_lat',
  locationlat: 'location_lat',
  latitude: 'location_lat',
  lat: 'location_lat',
  location_lng: 'location_lng',
  locationlng: 'location_lng',
  longitude: 'location_lng',
  lng: 'location_lng',
  lon: 'location_lng',
  f_name: 'f_name',
  fname: 'f_name',
  firstname: 'f_name',
  givenname: 'f_name',
  m_name: 'm_name',
  mname: 'm_name',
  middlename: 'm_name',
  l_name: 'l_name',
  lname: 'l_name',
  lastname: 'l_name',
  surname: 'l_name',
  familyname: 'l_name',
  suffix: 'suffix',
  email: 'email',
  emailaddress: 'email',
  student_id: 'student_id',
  studentid: 'student_id',
  idnumber: 'student_id',
  code: 'code',
  subjectcode: 'code',
  title: 'title',
  subjecttitle: 'title',
  name: 'name',
  section: 'name',
  sectionname: 'name',
};

export function normalizeCsvHeader(raw: string): string {
  // Same rule as backend normalizeHeader: ignore `*` markers and `(...)`/`[...]` fill-in hints.
  const key = raw.replace(/\([^)]*\)|\[[^\]]*\]|\*/g, '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
  const compact = key.replace(/_/g, '');
  return HEADER_ALIASES[key] ?? HEADER_ALIASES[compact] ?? key;
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

export function parseCsvPreview(csvText: string, requiredColumns: string[]): CsvPreviewData {
  const clean = csvText.replace(/^\uFEFF/, '');
  const lines = clean
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);

  if (lines.length === 0) {
    return { headers: [], normalizedHeaders: [], rows: [], totalRows: 0, missingRequired: requiredColumns };
  }

  const headers = parseCsvLine(lines[0]);
  const normalizedHeaders = headers.map(normalizeCsvHeader);
  const dataLines = lines.slice(1);
  const rows = dataLines.slice(0, 3).map(parseCsvLine);
  const missingRequired = requiredColumns.filter((req) => !normalizedHeaders.includes(req));

  return {
    headers,
    normalizedHeaders,
    rows,
    totalRows: dataLines.length,
    missingRequired,
  };
}
