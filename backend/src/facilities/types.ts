export interface Laboratory {
  id: string;
  kiosk_id: string | null;
  room_name: string;
  location_lat: number;
  location_lng: number;
  geofence_radius_m: number;
  is_active: boolean;
  kiosk_online: boolean;
  kiosk_offline_queue_count: number | null;
  kiosk_last_seen_at: string | null;
}

export type LaboratoryPatch = Partial<Omit<Laboratory, "id" | "kiosk_online" | "kiosk_offline_queue_count" | "kiosk_last_seen_at">>;

export interface LaboratoryInput {
  room_name: string;
  location_lat: number;
  location_lng: number;
  kiosk_id?: string | null;
  geofence_radius_m?: number;
  is_active?: boolean;
}

export interface Workstation {
  id: string;
  lab_id: string;
  pc_number: number;
  status: "AVAILABLE" | "OCCUPIED" | "MAINTENANCE";
  qr_token?: string; // custodians only: the token is the proof of being at the PC
}

export interface WorkstationPatch {
  status?: "AVAILABLE" | "MAINTENANCE";
  regenerate_qr?: boolean;
  pc_number?: number;
}

export interface Schedule {
  id: string;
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
}

export interface Section {
  id: string;
  name: string;
  schedule_count: number;
}
