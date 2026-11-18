// RC522 UIDs are 4, 7 or 10 bytes -> 8, 14 or 20 hex characters
const UID_PATTERN = /^[0-9A-F]{8}$|^[0-9A-F]{14}$|^[0-9A-F]{20}$/;

/** Uppercases and validates a raw UID. Returns null when it is not a valid RC522 UID. */
export function normalizeUid(raw: unknown): string | null {
  const uid = String(raw ?? "").toUpperCase();
  return UID_PATTERN.test(uid) ? uid : null;
}

/** Log-safe form: raw UIDs must never reach logs. */
export const maskUid = (uid: string): string => `${uid.slice(0, 4)}****`;

const keys = new Map<string, Promise<CryptoKey>>();
const hmacKey = (secret: string) => {
  let k = keys.get(secret);
  if (!k) {
    k = crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    keys.set(secret, k);
  }
  return k;
};

/** HMAC-SHA256(normalized uid, secret) as 64-char hex. Async Web Crypto keeps the event loop free. */
export async function hashUid(uid: string, secret: string): Promise<string> {
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), new TextEncoder().encode(uid));
  return Buffer.from(sig).toString("hex");
}
