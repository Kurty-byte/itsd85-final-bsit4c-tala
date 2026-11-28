/** Parses comma-separated PC numbers and inclusive ranges (e.g. "1-10, 15") into a Set of PC numbers. */
export function parsePcRange(input: string): Set<number> {
  const nums = new Set<number>();
  for (const part of input.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const m = /^(\d+)\s*-\s*(\d+)$/.exec(trimmed);
    if (m) {
      const a = Number(m[1]);
      const b = Number(m[2]);
      for (let n = Math.min(a, b); n <= Math.max(a, b); n++) nums.add(n);
    } else if (/^\d+$/.test(trimmed)) {
      nums.add(Number(trimmed));
    }
  }
  return nums;
}
