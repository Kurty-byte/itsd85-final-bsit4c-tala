import type { Clock } from "../shared/clock.js";
import { latestScan, recentScans } from "./queries.js";
import { createScanStore } from "./store.js";
import { tap, type TapInput } from "./tap.js";
import type { Logger, Scan } from "./types.js";

export type { Logger, Scan } from "./types.js";

export interface Attendance {
  tap(input: TapInput): ReturnType<typeof tap>;
  recentScans(limit: number): Scan[];
  latestScan(): Scan | undefined;
}

export function createAttendance(deps: { clock: Clock; log: Logger }): Attendance {
  const store = createScanStore();
  const all = { ...deps, store };
  return {
    tap: (input) => tap(all, input),
    recentScans: (limit) => recentScans(store, limit),
    latestScan: () => latestScan(store),
  };
}
