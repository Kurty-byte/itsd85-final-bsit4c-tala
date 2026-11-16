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
  KioskAckPayload,
  WSMessage,
  SmartLabState,
} from '../types/domain';
import { normalizeRfidUid } from '../lib/crypto';
import {
  isActive,
  validateRfidUid,
  validateLab,
  labDeleteBlock,
  lastActiveLabBlock,
  validateUser,
  userDeleteBlock,
  validateRoster,
  rosterEditBlock,
  rosterOf,
  type LabInput,
  type UserInput,
} from '../lib/admin';
import { validateImport, type ImportRow, type ImportError } from '../lib/csv';
import { applyTap, applyClaim, applyRemoteTimeout, applyReview, applyTicker, type TickerAction } from '../lib/machine';
import {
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
    id: 'usr-instructor-2',
    full_name: 'Maria Lourdes Dizon',
    email: 'dizon.maria@university.edu',
    role: 'INSTRUCTOR',
    created_at: new Date(Date.now() - 80 * 86400000).toISOString(),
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

// Bump version when seed data changes so stale localStorage state is discarded.
const STORAGE_KEY = 'smartlab_v4_state';
const BROADCAST_CHANNEL_NAME = 'smartlab_v1_broadcast_channel';

// ---------------------------------------------------------------------------
// Store Implementation
// ---------------------------------------------------------------------------
// The signed-in user is per tab (sessionStorage); localStorage's copy only seeds a fresh tab/PWA launch.
const SESSION_USER_KEY = 'smartlab_v4_session_user';
const SESSION_LAB_KEY = 'smartlab_v4_session_lab';

function seedState(): SmartLabState {
  return {
    currentUser: null,
    users: SEED_USERS,
    labs: SEED_LABS,
    workstations: SEED_WORKSTATIONS,
    schedules: SEED_SCHEDULES,
    enrollments: [],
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
      const sessionLab = sessionStorage.getItem(SESSION_LAB_KEY);
      if (sessionLab) parsed.selectedLabId = sessionLab;
      return parsed;
    }
  } catch (e) {
    console.error('Failed to parse state from localStorage', e);
  }

  return seedState();
}

// Unambiguous characters only (no 0/O, 1/l/I) so a password read aloud or off a slip is not misread.
const TEMP_PW_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
const newTempPassword = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => TEMP_PW_CHARS[b % TEMP_PW_CHARS.length]).join('');
const newUserId = () => `usr-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
const normUid = (uid: string) => (uid ? normalizeRfidUid(uid) : undefined);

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

  // Remember this tab's selected laboratory.
  useEffect(() => {
    try {
      sessionStorage.setItem(SESSION_LAB_KEY, state.selectedLabId);
    } catch (e) {
      console.error('Failed to save session lab', e);
    }
  }, [state.selectedLabId]);

  // Listen for other tabs. The provider is the only instance, so the shared channel is enough.
  useEffect(() => {
    if (!broadcastChannel) return;
    const channel = broadcastChannel;

    const handleMessage = (event: MessageEvent<WSMessage<SmartLabState>>) => {
      if (event.data && event.data.event === 'SESSION_UPDATED') {
        // Keep this tab's own signed-in user and lab; only data is shared.
        const next = {
          ...event.data.payload,
          currentUser: stateRef.current.currentUser,
          selectedLabId: stateRef.current.selectedLabId,
        };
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
      let ack!: KioskAckPayload;
      updateStateAndBroadcast((prev) => {
        const result = applyTap(prev, {
          kioskId,
          rawUid,
          nowMs: recordedAtMs || Date.now(),
          ignoreSchedule,
          newSessionId: `sess-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        });
        ack = result.ack;
        return result.state;
      });
      return ack;
    },
    [updateStateAndBroadcast],
  );

  // -------------------------------------------------------------------------
  // QR Claiming & Geofence Verification (Student Workflow)
  // -------------------------------------------------------------------------
  const claimWorkstation = useCallback(
    async (sessionId: string, qrToken: string, lat: number, lng: number) => {
      let error: string | null = null;
      updateStateAndBroadcast((prev) => {
        const result = applyClaim(prev, sessionId, qrToken, lat, lng);
        if (!result.ok) {
          error = result.error;
          return prev;
        }
        return result.state;
      });
      if (error) throw new Error(error);
    },
    [updateStateAndBroadcast],
  );

  // -------------------------------------------------------------------------
  // Remote Time-Out (30-Minute Grace Window with GPS)
  // -------------------------------------------------------------------------
  const submitRemoteTimeout = useCallback(
    async (sessionId: string, lat: number, lng: number) => {
      let error: string | null = null;
      updateStateAndBroadcast((prev) => {
        const result = applyRemoteTimeout(prev, sessionId, lat, lng, Date.now());
        if (!result.ok) {
          error = result.error;
          return prev;
        }
        return result.state;
      });
      if (error) throw new Error(error);
    },
    [updateStateAndBroadcast],
  );

  // -------------------------------------------------------------------------
  // Instructor Anomaly Review & Workstation Override
  // -------------------------------------------------------------------------
  const reviewSession = useCallback(
    (sessionId: string, newReviewStatus: 'APPROVED' | 'REJECTED', overrideWorkstationId?: string) => {
      updateStateAndBroadcast((prev) => applyReview(prev, sessionId, newReviewStatus, overrideWorkstationId));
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
        return {
          ...prev,
          schedules: prev.schedules.filter((s) => s.id !== scheduleId),
          enrollments: prev.enrollments.filter((e) => e.schedule_id !== scheduleId),
        };
      }),
    [guarded],
  );

  const addLab = useCallback(
    (input: LabInput): ActionResult & { id?: string } => {
      const id = `lab-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
      const result = guarded((prev) => {
        const err = validateLab(input, prev.labs);
        if (err) return err;
        const lab: Laboratory = {
          id,
          kiosk_id: input.kiosk_id.trim(),
          room_name: input.room_name.trim(),
          location_lat: input.location_lat,
          location_lng: input.location_lng,
          geofence_radius_m: input.geofence_radius_m,
          is_active: true,
        };
        return { ...prev, labs: [...prev.labs, lab] };
      });
      return result.ok ? { ok: true, id } : result;
    },
    [guarded],
  );

  const updateLab = useCallback(
    (labId: string, input: LabInput): ActionResult =>
      guarded((prev) => {
        if (!prev.labs.some((l) => l.id === labId)) return 'Laboratory not found.';
        const err = validateLab(input, prev.labs, labId);
        if (err) return err;
        return {
          ...prev,
          labs: prev.labs.map((l) =>
            l.id === labId
              ? { ...l, ...input, kiosk_id: input.kiosk_id.trim(), room_name: input.room_name.trim() }
              : l,
          ),
          // Keep denormalised room names on schedules and sessions in step
          schedules: prev.schedules.map((x) => (x.lab_id === labId ? { ...x, room_name: input.room_name.trim() } : x)),
          sessions: prev.sessions.map((x) => (x.lab_id === labId ? { ...x, room_name: input.room_name.trim() } : x)),
        };
      }),
    [guarded],
  );

  const setLabActive = useCallback(
    (labId: string, active: boolean): ActionResult =>
      guarded((prev) => {
        if (!prev.labs.some((l) => l.id === labId)) return 'Laboratory not found.';
        if (!active) {
          const block = lastActiveLabBlock(labId, prev.labs);
          if (block) return block;
        }
        return { ...prev, labs: prev.labs.map((l) => (l.id === labId ? { ...l, is_active: active } : l)) };
      }),
    [guarded],
  );

  // Deleting cascades the lab's PCs, schedules and rosters (SPEC: ON DELETE CASCADE); history blocks it.
  const deleteLab = useCallback(
    (labId: string): ActionResult =>
      guarded((prev) => {
        const lab = prev.labs.find((l) => l.id === labId);
        if (!lab) return 'Laboratory not found.';
        const block = labDeleteBlock(labId, prev.sessions) || (isActive(lab) ? lastActiveLabBlock(labId, prev.labs) : null);
        if (block) return block;
        const goneSchedules = new Set(prev.schedules.filter((x) => x.lab_id === labId).map((x) => x.id));
        const labs = prev.labs.filter((l) => l.id !== labId);
        return {
          ...prev,
          labs,
          workstations: prev.workstations.filter((w) => w.lab_id !== labId),
          schedules: prev.schedules.filter((x) => x.lab_id !== labId),
          enrollments: prev.enrollments.filter((e) => !goneSchedules.has(e.schedule_id)),
          selectedLabId: prev.selectedLabId === labId ? (labs.find(isActive) ?? labs[0]).id : prev.selectedLabId,
        };
      }),
    [guarded],
  );

  // Accounts get a one-time temporary password and must change it at first login. The mock never stores it.
  const addUser = useCallback(
    (input: UserInput): ActionResult & { user?: User; temporary_password?: string } => {
      const user: User = {
        id: newUserId(),
        full_name: input.full_name.trim(),
        email: input.email.trim(),
        role: input.role,
        student_id: input.role === 'STUDENT' ? input.student_id.trim() : undefined,
        rfid_uid_hash: input.role === 'STUDENT' ? normUid(input.rfid_uid.trim()) : undefined,
        is_active: true,
        must_change_password: true,
        created_at: new Date().toISOString(),
      };
      const result = guarded((prev) => validateUser(input, prev.users) ?? { ...prev, users: [...prev.users, user] });
      return result.ok ? { ok: true, user, temporary_password: newTempPassword() } : result;
    },
    [guarded],
  );

  // Role and card are not edited here: the card has its own bind/unbind flow.
  const updateUser = useCallback(
    (userId: string, input: Pick<UserInput, 'full_name' | 'email' | 'student_id'>): ActionResult =>
      guarded((prev) => {
        const user = prev.users.find((u) => u.id === userId);
        if (!user || (user.role !== 'STUDENT' && user.role !== 'INSTRUCTOR')) return 'Account not found.';
        const err = validateUser({ ...input, role: user.role, rfid_uid: '' }, prev.users, userId);
        if (err) return err;
        const next = {
          ...user,
          full_name: input.full_name.trim(),
          email: input.email.trim(),
          student_id: user.role === 'STUDENT' ? input.student_id.trim() : undefined,
        };
        const name = next.full_name;
        return {
          ...prev,
          users: prev.users.map((u) => (u.id === userId ? next : u)),
          sessions: prev.sessions.map((s) => (s.user_id === userId ? { ...s, user_name: name, student_id: next.student_id } : s)),
        };
      }),
    [guarded],
  );

  const setUserActive = useCallback(
    (userId: string, active: boolean): ActionResult =>
      guarded((prev) => {
        if (!prev.users.some((u) => u.id === userId)) return 'Account not found.';
        return { ...prev, users: prev.users.map((u) => (u.id === userId ? { ...u, is_active: active } : u)) };
      }),
    [guarded],
  );

  const deleteUser = useCallback(
    (userId: string): ActionResult =>
      guarded((prev) => {
        const user = prev.users.find((u) => u.id === userId);
        if (!user) return 'Account not found.';
        const block = userDeleteBlock(user, prev.sessions, prev.schedules);
        if (block) return block;
        return {
          ...prev,
          users: prev.users.filter((u) => u.id !== userId),
          enrollments: prev.enrollments.filter((e) => e.user_id !== userId),
        };
      }),
    [guarded],
  );

  // All-or-nothing: the rows are re-validated against the latest state inside the updater.
  const importStudents = useCallback(
    (text: string): { ok: true; created: { email: string; temporary_password: string }[] } | { ok: false; errors: ImportError[] } => {
      let errors: ImportError[] = [];
      let created: { email: string; temporary_password: string }[] = [];
      updateStateAndBroadcast((prev) => {
        const result = validateImport(text, prev.users);
        if (result.errors.length > 0) {
          errors = result.errors;
          return prev;
        }
        const now = new Date().toISOString();
        const users: User[] = result.rows.map((r: ImportRow) => ({
          id: newUserId(),
          full_name: r.full_name,
          email: r.email,
          role: 'STUDENT' as const,
          student_id: r.student_id,
          rfid_uid_hash: normUid(r.rfid_uid),
          is_active: true,
          must_change_password: true,
          created_at: now,
        }));
        created = users.map((u) => ({ email: u.email, temporary_password: newTempPassword() }));
        return { ...prev, users: [...prev.users, ...users] };
      });
      return errors.length > 0 ? { ok: false, errors } : { ok: true, created };
    },
    [updateStateAndBroadcast],
  );

  // The mock has no password store: this just checks the new password and clears the forced-change flag.
  const changePassword = useCallback(
    (newPassword: string): ActionResult =>
      guarded((prev) => {
        if (newPassword.length < 8) return 'Use at least 8 characters.';
        const id = prev.currentUser?.id;
        if (!id) return 'Sign in first.';
        return { ...prev, users: prev.users.map((u) => (u.id === id ? { ...u, must_change_password: false } : u)) };
      }),
    [guarded],
  );

  const setRoster = useCallback(
    (scheduleId: string, userIds: string[]): ActionResult =>
      guarded((prev) => {
        const denied = rosterEditBlock(prev.currentUser, prev.schedules.find((x) => x.id === scheduleId));
        if (denied) return denied;
        const err = validateRoster(userIds, prev.users);
        if (err) return err;
        const keep = new Map(prev.enrollments.filter((e) => e.schedule_id === scheduleId).map((e) => [e.user_id, e.enrolled_at]));
        const now = new Date().toISOString();
        const rows = [...new Set(userIds)].map((user_id) => ({ schedule_id: scheduleId, user_id, enrolled_at: keep.get(user_id) ?? now }));
        return { ...prev, enrollments: [...prev.enrollments.filter((e) => e.schedule_id !== scheduleId), ...rows] };
      }),
    [guarded],
  );

  // Adds the source roster's active students to the target; existing members stay.
  const copyRoster = useCallback(
    (fromId: string, toId: string): ActionResult =>
      guarded((prev) => {
        const denied = rosterEditBlock(prev.currentUser, prev.schedules.find((x) => x.id === toId));
        if (denied) return denied;
        if (!prev.schedules.some((x) => x.id === fromId)) return 'Schedule not found.';
        const merged = [...new Set([...rosterOf(prev.enrollments, toId), ...rosterOf(prev.enrollments, fromId)])].filter((id) => {
          const u = prev.users.find((x) => x.id === id);
          return u && isActive(u);
        });
        const keep = new Map(prev.enrollments.filter((e) => e.schedule_id === toId).map((e) => [e.user_id, e.enrolled_at]));
        const now = new Date().toISOString();
        const rows = merged.map((user_id) => ({ schedule_id: toId, user_id, enrolled_at: keep.get(user_id) ?? now }));
        return { ...prev, enrollments: [...prev.enrollments.filter((e) => e.schedule_id !== toId), ...rows] };
      }),
    [guarded],
  );

  const enrollStudentRfid = useCallback(
    (userId: string, rfidUid: string): ActionResult =>
      guarded((prev) => {
        if (!prev.users.some((u) => u.id === userId)) return 'Student not found.';
        const err = validateRfidUid(rfidUid, prev.users, userId);
        if (err) return err;
        const normalized = normalizeRfidUid(rfidUid);
        return { ...prev, users: prev.users.map((u) => (u.id === userId ? { ...u, rfid_uid_hash: normalized } : u)) };
      }),
    [guarded],
  );

  const unenrollRfid = useCallback(
    (userId: string): ActionResult =>
      guarded((prev) => {
        if (!prev.users.some((u) => u.id === userId)) return 'Student not found.';
        return { ...prev, users: prev.users.map((u) => (u.id === userId ? { ...u, rfid_uid_hash: undefined } : u)) };
      }),
    [guarded],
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
    (action: TickerAction) => {
      updateStateAndBroadcast((prev) => applyTicker(prev, action));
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
    return (
      state.labs.find((l) => l.id === state.selectedLabId && isActive(l)) ||
      state.labs.find(isActive) ||
      state.labs[0]
    );
  }, [state.labs, state.selectedLabId]);

  // Always the latest copy of the signed-in account. A deleted or deactivated account counts as signed out.
  const currentUser = useMemo(() => {
    if (!state.currentUser) return null;
    const live = state.users.find((u) => u.id === state.currentUser?.id);
    return live && isActive(live) ? live : null;
  }, [state.currentUser, state.users]);

  return {
    state,
    currentUser,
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
    unenrollRfid,
    setRoster,
    copyRoster,
    addUser,
    updateUser,
    setUserActive,
    deleteUser,
    importStudents,
    changePassword,
    addLab,
    updateLab,
    setLabActive,
    deleteLab,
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
