import type { ReviewState, SessionStatus } from "./types.js";
import { GRACE_MINUTES, PENDING_SEAT_MINUTES } from "./sql.js";

const MIN = 60_000;

/** A session of the tapping student, with its class end for the day it was opened. */
export interface SessionRow {
  id: string;
  status: SessionStatus;
  time_in: Date;
  class_end: Date;
  workstation_id: string | null;
  notes: string[];
  review_status: ReviewState;
}

export type Decision =
  | { kind: "CLOSE"; session: SessionRow; freePc: boolean } // tap-out, or a door tap closing the grace window
  | { kind: "CONFIRM"; session: SessionRow } // re-tap inside the 10-minute seat window
  | { kind: "UNCLAIMED_EXIT"; session: SessionRow } // left without ever claiming a PC
  | { kind: "TAP_IN" };

type Phase = "OCCUPIED" | "GRACE" | "PENDING" | "UNCLAIMED" | "CLOSED";

/**
 * The session's phase as of tap time `t`, ignoring ticker moves made after `t`.
 * Live taps have t ~ now so this equals the stored status; offline batch taps (SPEC rule 14) see the past.
 */
function phase(s: SessionRow, t: number): Phase {
  const graceEnd = s.class_end.getTime() + GRACE_MINUTES * MIN;
  const pendingOpen = t - s.time_in.getTime() <= PENDING_SEAT_MINUTES * MIN;
  switch (s.status) {
    case "OCCUPIED":
      return t < s.class_end.getTime() ? "OCCUPIED" : t <= graceEnd ? "GRACE" : "CLOSED";
    case "AWAITING_TIMEOUT":
      return t <= graceEnd ? "GRACE" : "CLOSED";
    case "UNVERIFIED_EXIT":
      // An unclaimed-seat exit is final; a grace-expiry one was still open at t if t is inside the window.
      return !s.notes.includes("UNCLAIMED_SEAT_EXIT") && t <= graceEnd ? "GRACE" : "CLOSED";
    case "PENDING_SEAT":
      return pendingOpen ? "PENDING" : "UNCLAIMED";
    case "EXPIRED":
      // After expiry a tap is an unclaimed-seat exit only while the class is running or ended <= 30 min ago.
      return pendingOpen ? "PENDING" : t <= graceEnd ? "UNCLAIMED" : "CLOSED";
    case "COMPLETED":
      return "CLOSED";
  }
}

/** SPEC Section 2, rule 1 steps 1 to 5. `sessions` are the student's sessions up to `t`, newest first. */
export function decide(sessions: SessionRow[], t: Date): Decision {
  const at = t.getTime();
  const phased = sessions.map((session) => ({ session, phase: phase(session, at) }));

  const open = phased.find((p) => p.phase === "OCCUPIED") ?? phased.find((p) => p.phase === "GRACE");
  // The PC is released by the ticker when a session leaves OCCUPIED, so only a still-OCCUPIED row owns one.
  if (open) return { kind: "CLOSE", session: open.session, freePc: open.session.status === "OCCUPIED" };

  const pending = phased.find((p) => p.phase === "PENDING");
  if (pending) return { kind: "CONFIRM", session: pending.session };

  if (phased[0]?.phase === "UNCLAIMED") return { kind: "UNCLAIMED_EXIT", session: phased[0].session };
  return { kind: "TAP_IN" };
}
