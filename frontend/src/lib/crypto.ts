/**
 * Normalizes an RFID UID to uppercase with whitespace and separators stripped.
 * e.g., "04:a1:b2:c3" -> "04A1B2C3"
 */
export function normalizeRfidUid(uid: string): string {
  return uid.replace(/[^a-fA-F0-9]/g, '').toUpperCase();
}

/**
 * Computes a deterministic SHA-256 hex string for an RFID UID with a mock pepper.
 * Uses Web Crypto API when available.
 */
export async function computeRfidHash(uid: string, secret = 'smartlab_default_hmac_secret'): Promise<string> {
  const normalized = normalizeRfidUid(uid);
  const data = new TextEncoder().encode(`${normalized}:${secret}`);
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  // Fallback simple deterministic pseudo-hash (64 chars)
  let h1 = 0xdeadbeef;
  let h2 = 0x41c64e6d;
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return (part1 + part2).repeat(4).slice(0, 64);
}
