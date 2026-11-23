import type { Role } from "../shared/principal.js";

export interface SectionRef {
  id: string;
  name: string;
}

export interface PublicUser {
  id: string;
  f_name: string;
  m_name: string | null;
  l_name: string;
  suffix: string | null;
  full_name: string;
  email: string;
  role: Role;
  student_id: string | null;
  has_rfid: boolean;
  rfid_blocked_at: string | null;
  is_active: boolean;
  must_change_password: boolean;
  created_at: string;
  sections: SectionRef[];
}

export interface UserInput {
  f_name: string;
  m_name?: string | null;
  l_name: string;
  suffix?: string | null;
  email: string;
  role: "STUDENT" | "INSTRUCTOR";
  student_id?: string | null;
  rfid_uid?: string | null;
  section_ids?: string[];
  is_active?: boolean;
}

export type UserPatch = Partial<UserInput>;

export interface StudentDirectoryEntry {
  id: string;
  f_name: string;
  m_name: string | null;
  l_name: string;
  suffix: string | null;
  full_name: string;
  student_id: string | null;
  email: string;
  sections: SectionRef[];
}

export interface ResolveStudentsResult {
  matched: StudentDirectoryEntry[];
  skipped_inactive: {
    identifier: string;
    user_id: string;
    full_name: string;
    student_id: string | null;
    email: string;
  }[];
  failed_not_found: string[];
}

export interface ImportError {
  row: number;
  field: string;
  message: string;
}

export type EnrollmentBatchStatus = "ACTIVE" | "ARCHIVED";

export interface EnrollmentBatchSummary {
  id: string;
  name: string;
  status: EnrollmentBatchStatus;
  total_count: number;
  enrolled_count: number;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface EnrollmentBatchItem {
  position: number;
  user_id: string;
  f_name: string;
  m_name: string | null;
  l_name: string;
  suffix: string | null;
  full_name: string;
  student_id: string | null;
  email: string;
  has_rfid: boolean;
  rfid_blocked_at: string | null;
  is_active: boolean;
  was_created: boolean;
}

export interface EnrollmentBatchDetail {
  batch: EnrollmentBatchSummary;
  items: EnrollmentBatchItem[];
}

export interface EnrollmentBatchCreateResult {
  batch: EnrollmentBatchSummary;
  items: EnrollmentBatchItem[];
  summary: {
    total: number;
    created_count: number;
    matched_count: number;
    already_has_rfid_count: number;
  };
  created: {
    id: string;
    full_name: string;
    student_id: string | null;
    email: string;
    temporary_password: string;
  }[];
}

export interface EnrollSchedulesResult {
  enrolled_count: number;
  skipped_already_enrolled_count: number;
  skipped_inactive_count: number;
  schedule_count: number;
  details: {
    skipped_already_enrolled: { user_id: string; full_name: string; student_id: string | null; schedule_id: string }[];
    skipped_inactive: { user_id: string; full_name: string; student_id: string | null }[];
  };
}
