export type UserRole = 'STUDENT' | 'INSTRUCTOR' | 'CUSTODIAN';

export type PCStatus = 'AVAILABLE' | 'OCCUPIED' | 'MAINTENANCE';

export type SessionStatus =
  | 'PENDING_SEAT'
  | 'OCCUPIED'
  | 'AWAITING_TIMEOUT'
  | 'COMPLETED'
  | 'UNVERIFIED_EXIT'
  | 'EXPIRED';

export type ReviewState = 'NONE' | 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED';

export type TelemetryEventType =
  | 'LIVE_TAP'
  | 'OFFLINE_BATCH'
  | 'QR_CLAIM'
  | 'REMOTE_TIMEOUT';

export type KioskAckStatus =
  | 'CHECKED_IN'
  | 'CHECKED_OUT'
  | 'ALREADY_CHECKED_IN'
  | 'INVALID_CARD'
  | 'NO_SCHEDULE';

export interface User {
  id: string;
  full_name: string;
  email: string;
  role: UserRole;
  student_id?: string;
  rfid_uid_hash?: string;
  is_active?: boolean; // missing means active
  must_change_password?: boolean;
  created_at: string;
}

export interface Laboratory {
  id: string;
  kiosk_id: string;
  room_name: string;
  location_lat: number;
  location_lng: number;
  geofence_radius_m: number;
  is_active?: boolean; // missing means active
}

export interface Workstation {
  id: string;
  lab_id: string;
  pc_number: number;
  qr_token: string;
  status: PCStatus;
  current_session_id?: string;
  current_user_name?: string;
}

export interface ClassSchedule {
  id: string;
  instructor_id: string;
  instructor_name?: string;
  lab_id: string;
  room_name?: string;
  subject_code: string;
  day_of_week: number; // 0 = Sunday, 1 = Monday, ... 6 = Saturday
  start_time: string; // HH:mm:ss or HH:mm
  end_time: string; // HH:mm:ss or HH:mm
}

export interface ClassEnrollment {
  schedule_id: string;
  user_id: string;
  enrolled_at: string;
}

export interface AttendanceSession {
  id: string;
  user_id: string;
  user_name?: string;
  student_id?: string;
  schedule_id: string;
  subject_code?: string;
  workstation_id?: string;
  pc_number?: number;
  lab_id?: string;
  room_name?: string;
  time_in: string;
  time_out?: string;
  claim_lat?: number;
  claim_lng?: number;
  timeout_lat?: number;
  timeout_lng?: number;
  status: SessionStatus;
  is_flagged: boolean;
  flag_reason?: string;
  review_status: ReviewState;
  cadence_delta_ms?: number;
  distance_m?: number;
}

export interface TelemetryLog {
  id: string;
  kiosk_id: string;
  event_type: TelemetryEventType;
  payload: Record<string, unknown>;
  cadence_delta_ms?: number;
  distance_m?: number;
  anomaly_score?: number;
  recorded_at: string;
  ingested_at: string;
}

export interface KioskAckPayload {
  status: KioskAckStatus;
  student_name: string;
  lcd_line_1: string;
  lcd_line_2: string;
  beep_pattern: 'SINGLE_SHORT' | 'SHORT_DOUBLE' | 'LONG_DOUBLE' | 'ERROR_TRIPLE';
}

export type WSEventType =
  | 'SESSION_UPDATED'
  | 'WORKSTATION_UPDATED'
  | 'ANOMALY_FLAGGED'
  | 'KIOSK_RFID_TAPPED';

export interface WSMessage<T = unknown> {
  event: WSEventType;
  payload: T;
}

export interface SmartLabState {
  currentUser: User | null;
  users: User[];
  labs: Laboratory[];
  workstations: Workstation[];
  schedules: ClassSchedule[];
  enrollments: ClassEnrollment[];
  sessions: AttendanceSession[];
  telemetryLogs: TelemetryLog[];
  lastKioskAck: KioskAckPayload | null;
  lastTapRecord: { kioskId: string; rfidUid: string; timestampMs: number } | null;
  selectedLabId: string;
}
