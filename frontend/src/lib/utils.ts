export { cn } from "cn"

// Info-only tags from the backend's attendance_sessions.notes.
const NOTE_LABELS: Record<string, string> = {
  NOT_ON_ROSTER: 'Not on the class roster',
  CLOCK_SKEW: 'Kiosk clock was off; server time used',
  UNCLAIMED_SEAT_EXIT: 'Left without claiming a PC',
  MANUAL_CHECKIN: 'Checked in manually',
  MANUAL_SEAT: 'Seat assigned manually',
  MANUAL_CHECKOUT: 'Checked out manually',
  PC_REASSIGNED: 'PC reassigned mid-class',
};
export const noteLabel = (note: string): string => NOTE_LABELS[note] ?? note;

