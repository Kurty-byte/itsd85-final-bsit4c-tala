import type { Role } from "../shared/principal.js";

export type AuditTargetType =
  | "user"
  | "kiosk"
  | "laboratory"
  | "workstation"
  | "semester"
  | "schedule"
  | "subject"
  | "section"
  | "enrollment_batch"
  | "room_use_request"
  | "attendance_session"
  | "backup";

export const AUDIT_ACTIONS = [
  "LOGIN_SUCCEEDED",
  "LOGIN_FAILED",
  "PASSWORD_CHANGED",
  "PASSWORD_RESET",
  "USER_CREATED",
  "USER_UPDATED",
  "USER_ACTIVATED",
  "USER_DEACTIVATED",
  "USER_DELETED",
  "USERS_IMPORTED",
  "RFID_BOUND",
  "RFID_UNBOUND",
  "RFID_BLOCKED",
  "RFID_UNBLOCKED",
  "BATCH_CREATED",
  "BATCH_UPDATED",
  "BATCH_DELETED",
  "BATCH_SCHEDULES_ENROLLED",
  "KIOSK_CREATED",
  "KIOSK_RENAMED",
  "KIOSK_DELETED",
  "LAB_CREATED",
  "LAB_UPDATED",
  "LAB_DELETED",
  "LABS_IMPORTED",
  "WORKSTATION_CREATED",
  "WORKSTATION_UPDATED",
  "WORKSTATION_DELETED",
  "QR_ROTATED",
  "SEMESTER_ADVANCED",
  "SCHEDULE_CREATED",
  "SCHEDULE_UPDATED",
  "SCHEDULE_DELETED",
  "ROSTER_REPLACED",
  "SUBJECT_CREATED",
  "SUBJECT_UPDATED",
  "SUBJECT_DELETED",
  "SUBJECTS_IMPORTED",
  "SECTION_CREATED",
  "SECTION_UPDATED",
  "SECTION_DELETED",
  "SECTIONS_IMPORTED",
  "SECTION_MEMBERS_REPLACED",
  "ROOM_REQUEST_CREATED",
  "ROOM_REQUEST_ENDORSED",
  "ROOM_REQUEST_REVIEWED",
  "ROOM_REQUEST_CANCELLED",
  "SESSION_REVIEWED",
  "RESULT_OVERRIDDEN",
  "BACKUP_CREATED",
  "BACKUP_DOWNLOADED",
  "RESTORE_PERFORMED",
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export interface AuditEntry {
  action: AuditAction;
  target_type?: AuditTargetType;
  target_id?: string;
  target_label?: string | null;
  details?: Record<string, unknown>;
}

export interface AuditLogRow {
  id: string;
  occurred_at: string;
  actor_id: string | null;
  actor_role: Role | null;
  actor_name: string | null;
  actor_email: string | null;
  action: AuditAction;
  target_type: AuditTargetType | null;
  target_id: string | null;
  target_label: string | null;
  details: Record<string, unknown>;
}

export interface AuditFilters {
  actor_id?: string;
  action?: AuditAction[];
  target_type?: AuditTargetType;
  target_id?: string;
  from?: string;
  to?: string;
  limit: number;
  offset: number;
}

export interface AuditActor {
  actor_id: string;
  full_name: string;
  role: Role;
}
