import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  authApi,
  getStoredToken,
  setStoredToken,
  type SetupPasswordPayload,
} from '../services/api';
import type { AuthUser } from '../types/guardops';

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  loginWithCredentials: (email: string, password: string) => Promise<AuthUser>;
  setupPassword: (payload: SetupPasswordPayload) => Promise<AuthUser>;
  registerCompany: (payload: {
    companyName: string;
    contactName: string;
    email: string;
    password: string;
    phone?: string;
  }) => Promise<AuthUser>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        if (getStoredToken()) {
          const res = await authApi.me();
          if (active) setUser(res.user);
        } else {
          // Try existing HttpOnly cookie session if present
          const res = await authApi.me();
          if (active) setUser(res.user);
        }
      } catch {
        setStoredToken(null);
        if (active) setUser(null);
      } finally {
        if (active) setLoading(false);
      }
    };
    void init();
    return () => {
      active = false;
    };
  }, []);

  const loginWithCredentials = useCallback(async (email: string, password: string) => {
    const res = await authApi.login(email, password);
    setStoredToken(res.token);
    setUser(res.user);
    return res.user;
  }, []);

  const setupPassword = useCallback(async (payload: SetupPasswordPayload) => {
    const res = await authApi.setupPassword(payload);
    setStoredToken(res.token);
    setUser(res.user);
    return res.user;
  }, []);

  const registerCompany = useCallback(
    async (payload: {
      companyName: string;
      contactName: string;
      email: string;
      password: string;
      phone?: string;
    }) => {
      const res = await authApi.registerCompany(payload);
      setStoredToken(res.token);
      setUser(res.user);
      return res.user;
    },
    [],
  );

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } catch {
      // ignore logout error
    } finally {
      setStoredToken(null);
      setUser(null);
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        loginWithCredentials,
        setupPassword,
        registerCompany,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
