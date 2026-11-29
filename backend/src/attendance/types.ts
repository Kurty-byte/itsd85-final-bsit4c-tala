import type { Db } from "../db/pool.js";
import type { Clock } from "../shared/clock.js";
import type { Events } from "../shared/events.js";

export interface Logger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

export interface AttendanceDeps {
  db: Db;
  clock: Clock;
  events: Events;
  log: Logger;
  rfidSecret: string;
  labTz: string;
  appVersion?: string;
}

export type SessionStatus = "PENDING_SEAT" | "OCCUPIED" | "AWAITING_TIMEOUT" | "COMPLETED" | "UNVERIFIED_EXIT" | "EXPIRED";
export type AttendanceResult = "PRESENT" | "LATE" | "ABSENT";
export type ReviewState = "NONE" | "PENDING_REVIEW" | "APPROVED" | "REJECTED";

/** What clients (REST, WebSocket) see for one session. */
export interface SessionView {
  id: string;
  user_id: string;
  full_name: string;
  student_id: string | null;
  schedule_id: string;
  subject_code: string;
  workstation_id: string | null;
  pc_number: number | null;
  time_in: Date;
  time_out: Date | null;
  status: SessionStatus;
  result: AttendanceResult;
  notes: string[];
  review_status: ReviewState;
  grace_expires_at: Date | null;
}

export type AckStatus = "CHECKED_IN" | "CHECKED_OUT" | "ALREADY_CHECKED_IN" | "INVALID_CARD" | "NO_SCHEDULE";
export type BeepPattern = "SHORT_DOUBLE" | "SHORT_SINGLE" | "LONG";

/** Kiosk acknowledgment (SPEC Section 5). */
export interface Ack {
  status: AckStatus;
  student_name: string;
  lcd_line_1: string;
  lcd_line_2: string;
  beep_pattern: BeepPattern;
}

export type TapMode = "LIVE" | "BATCH";

export interface TapInput {
  kioskId: string;
  rawUid: unknown;
  recordedAtMs: number;
  mode: TapMode;
}

export interface SessionFilters {
  me?: boolean;
  active?: boolean;
  semester_id?: string;
  workstation_id?: string;
  schedule_id?: string;
  from?: string;
  to?: string;
  status?: SessionStatus[];
  result?: AttendanceResult[];
  review_status?: ReviewState[];
  has_workstation?: boolean;
  sort?: string;
  order?: "asc" | "desc";
  limit: number;
  offset: number;
}

/** Room-level laboratory entry/exit row for custodian record keeping. */
export interface LabAttendanceRow {
  id: string;
  lab_id: string;
  room_name: string;
  user_id: string;
  full_name: string;
  student_id: string | null;
  schedule_id: string;
  subject_code: string;
  section: string;
  instructor_name: string;
  workstation_id: string | null;
  pc_number: number | null;
  time_in: Date;
  time_out: Date | null;
  status: SessionStatus;
  notes: string[];
  review_status: ReviewState;
}

export interface LabAttendanceFilters {
  lab_id?: string;
  semester_id?: string;
  from?: string;
  to?: string;
  q?: string;
  status?: SessionStatus[];
  sort?: string;
  order?: "asc" | "desc";
  limit: number;
  offset: number;
}
