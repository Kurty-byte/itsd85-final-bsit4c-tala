import type { ApiErrorBody, FieldErrorDetail } from '@/types/api';

const TOKEN_KEY = 'tala_token';
export const getToken = (): string | null => {
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
};
export const setToken = (t: string | null) => {
  try { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); } catch { /* storage blocked */ }
};

export class ApiError extends Error {
  status: number;
  code: string;
  details: Record<string, unknown>;
  constructor(status: number, code: string, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function request(method: string, path: string, body?: unknown, accept?: string): Promise<Response> {
  const token = getToken();
  const res = await fetch(path, {
    method,
    headers: {
      ...(accept ? { Accept: accept } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.ok) return res;

  const parsed = (await res.json().catch(() => null)) as ApiErrorBody | null;
  const { code = 'ERROR', message = res.statusText, ...details } = parsed?.error ?? {};
  if (res.status === 401 && path !== '/api/v1/auth/login') {
    setToken(null);
    if (location.pathname !== '/login') location.assign('/login');
  }
  throw new ApiError(res.status, code, message, details);
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await request(method, path, body);
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export async function apiBlob(path: string): Promise<Blob> {
  return (await request('GET', path)).blob();
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const MESSAGES: Record<string, string> = {
  SUBJECT_TAKEN: 'That subject code already exists.',
  SECTION_TAKEN: 'That section already exists.',
  IMPORT_INVALID: 'The CSV has errors. Nothing was imported.',
  INVALID_QR: 'That QR code is not a Tala workstation.',
  WORKSTATION_UNAVAILABLE: 'That PC is not available right now.',
  INVALID_STATE: 'That action is not possible in the current session state.',
  // HAS_HISTORY and LAB_HAS_SCHEDULES carry a specific server message that says what to do instead.
  INVALID_ROSTER: 'A class needs at least one active student on its roster.',
  WORKSTATION_IN_USE: 'That PC is in use right now.',
  SCHEDULE_OVERLAP: 'Another class already uses this room at that time.',
  EMAIL_TAKEN: 'That email is already registered.',
  STUDENT_ID_TAKEN: 'That student ID is already registered.',
  CARD_TAKEN: 'That card is already bound to another user.',
  KIOSK_TAKEN: 'That kiosk ID is already used by another laboratory.',
  PC_NUMBER_TAKEN: 'That PC number already exists in this laboratory.',
  NO_CARD: 'This user has no RFID card bound.',
  INVALID_UID: 'That is not a valid card UID.',
  NOT_A_STUDENT: 'Only students can have RFID cards.',
  WEAK_PASSWORD: 'That password is too weak.',
  INVALID_CREDENTIALS: 'Email or password is incorrect.',
  FORBIDDEN: 'You are not allowed to do that.',
  PASSWORD_CHANGE_REQUIRED: 'Change your temporary password first.',
};

/** Extracts per-field validation errors from `{ error: { details: [{ field, message }] } }`. */
export function fieldErrorMap(err: unknown): Record<string, string> {
  if (!(err instanceof ApiError)) return {};
  const list = err.details.details;
  if (!Array.isArray(list)) return {};
  const out: Record<string, string> = {};
  for (const item of list as Partial<FieldErrorDetail>[]) {
    if (typeof item?.field === 'string' && typeof item?.message === 'string' && !(item.field in out)) {
      out[item.field] = item.message;
    }
  }
  return out;
}

/** Friendly text for an error thrown by `api`. Unmapped codes show the server's message. */
export function errorMessage(err: unknown): string {
  if (!(err instanceof ApiError)) return err instanceof Error ? err.message : 'Something went wrong.';
  if (err.code === 'OUT_OF_GEOFENCE') {
    const d = Number(err.details.distance_m);
    return Number.isFinite(d) ? `You are ${Math.round(d)} m from the lab, outside the allowed area.` : 'You are outside the allowed lab area.';
  }
  if (err.code === 'VALIDATION_ERROR') {
    const fields = Object.entries(fieldErrorMap(err));
    if (fields.length > 0) {
      return fields.map(([f, m]) => `${f}: ${m}`).join('; ');
    }
  }
  return MESSAGES[err.code] ?? err.message;
}
