import { downloadBlob } from './api';

export type CsvTemplateKind =
  | 'students'
  | 'bulk_enrollment'
  | 'instructors'
  | 'laboratories'
  | 'subjects'
  | 'sections'
  | 'schedule_roster';

const TEMPLATES: Record<CsvTemplateKind, { filename: string; content: string }> = {
  students: {
    filename: 'tala_students_template.csv',
    content:
      'First Name,Middle Name,Last Name,Suffix,Email,Student ID,Section,RFID UID\n' +
      'Juan,Santos,Dela Cruz,,dela.cruz.juan@university.edu,202600101,BSIT 3A,04A1B2D1\n',
  },
  bulk_enrollment: {
    filename: 'tala_bulk_enrollment_template.csv',
    content:
      'First Name,Middle Name,Last Name,Suffix,Email,Student ID,Section,RFID UID\n' +
      'Juan,Santos,Dela Cruz,,dela.cruz.juan@university.edu,202600101,BSIT 3A,\n',
  },
  instructors: {
    filename: 'tala_instructors_template.csv',
    content:
      'First Name,Middle Name,Last Name,Suffix,Email\n' +
      'Maria,Reyes,Santos,,santos.maria@university.edu\n',
  },
  laboratories: {
    filename: 'tala_laboratories_template.csv',
    content:
      'Room Name,Latitude,Longitude,Geofence Radius (m),Kiosk ID,Kiosk Name,Active\n' +
      'CISC - Lab25,7.859600,125.051500,50,kiosk-lab25,Lab 25 – Entrance,true\n',
  },
  subjects: {
    filename: 'tala_subjects_template.csv',
    content:
      'Subject Code,Subject Title\n' +
      'CISC 101,Introduction to Computing Laboratory\n',
  },
  sections: {
    filename: 'tala_sections_template.csv',
    content:
      'Section Name\n' +
      'BSIT 3A\n',
  },
  schedule_roster: {
    filename: 'tala_schedule_roster_template.csv',
    content:
      'Student ID\n' +
      '202600101\n',
  },
};

export function downloadCsvTemplate(kind: CsvTemplateKind) {
  const tpl = TEMPLATES[kind];
  downloadBlob(new Blob([tpl.content], { type: 'text/csv;charset=utf-8;' }), tpl.filename);
}
