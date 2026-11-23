export type Result<T, E = string> = { ok: true; value: T } | { ok: false; error: E };

/** Expected failure carried across module boundaries; the HTTP adapter maps `code` to a status. */
export interface Failure {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export const ok = <T>(value: T): { ok: true; value: T } => ({ ok: true, value });
export const fail = (code: string, message: string, details?: Record<string, unknown>): { ok: false; error: Failure } => ({
  ok: false,
  error: { code, message, ...(details ? { details } : {}) },
});
