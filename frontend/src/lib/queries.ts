import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AbsenceReport, AttendanceResult, Laboratory, LabGeofence, Page, PcStatus, PublicUser, RosterStudent, Schedule, SessionView, Workstation,
  ReviewState,
} from '@/types/api';
import { api, apiBlob } from './api';

type Params = Record<string, string | number | boolean | undefined>;
const qs = (p: Params = {}) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== '') q.set(k, String(v));
  const s = q.toString();
  return s ? `?${s}` : '';
};

export interface SessionFilters {
  me?: boolean;
  active?: boolean;
  workstation_id?: string;
  schedule_id?: string;
  from?: string; // ISO date, inclusive
  to?: string;
  review_status?: ReviewState;
  limit?: number;
  offset?: number;
}
export interface WorkstationFilters { lab_id?: string; status?: PcStatus; limit?: number; offset?: number }
export interface ScheduleFilters { lab_id?: string; instructor_id?: string; day_of_week?: number; limit?: number; offset?: number }
export interface UserFilters { role?: 'STUDENT' | 'INSTRUCTOR'; q?: string; limit?: number; offset?: number }
export interface ScheduleInput {
  lab_id: string;
  instructor_id: string;
  subject_code: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
}
export interface UserInput {
  full_name: string;
  email: string;
  role: 'STUDENT' | 'INSTRUCTOR';
  student_id?: string | null;
  rfid_uid?: string | null;
  is_active?: boolean;
}
export interface LabPatch {
  room_name?: string;
  kiosk_id?: string;
  location_lat?: number;
  location_lng?: number;
  geofence_radius_m?: number;
  is_active?: boolean;
}
export interface ImportRowError { row: number; field: string; message: string }

export const keys = {
  sessions: ['sessions'] as const,
  workstations: ['workstations'] as const,
  schedules: ['schedules'] as const,
  roster: ['roster'] as const,
  absences: ['absences'] as const,
  users: ['users'] as const,
  labs: ['labs'] as const,
  geofences: ['geofences'] as const,
};

// ---- reads ----

export function useSessions(filters: SessionFilters = {}, options: { refetchInterval?: number; enabled?: boolean } = {}) {
  return useQuery({
    queryKey: [...keys.sessions, filters],
    queryFn: () => api<Page<SessionView>>('GET', `/api/v1/attendance-sessions${qs({ ...filters })}`),
    placeholderData: keepPreviousData,
    ...options,
  });
}

export function useWorkstations(filters: WorkstationFilters, enabled = true) {
  return useQuery({
    queryKey: [...keys.workstations, filters],
    queryFn: () => api<Page<Workstation>>('GET', `/api/v1/workstations${qs({ ...filters })}`),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useSchedules(filters: ScheduleFilters = {}) {
  return useQuery({
    queryKey: [...keys.schedules, filters],
    queryFn: () => api<Page<Schedule>>('GET', `/api/v1/class-schedules${qs({ ...filters })}`),
    placeholderData: keepPreviousData,
  });
}

export function useRoster(scheduleId: string | undefined) {
  return useQuery({
    queryKey: [...keys.roster, scheduleId],
    queryFn: () => api<RosterStudent[]>('GET', `/api/v1/class-schedules/${scheduleId}/roster`),
    enabled: Boolean(scheduleId),
  });
}

export function useAbsences(scheduleId: string | undefined, date: string | undefined) {
  return useQuery({
    queryKey: [...keys.absences, scheduleId, date],
    queryFn: () => api<AbsenceReport>('GET', `/api/v1/class-schedules/${scheduleId}/absences${qs({ date })}`),
    enabled: Boolean(scheduleId),
    retry: false, // a 422 "class does not meet that day" is an answer, not a transient failure
  });
}

export function useUsers(filters: UserFilters = {}) {
  return useQuery({
    queryKey: [...keys.users, filters],
    queryFn: () => api<Page<PublicUser>>('GET', `/api/v1/users${qs({ ...filters })}`),
    placeholderData: keepPreviousData,
  });
}

/** Custodian only: full laboratory rows including kiosk_id. */
export function useLabs(enabled = true) {
  return useQuery({ queryKey: keys.labs, queryFn: () => api<Laboratory[]>('GET', '/api/v1/laboratories'), enabled });
}

export function useGeofences(enabled = true) {
  return useQuery({ queryKey: keys.geofences, queryFn: () => api<LabGeofence[]>('GET', '/api/v1/laboratories/geofence'), enabled });
}

export async function exportSessionsCsv(filters: Omit<SessionFilters, 'limit' | 'offset'>): Promise<Blob> {
  return apiBlob(`/api/v1/attendance-sessions${qs({ ...filters, export: 'csv' })}`);
}

// ---- mutations ----

function useInvalidating<V, R>(fn: (v: V) => Promise<R>, ...invalidate: (readonly string[])[]) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => Promise.all(invalidate.map((queryKey) => qc.invalidateQueries({ queryKey }))),
  });
}

const patchSession = (id: string, body: object) => api<SessionView>('PATCH', `/api/v1/attendance-sessions/${id}`, body);

export const useClaimSeat = () =>
  useInvalidating((v: { id: string; qr_token: string; lat: number; lng: number }) => patchSession(v.id, { action: 'claim_seat', qr_token: v.qr_token, lat: v.lat, lng: v.lng }), keys.sessions, keys.workstations);

export const useRemoteTimeout = () =>
  useInvalidating((v: { id: string; lat: number; lng: number }) => patchSession(v.id, { action: 'remote_timeout', lat: v.lat, lng: v.lng }), keys.sessions, keys.workstations);

export const useReviewSession = () =>
  useInvalidating((v: { id: string; review_status: 'APPROVED' | 'REJECTED' }) => patchSession(v.id, { action: 'instructor_review', review_status: v.review_status }), keys.sessions, keys.absences);

export const useSetResult = () =>
  useInvalidating((v: { id: string; result: AttendanceResult }) => patchSession(v.id, { action: 'set_result', result: v.result }), keys.sessions, keys.absences);

export const useCreateWorkstation = () =>
  useInvalidating((v: { lab_id: string; pc_number: number }) => api<Workstation>('POST', '/api/v1/workstations', v), keys.workstations);

export const useUpdateWorkstation = () =>
  useInvalidating(
    (v: { id: string; status?: 'AVAILABLE' | 'MAINTENANCE'; regenerate_qr?: boolean; pc_number?: number }) => {
      const { id, ...body } = v;
      return api<Workstation>('PATCH', `/api/v1/workstations/${id}`, body);
    },
    keys.workstations,
  );

export const useDeleteWorkstation = () => useInvalidating((id: string) => api<void>('DELETE', `/api/v1/workstations/${id}`), keys.workstations);

export const useCreateSchedule = () => useInvalidating((v: ScheduleInput) => api<Schedule>('POST', '/api/v1/class-schedules', v), keys.schedules);

/** PATCH needs the full body. */
export const useUpdateSchedule = () =>
  useInvalidating((v: { id: string } & ScheduleInput) => {
    const { id, ...body } = v;
    return api<Schedule>('PATCH', `/api/v1/class-schedules/${id}`, body);
  }, keys.schedules);

export const useDeleteSchedule = () => useInvalidating((id: string) => api<void>('DELETE', `/api/v1/class-schedules/${id}`), keys.schedules, keys.roster);

export const usePutRoster = () =>
  useInvalidating((v: { scheduleId: string; user_ids: string[] }) => api<RosterStudent[]>('PUT', `/api/v1/class-schedules/${v.scheduleId}/roster`, { user_ids: v.user_ids }), keys.roster, keys.schedules, keys.absences);

export const useCopyRoster = () =>
  useInvalidating(async (v: { fromScheduleId: string; toScheduleId: string }) => {
    const source = await api<RosterStudent[]>('GET', `/api/v1/class-schedules/${v.fromScheduleId}/roster`);
    return api<RosterStudent[]>('PUT', `/api/v1/class-schedules/${v.toScheduleId}/roster`, { user_ids: source.map((s) => s.id) });
  }, keys.roster, keys.schedules, keys.absences);

export const useCreateUser = () => useInvalidating((v: UserInput) => api<{ user: PublicUser; temporary_password: string }>('POST', '/api/v1/users', v), keys.users);

export const useUpdateUser = () =>
  useInvalidating((v: { id: string } & Partial<UserInput>) => {
    const { id, ...body } = v;
    return api<PublicUser>('PATCH', `/api/v1/users/${id}`, body);
  }, keys.users);

export const useDeleteUser = () => useInvalidating((id: string) => api<void>('DELETE', `/api/v1/users/${id}`), keys.users);

/** Rejects with ApiError code IMPORT_INVALID; per-row errors are in `err.details.errors` (ImportRowError[]). */
export const useImportUsers = () =>
  useInvalidating((csv: string) => api<{ created: { email: string; temporary_password: string }[] }>('POST', '/api/v1/users/import', { csv }), keys.users);

export const useBindRfid = () => useInvalidating((v: { id: string; rfid_uid: string }) => api<PublicUser>('POST', `/api/v1/users/${v.id}/rfid`, { rfid_uid: v.rfid_uid }), keys.users);
export const useUnbindRfid = () => useInvalidating((id: string) => api<PublicUser>('DELETE', `/api/v1/users/${id}/rfid`), keys.users);
export const useBlockRfid = () => useInvalidating((id: string) => api<PublicUser>('POST', `/api/v1/users/${id}/rfid/block`), keys.users);
export const useUnblockRfid = () => useInvalidating((id: string) => api<PublicUser>('DELETE', `/api/v1/users/${id}/rfid/block`), keys.users);
export const useResetPassword = () => useInvalidating((id: string) => api<{ temporary_password: string }>('POST', `/api/v1/users/${id}/reset-password`), keys.users);

export const useUpdateLab = () =>
  useInvalidating((v: { id: string } & LabPatch) => {
    const { id, ...body } = v;
    return api<Laboratory>('PATCH', `/api/v1/laboratories/${id}`, body);
  }, keys.labs, keys.geofences);
