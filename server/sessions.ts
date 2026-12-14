import crypto from 'node:crypto';
import type { Response } from 'express';
import { supabase } from './database.ts';
import type { AuthUser, UserRole } from '../src/types/guardops.ts';

export const SESSION_COOKIE = 'guardops_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12h — matches the cookie maxAge

export interface SessionRecord {
  token: string;
  userId: string;
  role: UserRole;
  createdAt: number;
  expiresAt: number;
}

// In-memory fallback used when Supabase is not configured (local dev) or
// temporarily unreachable. Serverless instances also keep a short-lived cache
// so hot paths avoid an extra roundtrip.
const memorySessions = new Map<string, SessionRecord>();

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const key = part.slice(0, idx).trim();
      const val = decodeURIComponent(part.slice(idx + 1).trim());
      result[key] = val;
    }
  }
  return result;
}

export function getTokenFromRequest(req: {
  headers: { authorization?: string; cookie?: string };
}): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const cookies = parseCookies(req.headers.cookie);
  return cookies[SESSION_COOKIE] ?? null;
}

export async function createSessionForUser(user: AuthUser, res: Response): Promise<string> {
  const token = crypto.randomBytes(24).toString('hex');
  const now = Date.now();
  const record: SessionRecord = {
    token,
    userId: user.id,
    role: user.role,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
  };
  memorySessions.set(token, record);

  if (supabase) {
    try {
      const { error } = await supabase.from('guardops_sessions').upsert({
        token,
        user_id: record.userId,
        role: record.role,
        created_at: new Date(now).toISOString(),
        expires_at: new Date(record.expiresAt).toISOString(),
      });
      if (error) throw error;
      // Opportunistic cleanup of expired sessions.
      void Promise.resolve(
        supabase
          .from('guardops_sessions')
          .delete()
          .lt('expires_at', new Date().toISOString()),
      ).then(
        () => undefined,
        () => undefined,
      );
    } catch (err) {
      console.warn(
        'Failed to persist session to Supabase; session will only work on this function instance:',
        err instanceof Error ? err.message : err,
      );
    }
  }

  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_TTL_MS,
  });
  return token;
}

export async function getSession(token: string): Promise<SessionRecord | null> {
  if (!token) return null;

  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('guardops_sessions')
        .select('token, user_id, role, created_at, expires_at')
        .eq('token', token)
        .gte('expires_at', new Date().toISOString())
        .maybeSingle();
      if (error) throw error;
      if (data) {
        const record: SessionRecord = {
          token: data.token,
          userId: data.user_id,
          role: data.role as UserRole,
          createdAt: new Date(data.created_at).getTime(),
          expiresAt: new Date(data.expires_at).getTime(),
        };
        memorySessions.set(token, record);
        return record;
      }
      // Not in the remote store — fall through to the local cache.
    } catch (err) {
      console.warn(
        'Session lookup failed; falling back to in-memory sessions:',
        err instanceof Error ? err.message : err,
      );
    }
  }

  const local = memorySessions.get(token);
  if (!local) return null;
  if (local.expiresAt < Date.now()) {
    memorySessions.delete(token);
    return null;
  }
  return local;
}

export async function deleteSession(token: string): Promise<void> {
  memorySessions.delete(token);
  if (supabase) {
    try {
      await supabase.from('guardops_sessions').delete().eq('token', token);
    } catch (err) {
      console.warn(
        'Failed to delete session from Supabase:',
        err instanceof Error ? err.message : err,
      );
    }
  }
}

export async function deleteUserSessions(userId: string): Promise<void> {
  for (const [tok, sess] of memorySessions.entries()) {
    if (sess.userId === userId) memorySessions.delete(tok);
  }
  if (supabase) {
    try {
      await supabase.from('guardops_sessions').delete().eq('user_id', userId);
    } catch (err) {
      console.warn(
        'Failed to delete user sessions from Supabase:',
        err instanceof Error ? err.message : err,
      );
    }
  }
}

export async function deleteUserSessionsMany(userIds: Iterable<string>): Promise<void> {
  const ids = new Set(userIds);
  if (ids.size === 0) return;
  for (const [tok, sess] of memorySessions.entries()) {
    if (ids.has(sess.userId)) memorySessions.delete(tok);
  }
  if (supabase) {
    try {
      await supabase.from('guardops_sessions').delete().in('user_id', [...ids]);
    } catch (err) {
      console.warn(
        'Failed to delete user sessions from Supabase:',
        err instanceof Error ? err.message : err,
      );
    }
  }
}
