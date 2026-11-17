// RC522 UIDs are 4, 7 or 10 bytes -> 8, 14 or 20 hex characters
const UID_PATTERN = /^[0-9A-F]{8}$|^[0-9A-F]{14}$|^[0-9A-F]{20}$/;

/** Uppercases and validates a raw UID. Returns null when it is not a valid RC522 UID. */
export function normalizeUid(raw: unknown): string | null {
  const uid = String(raw ?? "").toUpperCase();
  return UID_PATTERN.test(uid) ? uid : null;
}

/** Log-safe form: raw UIDs must never reach logs. */
export const maskUid = (uid: string): string => `${uid.slice(0, 4)}****`;
