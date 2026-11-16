import type { AttendanceSession, ClassEnrollment, ClassSchedule, Laboratory, User } from '../types/domain';
import { normalizeRfidUid } from './crypto';

// Pure validation for custodian administration. Each returns an error message, or null when valid.

export const isActive = (x: { is_active?: boolean }): boolean => x.is_active !== false;

// A card is a hex UID, unique across users (matches the unique rfid_uid_hash column).
export function validateRfidUid(rawUid: string, users: User[], selfId?: string): string | null {
  const uid = normalizeRfidUid(rawUid);
  if (uid.length < 4) return 'Enter the card UID (at least 4 hex characters).';
  if (uid.length > 20) return 'Card UID is too long.';
  const holder = users.find((u) => u.id !== selfId && u.rfid_uid_hash && normalizeRfidUid(u.rfid_uid_hash) === uid);
  if (holder) return `This card is already bound to ${holder.full_name}.`;
  return null;
}

// Whole-day inclusive range on time_in, using local days. Empty bound means open.
export function inDateRange(timeInIso: string, from: string, to: string): boolean {
  const t = new Date(timeInIso).getTime();
  if (from && t < new Date(`${from}T00:00:00`).getTime()) return false;
  if (to && t > new Date(`${to}T23:59:59.999`).getTime()) return false;
  return true;
}

export interface LabInput {
  room_name: string;
  kiosk_id: string;
  location_lat: number;
  location_lng: number;
  geofence_radius_m: number;
}

export function validateLab(input: LabInput, labs: Laboratory[], selfId?: string): string | null {
  const room = input.room_name.trim();
  const kiosk = input.kiosk_id.trim();
  if (!room) return 'Room name is required.';
  if (room.length > 100) return 'Room name must be 100 characters or fewer.';
  if (!kiosk) return 'Kiosk ID is required.';
  if (kiosk.length > 50) return 'Kiosk ID must be 50 characters or fewer.';
  if (!/^[A-Za-z0-9_-]+$/.test(kiosk)) return 'Kiosk ID can only use letters, numbers, dashes and underscores.';
  if (labs.some((l) => l.id !== selfId && l.kiosk_id.toLowerCase() === kiosk.toLowerCase())) {
    return `Kiosk ID "${kiosk}" is already used by another laboratory.`;
  }
  if (!Number.isFinite(input.location_lat) || Math.abs(input.location_lat) > 90) return 'Latitude must be between -90 and 90.';
  if (!Number.isFinite(input.location_lng) || Math.abs(input.location_lng) > 180) return 'Longitude must be between -180 and 180.';
  if (!(input.geofence_radius_m >= 30 && input.geofence_radius_m <= 50)) return 'Geofence radius must be between 30 and 50 m.';
  return null;
}

export function labDeleteBlock(labId: string, sessions: AttendanceSession[]): string | null {
  if (sessions.some((s) => s.lab_id === labId)) {
    return 'Attendance records exist for this laboratory, so it cannot be deleted. Deactivate it instead.';
  }
  return null;
}

// The last active lab cannot be deactivated or deleted, so taps and pickers always have a target.
export function lastActiveLabBlock(labId: string, labs: Laboratory[]): string | null {
  const others = labs.filter((l) => l.id !== labId && isActive(l));
  return others.length === 0 ? 'At least one laboratory must stay active.' : null;
}

export interface UserInput {
  full_name: string;
  email: string;
  role: 'STUDENT' | 'INSTRUCTOR';
  student_id: string;
  rfid_uid: string; // optional, '' for none
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateUser(input: UserInput, users: User[], selfId?: string): string | null {
  const name = input.full_name.trim();
  const email = input.email.trim();
  const sid = input.student_id.trim();
  if (!name) return 'Full name is required.';
  if (name.length > 150) return 'Full name must be 150 characters or fewer.';
  if (!EMAIL_RE.test(email)) return 'Enter a valid email address.';
  if (email.length > 255) return 'Email must be 255 characters or fewer.';
  if (users.some((u) => u.id !== selfId && u.email.toLowerCase() === email.toLowerCase())) {
    return `Email ${email} is already in use.`;
  }
  if (input.role === 'STUDENT') {
    if (!sid) return 'Student ID is required.';
    if (sid.length > 50) return 'Student ID must be 50 characters or fewer.';
    if (users.some((u) => u.id !== selfId && u.student_id?.toLowerCase() === sid.toLowerCase())) {
      return `Student ID ${sid} is already in use.`;
    }
    if (input.rfid_uid.trim()) return validateRfidUid(input.rfid_uid, users, selfId);
  } else if (sid || input.rfid_uid.trim()) {
    return 'Instructors do not have a student ID or RFID card.';
  }
  return null;
}

export function userDeleteBlock(
  user: User,
  sessions: AttendanceSession[],
  schedules: ClassSchedule[],
): string | null {
  if (sessions.some((s) => s.user_id === user.id)) {
    return 'This account has attendance history, so it cannot be deleted. Deactivate it instead.';
  }
  if (user.role === 'INSTRUCTOR' && schedules.some((s) => s.instructor_id === user.id)) {
    return 'This instructor still has class schedules. Reassign them first.';
  }
  return null;
}

// Roster members must be active students.
export function validateRoster(userIds: string[], users: User[]): string | null {
  const unique = new Set(userIds);
  for (const id of unique) {
    const u = users.find((x) => x.id === id);
    if (!u || u.role !== 'STUDENT') return 'Only students can be on a roster.';
    if (!isActive(u)) return `${u.full_name} is inactive.`;
  }
  return null;
}

export const rosterOf = (enrollments: ClassEnrollment[], scheduleId: string): string[] =>
  enrollments.filter((e) => e.schedule_id === scheduleId).map((e) => e.user_id);

// Roster edits: custodians any schedule, instructors only their own classes (mirrors the API's RBAC).
export function rosterEditBlock(me: User | null, schedule: ClassSchedule | undefined): string | null {
  if (!schedule) return 'Schedule not found.';
  if (me?.role === 'CUSTODIAN') return null;
  if (me?.role === 'INSTRUCTOR' && schedule.instructor_id === me.id) return null;
  return 'You can only edit rosters of your own classes.';
}
