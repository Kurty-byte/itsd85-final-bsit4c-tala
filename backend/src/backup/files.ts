export const BACKUP_KINDS = ["nightly", "manual", "pre-migration"] as const;
export type BackupKind = (typeof BACKUP_KINDS)[number];

/** Strict: the only names `openBackup` serves, so no path tricks get through. */
export const NAME_RE = /^tala-(\d{8})-(\d{6})-(nightly|manual|pre-migration)\.dump\.enc$/;

export interface BackupFile {
  name: string;
  kind: BackupKind;
  /** Lab-local wall time from the filename, `YYYY-MM-DD` and `HH:mm:ss`. */
  local_date: string;
  local_time: string;
}

/** Wall-clock parts of `at` in `tz` (all strings, zero-padded). */
export function localParts(at: Date, tz: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), stamp: `${p.year}${p.month}${p.day}-${p.hour}${p.minute}${p.second}` };
}

/** File name uses lab-local time, so "today" checks and ISO weeks agree with the 02:00 LAB_TZ schedule. */
export function backupName(kind: BackupKind, at: Date, tz: string) {
  return `tala-${localParts(at, tz).stamp}-${kind}.dump.enc`;
}

export function parseName(name: string): BackupFile | null {
  const m = NAME_RE.exec(name);
  if (!m) return null;
  const [, d, t, kind] = m;
  return {
    name,
    kind: kind as BackupKind,
    local_date: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`,
    local_time: `${t.slice(0, 2)}:${t.slice(2, 4)}:${t.slice(4)}`,
  };
}

/** ISO-8601 week key (`2026-W48`) of a `YYYY-MM-DD` calendar date. */
export function isoWeek(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7)); // Thursday of this week decides the year
  const year = t.getUTCFullYear();
  const week = Math.ceil(((t.getTime() - Date.UTC(year, 0, 1)) / 86_400_000 + 1) / 7);
  return `${year}-W${String(week).padStart(2, "0")}`;
}

const KEEP = { daily: 7, weekly: 4, manual: 5, "pre-migration": 5 };

/**
 * Names to delete. Nightly: newest 7 plus the newest of each of the 4 newest ISO weeks.
 * Manual and pre-migration: newest 5. The newest file of every kind is always kept.
 */
export function pickExpired(files: BackupFile[]): string[] {
  const newestFirst = (k: BackupKind) =>
    files.filter((f) => f.kind === k).sort((a, b) => (a.name < b.name ? 1 : -1)); // name sorts by local time
  const keep = new Set<string>();

  const nightly = newestFirst("nightly");
  nightly.slice(0, KEEP.daily).forEach((f) => keep.add(f.name));
  const weeks = new Set<string>();
  for (const f of nightly) {
    const w = isoWeek(f.local_date);
    if (weeks.has(w)) continue;
    if (weeks.size === KEEP.weekly) break;
    weeks.add(w);
    keep.add(f.name);
  }
  for (const k of ["manual", "pre-migration"] as const) newestFirst(k).slice(0, KEEP[k]).forEach((f) => keep.add(f.name));

  return files.filter((f) => !keep.has(f.name)).map((f) => f.name);
}
