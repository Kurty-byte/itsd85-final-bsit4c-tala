import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AbsenceReport, AttendanceResult, AttendanceSheet, AuditAction, AuditActor, AuditLogRow, AuditTargetType, AttendanceCalendar, BackupItem, BackupsResponse, MyClass,
  EnrollmentBatchCreateResponse, EnrollmentBatchDetail, EnrollmentBatchStatus, EnrollmentBatchSummary,
  EnrollSchedulesResult, Kiosk, LabAttendanceRow, Laboratory, LabGeofence, Page, PcStatus, PublicUser, ResolveStudentsResult,
  Role, RoomRequestStatus, RoomUseCreateInput, RoomUseOptions, RoomUseRequest,
  RosterStudent, Schedule, Section, Semester, SessionView, Subject, SystemStatus, Workstation,
  ReviewState, SessionStatus,
} from '@/types/api';
import { api, apiBlob } from './api';

type Params = Record<string, string | number | boolean | undefined | (string | number)[]>;
/** Arrays become repeated params (`status=A&status=B`); empty values and empty arrays are dropped. */
export const qs = (p: Params = {}) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) {
    if (Array.isArray(v)) v.forEach((x) => q.append(k, String(x)));
    else if (v !== undefined && v !== '') q.set(k, String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : '';
};

export type SortOrder = 'asc' | 'desc';
interface Sorted { sort?: string; order?: SortOrder }

export interface SessionFilters {
  me?: boolean;
  active?: boolean;
  semester_id?: string;
  workstation_id?: string;
  schedule_id?: string;
  from?: string; // ISO date, inclusive
  to?: string;
  review_status?: ReviewState | ReviewState[];
  status?: SessionStatus[];
  result?: AttendanceResult[];
  has_workstation?: boolean;
  sort?: string;
  order?: SortOrder;
  limit?: number;
  offset?: number;
}
export interface LabAttendanceFilters extends Sorted {
  lab_id?: string;
  semester_id?: string;
  from?: string;
  to?: string;
  q?: string;
  status?: SessionStatus[];
  limit?: number;
  offset?: number;
}
export interface WorkstationFilters { lab_id?: string; status?: PcStatus; limit?: number; offset?: number }
export interface ScheduleFilters extends Sorted { lab_id?: string; instructor_id?: string; semester_id?: string; day_of_week?: number | number[]; limit?: number; offset?: number }
export interface UserFilters extends Sorted { role?: Role; q?: string; student_ids?: string[]; section_id?: string; is_active?: boolean; has_rfid?: boolean; limit?: number; offset?: number }
export interface CatalogFilters extends Sorted { q?: string; limit?: number; offset?: number }
export interface ScheduleInput {
  lab_id: string;
  instructor_id: string;
  subject_id: string;
  section_id: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
}
/** A new class must come with its roster (at least one student). */
export interface ScheduleCreateInput extends ScheduleInput { user_ids: string[] }
export interface UserInput {
  f_name: string;
  m_name?: string | null;
  l_name: string;
  suffix?: string | null;
  email: string;
  role: Role;
  student_id?: string | null;
  rfid_uid?: string | null;
  section_ids?: string[];
  is_active?: boolean;
}
export interface LabCreateInput {
  room_name: string;
  location_lat: number;
  location_lng: number;
  kiosk_id?: string | null;
  kiosk_name?: string;
  geofence_radius_m?: number;
}
export interface LabPatch {
  room_name?: string;
  kiosk_id?: string | null;
  kiosk_name?: string;
  location_lat?: number;
  location_lng?: number;
  geofence_radius_m?: number;
  is_active?: boolean;
}
export interface ImportRowError { row: number; field: string; message: string }

export const keys = {
  sessions: ['sessions'] as const,
  labAttendance: ['lab-attendance'] as const,
  workstations: ['workstations'] as const,
  schedules: ['schedules'] as const,
  semesters: ['semesters'] as const,
  subjects: ['subjects'] as const,
  sections: ['sections'] as const,
  sectionStudents: ['section-students'] as const,
  roster: ['roster'] as const,
  absences: ['absences'] as const,
  users: ['users'] as const,
  students: ['students'] as const,
  enrollmentBatches: ['enrollment-batches'] as const,
  labs: ['labs'] as const,
  roomRequests: ['room-requests'] as const,
  roomRequestOptions: ['room-request-options'] as const,
  kiosks: ['kiosks'] as const,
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

/** Classes whose live-map window is open now (current) or start later today (upcoming); the server decides "now" in LAB_TZ. */
export function useLiveClasses(kind: 'current' | 'upcoming', enabled = true) {
  return useQuery({
    queryKey: [...keys.schedules, 'live', kind],
    queryFn: () => api<Page<Schedule>>('GET', `/api/v1/class-schedules${qs({ [kind]: true })}`),
    refetchInterval: 30_000, // phases change with the clock, not with a socket event
    enabled,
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
    queryFn: () => api<Page<PublicUser>>('GET', `/api/v1/users${qs({ ...filters, student_ids: filters.student_ids?.join(',') })}`),
    placeholderData: keepPreviousData,
  });
}

export function useStudentsDirectory(filters: { q?: string; student_ids?: string[]; section_id?: string; limit?: number; offset?: number } = {}, enabled = true) {
  return useQuery({
    queryKey: [...keys.students, filters],
    queryFn: () => api<Page<RosterStudent>>('GET', `/api/v1/students${qs({ ...filters, student_ids: filters.student_ids?.join(',') })}`),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useSemesters(enabled = true) {
  return useQuery({
    queryKey: keys.semesters,
    queryFn: () => api<{ items: Semester[]; active_semester_id: string | null }>('GET', '/api/v1/semesters'),
    enabled,
  });
}

export function useKiosks(enabled = true) {
  return useQuery({
    queryKey: keys.kiosks,
    queryFn: () => api<Kiosk[]>('GET', '/api/v1/kiosks'),
    enabled,
  });
}

export function useSectionStudents(sectionId: string | undefined) {
  return useQuery({
    queryKey: [...keys.sectionStudents, sectionId],
    queryFn: () => api<RosterStudent[]>('GET', `/api/v1/sections/${sectionId}/students`),
    enabled: Boolean(sectionId),
  });
}

export function useEnrollmentBatches(filters: { status?: EnrollmentBatchStatus; limit?: number; offset?: number } = {}) {
  return useQuery({
    queryKey: [...keys.enrollmentBatches, filters],
    queryFn: () => api<Page<EnrollmentBatchSummary>>('GET', `/api/v1/enrollment-batches${qs({ ...filters })}`),
    placeholderData: keepPreviousData,
  });
}

export function useEnrollmentBatch(id: string | undefined) {
  return useQuery({
    queryKey: [...keys.enrollmentBatches, id],
    queryFn: () => api<EnrollmentBatchDetail>('GET', `/api/v1/enrollment-batches/${id}`),
    enabled: Boolean(id),
  });
}

export function useSubjects(filters: CatalogFilters = {}) {
  return useQuery({
    queryKey: [...keys.subjects, filters],
    queryFn: () => api<Page<Subject>>('GET', `/api/v1/subjects${qs({ ...filters })}`),
    placeholderData: keepPreviousData,
  });
}

export function useSections(filters: CatalogFilters = {}) {
  return useQuery({
    queryKey: [...keys.sections, filters],
    queryFn: () => api<Page<Section>>('GET', `/api/v1/sections${qs({ ...filters })}`),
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

export function fetchAttendanceSheet(scheduleId: string): Promise<AttendanceSheet> {
  return api<AttendanceSheet>('GET', `/api/v1/class-schedules/${scheduleId}/attendance-sheet`);
}

export async function exportSessionsCsv(filters: Omit<SessionFilters, 'limit' | 'offset'>): Promise<Blob> {
  return apiBlob(`/api/v1/attendance-sessions${qs({ ...filters, export: 'csv' })}`);
}

export const labAttendanceQueryString = (filters: LabAttendanceFilters = {}, extra: Record<string, string | undefined> = {}) =>
  qs({
    lab_id: filters.lab_id,
    semester_id: filters.semester_id,
    from: filters.from,
    to: filters.to,
    q: filters.q,
    status: filters.status,
    sort: filters.sort,
    order: filters.order,
    limit: filters.limit,
    offset: filters.offset,
    ...extra,
  });

export function fetchLabAttendance(filters: LabAttendanceFilters = {}) {
  return api<Page<LabAttendanceRow>>('GET', `/api/v1/lab-attendance${labAttendanceQueryString(filters)}`);
}

export function useLabAttendance(filters: LabAttendanceFilters = {}, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: [...keys.labAttendance, filters],
    queryFn: () => fetchLabAttendance(filters),
    placeholderData: keepPreviousData,
    ...options,
  });
}

export async function downloadLabAttendanceCsv(filters: Omit<LabAttendanceFilters, 'limit' | 'offset'>): Promise<Blob> {
  return apiBlob(`/api/v1/lab-attendance${labAttendanceQueryString(filters, { export: 'csv' })}`);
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
  useInvalidating(
    (v: { id: string; qr_token: string; lat: number; lng: number; accuracy_m?: number }) =>
      patchSession(v.id, { action: 'claim_seat', qr_token: v.qr_token, lat: v.lat, lng: v.lng, ...(v.accuracy_m !== undefined ? { accuracy_m: v.accuracy_m } : {}) }),
    keys.sessions,
    keys.workstations,
  );

export const useRemoteTimeout = () =>
  useInvalidating(
    (v: { id: string; lat: number; lng: number; accuracy_m?: number }) =>
      patchSession(v.id, { action: 'remote_timeout', lat: v.lat, lng: v.lng, ...(v.accuracy_m !== undefined ? { accuracy_m: v.accuracy_m } : {}) }),
    keys.sessions,
    keys.workstations,
  );

export const useReviewSession = () =>
  useInvalidating((v: { id: string; review_status: 'APPROVED' | 'REJECTED' }) => patchSession(v.id, { action: 'instructor_review', review_status: v.review_status }), keys.sessions, keys.absences);

export const useSetResult = () =>
  useInvalidating((v: { id: string; result: AttendanceResult }) => patchSession(v.id, { action: 'set_result', result: v.result }), keys.sessions, keys.absences);

export const useManualCheckIn = () =>
  useInvalidating(
    (v: { schedule_id: string; user_id: string; workstation_id?: string | null }) => api<SessionView>('POST', '/api/v1/attendance-sessions/manual', v),
    keys.sessions,
    keys.workstations,
    keys.absences,
  );

export const useManualSeat = () =>
  useInvalidating((v: { id: string; workstation_id: string }) => patchSession(v.id, { action: 'manual_seat', workstation_id: v.workstation_id }), keys.sessions, keys.workstations);

export const useManualCheckout = () =>
  useInvalidating((id: string) => patchSession(id, { action: 'manual_checkout' }), keys.sessions, keys.workstations, keys.absences);

export const useReassignPc = () =>
  useInvalidating(
    (v: { id: string; workstation_id: string; mark_previous_maintenance?: boolean }) =>
      patchSession(v.id, { action: 'reassign_pc', workstation_id: v.workstation_id, mark_previous_maintenance: v.mark_previous_maintenance }),
    keys.sessions,
    keys.workstations,
  );

// ---- bulk (all-or-nothing: one failing id rejects the batch with ApiError BULK_FAILED, `err.details.errors` = BulkError[]) ----

export interface BulkError { id: string; code: string; message: string }
const bulkPost = (path: string, body: object) => api<{ count: number }>('POST', path, body);

export type BulkUserInput =
  | { action: 'activate' | 'deactivate' | 'delete'; ids: string[] }
  | { action: 'bind_sections' | 'replace_sections' | 'unbind_sections'; ids: string[]; section_ids: string[] };

export const useBulkUsers = () =>
  useInvalidating((v: BulkUserInput) => bulkPost('/api/v1/users/bulk', v), keys.users, keys.sections, keys.roster, keys.schedules);
export const useBulkSubjects = () => useInvalidating((ids: string[]) => bulkPost('/api/v1/subjects/bulk', { action: 'delete', ids }), keys.subjects, keys.schedules);
export const useBulkSections = () => useInvalidating((ids: string[]) => bulkPost('/api/v1/sections/bulk', { action: 'delete', ids }), keys.sections, keys.schedules);
export const useBulkSchedules = () => useInvalidating((ids: string[]) => bulkPost('/api/v1/class-schedules/bulk', { action: 'delete', ids }), keys.schedules, keys.roster, keys.absences);
export const useBulkSessions = () =>
  useInvalidating(
    (v: { action: 'set_result'; result: AttendanceResult; ids: string[] } | { action: 'instructor_review'; review_status: 'APPROVED' | 'REJECTED'; ids: string[] }) => bulkPost('/api/v1/attendance-sessions/bulk', v),
    keys.sessions,
    keys.absences,
  );

export const useCreateWorkstations = () =>
  useInvalidating(
    (v: { lab_id: string; start: number; count: number }) => api<{ items: Workstation[] }>('POST', '/api/v1/workstations/batch', v),
    keys.workstations,
  );

export const useUpdateWorkstation = () =>
  useInvalidating(
    (v: { id: string; status?: 'AVAILABLE' | 'MAINTENANCE'; regenerate_qr?: boolean; pc_number?: number }) => {
      const { id, ...body } = v;
      return api<Workstation>('PATCH', `/api/v1/workstations/${id}`, body);
    },
    keys.workstations,
  );

export const useBulkRotateWorkstations = () =>
  useInvalidating(
    (v: { lab_id: string; workstation_ids?: string[] }) =>
      api<{ items: Workstation[]; rotated: number }>('POST', '/api/v1/workstations/bulk-rotate', v),
    keys.workstations,
  );

export const useDeleteWorkstation = () => useInvalidating((id: string) => api<void>('DELETE', `/api/v1/workstations/${id}`), keys.workstations);

export const useCreateSchedule = () => useInvalidating((v: ScheduleCreateInput) => api<Schedule>('POST', '/api/v1/class-schedules', v), keys.schedules);

/** PATCH needs the full body. */
export const useUpdateSchedule = () =>
  useInvalidating((v: { id: string } & ScheduleInput) => {
    const { id, ...body } = v;
    return api<Schedule>('PATCH', `/api/v1/class-schedules/${id}`, body);
  }, keys.schedules);

export const useDeleteSchedule = () => useInvalidating((id: string) => api<void>('DELETE', `/api/v1/class-schedules/${id}`), keys.schedules, keys.roster);

export const usePutRoster = () =>
  useInvalidating((v: { scheduleId: string; user_ids: string[] }) => api<RosterStudent[]>('PUT', `/api/v1/class-schedules/${v.scheduleId}/roster`, { user_ids: v.user_ids }), keys.roster, keys.schedules, keys.absences);

export const useCreateUser = () => useInvalidating((v: UserInput) => api<{ user: PublicUser; temporary_password: string }>('POST', '/api/v1/users', v), keys.users, keys.sections, keys.sectionStudents);

export const useUpdateUser = () =>
  useInvalidating((v: { id: string } & Partial<UserInput>) => {
    const { id, ...body } = v;
    return api<PublicUser>('PATCH', `/api/v1/users/${id}`, body);
  }, keys.users, keys.sections, keys.sectionStudents);

export const useDeleteUser = () => useInvalidating((id: string) => api<void>('DELETE', `/api/v1/users/${id}`), keys.users, keys.sections, keys.sectionStudents);

/** Rejects with ApiError code IMPORT_INVALID; per-row errors are in `err.details.errors` (ImportRowError[]). */
export const useImportUsers = () =>
  useInvalidating(
    (v: string | { csv: string; role?: 'STUDENT' | 'INSTRUCTOR' }) => {
      const body = typeof v === 'string' ? { csv: v, role: 'STUDENT' } : v;
      return api<{ created: { id: string; full_name: string; student_id: string | null; email: string; temporary_password: string }[] }>('POST', '/api/v1/users/import', body);
    },
    keys.users,
    keys.sections,
    keys.sectionStudents,
  );

export const useResolveStudents = () =>
  useMutation({
    mutationFn: (v: { csv?: string; identifiers?: string[] }) => api<ResolveStudentsResult>('POST', '/api/v1/students/resolve', v),
  });

export interface SubjectInput { code: string; title: string }
export interface SectionInput { name: string }

export const useCreateSubject = () => useInvalidating((v: SubjectInput) => api<Subject>('POST', '/api/v1/subjects', v), keys.subjects, keys.schedules);
export const useUpdateSubject = () =>
  useInvalidating((v: { id: string } & Partial<SubjectInput>) => {
    const { id, ...body } = v;
    return api<Subject>('PATCH', `/api/v1/subjects/${id}`, body);
  }, keys.subjects, keys.schedules);
export const useDeleteSubject = () => useInvalidating((id: string) => api<void>('DELETE', `/api/v1/subjects/${id}`), keys.subjects, keys.schedules);
/** Rejects with ApiError code IMPORT_INVALID; per-row errors are in `err.details.errors` (ImportRowError[]). */
export const useImportSubjects = () => useInvalidating((csv: string) => api<{ created: Subject[] }>('POST', '/api/v1/subjects/import', { csv }), keys.subjects, keys.schedules);

export const useCreateSection = () => useInvalidating((v: SectionInput) => api<Section>('POST', '/api/v1/sections', v), keys.sections, keys.schedules);
export const useUpdateSection = () =>
  useInvalidating((v: { id: string } & Partial<SectionInput>) => {
    const { id, ...body } = v;
    return api<Section>('PATCH', `/api/v1/sections/${id}`, body);
  }, keys.sections, keys.schedules);
export const useDeleteSection = () => useInvalidating((id: string) => api<void>('DELETE', `/api/v1/sections/${id}`), keys.sections, keys.schedules);
export const useImportSections = () => useInvalidating((csv: string) => api<{ created: Section[] }>('POST', '/api/v1/sections/import', { csv }), keys.sections, keys.schedules);

export const useBindRfid = () => useInvalidating((v: { id: string; rfid_uid: string }) => api<PublicUser>('POST', `/api/v1/users/${v.id}/rfid`, { rfid_uid: v.rfid_uid }), keys.users, keys.enrollmentBatches);
export const useUnbindRfid = () => useInvalidating((id: string) => api<PublicUser>('DELETE', `/api/v1/users/${id}/rfid`), keys.users, keys.enrollmentBatches);
export const useBlockRfid = () => useInvalidating((id: string) => api<PublicUser>('POST', `/api/v1/users/${id}/rfid/block`), keys.users, keys.enrollmentBatches);
export const useUnblockRfid = () => useInvalidating((id: string) => api<PublicUser>('DELETE', `/api/v1/users/${id}/rfid/block`), keys.users, keys.enrollmentBatches);
export const useResetPassword = () => useInvalidating((id: string) => api<{ temporary_password: string }>('POST', `/api/v1/users/${id}/reset-password`), keys.users);

export const useCreateEnrollmentBatch = () =>
  useInvalidating(
    (v: { csv: string; name?: string; schedule_ids?: string[] }) => api<EnrollmentBatchCreateResponse>('POST', '/api/v1/enrollment-batches', v),
    keys.enrollmentBatches,
    keys.users,
    keys.roster,
    keys.schedules,
  );

export const useUpdateEnrollmentBatch = () =>
  useInvalidating(
    (v: { id: string; name?: string; status?: EnrollmentBatchStatus }) => {
      const { id, ...body } = v;
      return api<EnrollmentBatchSummary>('PATCH', `/api/v1/enrollment-batches/${id}`, body);
    },
    keys.enrollmentBatches,
  );

export const useDeleteEnrollmentBatch = () =>
  useInvalidating((id: string) => api<void>('DELETE', `/api/v1/enrollment-batches/${id}`), keys.enrollmentBatches);

export const useEnrollBatchSchedules = () =>
  useInvalidating(
    (v: { id: string; schedule_ids: string[] }) => api<EnrollSchedulesResult>('POST', `/api/v1/enrollment-batches/${v.id}/enroll-schedules`, { schedule_ids: v.schedule_ids }),
    keys.enrollmentBatches,
    keys.roster,
    keys.schedules,
  );

export const useCreateLab = () => useInvalidating((v: LabCreateInput) => api<Laboratory>('POST', '/api/v1/laboratories', v), keys.labs, keys.kiosks, keys.geofences);

export const useImportLabs = () =>
  useInvalidating((csv: string) => api<{ created: Laboratory[] }>('POST', '/api/v1/laboratories/import', { csv }), keys.labs, keys.kiosks, keys.geofences);

export const useDeleteLab = () =>
  useInvalidating((id: string) => api<void>('DELETE', `/api/v1/laboratories/${id}`), keys.labs, keys.kiosks, keys.geofences, keys.workstations, keys.schedules);

export const useUpdateLab = () =>
  useInvalidating((v: { id: string } & LabPatch) => {
    const { id, ...body } = v;
    return api<Laboratory>('PATCH', `/api/v1/laboratories/${id}`, body);
  }, keys.labs, keys.kiosks, keys.geofences);

export const useCreateKiosk = () => useInvalidating((v: { kiosk_id: string; name?: string }) => api<Kiosk>('POST', '/api/v1/kiosks', v), keys.kiosks, keys.labs);
export const useRenameKiosk = () =>
  useInvalidating((v: { kiosk_id: string; name: string }) => api<Kiosk>('PATCH', `/api/v1/kiosks/${encodeURIComponent(v.kiosk_id)}`, { name: v.name }), keys.kiosks, keys.labs);
export const useDeleteKiosk = () =>
  useInvalidating((kioskId: string) => api<void>('DELETE', `/api/v1/kiosks/${encodeURIComponent(kioskId)}`), keys.kiosks, keys.labs);

export const useAdvanceSemester = () =>
  useInvalidating(
    (name: string) => api<{ semester: Semester; cleared_section_bindings: number; archived_batches: number }>('POST', '/api/v1/semesters/advance', { name }),
    keys.semesters,
    keys.schedules,
    keys.sections,
    keys.sectionStudents,
    keys.users,
    keys.students,
    keys.enrollmentBatches,
    keys.workstations,
  );

export const usePutSectionStudents = () =>
  useInvalidating(
    (v: { sectionId: string; user_ids: string[] }) => api<RosterStudent[]>('PUT', `/api/v1/sections/${v.sectionId}/students`, { user_ids: v.user_ids }),
    keys.sectionStudents,
    keys.sections,
    keys.users,
    keys.students,
  );

export function useRoomUseOptions(enabled = true) {
  return useQuery({
    queryKey: keys.roomRequestOptions,
    queryFn: () => api<RoomUseOptions>('GET', '/api/v1/room-use-requests/options'),
    enabled,
  });
}

export function useRoomUseRequests(
  filters: { status?: RoomRequestStatus[]; lab_id?: string; mine?: boolean; limit?: number; offset?: number } = {},
  enabled = true,
  refetchInterval?: number | false,
) {
  return useQuery({
    queryKey: [...keys.roomRequests, filters],
    queryFn: () => api<Page<RoomUseRequest>>('GET', `/api/v1/room-use-requests${qs(filters)}`),
    placeholderData: keepPreviousData,
    enabled,
    refetchInterval,
  });
}

export function useRoomUseRequest(id: string | undefined) {
  return useQuery({
    queryKey: [...keys.roomRequests, id],
    queryFn: () => api<RoomUseRequest>('GET', `/api/v1/room-use-requests/${id}`),
    enabled: Boolean(id),
  });
}

export const useCreateRoomUseRequest = () =>
  useInvalidating((v: RoomUseCreateInput) => api<RoomUseRequest>('POST', '/api/v1/room-use-requests', v), keys.roomRequests);

export const useEndorseRoomUseRequest = () =>
  useInvalidating(
    (v: { id: string; decision: 'ENDORSE' | 'DECLINE'; remark?: string }) =>
      api<RoomUseRequest>('POST', `/api/v1/room-use-requests/${v.id}/endorse`, { decision: v.decision, remark: v.remark }),
    keys.roomRequests,
  );

export const useReviewRoomUseRequest = () =>
  useInvalidating(
    (v: { id: string; decision: 'APPROVE' | 'REJECT'; remark?: string }) =>
      api<RoomUseRequest>('POST', `/api/v1/room-use-requests/${v.id}/review`, { decision: v.decision, remark: v.remark }),
    keys.roomRequests,
  );

export const useCancelRoomUseRequest = () =>
  useInvalidating(
    (id: string) => api<RoomUseRequest>('POST', `/api/v1/room-use-requests/${id}/cancel`),
    keys.roomRequests,
  );

export interface AuditFilters {
  actor_id?: string;
  action?: AuditAction[];
  target_type?: AuditTargetType;
  target_id?: string;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

export const auditLogsQueryString = (filters: AuditFilters = {}, extra: Record<string, string | undefined> = {}) =>
  qs({
    actor_id: filters.actor_id,
    action: filters.action,
    target_type: filters.target_type,
    target_id: filters.target_id,
    from: filters.from,
    to: filters.to,
    limit: filters.limit,
    offset: filters.offset,
    ...extra,
  });

export function fetchAuditLogs(filters: AuditFilters = {}) {
  return api<Page<AuditLogRow>>('GET', `/api/v1/admin/audit-logs${auditLogsQueryString(filters)}`);
}

export function useAuditLogs(filters: AuditFilters = {}) {
  return useQuery({
    queryKey: ['admin', 'audit-logs', filters],
    queryFn: () => fetchAuditLogs(filters),
    placeholderData: keepPreviousData,
  });
}

export function useAuditActors() {
  return useQuery({
    queryKey: ['admin', 'audit-logs', 'actors'],
    queryFn: () => api<{ items: AuditActor[] }>('GET', '/api/v1/admin/audit-logs/actors'),
  });
}

/** Student home: today's classes; polled so a kiosk tap (or a late offline upload) shows up without a reload. */
export function useMyClasses() {
  return useQuery({
    queryKey: ['me', 'classes', 'today'],
    queryFn: () => api<{ items: MyClass[] }>('GET', '/api/v1/me/classes'),
    refetchInterval: 30_000,
  });
}

/** Student History calendar: one month (YYYY-MM), optionally one class. */
export function useAttendanceCalendar(month: string, scheduleId?: string) {
  return useQuery({
    queryKey: ['me', 'attendance-calendar', month, scheduleId ?? 'all'],
    queryFn: () => api<AttendanceCalendar>('GET', `/api/v1/me/attendance-calendar${qs({ month, schedule_id: scheduleId })}`),
    placeholderData: keepPreviousData,
  });
}

export function useSystemStatus() {
  return useQuery({
    queryKey: ['admin', 'system'],
    queryFn: () => api<SystemStatus>('GET', '/api/v1/admin/system'),
    refetchInterval: 15_000,
  });
}

export function useBackups() {
  return useQuery({
    queryKey: ['admin', 'backups'],
    queryFn: () => api<BackupsResponse>('GET', '/api/v1/admin/backups'),
    refetchInterval: 30_000,
  });
}

export function useCreateBackup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<BackupItem>('POST', '/api/v1/admin/backups'),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'backups'] });
      void qc.invalidateQueries({ queryKey: ['admin', 'system'] });
    },
  });
}

/** fetch with the Bearer token: a plain <a href> would not send it. */
export function downloadBackup(name: string): Promise<Blob> {
  return apiBlob(`/api/v1/admin/backups/${encodeURIComponent(name)}/download`);
}

export async function downloadAuditCsv(filters: Omit<AuditFilters, 'limit' | 'offset'>): Promise<Blob> {
  return apiBlob(`/api/v1/admin/audit-logs${auditLogsQueryString(filters, { export: 'csv' })}`);
}
