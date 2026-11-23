export type LiveEvent =
  | { event: "SESSION_UPDATED"; payload: Record<string, unknown> }
  | { event: "WORKSTATION_UPDATED"; payload: Record<string, unknown> }
  | { event: "KIOSK_STATUS_UPDATED"; payload: Record<string, unknown> };

/** Modules emit after their transaction commits; the WS hub (or a test recorder) consumes. */
export interface Events {
  emit(e: LiveEvent): void;
}

export const noopEvents: Events = { emit() {} };
