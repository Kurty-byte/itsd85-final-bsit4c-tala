/**
 * Normalizes a CSV column header into a canonical field key:
 * drops `*` required markers and fill-in hints in `(...)`/`[...]` (e.g. `Email (blank = auto-generate)`),
 * lowercases, collapses spaces/hyphens into `_`, then applies `aliases`.
 */
export function normalizeHeader(raw: string, aliases: Record<string, string> = {}): string {
  const norm = raw
    .replace(/\([^)]*\)|\[[^\]]*\]|\*/g, "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return aliases[norm] ?? norm;
}
