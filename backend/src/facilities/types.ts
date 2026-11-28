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

export type LaboratoryPatch = Partial<
  Omit<Laboratory, "id" | "kiosk_name" | "kiosk_online" | "kiosk_offline_queue_count" | "kiosk_last_seen_at">
> & { kiosk_name?: string };

export interface LaboratoryInput {
  room_name: string;
  location_lat: number;
  location_lng: number;
  kiosk_id?: string | null;
  kiosk_name?: string;
  geofence_radius_m?: number;
  is_active?: boolean;
}

export interface Workstation {
  id: string;
  lab_id: string;
  pc_number: number;
  status: "AVAILABLE" | "OCCUPIED" | "MAINTENANCE";
  qr_token?: string; // custodians, plus instructors for labs where they own an active-semester schedule
}

export interface WorkstationPatch {
  status?: "AVAILABLE" | "MAINTENANCE";
  regenerate_qr?: boolean;
  pc_number?: number;
}

export interface Semester {
  id: string;
  name: string;
  is_active: boolean;
  created_at: string;
  ended_at: string | null;
  schedule_count: number;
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
  day_of_week: number;
  start_time: string;
  end_time: string;
  roster_size: number;
}

export interface ScheduleInput {
  lab_id: string;
  instructor_id: string;
  subject_id: string;
  section_id: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
}

export interface ScheduleCreateInput extends ScheduleInput {
  user_ids: string[]; // the roster: required, at least one active student
}

export interface RosterStudent {
  id: string;
  f_name: string;
  m_name: string | null;
  l_name: string;
  suffix: string | null;
  full_name: string;
  student_id: string | null;
  email: string;
}

export interface Subject {
  id: string;
  code: string;
  title: string;
  schedule_count: number;
  total_schedule_count: number;
}

export interface Section {
  id: string;
  name: string;
  schedule_count: number;
  total_schedule_count: number;
  student_count: number;
}

export type RoomRequestStatus =
  | "PENDING_ENDORSEMENT"
  | "PENDING_CUSTODIAN_APPROVAL"
  | "APPROVED"
  | "REJECTED"
  | "CANCELLED";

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
  requester_role: "STUDENT" | "INSTRUCTOR" | "CUSTODIAN";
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

export interface RoomUseCreateInput {
  lab_id: string;
  request_date: string;
  start_time: string;
  end_time: string;
  purpose: string;
  endorser_id?: string | null;
}

export interface RoomUseOptions {
  labs: { id: string; room_name: string }[];
  instructors: { id: string; full_name: string }[];
}
