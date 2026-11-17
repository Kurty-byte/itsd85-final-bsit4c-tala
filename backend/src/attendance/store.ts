import type { Scan } from "./types.js";

// shortcut: in-memory buffer stands in for the database, replace with PostgreSQL when the real tap() lands.
export interface ScanStore {
  add(scan: Scan): void;
  recent(limit: number): Scan[]; // newest first
  latest(): Scan | undefined;
}

export function createScanStore(max = 100): ScanStore {
  const scans: Scan[] = [];
  return {
    add(scan) {
      scans.push(scan);
      if (scans.length > max) scans.shift();
    },
    recent: (limit) => [...scans].reverse().slice(0, limit),
    latest: () => scans.at(-1),
  };
}
