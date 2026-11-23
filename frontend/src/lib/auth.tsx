/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { PublicUser } from '@/types/api';
import { api, getToken, setToken } from './api';

type Status = 'loading' | 'authed' | 'anon';

interface AuthValue {
  user: PublicUser | null;
  status: Status;
  login: (email: string, password: string) => Promise<PublicUser>;
  logout: () => void;
  changePassword: (current: string, next: string) => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [user, setUser] = useState<PublicUser | null>(null);
  const [status, setStatus] = useState<Status>(getToken() ? 'loading' : 'anon');

  const apply = useCallback((u: PublicUser | null) => {
    setUser(u);
    setStatus(u ? 'authed' : 'anon');
  }, []);

  const refresh = useCallback(async () => {
    try {
      apply(await api<PublicUser>('GET', '/api/v1/auth/me'));
    } catch {
      setToken(null);
      apply(null);
    }
  }, [apply]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restore the session once on mount
    if (getToken()) void refresh();
  }, [refresh]);

  const login = useCallback(
    async (email: string, password: string) => {
      const r = await api<{ token: string; user: PublicUser }>('POST', '/api/v1/auth/login', { email: email.trim(), password });
      setToken(r.token);
      qc.clear();
      apply(r.user);
      return r.user;
    },
    [apply, qc],
  );

  const logout = useCallback(() => {
    setToken(null);
    qc.clear();
    apply(null);
  }, [apply, qc]);

  const changePassword = useCallback(
    async (current: string, next: string) => {
      await api('POST', '/api/v1/auth/change-password', { current_password: current, new_password: next });
      await refresh();
    },
    [refresh],
  );

  const value = useMemo(() => ({ user, status, login, logout, changePassword, refresh }), [user, status, login, logout, changePassword, refresh]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const v = useContext(AuthContext);
  if (!v) throw new Error('useAuth must be used inside AuthProvider');
  return v;
}
