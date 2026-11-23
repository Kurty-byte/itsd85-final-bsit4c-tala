/**
 * Normalizes a CSV column header into a canonical field key:
 * trims, lowercases, strips parenthetical units like `(m)` or collapses spaces/hyphens into `_`,
 * then applies `aliases`.
 */
export function normalizeHeader(raw: string, aliases: Record<string, string> = {}): string {
  const norm = raw
    .trim()
    .toLowerCase()
    .replace(/[()[\]]/g, "")
    .replace(/[\s-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return aliases[norm] ?? norm;
}
