import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { detachPush } from '@/modules/account/push';
import { api, refreshSession, onConsentRequired, tokenStore } from './api';
import { clearOffline, offlineOwner } from './offline';
import type { Me } from '@/types/api';

interface AuthState {
  user: Me | null;
  status: 'loading' | 'authenticated' | 'anonymous';
  login: (email: string, password: string, code?: string) => Promise<Me>;
  register: (fullName: string, email: string, password: string) => Promise<Me>;
  logout: () => Promise<void>;
  reload: () => Promise<Me | null>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Me | null>(null);
  const [status, setStatus] = useState<AuthState['status']>('loading');
  const qc = useQueryClient();

  const clear = useCallback(() => {
    tokenStore.set(null);
    void clearOffline(); // saved copies belong to the person who was signed in
    offlineOwner.set(null);
    setUser(null);
    setStatus('anonymous');
    qc.clear();
  }, [qc]);

  useEffect(() => offlineOwner.set(user?.id ?? null), [user?.id]);

  useEffect(() => {
    tokenStore.onLost(clear);
    onConsentRequired(() => setUser((u) => (u && !u.consentRequired ? { ...u, consentRequired: true } : u)));
    // Restore a session from the refresh cookie on page load.
    refreshSession().then((r) => {
      if (r) {
        setUser(r.user);
        setStatus('authenticated');
      } else setStatus('anonymous');
    });
  }, [clear]);

  const value = useMemo<AuthState>(
    () => ({
      user,
      status,
      async login(email, password, code) {
        const r = await api.post<{ accessToken: string; user: Me }>('/auth/login', { email, password, ...(code && { code }) });
        tokenStore.set(r.accessToken);
        setUser(r.user);
        setStatus('authenticated');
        return r.user;
      },
      async register(fullName, email, password) {
        const r = await api.post<{ accessToken: string; user: Me }>('/auth/register', { fullName, email, password, acceptTerms: true, isAdult: true }); // the form requires both boxes
        tokenStore.set(r.accessToken);
        setUser(r.user);
        setStatus('authenticated');
        return r.user;
      },
      async logout() {
        try {
          await detachPush(); // stop this browser showing the signed-out user's alerts
          await api.post('/auth/logout');
        } finally {
          clear();
        }
      },
      async reload() {
        try {
          const me = await api.get<Me>('/auth/me');
          setUser(me);
          return me;
        } catch {
          return null;
        }
      },
    }),
    [user, status, clear],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
