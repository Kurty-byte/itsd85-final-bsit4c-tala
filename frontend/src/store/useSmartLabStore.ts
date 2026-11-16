import {
  createContext,
  createElement,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';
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
import {
  findActiveSchedule,
  validateSchedule,
  validatePcNumber,
  workstationDeleteBlock,
  scheduleDeleteBlock,
  type ActionResult,
  type ScheduleInput,
} from '../lib/schedule';

// ---------------------------------------------------------------------------
// Seed Data
// ---------------------------------------------------------------------------
const SEED_LABS: Laboratory[] = [
  {
    id: 'cisc-lab25',
    kiosk_id: 'kiosk-lab25',
    room_name: 'CISC - Lab25',
    location_lat: 7.859612,
    location_lng: 125.051522,
    geofence_radius_m: 50.0,
  },
];

const SEED_USERS: User[] = [
  {
    id: 'usr-student-1',
    full_name: 'Liam Gabriel Santos',
    email: 'santos.liam@university.edu',
    role: 'STUDENT',
    student_id: '202600001',
    rfid_uid_hash: '04A1B2C1',
    created_at: new Date(Date.now() - 30 * 86400000).toISOString(),
  },
  {
    id: 'usr-student-2',
    full_name: 'Sofia Isabelle Reyes',
    email: 'reyes.sofia@university.edu',
    role: 'STUDENT',
    student_id: '202600002',
    rfid_uid_hash: '04A1B2C2',
    created_at: new Date(Date.now() - 29 * 86400000).toISOString(),
  },
  {
    id: 'usr-student-3',
    full_name: 'Noah Alexander Cruz',
    email: 'cruz.noah@university.edu',
    role: 'STUDENT',
    student_id: '202600003',
    rfid_uid_hash: '04A1B2C3',
    created_at: new Date(Date.now() - 28 * 86400000).toISOString(),
  },
  {
    id: 'usr-student-4',
    full_name: 'Chloe Marie Bautista',
    email: 'bautista.chloe@university.edu',
    role: 'STUDENT',
    student_id: '202600004',
    rfid_uid_hash: '04A1B2C4',
    created_at: new Date(Date.now() - 27 * 86400000).toISOString(),
  },
  {
    id: 'usr-student-5',
    full_name: 'Ethan Matthew Mendoza',
    email: 'mendoza.ethan@university.edu',
    role: 'STUDENT',
    student_id: '202600005',
    rfid_uid_hash: '04A1B2C5',
    created_at: new Date(Date.now() - 26 * 86400000).toISOString(),
  },
  {
    id: 'usr-student-6',
    full_name: 'Hannah Grace Villanueva',
    email: 'villanueva.hannah@university.edu',
    role: 'STUDENT',
    student_id: '202600006',
    rfid_uid_hash: '04A1B2C6',
    created_at: new Date(Date.now() - 25 * 86400000).toISOString(),
  },
  {
    id: 'usr-student-7',
    full_name: 'Lucas Benjamin Ramos',
    email: 'ramos.lucas@university.edu',
    role: 'STUDENT',
    student_id: '202600007',
    rfid_uid_hash: '04A1B2C7',
    created_at: new Date(Date.now() - 24 * 86400000).toISOString(),
  },
  {
    id: 'usr-student-8',
    full_name: 'Mia Catherine Aquino',
    email: 'aquino.mia@university.edu',
    role: 'STUDENT',
    student_id: '202600008',
    rfid_uid_hash: '04A1B2C8',
    created_at: new Date(Date.now() - 23 * 86400000).toISOString(),
  },
  {
    id: 'usr-student-9',
    full_name: 'Caleb Nathaniel Torres',
    email: 'torres.caleb@university.edu',
    role: 'STUDENT',
    student_id: '202600009',
    rfid_uid_hash: '04A1B2C9',
    created_at: new Date(Date.now() - 22 * 86400000).toISOString(),
  },
  {
    id: 'usr-student-10',
    full_name: 'Zoe Samantha Flores',
    email: 'flores.zoe@university.edu',
    role: 'STUDENT',
    student_id: '202600010',
    rfid_uid_hash: '04A1B2CA',
    created_at: new Date(Date.now() - 21 * 86400000).toISOString(),
  },
  {
    id: 'usr-student-11',
    full_name: 'Daniel Jacob Gonzales',
    email: 'gonzales.daniel@university.edu',
    role: 'STUDENT',
    student_id: '202600011',
    rfid_uid_hash: '04A1B2CB',
    created_at: new Date(Date.now() - 20 * 86400000).toISOString(),
  },
  {
    id: 'usr-student-12',
    full_name: 'Aria Beatrice Navarro',
    email: 'navarro.aria@university.edu',
    role: 'STUDENT',
    student_id: '202600012',
    rfid_uid_hash: '04A1B2CC',
    created_at: new Date(Date.now() - 19 * 86400000).toISOString(),
  },
  {
    id: 'usr-student-13',
    full_name: 'Joshua Christian Castillo',
    email: 'castillo.joshua@university.edu',
    role: 'STUDENT',
    student_id: '202600013',
    rfid_uid_hash: '04A1B2CD',
    created_at: new Date(Date.now() - 18 * 86400000).toISOString(),
  },
  {
    id: 'usr-student-14',
    full_name: 'Camille Therese Dela Cruz',
    email: 'delacruz.camille@university.edu',
    role: 'STUDENT',
    student_id: '202600014',
    rfid_uid_hash: '04A1B2CE',
    created_at: new Date(Date.now() - 17 * 86400000).toISOString(),
  },
  {
    id: 'usr-student-15',
    full_name: 'Adrian Miguel Morales',
    email: 'morales.adrian@university.edu',
    role: 'STUDENT',
    student_id: '202600015',
    rfid_uid_hash: '04A1B2CF',
    created_at: new Date(Date.now() - 16 * 86400000).toISOString(),
  },
  {
    id: 'usr-instructor-1',
    full_name: 'Ken Tabianan',
    email: 'tabianan.ken@university.edu',
    role: 'INSTRUCTOR',
    created_at: new Date(Date.now() - 90 * 86400000).toISOString(),
  },
  {
    id: 'usr-custodian-1',
    full_name: 'Yuri Salise',
    email: 'salise.yuri@university.edu',
    role: 'CUSTODIAN',
    created_at: new Date(Date.now() - 120 * 86400000).toISOString(),
  },
];

const SEED_WORKSTATIONS: Workstation[] = Array.from({ length: 15 }, (_, i) => {
  const pcNum = i + 1;
  const numStr = pcNum.toString().padStart(2, '0');

  return {
    id: `ws-lab25-${numStr}`,
    lab_id: 'cisc-lab25',
    pc_number: pcNum,
    qr_token: `smartlab-qr-token-cisclab25-pc${numStr}`,
    status: 'AVAILABLE',
  };
});

const SEED_SCHEDULES: ClassSchedule[] = [
  {
    id: 'sched-lab25-active',
    instructor_id: 'usr-instructor-1',
    instructor_name: 'Ken Tabianan',
    lab_id: 'cisc-lab25',
    room_name: 'CISC - Lab25',
    subject_code: 'CISC Laboratory Class',
    day_of_week: new Date().getDay(),
    start_time: '08:00',
    end_time: '12:00',
  },
];

const SEED_SESSIONS: AttendanceSession[] = [];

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

// Bump version when seed data changes so stale localStorage state is discarded.
const STORAGE_KEY = 'smartlab_v3_cisc_lab25_state';
const BROADCAST_CHANNEL_NAME = 'smartlab_v1_broadcast_channel';

// ---------------------------------------------------------------------------
// Store Implementation
// ---------------------------------------------------------------------------
// The signed-in user is per tab (sessionStorage); localStorage's copy only seeds a fresh tab/PWA launch.
const SESSION_USER_KEY = 'smartlab_v3_session_user';

function seedState(): SmartLabState {
  return {
    currentUser: null,
    users: SEED_USERS,
    labs: SEED_LABS,
    workstations: SEED_WORKSTATIONS,
    schedules: SEED_SCHEDULES,
    sessions: SEED_SESSIONS,
    telemetryLogs: [],
    lastKioskAck: null,
    lastTapRecord: null,
    selectedLabId: 'cisc-lab25',
  };
}

function getInitialState(): SmartLabState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      // Ensure users exists
      if (!parsed.users) parsed.users = SEED_USERS;
      // "null" in sessionStorage is an explicit sign-out and must not fall back.
      const sessionUser = sessionStorage.getItem(SESSION_USER_KEY);
      if (sessionUser !== null) parsed.currentUser = JSON.parse(sessionUser);
      return parsed;
    }
  } catch (e) {
    console.error('Failed to parse state from localStorage', e);
  }

  return seedState();
}

const newQrToken = () => `smartlab-qr-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;

// Global broadcast channel instance
let broadcastChannel: BroadcastChannel | null = null;
if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
  broadcastChannel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
}

// React Hook Store
function useSmartLabStoreValue() {
  const [state, setState] = useState<SmartLabState>(getInitialState);

  // Run updaters synchronously: actions read flags set inside them right after the call.
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);


  // Sync state to localStorage whenever it changes
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      console.error('Failed to save state to localStorage', e);
    }
  }, [state]);

  // Remember this tab's signed-in user across reloads.
  useEffect(() => {
    try {
      sessionStorage.setItem(SESSION_USER_KEY, JSON.stringify(state.currentUser));
    } catch (e) {
      console.error('Failed to save session user', e);
    }
  }, [state.currentUser]);

  // Listen for other tabs. The provider is the only instance, so the shared channel is enough.
  useEffect(() => {
    if (!broadcastChannel) return;
    const channel = broadcastChannel;

    const handleMessage = (event: MessageEvent<WSMessage<SmartLabState>>) => {
      if (event.data && event.data.event === 'SESSION_UPDATED') {
        // Keep this tab's own signed-in user; only data is shared.
        const next = { ...event.data.payload, currentUser: stateRef.current.currentUser };
        stateRef.current = next;
        setState(next);
      }
    };

    channel.addEventListener('message', handleMessage);
    return () => channel.removeEventListener('message', handleMessage);
  }, []);

  // Dispatch state update helper that also broadcasts to other tabs
  const updateStateAndBroadcast = useCallback((updater: (prev: SmartLabState) => SmartLabState) => {
    const next = updater(stateRef.current);
    if (next === stateRef.current) return;
    stateRef.current = next;
    setState(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      broadcastChannel?.postMessage({
        event: 'SESSION_UPDATED',
        payload: next,
      });
    } catch (e) {
      console.error('Error broadcasting state update', e);
    }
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
    (kioskId: string, rawUid: string, recordedAtMs?: number, ignoreSchedule = false): KioskAckPayload => {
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
        const activeSched = ignoreSchedule
          ? prev.schedules.find((s) => s.lab_id === lab.id)
          : findActiveSchedule(prev.schedules, lab.id, nowMs);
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
        const newToken = newQrToken();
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

  // Runs the check inside the (synchronous) updater so the caller gets the verdict straight away.
  const guarded = useCallback(
    (fn: (prev: SmartLabState) => SmartLabState | string): ActionResult => {
      let error: string | null = null;
      updateStateAndBroadcast((prev) => {
        const out = fn(prev);
        if (typeof out === 'string') {
          error = out;
          return prev;
        }
        return out;
      });
      return error ? { ok: false, error } : { ok: true };
    },
    [updateStateAndBroadcast],
  );

  const addWorkstation = useCallback(
    (labId: string, pcNumber: number): ActionResult =>
      guarded((prev) => {
        const err = validatePcNumber(pcNumber, prev.workstations.filter((w) => w.lab_id === labId));
        if (err) return err;
        const ws: Workstation = {
          id: `ws-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
          lab_id: labId,
          pc_number: pcNumber,
          qr_token: newQrToken(),
          status: 'AVAILABLE',
        };
        return { ...prev, workstations: [...prev.workstations, ws].sort((a, b) => a.pc_number - b.pc_number) };
      }),
    [guarded],
  );

  const renumberWorkstation = useCallback(
    (workstationId: string, pcNumber: number): ActionResult =>
      guarded((prev) => {
        const ws = prev.workstations.find((w) => w.id === workstationId);
        if (!ws) return 'Workstation not found.';
        const err = validatePcNumber(pcNumber, prev.workstations.filter((w) => w.lab_id === ws.lab_id), ws.id);
        if (err) return err;
        return {
          ...prev,
          workstations: prev.workstations
            .map((w) => (w.id === ws.id ? { ...w, pc_number: pcNumber } : w))
            .sort((a, b) => a.pc_number - b.pc_number),
        };
      }),
    [guarded],
  );

  const deleteWorkstation = useCallback(
    (workstationId: string): ActionResult =>
      guarded((prev) => {
        const ws = prev.workstations.find((w) => w.id === workstationId);
        if (!ws) return 'Workstation not found.';
        const block = workstationDeleteBlock(ws, prev.sessions);
        if (block) return block;
        return { ...prev, workstations: prev.workstations.filter((w) => w.id !== ws.id) };
      }),
    [guarded],
  );

  const addSchedule = useCallback(
    (labId: string, input: ScheduleInput): ActionResult =>
      guarded((prev) => {
        const err = validateSchedule(input, prev.schedules.filter((s) => s.lab_id === labId));
        if (err) return err;
        const instructor = prev.users.find((u) => u.id === input.instructor_id && u.role === 'INSTRUCTOR');
        if (!instructor) return 'Choose an instructor.';
        const sched: ClassSchedule = {
          id: `sched-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
          ...input,
          subject_code: input.subject_code.trim(),
          instructor_name: instructor.full_name,
          lab_id: labId,
          room_name: prev.labs.find((l) => l.id === labId)?.room_name,
        };
        return { ...prev, schedules: [...prev.schedules, sched] };
      }),
    [guarded],
  );

  const updateSchedule = useCallback(
    (scheduleId: string, input: ScheduleInput): ActionResult =>
      guarded((prev) => {
        const current = prev.schedules.find((s) => s.id === scheduleId);
        if (!current) return 'Schedule not found.';
        const err = validateSchedule(input, prev.schedules.filter((s) => s.lab_id === current.lab_id), scheduleId);
        if (err) return err;
        const instructor = prev.users.find((u) => u.id === input.instructor_id && u.role === 'INSTRUCTOR');
        if (!instructor) return 'Choose an instructor.';
        return {
          ...prev,
          schedules: prev.schedules.map((s) =>
            s.id === scheduleId
              ? { ...s, ...input, subject_code: input.subject_code.trim(), instructor_name: instructor.full_name }
              : s,
          ),
        };
      }),
    [guarded],
  );

  const deleteSchedule = useCallback(
    (scheduleId: string): ActionResult =>
      guarded((prev) => {
        const block = scheduleDeleteBlock(scheduleId, prev.sessions);
        if (block) return block;
        return { ...prev, schedules: prev.schedules.filter((s) => s.id !== scheduleId) };
      }),
    [guarded],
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
    updateStateAndBroadcast((prev) => ({ ...seedState(), currentUser: prev.currentUser }));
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
    addWorkstation,
    renumberWorkstation,
    deleteWorkstation,
    addSchedule,
    updateSchedule,
    deleteSchedule,
    enrollStudentRfid,
    updateLabGeofence,
    runTickerStep,
    resetToSeed,
  };
}

const SmartLabContext = createContext<ReturnType<typeof useSmartLabStoreValue> | null>(null);

export function SmartLabProvider({ children }: { children: ReactNode }) {
  const value = useSmartLabStoreValue();
  return createElement(SmartLabContext.Provider, { value }, children);
}

export function useSmartLabStore() {
  const ctx = useContext(SmartLabContext);
  if (!ctx) throw new Error('useSmartLabStore must be used inside <SmartLabProvider>');
  return ctx;
}
