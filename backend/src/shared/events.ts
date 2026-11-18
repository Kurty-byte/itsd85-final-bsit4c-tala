export type LiveEvent =
  | { event: "SESSION_UPDATED"; payload: Record<string, unknown> }
  | { event: "WORKSTATION_UPDATED"; payload: Record<string, unknown> }
  // Carries a raw UID: only the WS adapter may forward it, and only to armed custodian sockets.
  | { event: "CARD_TAPPED"; payload: { kiosk_id: string; rfid_uid: string; recorded_at_ms: number; bound_to: { id: string; full_name: string } | null } };

/** Modules emit after their transaction commits; the WS hub (or a test recorder) consumes. */
export interface Events {
  emit(e: LiveEvent): void;
}

export const noopEvents: Events = { emit() {} };
