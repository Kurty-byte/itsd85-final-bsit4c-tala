import type { AttendanceSession, ClassSchedule, Workstation } from '../types/domain';

export type ActionResult = { ok: true } | { ok: false; error: string };

export interface ScheduleInput {
  instructor_id: string;
  subject_code: string;
  day_of_week: number;
  start_time: string; // HH:mm
  end_time: string; // HH:mm
}

const TIME_RE = /^\d{2}:\d{2}(:\d{2})?$/;

export const toMinutes = (t: string): number => {
  const [h, m] = t.split(':');
  return Number(h) * 60 + Number(m);
};

// A tap counts when its recorded day and time fall inside the slot (start inclusive, end exclusive).
export function findActiveSchedule(
  schedules: ClassSchedule[],
  labId: string,
  atMs: number,
): ClassSchedule | undefined {
  const d = new Date(atMs);
  const mins = d.getHours() * 60 + d.getMinutes();
  return schedules.find(
    (s) =>
      s.lab_id === labId &&
      s.day_of_week === d.getDay() &&
      toMinutes(s.start_time) <= mins &&
      mins < toMinutes(s.end_time),
  );
}

// Returns an error message, or null when the schedule is valid.
export function validateSchedule(
  input: ScheduleInput,
  labSchedules: ClassSchedule[],
  selfId?: string,
): string | null {
  const subject = input.subject_code.trim();
  if (!subject) return 'Subject code is required.';
  if (subject.length > 50) return 'Subject code must be 50 characters or fewer.';
  if (!input.instructor_id) return 'Choose an instructor.';
  if (!Number.isInteger(input.day_of_week) || input.day_of_week < 0 || input.day_of_week > 6) {
    return 'Choose a day of the week.';
  }
  if (!TIME_RE.test(input.start_time) || !TIME_RE.test(input.end_time)) {
    return 'Enter a start and end time.';
  }
  const start = toMinutes(input.start_time);
  const end = toMinutes(input.end_time);
  if (end <= start) return 'End time must be after start time.';
  const clash = labSchedules.find(
    (s) =>
      s.id !== selfId &&
      s.day_of_week === input.day_of_week &&
      start < toMinutes(s.end_time) &&
      toMinutes(s.start_time) < end,
  );
  if (clash) return `Overlaps ${clash.subject_code} (${clash.start_time} – ${clash.end_time}) on the same day.`;
  return null;
}

export function validatePcNumber(
  pcNumber: number,
  labWorkstations: Workstation[],
  selfId?: string,
): string | null {
  if (!Number.isInteger(pcNumber) || pcNumber < 1) return 'PC number must be a whole number of 1 or more.';
  if (labWorkstations.some((w) => w.id !== selfId && w.pc_number === pcNumber)) {
    return `PC-${String(pcNumber).padStart(2, '0')} already exists in this lab.`;
  }
  return null;
}

// Mirrors the DB foreign keys: referenced rows cannot be deleted, so attendance history stays intact.
export function workstationDeleteBlock(ws: Workstation, sessions: AttendanceSession[]): string | null {
  if (ws.status === 'OCCUPIED') return 'This PC is in use right now.';
  if (sessions.some((s) => s.workstation_id === ws.id)) {
    return 'This PC has attendance history. Set it to Maintenance instead of deleting it.';
  }
  return null;
}

export function scheduleDeleteBlock(scheduleId: string, sessions: AttendanceSession[]): string | null {
  if (sessions.some((s) => s.schedule_id === scheduleId)) {
    return 'Attendance records use this schedule, so it cannot be deleted. Edit it instead.';
  }
  return null;
}
