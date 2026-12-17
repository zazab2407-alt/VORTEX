import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { User } from '../types';
import { authService, type RegistrationChallenge } from '../services/auth';
import { setUnauthorizedHandler } from '../services/http';
import { confirmedLogout } from '../utils/logout';

interface AuthCtx {
  user: User | null;
  /** true only while we find out whether a login cookie exists (first page load). */
  loading: boolean;
  login: (email: string, password: string) => Promise<User>;
  /** Does not sign anyone in: the account must first be confirmed through the emailed link. */
  register: (name: string, email: string, password: string) => Promise<RegistrationChallenge>;
  logout: () => Promise<void>;
  /** Asks the server who is signed in and updates the page to match. Sends no logout request. */
  refreshSession: () => Promise<void>;
  setUser: (u: User) => void;
}
const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const ctrl = new AbortController();
    authService.me(ctrl.signal).then(setUserState).catch(() => { /* offline: treat as logged out */ }).finally(() => { if (!ctrl.signal.aborted) setLoading(false); });
    return () => ctrl.abort();
  }, []);

  // Any API call answered with 401 means the session ended (expired, password changed elsewhere, account disabled)
  useEffect(() => { setUnauthorizedHandler(() => setUserState(null)); return () => setUnauthorizedHandler(null); }, []);

  const login = useCallback(async (e: string, p: string) => { const u = await authService.login(e, p); setUserState(u); return u; }, []);
  const register = useCallback((n: string, e: string, p: string) => authService.register(n, e, p), []);
  // Logout is CONFIRMED by the server before the page forgets the user (see utils/logout.ts): the session cookie can only be ended
  // by the server, so on a 503 or a network failure the user is still signed in, nothing is cleared, and the real error is thrown
  // for the caller to show. A 401 means the session was already gone, which counts as signed out.
  const logout = useCallback(() => confirmedLogout({ serverLogout: () => authService.logout(), clearUser: () => setUserState(null) }), []);
  // Reads the session from the server, so the page always matches the cookie the server actually sent. A failed call keeps what we know.
  const refreshSession = useCallback(async () => { try { setUserState(await authService.me()); } catch { /* offline: keep the current state */ } }, []);

  const value = useMemo(() => ({ user, loading, login, register, logout, refreshSession, setUser: setUserState }), [user, loading, login, register, logout, refreshSession]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useAuth = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth must be used inside AuthProvider');
  return c;
};
