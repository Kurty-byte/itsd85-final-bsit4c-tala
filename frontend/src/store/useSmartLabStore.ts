import { useState, useEffect, useCallback, useMemo } from 'react';
import type {
  User,
  Laboratory,
  Workstation,
  ClassSchedule,
  AttendanceSession,
  TelemetryLog,
  KioskAckPayload,
  WSMessage,
  ReviewState,
} from '../types/domain';
import { calculateHaversineMeters } from '../lib/geo';
import { normalizeRfidUid } from '../lib/crypto';

// ---------------------------------------------------------------------------
// Seed Data
// ---------------------------------------------------------------------------
const SEED_LABS: Laboratory[] = [
  {
    id: 'lab-101',
    kiosk_id: 'kiosk-101',
    room_name: 'ComLab 101 (Software Systems Lab)',
    location_lat: 7.859612,
    location_lng: 125.051522,
    geofence_radius_m: 50.0,
  },
  {
    id: 'lab-102',
    kiosk_id: 'kiosk-102',
    room_name: 'ComLab 102 (Networks & IoT Lab)',
    location_lat: 7.85981,
    location_lng: 125.05165,
    geofence_radius_m: 40.0,
  },
];

const SEED_USERS: User[] = [
  {
    id: 'usr-student-1',
    full_name: 'Kurt Vincent M. Velasco',
    email: 'velasco.kurt@university.edu',
    role: 'STUDENT',
    student_id: '2022-00142',
    rfid_uid_hash: '04A1B2C3',
    created_at: new Date(Date.now() - 30 * 86400000).toISOString(),
  },
  {
    id: 'usr-student-2',
    full_name: 'Andrea Marie Santos',
    email: 'santos.andrea@university.edu',
    role: 'STUDENT',
    student_id: '2022-00188',
    rfid_uid_hash: 'E280689A',
    created_at: new Date(Date.now() - 28 * 86400000).toISOString(),
  },
  {
    id: 'usr-student-3',
    full_name: 'Marcus Bryan Reyes',
    email: 'reyes.marcus@university.edu',
    role: 'STUDENT',
    student_id: '2022-00215',
    rfid_uid_hash: '1A2B3C4D',
    created_at: new Date(Date.now() - 25 * 86400000).toISOString(),
  },
  {
    id: 'usr-student-4',
    full_name: 'Chloe Isabella Diaz',
    email: 'diaz.chloe@university.edu',
    role: 'STUDENT',
    student_id: '2022-00304',
    rfid_uid_hash: '5E6F7A8B',
    created_at: new Date(Date.now() - 20 * 86400000).toISOString(),
  },
  {
    id: 'usr-instructor-1',
    full_name: 'Prof. Alan Turing',
    email: 'turing.alan@university.edu',
    role: 'INSTRUCTOR',
    created_at: new Date(Date.now() - 90 * 86400000).toISOString(),
  },
  {
    id: 'usr-custodian-1',
    full_name: 'Engr. Carlos Garcia',
    email: 'garcia.carlos@university.edu',
    role: 'CUSTODIAN',
    created_at: new Date(Date.now() - 120 * 86400000).toISOString(),
  },
];

const SEED_WORKSTATIONS: Workstation[] = Array.from({ length: 20 }, (_, i) => {
  const pcNum = i + 1;
  const numStr = pcNum.toString().padStart(2, '0');
  let status: Workstation['status'] = 'AVAILABLE';
  let current_session_id: string | undefined;
  let current_user_name: string | undefined;

  if (pcNum === 2) {
    status = 'OCCUPIED';
    current_session_id = 'sess-seed-2';
    current_user_name = 'Andrea Marie Santos';
  } else if (pcNum === 5) {
    status = 'OCCUPIED';
    current_session_id = 'sess-seed-3';
    current_user_name = 'Marcus Bryan Reyes';
  } else if (pcNum === 7) {
    status = 'MAINTENANCE';
  }

  return {
    id: `ws-101-${numStr}`,
    lab_id: 'lab-101',
    pc_number: pcNum,
    qr_token: `smartlab-qr-token-comlab101-pc${numStr}`,
    status,
    current_session_id,
    current_user_name,
  };
});

const SEED_SCHEDULES: ClassSchedule[] = [
  {
    id: 'sched-101-active',
    instructor_id: 'usr-instructor-1',
    instructor_name: 'Prof. Alan Turing',
    lab_id: 'lab-101',
    room_name: 'ComLab 101 (Software Systems Lab)',
    subject_code: 'ITSD 85A: Special Topics in Software Dev',
    day_of_week: new Date().getDay(),
    start_time: '08:00',
    end_time: '12:00',
  },
  {
    id: 'sched-101-next',
    instructor_id: 'usr-instructor-1',
    instructor_name: 'Prof. Alan Turing',
    lab_id: 'lab-101',
    room_name: 'ComLab 101 (Software Systems Lab)',
    subject_code: 'CS 301: Cloud & IoT Distributed Systems',
    day_of_week: new Date().getDay(),
    start_time: '13:00',
    end_time: '16:00',
  },
];

const SEED_SESSIONS: AttendanceSession[] = [
  {
    id: 'sess-seed-2',
    user_id: 'usr-student-2',
    user_name: 'Andrea Marie Santos',
    student_id: '2022-00188',
    schedule_id: 'sched-101-active',
    subject_code: 'ITSD 85A: Special Topics in Software Dev',
    workstation_id: 'ws-101-02',
    pc_number: 2,
    lab_id: 'lab-101',
    room_name: 'ComLab 101 (Software Systems Lab)',
    time_in: new Date(Date.now() - 42 * 60000).toISOString(),
    claim_lat: 7.859618,
    claim_lng: 125.051515,
    status: 'OCCUPIED',
    is_flagged: false,
    review_status: 'NONE',
    distance_m: 4.8,
  },
  {
    id: 'sess-seed-3',
    user_id: 'usr-student-3',
    user_name: 'Marcus Bryan Reyes',
    student_id: '2022-00215',
    schedule_id: 'sched-101-active',
    subject_code: 'ITSD 85A: Special Topics in Software Dev',
    workstation_id: 'ws-101-05',
    pc_number: 5,
    lab_id: 'lab-101',
    room_name: 'ComLab 101 (Software Systems Lab)',
    time_in: new Date(Date.now() - 38 * 60000).toISOString(),
    claim_lat: 7.859625,
    claim_lng: 125.05153,
    status: 'OCCUPIED',
    is_flagged: true,
    flag_reason: 'RAPID_CADENCE_PROXY',
    review_status: 'PENDING_REVIEW',
    cadence_delta_ms: 850,
    distance_m: 6.2,
  },
  {
    id: 'sess-seed-4',
    user_id: 'usr-student-4',
    user_name: 'Chloe Isabella Diaz',
    student_id: '2022-00304',
    schedule_id: 'sched-101-active',
    subject_code: 'ITSD 85A: Special Topics in Software Dev',
    lab_id: 'lab-101',
    room_name: 'ComLab 101 (Software Systems Lab)',
    time_in: new Date(Date.now() - 3 * 60000).toISOString(),
    status: 'PENDING_SEAT',
    is_flagged: false,
    review_status: 'NONE',
  },
];

interface SmartLabState {
  currentUser: User | null;
  users: User[];
  labs: Laboratory[];
  workstations: Workstation[];
  schedules: ClassSchedule[];
  sessions: AttendanceSession[];
  telemetryLogs: TelemetryLog[];
  lastKioskAck: KioskAckPayload | null;
  lastTapRecord: { kioskId: string; rfidUid: string; timestampMs: number } | null;
  selectedLabId: string;
}

const STORAGE_KEY = 'smartlab_v1_app_state';
const BROADCAST_CHANNEL_NAME = 'smartlab_v1_broadcast_channel';

// ---------------------------------------------------------------------------
// Store Implementation
// ---------------------------------------------------------------------------
function getInitialState(): SmartLabState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      // Ensure users exists
      if (!parsed.users) parsed.users = SEED_USERS;
      return parsed;
    }
  } catch (e) {
    console.error('Failed to parse state from localStorage', e);
  }

  return {
    currentUser: SEED_USERS[0], // Default logged-in as Kurt Velasco (Student)
    users: SEED_USERS,
    labs: SEED_LABS,
    workstations: SEED_WORKSTATIONS,
    schedules: SEED_SCHEDULES,
    sessions: SEED_SESSIONS,
    telemetryLogs: [],
    lastKioskAck: null,
    lastTapRecord: null,
    selectedLabId: 'lab-101',
  };
}

// Global broadcast channel instance
let broadcastChannel: BroadcastChannel | null = null;
if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
  broadcastChannel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
}

// React Hook Store
export function useSmartLabStore() {
  const [state, setState] = useState<SmartLabState>(getInitialState);

  // Sync state to localStorage whenever it changes
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      console.error('Failed to save state to localStorage', e);
    }
  }, [state]);

  // Listen for cross-tab broadcasts
  useEffect(() => {
    if (!broadcastChannel) return;

    const handleMessage = (event: MessageEvent<WSMessage<SmartLabState>>) => {
      if (event.data && event.data.event === 'SESSION_UPDATED') {
        setState(event.data.payload);
      }
    };

    broadcastChannel.addEventListener('message', handleMessage);
    return () => {
      broadcastChannel?.removeEventListener('message', handleMessage);
    };
  }, []);

  // Dispatch state update helper that also broadcasts to other tabs
  const updateStateAndBroadcast = useCallback((updater: (prev: SmartLabState) => SmartLabState) => {
    setState((prev) => {
      const next = updater(prev);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
        broadcastChannel?.postMessage({
          event: 'SESSION_UPDATED',
          payload: next,
        });
      } catch (e) {
        console.error('Error broadcasting state update', e);
      }
      return next;
    });
  }, []);

  // -------------------------------------------------------------------------
  // Auth Operations
  // -------------------------------------------------------------------------
  const setCurrentUser = useCallback(
    (user: User | null) => {
      updateStateAndBroadcast((prev) => ({ ...prev, currentUser: user }));
    },
    [updateStateAndBroadcast],
  );

  const loginAsRole = useCallback(
    (role: User['role']) => {
      const targetUser = state.currentUser?.role === role ? state.currentUser : SEED_USERS.find((u) => u.role === role);
      if (targetUser) {
        setCurrentUser(targetUser);
      }
    },
    [setCurrentUser, state.currentUser],
  );

  const setSelectedLabId = useCallback(
    (labId: string) => {
      updateStateAndBroadcast((prev) => ({ ...prev, selectedLabId: labId }));
    },
    [updateStateAndBroadcast],
  );

  // -------------------------------------------------------------------------
  // RFID & Kiosk Tap Simulation Engine (MQTT & REST Spec)
  // -------------------------------------------------------------------------
  const simulateKioskTap = useCallback(
    (kioskId: string, rawUid: string, recordedAtMs?: number): KioskAckPayload => {
      const nowMs = recordedAtMs || Date.now();
      const normUid = normalizeRfidUid(rawUid);

      let ackResult: KioskAckPayload = {
        status: 'INVALID_CARD',
        student_name: 'UNKNOWN CARD',
        lcd_line_1: 'ACCESS DENIED',
        lcd_line_2: 'UNREGISTERED UID',
        beep_pattern: 'ERROR_TRIPLE',
      };

      updateStateAndBroadcast((prev) => {
        const lab = prev.labs.find((l) => l.kiosk_id === kioskId) || prev.labs[0];

        // 1. Check active schedule for this lab
        const activeSched = prev.schedules.find((s) => s.lab_id === lab.id);
        if (!activeSched) {
          ackResult = {
            status: 'NO_SCHEDULE',
            student_name: 'NO ACTIVE CLASS',
            lcd_line_1: 'NO ACTIVE CLASS',
            lcd_line_2: 'SCHEDULE VACANT',
            beep_pattern: 'ERROR_TRIPLE',
          };
          return {
            ...prev,
            lastKioskAck: ackResult,
            lastTapRecord: { kioskId, rfidUid: normUid, timestampMs: nowMs },
          };
        }

        // 2. Identify user by RFID UID hash match
        const student = prev.users.find(
          (u) => u.rfid_uid_hash && normalizeRfidUid(u.rfid_uid_hash) === normUid,
        );

        if (!student) {
          ackResult = {
            status: 'INVALID_CARD',
            student_name: 'UNKNOWN CARD',
            lcd_line_1: 'ACCESS DENIED',
            lcd_line_2: 'UNREGISTERED UID',
            beep_pattern: 'ERROR_TRIPLE',
          };
          return {
            ...prev,
            lastKioskAck: ackResult,
            lastTapRecord: { kioskId, rfidUid: normUid, timestampMs: nowMs },
          };
        }

        // Student name formatted for 16x2 LCD (e.g. "Velasco, K.")
        const nameParts = student.full_name.split(' ');
        const lastName = nameParts[nameParts.length - 1];
        const initial = nameParts[0].charAt(0);
        const lcdName = `${lastName}, ${initial}.`;

        // 3. Find if student has an existing active session
        const existingSessionIndex = prev.sessions.findIndex(
          (s) =>
            s.user_id === student.id &&
            (s.status === 'PENDING_SEAT' ||
              s.status === 'OCCUPIED' ||
              s.status === 'AWAITING_TIMEOUT'),
        );

        if (existingSessionIndex !== -1) {
          const session = prev.sessions[existingSessionIndex];

          // Scenario A: In PENDING_SEAT
          if (session.status === 'PENDING_SEAT') {
            const timeInMs = new Date(session.time_in).getTime();
            const elapsedMins = (nowMs - timeInMs) / 60000;

            if (elapsedMins <= 10) {
              // Idempotent re-tap within 10 minutes -> ALREADY_CHECKED_IN
              ackResult = {
                status: 'ALREADY_CHECKED_IN',
                student_name: lcdName,
                lcd_line_1: 'ALREADY CHECKED IN',
                lcd_line_2: 'CLAIM PC VIA QR',
                beep_pattern: 'SHORT_DOUBLE',
              };
              return {
                ...prev,
                lastKioskAck: ackResult,
                lastTapRecord: { kioskId, rfidUid: normUid, timestampMs: nowMs },
              };
            } else {
              // Tap after 10m without ever claiming -> UNVERIFIED_EXIT
              const updatedSession: AttendanceSession = {
                ...session,
                status: 'UNVERIFIED_EXIT',
                time_out: new Date(nowMs).toISOString(),
                is_flagged: true,
                flag_reason: 'UNCLAIMED_SEAT_EXIT',
                review_status: 'PENDING_REVIEW',
              };
              const newSessions = [...prev.sessions];
              newSessions[existingSessionIndex] = updatedSession;

              ackResult = {
                status: 'CHECKED_OUT',
                student_name: lcdName,
                lcd_line_1: 'UNCLAIMED EXIT',
                lcd_line_2: 'FLAGGED FOR REVIEW',
                beep_pattern: 'ERROR_TRIPLE',
              };
              return {
                ...prev,
                sessions: newSessions,
                lastKioskAck: ackResult,
                lastTapRecord: { kioskId, rfidUid: normUid, timestampMs: nowMs },
              };
            }
          }

          // Scenario B: Normal Door Tap-Out from OCCUPIED
          if (session.status === 'OCCUPIED') {
            const updatedSession: AttendanceSession = {
              ...session,
              status: 'COMPLETED',
              time_out: new Date(nowMs).toISOString(),
            };
            const newSessions = [...prev.sessions];
            newSessions[existingSessionIndex] = updatedSession;

            // Free the workstation
            const newWorkstations = prev.workstations.map((ws) =>
              ws.id === session.workstation_id
                ? { ...ws, status: 'AVAILABLE' as const, current_session_id: undefined, current_user_name: undefined }
                : ws,
            );

            ackResult = {
              status: 'CHECKED_OUT',
              student_name: lcdName,
              lcd_line_1: 'CHECKED OUT',
              lcd_line_2: 'HAVE A GREAT DAY',
              beep_pattern: 'LONG_DOUBLE',
            };
            return {
              ...prev,
              sessions: newSessions,
              workstations: newWorkstations,
              lastKioskAck: ackResult,
              lastTapRecord: { kioskId, rfidUid: normUid, timestampMs: nowMs },
            };
          }

          // Scenario C: Tapped out from AWAITING_TIMEOUT
          if (session.status === 'AWAITING_TIMEOUT') {
            const updatedSession: AttendanceSession = {
              ...session,
              status: 'COMPLETED',
              time_out: new Date(nowMs).toISOString(),
            };
            const newSessions = [...prev.sessions];
            newSessions[existingSessionIndex] = updatedSession;

            ackResult = {
              status: 'CHECKED_OUT',
              student_name: lcdName,
              lcd_line_1: 'CHECKED OUT (GRACE)',
              lcd_line_2: 'ATTENDANCE SAVED',
              beep_pattern: 'LONG_DOUBLE',
            };
            return {
              ...prev,
              sessions: newSessions,
              lastKioskAck: ackResult,
              lastTapRecord: { kioskId, rfidUid: normUid, timestampMs: nowMs },
            };
          }
        }

        // 4. New Tap-In (no active session): Evaluate Anti-Proxy Cadence (< 2000 ms)
        let isFlagged = false;
        let flagReason: string | undefined;
        let reviewStatus: ReviewState = 'NONE';
        let cadenceDeltaMs: number | undefined;

        if (prev.lastTapRecord && prev.lastTapRecord.kioskId === kioskId) {
          const delta = nowMs - prev.lastTapRecord.timestampMs;
          if (delta >= 0 && delta < 2000 && prev.lastTapRecord.rfidUid !== normUid) {
            isFlagged = true;
            flagReason = 'RAPID_CADENCE_PROXY';
            reviewStatus = 'PENDING_REVIEW';
            cadenceDeltaMs = delta;
          }
        }

        const newSession: AttendanceSession = {
          id: `sess-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
          user_id: student.id,
          user_name: student.full_name,
          student_id: student.student_id,
          schedule_id: activeSched.id,
          subject_code: activeSched.subject_code,
          lab_id: lab.id,
          room_name: lab.room_name,
          time_in: new Date(nowMs).toISOString(),
          status: 'PENDING_SEAT',
          is_flagged: isFlagged,
          flag_reason: flagReason,
          review_status: reviewStatus,
          cadence_delta_ms: cadenceDeltaMs,
        };

        ackResult = {
          status: 'CHECKED_IN',
          student_name: lcdName,
          lcd_line_1: 'CHECKED IN',
          lcd_line_2: 'SCAN PC QR CODE',
          beep_pattern: 'SHORT_DOUBLE',
        };

        return {
          ...prev,
          sessions: [newSession, ...prev.sessions],
          lastKioskAck: ackResult,
          lastTapRecord: { kioskId, rfidUid: normUid, timestampMs: nowMs },
        };
      });

      return ackResult;
    },
    [updateStateAndBroadcast],
  );

  // -------------------------------------------------------------------------
  // QR Claiming & Geofence Verification (Student Workflow)
  // -------------------------------------------------------------------------
  const claimWorkstation = useCallback(
    async (sessionId: string, qrToken: string, lat: number, lng: number) => {
      let resultSuccess = false;
      let errorMsg = '';

      updateStateAndBroadcast((prev) => {
        const session = prev.sessions.find((s) => s.id === sessionId);
        if (!session) {
          errorMsg = 'Session not found';
          return prev;
        }

        const workstation = prev.workstations.find((w) => w.qr_token === qrToken);
        if (!workstation) {
          errorMsg = 'Invalid workstation QR token';
          return prev;
        }

        if (workstation.status === 'OCCUPIED') {
          errorMsg = `PC-${workstation.pc_number} is already occupied by another student`;
          return prev;
        }

        if (workstation.status === 'MAINTENANCE') {
          errorMsg = `PC-${workstation.pc_number} is currently under maintenance`;
          return prev;
        }

        const lab = prev.labs.find((l) => l.id === workstation.lab_id) || prev.labs[0];
        const distanceM = calculateHaversineMeters(
          lat,
          lng,
          lab.location_lat,
          lab.location_lng,
        );

        // Geofence check
        const geofenceBreached = distanceM > lab.geofence_radius_m;

        // Preserve previous rapid tap flag if present; otherwise set geofence flag
        const isFlagged = session.is_flagged || geofenceBreached;
        const flagReason =
          session.flag_reason || (geofenceBreached ? 'GEOFENCE_CLAIM_EXCEEDED' : undefined);
        const reviewStatus: ReviewState =
          session.review_status !== 'NONE'
            ? session.review_status
            : geofenceBreached
            ? 'PENDING_REVIEW'
            : 'NONE';

        const updatedSession: AttendanceSession = {
          ...session,
          workstation_id: workstation.id,
          pc_number: workstation.pc_number,
          claim_lat: lat,
          claim_lng: lng,
          distance_m: distanceM,
          status: 'OCCUPIED',
          is_flagged: isFlagged,
          flag_reason: flagReason,
          review_status: reviewStatus,
        };

        const updatedWorkstations = prev.workstations.map((ws) =>
          ws.id === workstation.id
            ? {
                ...ws,
                status: 'OCCUPIED' as const,
                current_session_id: session.id,
                current_user_name: session.user_name,
              }
            : ws,
        );

        const updatedSessions = prev.sessions.map((s) => (s.id === session.id ? updatedSession : s));

        resultSuccess = true;
        return {
          ...prev,
          sessions: updatedSessions,
          workstations: updatedWorkstations,
        };
      });

      if (!resultSuccess) {
        throw new Error(errorMsg);
      }
    },
    [updateStateAndBroadcast],
  );

  // -------------------------------------------------------------------------
  // Remote Time-Out (30-Minute Grace Window with GPS)
  // -------------------------------------------------------------------------
  const submitRemoteTimeout = useCallback(
    async (sessionId: string, lat: number, lng: number) => {
      let resultSuccess = false;
      let errorMsg = '';

      updateStateAndBroadcast((prev) => {
        const session = prev.sessions.find((s) => s.id === sessionId);
        if (!session) {
          errorMsg = 'Session not found';
          return prev;
        }

        if (session.status !== 'AWAITING_TIMEOUT') {
          errorMsg = 'Remote time-out is only allowed during the Awaiting Time-Out grace window';
          return prev;
        }

        const lab = prev.labs.find((l) => l.id === session.lab_id) || prev.labs[0];
        const distanceM = calculateHaversineMeters(
          lat,
          lng,
          lab.location_lat,
          lab.location_lng,
        );

        const geofenceBreached = distanceM > lab.geofence_radius_m;
        const isFlagged = session.is_flagged || geofenceBreached;
        const flagReason =
          session.flag_reason || (geofenceBreached ? 'GEOFENCE_TIMEOUT_EXCEEDED' : undefined);
        const reviewStatus: ReviewState =
          session.review_status !== 'NONE'
            ? session.review_status
            : geofenceBreached
            ? 'PENDING_REVIEW'
            : 'NONE';

        const updatedSession: AttendanceSession = {
          ...session,
          time_out: new Date().toISOString(),
          timeout_lat: lat,
          timeout_lng: lng,
          status: 'COMPLETED',
          is_flagged: isFlagged,
          flag_reason: flagReason,
          review_status: reviewStatus,
          distance_m: distanceM,
        };

        const updatedSessions = prev.sessions.map((s) => (s.id === session.id ? updatedSession : s));

        resultSuccess = true;
        return {
          ...prev,
          sessions: updatedSessions,
        };
      });

      if (!resultSuccess) {
        throw new Error(errorMsg);
      }
    },
    [updateStateAndBroadcast],
  );

  // -------------------------------------------------------------------------
  // Instructor Anomaly Review & Workstation Override
  // -------------------------------------------------------------------------
  const reviewSession = useCallback(
    (sessionId: string, newReviewStatus: 'APPROVED' | 'REJECTED', overrideWorkstationId?: string) => {
      updateStateAndBroadcast((prev) => {
        const session = prev.sessions.find((s) => s.id === sessionId);
        if (!session) return prev;

        let updatedWorkstations = [...prev.workstations];
        let newPcNumber = session.pc_number;
        let newWorkstationId = session.workstation_id;

        // If override workstation was selected
        if (overrideWorkstationId && overrideWorkstationId !== session.workstation_id) {
          const targetWs = prev.workstations.find((w) => w.id === overrideWorkstationId);
          if (targetWs) {
            // Free old workstation if occupied by this session
            updatedWorkstations = updatedWorkstations.map((w) =>
              w.id === session.workstation_id
                ? { ...w, status: 'AVAILABLE', current_session_id: undefined, current_user_name: undefined }
                : w,
            );

            // Assign new workstation
            updatedWorkstations = updatedWorkstations.map((w) =>
              w.id === targetWs.id
                ? {
                    ...w,
                    status: 'OCCUPIED',
                    current_session_id: session.id,
                    current_user_name: session.user_name,
                  }
                : w,
            );

            newPcNumber = targetWs.pc_number;
            newWorkstationId = targetWs.id;
          }
        }

        const updatedSession: AttendanceSession = {
          ...session,
          workstation_id: newWorkstationId,
          pc_number: newPcNumber,
          review_status: newReviewStatus,
        };

        return {
          ...prev,
          sessions: prev.sessions.map((s) => (s.id === session.id ? updatedSession : s)),
          workstations: updatedWorkstations,
        };
      });
    },
    [updateStateAndBroadcast],
  );

  // -------------------------------------------------------------------------
  // Custodian Operations (Maintenance Toggle, QR Rotation, RFID Enrollment)
  // -------------------------------------------------------------------------
  const toggleWorkstationMaintenance = useCallback(
    (workstationId: string) => {
      updateStateAndBroadcast((prev) => {
        const ws = prev.workstations.find((w) => w.id === workstationId);
        if (!ws || ws.status === 'OCCUPIED') return prev;

        const nextStatus = ws.status === 'MAINTENANCE' ? 'AVAILABLE' : 'MAINTENANCE';
        return {
          ...prev,
          workstations: prev.workstations.map((w) =>
            w.id === workstationId ? { ...w, status: nextStatus } : w,
          ),
        };
      });
    },
    [updateStateAndBroadcast],
  );

  const rotateWorkstationQr = useCallback(
    (workstationId: string) => {
      updateStateAndBroadcast((prev) => {
        const newToken = `smartlab-qr-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
        return {
          ...prev,
          workstations: prev.workstations.map((w) =>
            w.id === workstationId ? { ...w, qr_token: newToken } : w,
          ),
        };
      });
    },
    [updateStateAndBroadcast],
  );

  const enrollStudentRfid = useCallback(
    (userId: string, rfidUid: string) => {
      const normalized = normalizeRfidUid(rfidUid);
      updateStateAndBroadcast((prev) => ({
        ...prev,
        users: prev.users.map((u) => (u.id === userId ? { ...u, rfid_uid_hash: normalized } : u)),
      }));
    },
    [updateStateAndBroadcast],
  );

  const updateLabGeofence = useCallback(
    (labId: string, lat: number, lng: number, radiusM: number) => {
      updateStateAndBroadcast((prev) => ({
        ...prev,
        labs: prev.labs.map((l) =>
          l.id === labId
            ? {
                ...l,
                location_lat: lat,
                location_lng: lng,
                geofence_radius_m: radiusM,
              }
            : l,
        ),
      }));
    },
    [updateStateAndBroadcast],
  );

  // -------------------------------------------------------------------------
  // 1-Minute Server Ticker Operations
  // -------------------------------------------------------------------------
  const runTickerStep = useCallback(
    (action: 'expire_pending_10m' | 'class_end_release' | 'expire_grace_30m') => {
      updateStateAndBroadcast((prev) => {
        if (action === 'expire_pending_10m') {
          // Expire all PENDING_SEAT sessions
          return {
            ...prev,
            sessions: prev.sessions.map((s) =>
              s.status === 'PENDING_SEAT' ? { ...s, status: 'EXPIRED' as const } : s,
            ),
          };
        }

        if (action === 'class_end_release') {
          // Class ended: transition OCCUPIED to AWAITING_TIMEOUT, release PCs to AVAILABLE
          const newSessions = prev.sessions.map((s) =>
            s.status === 'OCCUPIED' ? { ...s, status: 'AWAITING_TIMEOUT' as const } : s,
          );
          const newWorkstations = prev.workstations.map((ws) =>
            ws.status === 'OCCUPIED'
              ? { ...ws, status: 'AVAILABLE' as const, current_session_id: undefined, current_user_name: undefined }
              : ws,
          );
          return {
            ...prev,
            sessions: newSessions,
            workstations: newWorkstations,
          };
        }

        if (action === 'expire_grace_30m') {
          // 30-min grace expired: transition AWAITING_TIMEOUT to UNVERIFIED_EXIT
          return {
            ...prev,
            sessions: prev.sessions.map((s) =>
              s.status === 'AWAITING_TIMEOUT'
                ? {
                    ...s,
                    status: 'UNVERIFIED_EXIT' as const,
                    is_flagged: true,
                    flag_reason: s.flag_reason || 'GRACE_TIMEOUT_EXPIRED',
                    review_status: 'PENDING_REVIEW' as const,
                  }
                : s,
            ),
          };
        }

        return prev;
      });
    },
    [updateStateAndBroadcast],
  );

  // -------------------------------------------------------------------------
  // Reset Database to Baseline Seed
  // -------------------------------------------------------------------------
  const resetToSeed = useCallback(() => {
    const fresh: SmartLabState = {
      currentUser: SEED_USERS[0],
      users: SEED_USERS,
      labs: SEED_LABS,
      workstations: SEED_WORKSTATIONS,
      schedules: SEED_SCHEDULES,
      sessions: SEED_SESSIONS,
      telemetryLogs: [],
      lastKioskAck: null,
      lastTapRecord: null,
      selectedLabId: 'lab-101',
    };
    updateStateAndBroadcast(() => fresh);
  }, [updateStateAndBroadcast]);

  // Derived active session for the current student
  const activeStudentSession = useMemo(() => {
    if (!state.currentUser || state.currentUser.role !== 'STUDENT') return null;
    return (
      state.sessions.find(
        (s) =>
          s.user_id === state.currentUser?.id &&
          (s.status === 'PENDING_SEAT' ||
            s.status === 'OCCUPIED' ||
            s.status === 'AWAITING_TIMEOUT'),
      ) || null
    );
  }, [state.currentUser, state.sessions]);

  // Current active laboratory
  const currentLab = useMemo(() => {
    return state.labs.find((l) => l.id === state.selectedLabId) || state.labs[0];
  }, [state.labs, state.selectedLabId]);

  return {
    state,
    currentUser: state.currentUser,
    currentLab,
    activeStudentSession,
    setCurrentUser,
    loginAsRole,
    setSelectedLabId,
    simulateKioskTap,
    claimWorkstation,
    submitRemoteTimeout,
    reviewSession,
    toggleWorkstationMaintenance,
    rotateWorkstationQr,
    enrollStudentRfid,
    updateLabGeofence,
    runTickerStep,
    resetToSeed,
  };
}
