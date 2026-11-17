import type { ScanStore } from "./store.js";
import type { Scan } from "./types.js";

export const recentScans = (store: ScanStore, limit: number): Scan[] => store.recent(limit);
export const latestScan = (store: ScanStore): Scan | undefined => store.latest();
