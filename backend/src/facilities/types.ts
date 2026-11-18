export interface Laboratory {
  id: string;
  kiosk_id: string;
  room_name: string;
  location_lat: number;
  location_lng: number;
  geofence_radius_m: number;
  is_active: boolean;
}

export type LaboratoryPatch = Partial<Omit<Laboratory, "id">>;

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
  subject_code: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
  roster_size: number;
}

export interface ScheduleInput {
  lab_id: string;
  instructor_id: string;
  subject_code: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
}

export interface RosterStudent {
  id: string;
  full_name: string;
  student_id: string | null;
  email: string;
}
