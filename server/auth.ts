import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { executeSql, newId, queryOne, UserRecord } from './db/store.ts';
import { seedDemoWorkspaceForUser } from './demoSeed.ts';

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: string;
  isDemo: boolean;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
  authToken?: string;
}

const sessionCookieName = 'datamind_session';
export function readSessionCookie(header?: string): string {
  return (header || '').split(';').map(s => s.trim()).find(s => s.startsWith(sessionCookieName + '='))?.slice(sessionCookieName.length + 1) || '';
}
function setSessionCookie(res: Response, token: string) {
  res.cookie(sessionCookieName, token, { httpOnly: true, sameSite: 'strict', secure: res.req.secure, path: '/api', maxAge: 7 * 24 * 3600 * 1000 });
  res.set('Cache-Control', 'no-store');
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derived = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(keyBuf, derived);
}

export function createSessionToken(userId: string): string {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  executeSql(
    'INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)',
    [token, userId, expiresAt]
  );
  return token;
}

export function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : readSessionCookie(req.headers.cookie);
  if (!token) {
    res.status(401).json({ error: 'Invalid authorization token.' });
    return;
  }

  const session = queryOne<{ token: string; user_id: string; expires_at: string }>(
    'SELECT token, user_id, expires_at FROM sessions WHERE token = ?',
    [token]
  );

  if (!session || new Date(session.expires_at).getTime() < Date.now()) {
    if (session) {
      executeSql('DELETE FROM sessions WHERE token = ?', [token]);
    }
    res.status(401).json({ error: 'Session expired. Please sign in again.' });
    return;
  }

  const user = queryOne<UserRecord>(
    'SELECT id, email, name, role, is_demo FROM users WHERE id = ?',
    [session.user_id]
  );
  if (!user) {
    res.status(401).json({ error: 'User account not found.' });
    return;
  }

  req.user = {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    isDemo: Boolean(user.is_demo),
  };
  req.authToken = token;
  next();
}

export async function handleRegister(req: Request, res: Response): Promise<void> {
  const { name, email, password } = req.body ?? {};
  if (
    typeof name !== 'string' ||
    typeof email !== 'string' ||
    typeof password !== 'string' ||
    name.trim().length < 2 ||
    !email.includes('@') ||
    password.length < 6
  ) {
    res.status(400).json({
      error: 'Provide a valid name (2+ chars), email address, and password (6+ chars).',
    });
    return;
  }

  const normalizedEmail = email.trim().toLowerCase();
  const existing = queryOne<{ id: string }>(
    'SELECT id FROM users WHERE email = ?',
    [normalizedEmail]
  );
  if (existing) {
    res.status(409).json({ error: 'An account with that email already exists.' });
    return;
  }

  const userId = newId('usr');
  const now = new Date().toISOString();
  executeSql(
    `INSERT INTO users (id, email, name, password_hash, role, is_demo, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [userId, normalizedEmail, name.trim(), hashPassword(password), 'analyst', 0, now]
  );

  const token = createSessionToken(userId);
  setSessionCookie(res, token);
  res.status(201).json({
    token,
    user: {
      id: userId,
      email: normalizedEmail,
      name: name.trim(),
      role: 'analyst',
      isDemo: false,
    },
  });
}

export async function handleLogin(req: Request, res: Response): Promise<void> {
  const { email, password } = req.body ?? {};
  if (typeof email !== 'string' || typeof password !== 'string') {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }

  const normalizedEmail = email.trim().toLowerCase();
  const user = queryOne<UserRecord>(
    'SELECT * FROM users WHERE email = ?',
    [normalizedEmail]
  );
  if (!user || !verifyPassword(password, user.password_hash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }

  const token = createSessionToken(user.id);
  setSessionCookie(res, token);
  res.json({
    token,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      isDemo: Boolean(user.is_demo),
    },
  });
}

export async function handleDemoLogin(_req: Request, res: Response): Promise<void> {
  const userId = newId('usr_demo');
  const demoEmail = `${userId}@datamind.local`;
  try {
    executeSql(
      `INSERT INTO users (id, email, name, password_hash, role, is_demo, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [userId, demoEmail, 'Demo Analyst', hashPassword(crypto.randomBytes(24).toString('hex')), 'analyst', 1, new Date().toISOString()]
    );
    await seedDemoWorkspaceForUser(userId);
    const token = createSessionToken(userId);
    setSessionCookie(res, token);
    res.json({
      token,
      user: { id: userId, email: demoEmail, name: 'Demo Analyst', role: 'analyst', isDemo: true },
    });
  } catch {
    res.status(500).json({ error: 'Could not prepare the sample workspace. Try opening the demo again.' });
  }
}

export function handleLogout(req: AuthenticatedRequest, res: Response): void {
  res.clearCookie(sessionCookieName, { path: '/api', httpOnly:true, sameSite:'strict', secure:req.secure });
  if (req.authToken) {
    executeSql('DELETE FROM sessions WHERE token = ?', [req.authToken]);
  }
  res.json({ ok: true });
}

export function handleMe(req: AuthenticatedRequest, res: Response): void {
  res.json({ user: req.user });
}

export function handleUpdateProfile(req: AuthenticatedRequest, res: Response): void {
  const { name } = req.body ?? {};
  if (typeof name !== 'string' || name.trim().length < 2) {
    res.status(400).json({ error: 'Display name must be at least 2 characters.' });
    return;
  }
  executeSql('UPDATE users SET name = ? WHERE id = ?', [name.trim(), req.user!.id]);
  res.json({
    user: {
      ...req.user!,
      name: name.trim(),
    },
  });
}
