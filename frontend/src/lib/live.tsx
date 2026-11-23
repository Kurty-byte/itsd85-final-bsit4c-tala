/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Kiosk, Laboratory, LiveEvent, Page, Workstation } from '@/types/api';
import { getToken } from './api';
import { useAuth } from './auth';
import { keys } from './queries';

type CardTapped = Extract<LiveEvent, { event: 'CARD_TAPPED' }>['payload'];
type EnrollmentBound = Extract<LiveEvent, { event: 'ENROLLMENT_BOUND' }>['payload'];

export interface ArmEnrollOpts {
  mode?: 'SINGLE' | 'BULK';
  target_user_id?: string;
  replace?: boolean;
}

interface LiveValue {
  connected: boolean;
  /** Custodian only. SINGLE ends after 60 s or bind; BULK slides for 180 s per scan. */
  armEnrollListen: (kioskId: string, enabled: boolean, opts?: ArmEnrollOpts) => void;
  subscribeCardTapped: (cb: (p: CardTapped) => void) => () => void;
  subscribeEnrollmentBound: (cb: (p: EnrollmentBound) => void) => () => void;
}

const LiveContext = createContext<LiveValue | null>(null);
const MAX_BACKOFF_MS = 15_000;

/** Mount for staff (INSTRUCTOR/CUSTODIAN) only: students cannot open the socket. */
export function LiveProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [connected, setConnected] = useState(false);
  const socketRef = useRef<WebSocket | null>(null);
  const cardListeners = useRef(new Set<(p: CardTapped) => void>());
  const boundListeners = useRef(new Set<(p: EnrollmentBound) => void>());
  const userId = user?.id;

  useEffect(() => {
    if (!userId) return;
    let stopped = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const onEvent = (e: LiveEvent) => {
      if (e.event === 'SESSION_UPDATED') {
        void qc.invalidateQueries({ queryKey: keys.sessions });
        void qc.invalidateQueries({ queryKey: keys.absences });
      } else if (e.event === 'WORKSTATION_UPDATED') {
        if (e.payload.qr_rotated) {
          void qc.invalidateQueries({ queryKey: keys.workstations });
          return;
        }
        let patched = false;
        qc.setQueriesData<Page<Workstation>>({ queryKey: keys.workstations }, (old) => {
          if (!old?.items.some((w) => w.id === e.payload.id)) return old;
          patched = true;
          return { ...old, items: old.items.map((w) => (w.id === e.payload.id ? { ...w, ...e.payload } : w)) };
        });
        // A new PC (or one outside the cached pages) is not in any list yet.
        if (!patched) void qc.invalidateQueries({ queryKey: keys.workstations });
      } else if (e.event === 'KIOSK_STATUS_UPDATED') {
        let patchedLab = false;
        qc.setQueryData<Laboratory[]>(keys.labs, (old) => {
          if (!old?.some((l) => l.kiosk_id === e.payload.kiosk_id)) return old;
          patchedLab = true;
          return old.map((l) =>
            l.kiosk_id === e.payload.kiosk_id
              ? {
                  ...l,
                  kiosk_name: e.payload.kiosk_name ?? l.kiosk_name,
                  kiosk_online: e.payload.online,
                  kiosk_offline_queue_count: e.payload.offline_queue_count,
                  kiosk_last_seen_at: e.payload.last_seen_at ?? l.kiosk_last_seen_at,
                }
              : l,
          );
        });
        if (!patchedLab) void qc.invalidateQueries({ queryKey: keys.labs });

        let patchedKiosk = false;
        qc.setQueryData<Kiosk[]>(keys.kiosks, (old) => {
          if (!old?.some((k) => k.kiosk_id === e.payload.kiosk_id)) return old;
          patchedKiosk = true;
          return old.map((k) =>
            k.kiosk_id === e.payload.kiosk_id
              ? {
                  ...k,
                  name: e.payload.kiosk_name ?? k.name,
                  online: e.payload.online,
                  offline_queue_count: e.payload.offline_queue_count,
                  last_seen_at: e.payload.last_seen_at ?? k.last_seen_at,
                }
              : k,
          );
        });
        if (!patchedKiosk) void qc.invalidateQueries({ queryKey: keys.kiosks });
      } else if (e.event === 'CARD_TAPPED') {
        cardListeners.current.forEach((cb) => cb(e.payload));
      } else if (e.event === 'ENROLLMENT_BOUND') {
        boundListeners.current.forEach((cb) => cb(e.payload));
      }
    };

    const connect = () => {
      const token = getToken();
      if (stopped || !token) return;
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/v1/iot/live?token=${encodeURIComponent(token)}`);
      socketRef.current = ws;
      ws.onopen = () => {
        attempt = 0;
        setConnected(true);
        void qc.invalidateQueries(); // missed events while disconnected
      };
      ws.onmessage = (m) => {
        try { onEvent(JSON.parse(m.data as string) as LiveEvent); } catch { /* ignore malformed frame */ }
      };
      ws.onclose = () => {
        setConnected(false);
        if (socketRef.current === ws) socketRef.current = null;
        if (!stopped) timer = setTimeout(connect, Math.min(MAX_BACKOFF_MS, 500 * 2 ** attempt++));
      };
    };
    connect();

    return () => {
      stopped = true;
      clearTimeout(timer);
      socketRef.current?.close();
      socketRef.current = null;
      setConnected(false);
    };
  }, [userId, qc]);

  const armEnrollListen = useCallback((kioskId: string, enabled: boolean, opts?: ArmEnrollOpts) => {
    const ws = socketRef.current;
    if (ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ event: 'ENROLL_LISTEN', payload: { kiosk_id: kioskId, enabled, ...opts } }));
    }
  }, []);

  const subscribeCardTapped = useCallback((cb: (p: CardTapped) => void) => {
    cardListeners.current.add(cb);
    return () => void cardListeners.current.delete(cb);
  }, []);

  const subscribeEnrollmentBound = useCallback((cb: (p: EnrollmentBound) => void) => {
    boundListeners.current.add(cb);
    return () => void boundListeners.current.delete(cb);
  }, []);

  const value = useMemo(
    () => ({ connected, armEnrollListen, subscribeCardTapped, subscribeEnrollmentBound }),
    [connected, armEnrollListen, subscribeCardTapped, subscribeEnrollmentBound],
  );
  return <LiveContext.Provider value={value}>{children}</LiveContext.Provider>;
}

export function useLiveSocket(): LiveValue {
  const v = useContext(LiveContext);
  if (!v) throw new Error('useLiveSocket must be used inside LiveProvider');
  return v;
}

/** Subscribes `cb` to CARD_TAPPED events for the lifetime of the component. */
export function useCardTapped(cb: (p: CardTapped) => void) {
  const { subscribeCardTapped } = useLiveSocket();
  const ref = useRef(cb);
  useEffect(() => { ref.current = cb; });
  useEffect(() => subscribeCardTapped((p) => ref.current(p)), [subscribeCardTapped]);
}

/** Subscribes `cb` to ENROLLMENT_BOUND events for the lifetime of the component. */
export function useEnrollmentBound(cb: (p: EnrollmentBound) => void) {
  const { subscribeEnrollmentBound } = useLiveSocket();
  const ref = useRef(cb);
  useEffect(() => { ref.current = cb; });
  useEffect(() => subscribeEnrollmentBound((p) => ref.current(p)), [subscribeEnrollmentBound]);
}
