import type { Principal } from "../shared/principal.js";
import * as actions from "./actions.js";
import * as queries from "./queries.js";
import { ingestBatch, tap } from "./tap.js";
import { tick } from "./tick.js";
import type { AttendanceDeps, LabAttendanceFilters, SessionFilters } from "./types.js";

export type * from "./types.js";
export type { AbsenceReport, AttendanceSheet, ClassPhase, ExportRow, LabAttendanceExportRow, SheetMark } from "./queries.js";
export type Attendance = ReturnType<typeof createAttendance>;

export function createAttendance(deps: AttendanceDeps) {
  return {
    /** Live tap (MQTT, or HTTP simulation). Always returns an ack. */
    tap: (input: { kioskId: string; rawUid: unknown; recordedAtMs: number }) => tap(deps, { ...input, mode: "LIVE" }),
    ingestBatch: (kioskId: string, scans: { rfidUid: unknown; recordedAtMs: number }[]) => ingestBatch(deps, kioskId, scans),
    claimSeat: (who: Principal, sessionId: string, input: { qrToken: string; lat: number; lng: number; accuracyM?: number }) => actions.claimSeat(deps, who, sessionId, input),
    remoteTimeout: (who: Principal, sessionId: string, input: { lat: number; lng: number; accuracyM?: number }) => actions.remoteTimeout(deps, who, sessionId, input),
    manualCheckIn: (who: Principal, input: { scheduleId: string; userId: string; workstationId?: string | null }) => actions.manualCheckIn(deps, who, input),
    manualSeat: (who: Principal, sessionId: string, workstationId: string) => actions.manualSeat(deps, who, sessionId, workstationId),
    manualCheckout: (who: Principal, sessionId: string) => actions.manualCheckout(deps, who, sessionId),
    reassignPc: (who: Principal, sessionId: string, input: { workstationId: string; markPreviousMaintenance?: boolean }) => actions.reassignPc(deps, who, sessionId, input),
    review: (who: Principal, sessionId: string, decision: "APPROVED" | "REJECTED") => actions.review(deps, who, sessionId, decision),
    setResult: (who: Principal, sessionId: string, result: "PRESENT" | "LATE" | "ABSENT") => actions.setResult(deps, who, sessionId, result),
    bulkAction: (who: Principal, input: Parameters<typeof actions.bulkAction>[2]) => actions.bulkAction(deps, who, input),
    tick: (now: Date = deps.clock.now()) => tick(deps, now),
    listSessions: (who: Principal, f: SessionFilters) => queries.listSessions(deps, who, f),
    getSession: (who: Principal, id: string) => queries.getSession(deps, who, id),
    exportSessions: (who: Principal, f: Omit<SessionFilters, "limit" | "offset">) => queries.exportSessions(deps, who, f),
    listLabAttendance: (who: Principal, f: LabAttendanceFilters) => queries.listLabAttendance(deps, who, f),
    exportLabAttendance: (who: Principal, f: Omit<LabAttendanceFilters, "limit" | "offset">) => queries.exportLabAttendance(deps, who, f),
    classesForLiveMap: (who: Principal, kind: "current" | "upcoming") => queries.classesForLiveMap(deps, who, kind),
    myClasses: (who: Principal) => queries.myClasses(deps, who),
    myAttendanceCalendar: (who: Principal, month: string, scheduleId?: string) => queries.myAttendanceCalendar(deps, who, month, scheduleId),
    absences: (who: Principal, scheduleId: string, date?: string) => queries.absences(deps, who, scheduleId, date),
    attendanceSheet: (who: Principal, scheduleId: string) => queries.attendanceSheet(deps, who, scheduleId),
  };
}

export { acks, shortName } from "./acks.js";
