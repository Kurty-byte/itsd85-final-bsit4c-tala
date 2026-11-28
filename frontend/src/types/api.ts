// Backend wire types (snake_case, ISO timestamps). Source of truth: backend/src/*/types.ts.
export type Role = 'STUDENT' | 'INSTRUCTOR' | 'CUSTODIAN';
export type PcStatus = 'AVAILABLE' | 'OCCUPIED' | 'MAINTENANCE';
export type SessionStatus = 'PENDING_SEAT' | 'OCCUPIED' | 'AWAITING_TIMEOUT' | 'COMPLETED' | 'UNVERIFIED_EXIT' | 'EXPIRED';
export type AttendanceResult = 'PRESENT' | 'LATE' | 'ABSENT';
export type ReviewState = 'NONE' | 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED';

export interface SectionRef {
  id: string;
  name: string;
}

export interface Kiosk {
  kiosk_id: string;
  name: string;
  lab_id: string | null;
  room_name: string | null;
  online: boolean;
  offline_queue_count: number | null;
  last_seen_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Semester {
  id: string;
  name: string;
  is_active: boolean;
  created_at: string;
  ended_at: string | null;
  schedule_count: number;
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

export interface Laboratory {
  id: string;
  kiosk_id: string | null;
  kiosk_name: string | null;
  room_name: string;
  location_lat: number;
  location_lng: number;
  geofence_radius_m: number;
  is_active: boolean;
  kiosk_online: boolean;
  kiosk_offline_queue_count: number | null;
  kiosk_last_seen_at: string | null;
}

export type LabGeofence = Pick<Laboratory, 'id' | 'room_name' | 'location_lat' | 'location_lng' | 'geofence_radius_m'>;

export interface Workstation {
  id: string;
  lab_id: string;
  pc_number: number;
  status: PcStatus;
  qr_token?: string; // custodians, plus instructors for active-semester labs they teach
}

export interface Schedule {
  id: string;
  semester_id: string;
  semester_name: string;
  semester_is_active: boolean;
  instructor_id: string;
  instructor_name: string;
  lab_id: string;
  room_name: string;
  subject_id: string;
  subject_code: string;
  subject_title: string;
  section_id: string;
  section: string;
  day_of_week: number; // 0 = Sunday
  start_time: string; // HH:MM:SS
  end_time: string;
  roster_size: number;
  /** Only on `?current=true` results: OPEN before start, RUNNING, GRACE after end. */
  phase?: 'OPEN' | 'RUNNING' | 'GRACE';
}

export interface Subject { id: string; code: string; title: string; schedule_count: number; total_schedule_count?: number }
export interface Section { id: string; name: string; schedule_count: number; total_schedule_count?: number; student_count: number }

export interface RosterStudent {
  id: string;
  f_name: string;
  m_name: string | null;
  l_name: string;
  suffix: string | null;
  full_name: string;
  student_id: string | null;
  email: string;
  sections?: SectionRef[];
}

export interface ResolveStudentsResult {
  matched: RosterStudent[];
  skipped_inactive: {
    identifier: string;
    user_id: string;
    full_name: string;
    student_id: string | null;
    email: string;
  }[];
  failed_not_found: string[];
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

export interface SessionView {
  id: string;
  user_id: string;
  full_name: string;
  student_id: string | null;
  schedule_id: string;
  subject_code: string;
  workstation_id: string | null;
  pc_number: number | null;
  time_in: string;
  time_out: string | null;
  status: SessionStatus;
  result: AttendanceResult;
  notes: string[];
  review_status: ReviewState;
  grace_expires_at: string | null;
}

export interface Absence {
  user_id: string;
  f_name: string;
  m_name: string | null;
  l_name: string;
  suffix: string | null;
  full_name: string;
  student_id: string | null;
  reason: 'NO_TAP' | 'ABSENT_RESULT';
}
export interface AbsenceReport {
  date: string;
  absent: Absence[];
}

export type SheetMark = 'P' | 'L' | 'A';
export interface AttendanceSheet {
  schedule: {
    subject_code: string;
    subject_title: string;
    section_name: string;
    semester_name: string;
    instructor_name: string;
    room_name: string;
    day_of_week: number;
    start_time: string;
    end_time: string;
  };
  /** YYYY-MM-DD (lab time zone), the days the class met. */
  dates: string[];
  students: {
    user_id: string;
    student_id: string | null;
    f_name: string;
    m_name: string | null;
    l_name: string;
    suffix: string | null;
    marks: Record<string, SheetMark>;
  }[];
}

export type EnrollmentBatchStatus = 'ACTIVE' | 'ARCHIVED';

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

export interface EnrollmentBatchCreateResponse {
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

export interface KioskAck {
  status: 'CHECKED_IN' | 'CHECKED_OUT' | 'ALREADY_CHECKED_IN' | 'INVALID_CARD' | 'NO_SCHEDULE';
  student_name: string;
  lcd_line_1: string;
  lcd_line_2: string;
  beep_pattern: 'SHORT_DOUBLE' | 'SHORT_SINGLE' | 'LONG';
}

export interface Page<T> {
  items: T[];
  total: number;
}

export type LiveEvent =
  | { event: 'SESSION_UPDATED'; payload: SessionView }
  | { event: 'WORKSTATION_UPDATED'; payload: Pick<Workstation, 'id' | 'lab_id' | 'pc_number' | 'status'> & { qr_rotated?: boolean } }
  | {
      event: 'KIOSK_STATUS_UPDATED';
      payload: {
        kiosk_id: string;
        kiosk_name?: string;
        lab_id: string | null;
        online: boolean;
        offline_queue_count: number | null;
        last_seen_at: string | null;
      };
    }
  | {
      event: 'CARD_TAPPED';
      payload: { kiosk_id: string; rfid_uid: string; recorded_at_ms: number; bound_to: { id: string; full_name: string } | null };
    }
  | {
      event: 'ENROLLMENT_BOUND';
      payload: { kiosk_id: string; user_id: string; full_name: string; student_name: string };
    };

export interface ApiErrorBody {
  error: { code: string; message: string; [detail: string]: unknown };
}

export type RoomRequestStatus =
  | 'PENDING_ENDORSEMENT'
  | 'PENDING_CUSTODIAN_APPROVAL'
  | 'APPROVED'
  | 'REJECTED'
  | 'CANCELLED';

export interface RoomUseLog {
  id: string;
  request_id: string;
  user_id: string;
  time_in: string;
  time_out: string | null;
}

export interface RoomUseRequest {
  id: string;
  permission_code: string | null;
  lab_id: string;
  room_name: string;
  requester_id: string;
  requester_name: string;
  requester_role: Role;
  requester_student_id: string | null;
  endorser_id: string | null;
  endorser_name: string | null;
  custodian_id: string | null;
  custodian_name: string | null;
  request_date: string;
  start_time: string;
  end_time: string;
  purpose: string;
  status: RoomRequestStatus;
  endorser_remark: string | null;
  custodian_remark: string | null;
  created_at: string;
  endorsed_at: string | null;
  decided_at: string | null;
  cancelled_at: string | null;
  logs?: RoomUseLog[];
}

export interface RoomUseOptions {
  labs: { id: string; room_name: string }[];
  instructors: { id: string; full_name: string }[];
}

export interface RoomUseCreateInput {
  lab_id: string;
  request_date: string;
  start_time: string;
  end_time: string;
  purpose: string;
  endorser_id?: string | null;
}
