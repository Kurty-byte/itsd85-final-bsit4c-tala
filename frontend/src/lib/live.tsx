/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { LiveEvent, Page, Workstation } from '@/types/api';
import { getToken } from './api';
import { useAuth } from './auth';
import { keys } from './queries';

type CardTapped = Extract<LiveEvent, { event: 'CARD_TAPPED' }>['payload'];

interface LiveValue {
  connected: boolean;
  /** Custodian only. Server stops listening after 60 s, so re-arm periodically while open. */
  armEnrollListen: (kioskId: string, enabled: boolean) => void;
  subscribeCardTapped: (cb: (p: CardTapped) => void) => () => void;
}

const LiveContext = createContext<LiveValue | null>(null);
const MAX_BACKOFF_MS = 15_000;

/** Mount for staff (INSTRUCTOR/CUSTODIAN) only: students cannot open the socket. */
export function LiveProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [connected, setConnected] = useState(false);
  const socketRef = useRef<WebSocket | null>(null);
  const listeners = useRef(new Set<(p: CardTapped) => void>());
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
        let patched = false;
        qc.setQueriesData<Page<Workstation>>({ queryKey: keys.workstations }, (old) => {
          if (!old?.items.some((w) => w.id === e.payload.id)) return old;
          patched = true;
          return { ...old, items: old.items.map((w) => (w.id === e.payload.id ? { ...w, ...e.payload } : w)) };
        });
        // A new PC (or one outside the cached pages) is not in any list yet.
        if (!patched) void qc.invalidateQueries({ queryKey: keys.workstations });
      } else if (e.event === 'CARD_TAPPED') {
        listeners.current.forEach((cb) => cb(e.payload));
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

  const armEnrollListen = useCallback((kioskId: string, enabled: boolean) => {
    const ws = socketRef.current;
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ event: 'ENROLL_LISTEN', payload: { kiosk_id: kioskId, enabled } }));
  }, []);

  const subscribeCardTapped = useCallback((cb: (p: CardTapped) => void) => {
    listeners.current.add(cb);
    return () => void listeners.current.delete(cb);
  }, []);

  const value = useMemo(() => ({ connected, armEnrollListen, subscribeCardTapped }), [connected, armEnrollListen, subscribeCardTapped]);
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
