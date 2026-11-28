/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import type { LabGeofence } from '@/types/api';
import { useAuth } from './auth';
import { useGeofences } from './queries';

interface LabValue {
  labs: LabGeofence[];
  selectedLabId: string | undefined;
  setSelectedLabId: (id: string) => void;
  currentLab: LabGeofence | undefined;
}

const LabContext = createContext<LabValue | null>(null);
const KEY = 'tala_lab';

const readStored = () => {
  try { return sessionStorage.getItem(KEY) ?? undefined; } catch { return undefined; }
};

export function LabProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { data } = useGeofences(Boolean(user) && !user?.must_change_password && user?.role !== 'ADMIN');
  const [stored, setStored] = useState(readStored);

  const labs = useMemo(() => data ?? [], [data]);
  const currentLab = labs.find((l) => l.id === stored) ?? labs[0];

  const setSelectedLabId = useCallback((id: string) => {
    setStored(id);
    try { sessionStorage.setItem(KEY, id); } catch { /* storage blocked */ }
  }, []);

  const value = useMemo(() => ({ labs, selectedLabId: currentLab?.id, setSelectedLabId, currentLab }), [labs, currentLab, setSelectedLabId]);
  return <LabContext.Provider value={value}>{children}</LabContext.Provider>;
}

export function useLab(): LabValue {
  const v = useContext(LabContext);
  if (!v) throw new Error('useLab must be used inside LabProvider');
  return v;
}
