import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { getDb, newId, recordAuditLog } from './db';

const SESSION_COOKIE_NAME = 'omega_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 365; // 1 year (sliding renewal until manual logout)
const SESSION_RENEW_THRESHOLD_MS = 1000 * 60 * 60 * 24 * 180; // Renew when < 180 days remain

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  isGuest: boolean;
  preferences: Record<string, unknown>;
  createdAt: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      sessionId?: string;
      authViaCookie?: boolean;
    }
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  if (!salt || !hashHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function createSession(userId: string): { token: string; sessionId: string; expiresAt: string } {
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashToken(token);
  const sessionId = newId('ses');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();

  getDb()
    .prepare(
      `INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(sessionId, userId, tokenHash, expiresAt, now.toISOString());

  return { token, sessionId, expiresAt };
}

export function refreshSessionIfNeeded(
  req: Request,
  res: Response,
  resolved: { sessionId: string; expiresAt: string; viaCookie: boolean }
): void {
  const remainingMs = Date.parse(resolved.expiresAt) - Date.now();
  if (!Number.isFinite(remainingMs) || remainingMs > SESSION_RENEW_THRESHOLD_MS) return;

  const newExpiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  try {
    getDb().prepare('UPDATE sessions SET expires_at = ? WHERE id = ?').run(newExpiresAt, resolved.sessionId);
  } catch {
    return;
  }

  if (resolved.viaCookie) {
    const cookies = parseCookies(req.headers.cookie);
    const rawToken = cookies[SESSION_COOKIE_NAME];
    if (rawToken) {
      setSessionCookie(req, res, rawToken);
    }
  }
}

export function revokeSessionById(sessionId: string): void {
  getDb().prepare('DELETE FROM sessions WHERE id = ?').run(sessionId);
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const expiresUtc = new Date(Date.now() + SESSION_TTL_MS).toUTCString();
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const host = String(req.headers.host || '').split(':')[0];
  const isLocalhost = host === 'localhost' || host === '127.0.0.1';

  // Use SameSite=None; Secure; Partitioned for HTTPS iframe contexts and Chromium localhost secure context.
  if (isHttps || isLocalhost) {
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAgeSec}; Expires=${expiresUtc}; HttpOnly; Secure; SameSite=None; Partitioned`
    );
  } else {
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAgeSec}; Expires=${expiresUtc}; HttpOnly; SameSite=Lax`
    );
  }
}

export function clearSessionCookie(req: Request, res: Response): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const host = String(req.headers.host || '').split(':')[0];
  const isLocalhost = host === 'localhost' || host === '127.0.0.1';
  if (isHttps || isLocalhost) {
    res.setHeader('Set-Cookie', [
      `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=None; Partitioned`,
      `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=None`,
    ]);
  } else {
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax`
    );
  }
}

function rowToUser(row: Record<string, unknown>): AuthUser {
  let preferences: Record<string, unknown> = {};
  try {
    preferences = JSON.parse(String(row.preferences_json || '{}'));
  } catch {
    preferences = {};
  }
  return {
    id: String(row.id),
    email: String(row.email),
    displayName: String(row.display_name),
    isGuest: Number(row.is_guest) === 1,
    preferences,
    createdAt: String(row.created_at),
  };
}

export function resolveRequestSession(
  req: Request
): { user: AuthUser; sessionId: string; expiresAt: string; viaCookie: boolean } | null {
  let rawToken = '';
  let viaCookie = false;

  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    rawToken = authHeader.slice(7).trim();
  }

  if (!rawToken) {
    const cookies = parseCookies(req.headers.cookie);
    if (cookies[SESSION_COOKIE_NAME]) {
      rawToken = cookies[SESSION_COOKIE_NAME];
      viaCookie = true;
    }
  }

  if (!rawToken) return null;
  const tokenHash = hashToken(rawToken);
  const db = getDb();

  const row = db
    .prepare(
      `SELECT s.id AS session_id, s.expires_at, u.*
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash);

  if (!row) return null;
  const expiresAt = String(row.expires_at);
  if (Date.parse(expiresAt) <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(String(row.session_id));
    return null;
  }

  return { user: rowToUser(row), sessionId: String(row.session_id), expiresAt, viaCookie };
}

function passesCsrfCheck(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  if (!req.authViaCookie) return true; // Bearer header is immune to ambient cookie CSRF

  // Custom header check (cannot be sent cross-origin without CORS preflight)
  const customHeader = req.headers['x-requested-with'];
  if (typeof customHeader === 'string' && customHeader.toLowerCase() === 'omega') {
    return true;
  }

  // Fallback Origin vs Host / X-Forwarded-Host verification
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.length > 0) {
    try {
      const originHost = new URL(origin).host;
      const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
      if (expectedHost && originHost === expectedHost) return true;
    } catch {
      return false;
    }
  }

  return false;
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const resolved = resolveRequestSession(req);
  if (!resolved) {
    res.status(401).json({ error: 'Authentication required. Please sign in or start a workspace session.' });
    return;
  }

  req.user = resolved.user;
  req.sessionId = resolved.sessionId;
  req.authViaCookie = resolved.viaCookie;

  if (!passesCsrfCheck(req)) {
    recordAuditLog({
      userId: resolved.user.id,
      action: `${req.method} ${req.path}`,
      resourceType: 'csrf',
      outcome: 'denied',
    });
    res.status(403).json({ error: 'Request origin verification failed.' });
    return;
  }

  next();
}
