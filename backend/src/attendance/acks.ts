import type { Ack, AttendanceResult } from "./types.js";

/** Formats `l_name, F.` directly from structured fields (fits a 16x2 LCD without space-splitting bugs). */
export function shortName(user: { l_name: string; f_name: string }): string {
  const last = user.l_name.trim();
  const initial = user.f_name.trim()[0]?.toUpperCase();
  return initial ? `${last}, ${initial}.` : last;
}

export const acks = {
  checkedIn: (name: string, result: AttendanceResult): Ack => ({
    status: "CHECKED_IN",
    student_name: name,
    lcd_line_1: "CHECKED IN",
    lcd_line_2: result === "PRESENT" ? "SCAN PC QR CODE" : result === "LATE" ? "LATE" : "MARKED ABSENT",
    beep_pattern: "SHORT_DOUBLE",
  }),
  alreadyCheckedIn: (name: string): Ack => ({
    status: "ALREADY_CHECKED_IN",
    student_name: name,
    lcd_line_1: "ALREADY IN",
    lcd_line_2: "SCAN PC QR CODE",
    beep_pattern: "SHORT_SINGLE",
  }),
  checkedOut: (name: string, line2 = "SEE YOU"): Ack => ({
    status: "CHECKED_OUT",
    student_name: name,
    lcd_line_1: "CHECKED OUT",
    lcd_line_2: line2,
    beep_pattern: "SHORT_SINGLE",
  }),
  roomUseIn: (name: string): Ack => ({
    status: "CHECKED_IN",
    student_name: name,
    lcd_line_1: "ROOM USE IN",
    lcd_line_2: "NO PC CLAIM",
    beep_pattern: "SHORT_DOUBLE",
  }),
  roomUseOut: (name: string): Ack => ({
    status: "CHECKED_OUT",
    student_name: name,
    lcd_line_1: "ROOM USE OUT",
    lcd_line_2: "ROOM USE OUT",
    beep_pattern: "SHORT_SINGLE",
  }),
  invalidCard: (line2: string, name = ""): Ack => ({
    status: "INVALID_CARD",
    student_name: name,
    lcd_line_1: "INVALID CARD",
    lcd_line_2: line2,
    beep_pattern: "LONG",
  }),
  noSchedule: (line2: string, name = ""): Ack => ({
    status: "NO_SCHEDULE",
    student_name: name,
    lcd_line_1: "NO SCHEDULE",
    lcd_line_2: line2,
    beep_pattern: "LONG",
  }),
  /** Rule 11: an internal failure still answers so the kiosk does not queue a tap the server saw. */
  failure: (): Ack => ({ status: "NO_SCHEDULE", student_name: "", lcd_line_1: "SYSTEM ERROR", lcd_line_2: "TRY AGAIN", beep_pattern: "LONG" }),
};
