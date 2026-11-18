import type { Role } from "../shared/principal.js";

export interface PublicUser {
  id: string;
  full_name: string;
  email: string;
  role: Role;
  student_id: string | null;
  has_rfid: boolean;
  rfid_blocked_at: string | null;
  is_active: boolean;
  must_change_password: boolean;
  created_at: string;
}

export interface UserInput {
  full_name: string;
  email: string;
  role: "STUDENT" | "INSTRUCTOR";
  student_id?: string | null;
  rfid_uid?: string | null;
  is_active?: boolean;
}

export type UserPatch = Partial<UserInput>;

export interface ImportError {
  row: number;
  field: string;
  message: string;
}
