import { downloadBlob } from './api';

export type CsvTemplateKind =
  | 'students'
  | 'bulk_enrollment'
  | 'instructors'
  | 'laboratories'
  | 'subjects'
  | 'sections'
  | 'schedule_roster';

// Header hints: `*` = required, `(...)` = how to fill it. Both are ignored by the importers
// (backend normalizeHeader, frontend normalizeCsvHeader), so plain headers keep working.
// Hints must not contain commas: they would split the header cell.
const NAME_HEADERS = 'First Name *,Middle Name (optional),Last Name *,Suffix (optional - e.g. Jr. or III)';
const STUDENT_HEADERS =
  `${NAME_HEADERS},Email (optional - leave blank to auto-generate),Student ID *,` +
  'Section (optional - separate several with ;),RFID UID (optional - card number printed or read from the card)';

const TEMPLATES: Record<CsvTemplateKind, { filename: string; content: string }> = {
  students: {
    filename: 'tala_students_template.csv',
    content: `${STUDENT_HEADERS}\n` + 'Juan,Santos,Dela Cruz,,,202600101,BSIT 3A,04A1B2D1\n',
  },
  bulk_enrollment: {
    filename: 'tala_bulk_enrollment_template.csv',
    content: `${STUDENT_HEADERS}\n` + 'Juan,Santos,Dela Cruz,,,202600101,BSIT 3A,\n',
  },
  instructors: {
    filename: 'tala_instructors_template.csv',
    content: `${NAME_HEADERS},Email (optional - leave blank to auto-generate)\n` + 'Maria,Reyes,Santos,,\n',
  },
  laboratories: {
    filename: 'tala_laboratories_template.csv',
    content:
      'Room Name *,Latitude * (decimal - e.g. 7.859600),Longitude * (decimal - e.g. 125.051500),' +
      'Geofence Radius (optional - meters 30 to 150; default 50),Kiosk ID (optional - device ID shown on the kiosk),' +
      'Kiosk Name (optional - friendly label),Active (optional - true or false; default true)\n' +
      'CISC - Lab25,7.859600,125.051500,50,kiosk-lab25,Lab 25 – Entrance,true\n',
  },
  subjects: {
    filename: 'tala_subjects_template.csv',
    content: 'Subject Code *,Subject Title *\n' + 'CISC 101,Introduction to Computing Laboratory\n',
  },
  sections: {
    filename: 'tala_sections_template.csv',
    content: 'Section Name *\n' + 'BSIT 3A\n',
  },
  schedule_roster: {
    filename: 'tala_schedule_roster_template.csv',
    content: 'Student ID * (or use an Email column instead)\n' + '202600101\n',
  },
};

export function downloadCsvTemplate(kind: CsvTemplateKind) {
  const tpl = TEMPLATES[kind];
  downloadBlob(new Blob([tpl.content], { type: 'text/csv;charset=utf-8;' }), tpl.filename);
}
