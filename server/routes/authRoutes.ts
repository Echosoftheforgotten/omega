import { Router } from 'express';
import { z } from 'zod';
import {
  clearSessionCookie,
  createSession,
  hashPassword,
  refreshSessionIfNeeded,
  requireAuth,
  resolveRequestSession,
  revokeSessionById,
  setSessionCookie,
  verifyPassword,
} from '../auth';
import { getDb, newId, recordAuditLog } from '../db';

export const authRouter = Router();

const authAttempts = new Map<string, number[]>();

export function checkAuthRateLimit(bucketKey: string, limit: number, windowMs = 60_000): boolean {
  const now = Date.now();
  if (authAttempts.size > 2000) {
    for (const [k, v] of authAttempts) {
      if (!v.some((t) => now - t < windowMs)) authAttempts.delete(k);
    }
  }
  const stamps = (authAttempts.get(bucketKey) || []).filter((t) => now - t < windowMs);
  if (stamps.length >= limit) {
    authAttempts.set(bucketKey, stamps);
    return false;
  }
  stamps.push(now);
  authAttempts.set(bucketKey, stamps);
  return true;
}

function getClientIp(req: import('express').Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim().slice(0, 64);
  }
  return (req.ip || req.socket.remoteAddress || 'unknown').slice(0, 64);
}

const registerSchema = z.object({
  email: z.string().email().max(180),
  password: z.string().min(8).max(128),
  displayName: z.string().min(1).max(80),
});

const loginSchema = z.object({
  email: z.string().email().max(180),
  password: z.string().min(1).max(128),
});

const prefsSchema = z.object({
  displayName: z.string().min(1).max(80).optional(),
  preferences: z.record(z.string(), z.unknown()).optional(),
});

authRouter.post('/register', (req, res) => {
  if (!checkAuthRateLimit(`register:${getClientIp(req)}`, 10, 60_000)) {
    res.status(429).json({ error: 'Too many registration attempts. Please wait a minute and try again.' });
    return;
  }
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration data.' });
    return;
  }

  const email = parsed.data.email.trim().toLowerCase();
  const db = getDb();
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }

  const userId = newId('usr');
  const now = new Date().toISOString();
  const passwordHash = hashPassword(parsed.data.password);

  db.prepare(
    `INSERT INTO users (id, email, display_name, password_hash, is_guest, preferences_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, 0, '{}', ?, ?)`
  ).run(userId, email, parsed.data.displayName.trim(), passwordHash, now, now);

  const session = createSession(userId);
  setSessionCookie(req, res, session.token);
  recordAuditLog({ userId, action: 'register', resourceType: 'user', resourceId: userId, outcome: 'ok' });

  res.status(201).json({
    user: {
      id: userId,
      email,
      displayName: parsed.data.displayName.trim(),
      isGuest: false,
      preferences: {},
      createdAt: now,
    },
    token: session.token,
  });
});

authRouter.post('/login', (req, res) => {
  if (!checkAuthRateLimit(`login:${getClientIp(req)}`, 20, 60_000)) {
    res.status(429).json({ error: 'Too many sign-in attempts. Please wait a minute and try again.' });
    return;
  }
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter a valid email and password.' });
    return;
  }

  const email = parsed.data.email.trim().toLowerCase();
  const row = getDb().prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!row || !verifyPassword(parsed.data.password, String(row.password_hash))) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }

  const userId = String(row.id);
  const session = createSession(userId);
  setSessionCookie(req, res, session.token);
  recordAuditLog({ userId, action: 'login', resourceType: 'user', resourceId: userId, outcome: 'ok' });

  let preferences: Record<string, unknown> = {};
  try {
    preferences = JSON.parse(String(row.preferences_json || '{}'));
  } catch {
    preferences = {};
  }

  res.json({
    user: {
      id: userId,
      email: String(row.email),
      displayName: String(row.display_name),
      isGuest: Number(row.is_guest) === 1,
      preferences,
      createdAt: String(row.created_at),
    },
    token: session.token,
  });
});

authRouter.post('/guest', (req, res) => {
  if (!checkAuthRateLimit(`guest:${getClientIp(req)}`, 15, 60_000)) {
    res.status(429).json({ error: 'Too many guest workspaces created recently. Please wait a minute.' });
    return;
  }
  const userId = newId('usr');
  const shortCode = userId.slice(-6);
  const email = `local-${userId}@workspace.local`;
  const displayName = `Workspace ${shortCode.toUpperCase()}`;
  const now = new Date().toISOString();
  // Unusable random password hash so guest accounts can never be password-logged into
  const passwordHash = `disabled:${newId('lock')}`;

  getDb()
    .prepare(
      `INSERT INTO users (id, email, display_name, password_hash, is_guest, preferences_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, '{}', ?, ?)`
    )
    .run(userId, email, displayName, passwordHash, now, now);

  const session = createSession(userId);
  setSessionCookie(req, res, session.token);
  recordAuditLog({ userId, action: 'guest_session_created', resourceType: 'user', resourceId: userId, outcome: 'ok' });

  res.status(201).json({
    user: {
      id: userId,
      email,
      displayName,
      isGuest: true,
      preferences: {},
      createdAt: now,
    },
    token: session.token,
  });
});

authRouter.post('/logout', (req, res) => {
  const resolved = resolveRequestSession(req);
  if (resolved) {
    revokeSessionById(resolved.sessionId);
    recordAuditLog({ userId: resolved.user.id, action: 'logout', resourceType: 'session', outcome: 'ok' });
  }
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

authRouter.get('/session', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const resolved = resolveRequestSession(req);
  if (resolved) {
    refreshSessionIfNeeded(req, res, resolved);
  }
  res.json({ authenticated: Boolean(resolved), user: resolved?.user ?? null });
});

authRouter.get('/me', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const resolved = resolveRequestSession(req);
  if (!resolved) {
    res.status(401).json({ error: 'Not signed in.' });
    return;
  }
  refreshSessionIfNeeded(req, res, resolved);
  res.json({ user: resolved.user });
});

authRouter.patch('/preferences', requireAuth, (req, res) => {
  const parsed = prefsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid preference payload.' });
    return;
  }
  const user = req.user!;
  const newName = parsed.data.displayName?.trim() || user.displayName;
  const mergedPrefs = parsed.data.preferences
    ? { ...user.preferences, ...parsed.data.preferences }
    : user.preferences;
  const serialized = JSON.stringify(mergedPrefs).slice(0, 8000);
  const now = new Date().toISOString();

  getDb()
    .prepare('UPDATE users SET display_name = ?, preferences_json = ?, updated_at = ? WHERE id = ?')
    .run(newName, serialized, now, user.id);

  res.json({
    user: {
      ...user,
      displayName: newName,
      preferences: mergedPrefs,
    },
  });
});
