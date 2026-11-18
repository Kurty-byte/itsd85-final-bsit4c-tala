import type { Ack, AttendanceResult } from "./types.js";

/** "Velasco, Kurt" or "Kurt Velasco" -> "Velasco, K." (fits a 16x2 LCD). */
export function shortName(fullName: string): string {
  const name = fullName.trim();
  if (name.includes(",")) {
    const [last, first = ""] = name.split(",", 2).map((s) => s.trim());
    return first ? `${last}, ${first[0].toUpperCase()}.` : last;
  }
  const parts = name.split(/\s+/);
  return parts.length > 1 ? `${parts.at(-1)}, ${parts[0][0].toUpperCase()}.` : name;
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
