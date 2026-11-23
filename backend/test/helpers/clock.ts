import type { Clock } from "../../src/shared/clock.js";

export interface FakeClock extends Clock {
  set(at: string | Date): void;
  advanceMin(minutes: number): void;
}

export function fakeClock(start: string | Date): FakeClock {
  let current = new Date(start);
  return {
    now: () => new Date(current),
    set: (at) => void (current = new Date(at)),
    advanceMin: (m) => void (current = new Date(current.getTime() + m * 60_000)),
  };
}
