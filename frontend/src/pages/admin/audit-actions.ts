import { AUDIT_ACTIONS, type AuditAction, type AuditTargetType } from '@/types/api';

export type AuditCategoryId =
  | 'auth'
  | 'users'
  | 'rfid'
  | 'facilities'
  | 'academics'
  | 'requests'
  | 'attendance'
  | 'backups';

export type AuditActionTone = 'neutral' | 'positive' | 'warning' | 'danger';

export interface AuditActionMeta {
  label: string;
  category: AuditCategoryId;
  tone: AuditActionTone;
}

export const AUDIT_ACTION_META: Record<AuditAction, AuditActionMeta> = {
  LOGIN_SUCCEEDED: { label: 'Sign-in succeeded', category: 'auth', tone: 'positive' },
  LOGIN_FAILED: { label: 'Sign-in failed', category: 'auth', tone: 'danger' },
  PASSWORD_CHANGED: { label: 'Password changed', category: 'auth', tone: 'neutral' },
  PASSWORD_RESET: { label: 'Password reset', category: 'auth', tone: 'warning' },

  USER_CREATED: { label: 'User created', category: 'users', tone: 'positive' },
  USER_UPDATED: { label: 'User updated', category: 'users', tone: 'neutral' },
  USER_ACTIVATED: { label: 'User activated', category: 'users', tone: 'positive' },
  USER_DEACTIVATED: { label: 'User deactivated', category: 'users', tone: 'warning' },
  USER_DELETED: { label: 'User deleted', category: 'users', tone: 'danger' },
  USERS_IMPORTED: { label: 'Users imported (CSV)', category: 'users', tone: 'neutral' },

  RFID_BOUND: { label: 'RFID card bound', category: 'rfid', tone: 'positive' },
  RFID_UNBOUND: { label: 'RFID card unbound', category: 'rfid', tone: 'warning' },
  RFID_BLOCKED: { label: 'RFID card blocked', category: 'rfid', tone: 'danger' },
  RFID_UNBLOCKED: { label: 'RFID card unblocked', category: 'rfid', tone: 'positive' },
  BATCH_CREATED: { label: 'Enrollment batch created', category: 'rfid', tone: 'positive' },
  BATCH_UPDATED: { label: 'Enrollment batch updated', category: 'rfid', tone: 'neutral' },
  BATCH_DELETED: { label: 'Enrollment batch deleted', category: 'rfid', tone: 'danger' },
  BATCH_SCHEDULES_ENROLLED: { label: 'Batch enrolled in classes', category: 'rfid', tone: 'positive' },

  KIOSK_CREATED: { label: 'Kiosk registered', category: 'facilities', tone: 'positive' },
  KIOSK_RENAMED: { label: 'Kiosk renamed', category: 'facilities', tone: 'neutral' },
  KIOSK_DELETED: { label: 'Kiosk deleted', category: 'facilities', tone: 'danger' },
  LAB_CREATED: { label: 'Laboratory created', category: 'facilities', tone: 'positive' },
  LAB_UPDATED: { label: 'Laboratory updated', category: 'facilities', tone: 'neutral' },
  LAB_DELETED: { label: 'Laboratory deleted', category: 'facilities', tone: 'danger' },
  LABS_IMPORTED: { label: 'Laboratories imported (CSV)', category: 'facilities', tone: 'neutral' },
  WORKSTATION_CREATED: { label: 'Workstation created', category: 'facilities', tone: 'positive' },
  WORKSTATION_UPDATED: { label: 'Workstation updated', category: 'facilities', tone: 'neutral' },
  WORKSTATION_DELETED: { label: 'Workstation deleted', category: 'facilities', tone: 'danger' },
  QR_ROTATED: { label: 'Workstation QR rotated', category: 'facilities', tone: 'warning' },

  SEMESTER_ADVANCED: { label: 'Semester advanced', category: 'academics', tone: 'warning' },
  SCHEDULE_CREATED: { label: 'Schedule created', category: 'academics', tone: 'positive' },
  SCHEDULE_UPDATED: { label: 'Schedule updated', category: 'academics', tone: 'neutral' },
  SCHEDULE_DELETED: { label: 'Schedule deleted', category: 'academics', tone: 'danger' },
  ROSTER_REPLACED: { label: 'Class roster updated', category: 'academics', tone: 'neutral' },
  SUBJECT_CREATED: { label: 'Subject created', category: 'academics', tone: 'positive' },
  SUBJECT_UPDATED: { label: 'Subject updated', category: 'academics', tone: 'neutral' },
  SUBJECT_DELETED: { label: 'Subject deleted', category: 'academics', tone: 'danger' },
  SUBJECTS_IMPORTED: { label: 'Subjects imported (CSV)', category: 'academics', tone: 'neutral' },
  SECTION_CREATED: { label: 'Section created', category: 'academics', tone: 'positive' },
  SECTION_UPDATED: { label: 'Section updated', category: 'academics', tone: 'neutral' },
  SECTION_DELETED: { label: 'Section deleted', category: 'academics', tone: 'danger' },
  SECTIONS_IMPORTED: { label: 'Sections imported (CSV)', category: 'academics', tone: 'neutral' },
  SECTION_MEMBERS_REPLACED: { label: 'Section members updated', category: 'academics', tone: 'neutral' },

  ROOM_REQUEST_CREATED: { label: 'Room request submitted', category: 'requests', tone: 'positive' },
  ROOM_REQUEST_ENDORSED: { label: 'Room request endorsed', category: 'requests', tone: 'positive' },
  ROOM_REQUEST_REVIEWED: { label: 'Room request reviewed', category: 'requests', tone: 'neutral' },
  ROOM_REQUEST_CANCELLED: { label: 'Room request cancelled', category: 'requests', tone: 'warning' },

  SESSION_REVIEWED: { label: 'Unverified exit reviewed', category: 'attendance', tone: 'warning' },
  RESULT_OVERRIDDEN: { label: 'Attendance result overridden', category: 'attendance', tone: 'warning' },

  BACKUP_CREATED: { label: 'Backup created', category: 'backups', tone: 'positive' },
  BACKUP_DOWNLOADED: { label: 'Backup downloaded', category: 'backups', tone: 'warning' },
  RESTORE_PERFORMED: { label: 'Database restored', category: 'backups', tone: 'danger' },
};

export interface AuditCategory {
  id: AuditCategoryId;
  label: string;
  actions: AuditAction[];
}

const CATEGORY_DEFS: { id: AuditCategoryId; label: string }[] = [
  { id: 'auth', label: 'Authentication & Security' },
  { id: 'users', label: 'User Accounts' },
  { id: 'rfid', label: 'RFID & Enrollment' },
  { id: 'facilities', label: 'Facilities & Hardware' },
  { id: 'academics', label: 'Academics & Schedules' },
  { id: 'requests', label: 'Room Requests' },
  { id: 'attendance', label: 'Attendance Overrides' },
  { id: 'backups', label: 'Backups & Restore' },
];

export const AUDIT_CATEGORIES: AuditCategory[] = CATEGORY_DEFS.map((cat) => ({
  ...cat,
  actions: AUDIT_ACTIONS.filter((action) => AUDIT_ACTION_META[action].category === cat.id),
}));

export interface AuditActionPreset {
  id: string;
  label: string;
  actions: AuditAction[];
}

export const AUDIT_ACTION_PRESETS: AuditActionPreset[] = [
  {
    id: 'failed-logins',
    label: 'Failed sign-ins',
    actions: ['LOGIN_FAILED'],
  },
  {
    id: 'all-logins',
    label: 'All sign-ins',
    actions: ['LOGIN_SUCCEEDED', 'LOGIN_FAILED'],
  },
  {
    id: 'destructive',
    label: 'Deletions & blocks',
    actions: [
      'USER_DEACTIVATED',
      'USER_DELETED',
      'RFID_BLOCKED',
      'BATCH_DELETED',
      'KIOSK_DELETED',
      'LAB_DELETED',
      'WORKSTATION_DELETED',
      'SEMESTER_ADVANCED',
      'SCHEDULE_DELETED',
      'SUBJECT_DELETED',
      'SECTION_DELETED',
    ],
  },
  {
    id: 'attendance-overrides',
    label: 'Attendance overrides',
    actions: ['SESSION_REVIEWED', 'RESULT_OVERRIDDEN'],
  },
];

export const AUDIT_TARGET_TYPES: { value: AuditTargetType; label: string }[] = [
  { value: 'user', label: 'User' },
  { value: 'kiosk', label: 'Kiosk' },
  { value: 'laboratory', label: 'Laboratory' },
  { value: 'workstation', label: 'Workstation' },
  { value: 'semester', label: 'Semester' },
  { value: 'schedule', label: 'Schedule' },
  { value: 'subject', label: 'Subject' },
  { value: 'section', label: 'Section' },
  { value: 'enrollment_batch', label: 'Enrollment Batch' },
  { value: 'room_use_request', label: 'Room Request' },
  { value: 'attendance_session', label: 'Session' },
  { value: 'backup', label: 'Backup' },
];

export const AUDIT_TARGET_LABEL: Record<AuditTargetType, string> = Object.fromEntries(
  AUDIT_TARGET_TYPES.map((t) => [t.value, t.label]),
) as Record<AuditTargetType, string>;

export function actionLabel(action: AuditAction): string {
  return AUDIT_ACTION_META[action]?.label ?? action;
}

export function actionBadgeClass(action: AuditAction): string {
  const tone = AUDIT_ACTION_META[action]?.tone ?? 'neutral';
  switch (tone) {
    case 'danger':
      return 'bg-status-red-bg text-status-red-text';
    case 'warning':
      return 'bg-status-amber-bg text-status-amber-text';
    case 'positive':
      return 'bg-status-teal-bg text-status-teal-text';
    default:
      return 'bg-surface-low text-ink-secondary';
  }
}

export function actionDotClass(action: AuditAction): string {
  const tone = AUDIT_ACTION_META[action]?.tone ?? 'neutral';
  switch (tone) {
    case 'danger':
      return 'bg-status-red-dot';
    case 'warning':
      return 'bg-status-amber-dot';
    case 'positive':
      return 'bg-status-teal-dot';
    default:
      return 'bg-status-slate-dot';
  }
}
