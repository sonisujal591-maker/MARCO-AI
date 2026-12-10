import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { NextFunction, Request, Response } from 'express';
import type { UserPublic } from '../shared/types';
import {
  addAllowedEmail,
  checkEmailAllowlisted,
  countAdmins,
  createUserRecord,
  deleteLockoutRecord,
  deleteSessionByTokenHash,
  deleteSessionsForUser,
  findUserByEmail,
  findValidSessionWithUser,
  getLockoutRecord,
  insertSession,
  normalizeEmail,
  pruneExpiredSessions,
  slideSessionExpiry,
  updateUserLastLogin,
  updateUserPasswordHash,
  upsertLockoutRecord,
  writeAuditLog,
} from './db';
import { logInfo, logWarn } from './logger';

export const COOKIE_NAME = 'marco_session';
export const BCRYPT_COST = 12;
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days sliding
export const LOCKOUT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const LOCKOUT_MAX_ATTEMPTS = 5;
export const GENERIC_AUTH_ERROR = 'Invalid email or password.';

// Precomputed dummy cost-12 hash so nonexistent/unset emails still execute full bcrypt timing
const DUMMY_PASSWORD_HASH = bcrypt.hashSync('marco_ai_timing_placeholder_secret', BCRYPT_COST);

export interface AuthenticatedRequest extends Request {
  user?: UserPublic;
  sessionId?: string;
  sessionExpiresAt?: number;
}

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, BCRYPT_COST);
}

export function verifyPasswordHash(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

export function validatePasswordRules(email: string, password: string): string | null {
  if (typeof password !== 'string' || password.length < 10) {
    return 'Password must be at least 10 characters long.';
  }
  if (password.length > 256) {
    return 'Password must be at most 256 characters long.';
  }
  if (normalizeEmail(password) === normalizeEmail(email)) {
    return 'Password must not equal your email address.';
  }
  return null;
}

/**
 * Bootstrap initial admin from ADMIN_EMAIL and ADMIN_PASSWORD env vars on first start.
 * Adds ADMIN_EMAIL to allowed_emails automatically, then ignores ADMIN_* vars once an admin exists.
 */
export async function bootstrapInitialAdmin(): Promise<void> {
  if (countAdmins() > 0) return;

  const adminEmail = normalizeEmail(process.env.ADMIN_EMAIL || '');
  const adminPass = process.env.ADMIN_PASSWORD || '';
  if (!adminEmail || !adminEmail.includes('@') || !adminPass) return;

  const ruleError = validatePasswordRules(adminEmail, adminPass);
  if (ruleError) {
    logWarn('admin_bootstrap_skipped_weak_password', { reason: ruleError });
    return;
  }

  const hash = await hashPassword(adminPass);
  const created = createUserRecord({
    email: adminEmail,
    passwordHash: hash,
    role: 'admin',
  });
  addAllowedEmail(adminEmail, 'admin', null);
  writeAuditLog({
    actorUserId: created.id,
    actorEmail: created.email,
    action: 'bootstrap_admin',
    targetEmail: created.email,
    details: 'Initial admin account created from ADMIN_EMAIL/ADMIN_PASSWORD environment variables.',
  });
  logInfo('admin_bootstrap_complete', { email: created.email });
}

function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

function parseCookies(req: Request): Record<string, string> {
  const raw = req.headers.cookie;
  if (!raw) return {};
  const map: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try {
        map[k] = decodeURIComponent(v);
      } catch {
        map[k] = v;
      }
    }
  }
  return map;
}

function buildCookieAttributes(req: Request, maxAgeSec: number): string[] {
  const forwarded = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  const isHttps = req.secure || forwarded.includes('https') || process.env.NODE_ENV === 'production';
  const isCrossSiteIframe = String(req.headers['sec-fetch-site'] || '').toLowerCase() === 'cross-site';

  if (isHttps && isCrossSiteIframe) {
    return ['Path=/', 'HttpOnly', `Max-Age=${maxAgeSec}`, 'Secure', 'SameSite=None', 'Partitioned'];
  }
  if (isHttps) {
    return ['Path=/', 'HttpOnly', `Max-Age=${maxAgeSec}`, 'Secure', 'SameSite=Strict'];
  }
  return ['Path=/', 'HttpOnly', `Max-Age=${maxAgeSec}`, 'SameSite=Strict'];
}

export function createSessionCookieForUser(
  userId: string,
  req: Request,
  res: Response
): { expiresAt: string } {
  pruneExpiredSessions();
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = Date.now() + SESSION_TTL_MS;

  insertSession({ tokenHash, userId, expiresAt });

  const attrs = buildCookieAttributes(req, Math.floor(SESSION_TTL_MS / 1000));
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=${encodeURIComponent(rawToken)}; ${attrs.join('; ')}`);
  return { expiresAt: new Date(expiresAt).toISOString() };
}

export function destroySessionFromRequest(req: Request, res: Response): void {
  const cookies = parseCookies(req);
  const rawToken = cookies[COOKIE_NAME];
  if (rawToken) {
    deleteSessionByTokenHash(hashSessionToken(rawToken));
  }
  const attrs = buildCookieAttributes(req, 0);
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; ${attrs.join('; ')}`);
}

/* ---------------------- Per-IP & Per-Email Lockout ------------------------- */

export function checkLoginLockout(ip: string, email: string): {
  locked: boolean;
  retryAfterSeconds: number;
} {
  const now = Date.now();
  const scopes = [`ip:${ip}`, `email:${normalizeEmail(email)}`];
  let maxRemainingMs = 0;

  for (const scope of scopes) {
    const rec = getLockoutRecord(scope);
    if (rec?.lockedUntil && rec.lockedUntil > now) {
      maxRemainingMs = Math.max(maxRemainingMs, rec.lockedUntil - now);
    }
  }

  return {
    locked: maxRemainingMs > 0,
    retryAfterSeconds: Math.max(1, Math.ceil(maxRemainingMs / 1000)),
  };
}

export function recordFailedLoginAttempt(ip: string, email: string): void {
  const now = Date.now();
  const scopes = [`ip:${ip}`, `email:${normalizeEmail(email)}`];

  for (const scope of scopes) {
    const existing = getLockoutRecord(scope);
    if (!existing || now - existing.windowStartedAt > LOCKOUT_WINDOW_MS) {
      upsertLockoutRecord({
        scopeKey: scope,
        failedCount: 1,
        windowStartedAt: now,
        lockedUntil: null,
      });
    } else {
      const nextCount = existing.failedCount + 1;
      const lockedUntil = nextCount >= LOCKOUT_MAX_ATTEMPTS ? now + LOCKOUT_WINDOW_MS : null;
      upsertLockoutRecord({
        scopeKey: scope,
        failedCount: nextCount,
        windowStartedAt: existing.windowStartedAt,
        lockedUntil,
      });
    }
  }
}

export function clearLoginLockout(ip: string, email: string): void {
  deleteLockoutRecord(`ip:${ip}`);
  deleteLockoutRecord(`email:${normalizeEmail(email)}`);
}

/**
 * Constant-time email + password login check.
 * Always runs bcrypt.compare (against dummy hash if missing or password_hash is null).
 */
export async function authenticateEmailLogin(
  email: string,
  password: string
): Promise<UserPublic | null> {
  const user = findUserByEmail(email);
  const hashToCheck = user?.passwordHash || DUMMY_PASSWORD_HASH;
  const matches = await verifyPasswordHash(password, hashToCheck);

  if (!user || !user.passwordHash || !matches || user.disabled) {
    return null;
  }

  updateUserLastLogin(user.id);
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    hasPassword: true,
    disabled: user.disabled,
    createdAt: user.createdAt,
    lastLoginAt: new Date().toISOString(),
  };
}

/**
 * First-time account setup (or post-admin-reset password creation).
 * Succeeds ONLY when email is allowlisted AND has no password_hash yet.
 * Always returns null on disallowed or already-configured emails without leaking status.
 */
export async function setupAllowlistedAccount(
  email: string,
  password: string
): Promise<UserPublic | null> {
  const cleanEmail = normalizeEmail(email);
  const allowCheck = checkEmailAllowlisted(cleanEmail);
  const existing = findUserByEmail(cleanEmail);

  // Must be allowed (via ALLOWED_EMAILS / admin allowlist, or existing user awaiting reset) and have NO password_hash yet
  if ((!allowCheck.allowed && !existing) || existing?.disabled || existing?.passwordHash) {
    // Burn constant-time bcrypt work before returning null
    await hashPassword(password);
    return null;
  }

  const hash = await hashPassword(password);
  if (existing) {
    updateUserPasswordHash(existing.id, hash);
    updateUserLastLogin(existing.id);
    return {
      id: existing.id,
      email: existing.email,
      role: existing.role,
      hasPassword: true,
      disabled: existing.disabled,
      createdAt: existing.createdAt,
      lastLoginAt: new Date().toISOString(),
    };
  }

  const created = createUserRecord({
    email: cleanEmail,
    passwordHash: hash,
    role: allowCheck.role,
  });
  updateUserLastLogin(created.id);
  return {
    ...created,
    lastLoginAt: new Date().toISOString(),
  };
}

export function verifyCsrfProtection(req: Request): boolean {
  if (req.headers['x-requested-with'] === 'marco-ai') {
    return true;
  }
  const origin = req.headers.origin;
  const expectedHost = (req.headers['x-forwarded-host'] || req.headers.host || '')
    .toString()
    .split(',')[0]
    .trim();
  if (!origin || !expectedHost) return false;
  try {
    return new URL(origin).host === expectedHost;
  } catch {
    return false;
  }
}

export function getActiveSessionUser(req: Request, res?: Response): {
  user: UserPublic;
  sessionId: string;
  expiresAt: number;
} | null {
  const cookies = parseCookies(req);
  const rawToken = cookies[COOKIE_NAME];
  if (!rawToken) return null;

  const found = findValidSessionWithUser(hashSessionToken(rawToken));
  if (!found) return null;

  const now = Date.now();
  let expiresAt = found.session.expiresAt;
  if (expiresAt - now < SESSION_TTL_MS - 12 * 60 * 60 * 1000) {
    expiresAt = now + SESSION_TTL_MS;
    slideSessionExpiry(found.session.id, expiresAt);
    if (res) {
      const attrs = buildCookieAttributes(req, Math.floor(SESSION_TTL_MS / 1000));
      res.setHeader(
        'Set-Cookie',
        `${COOKIE_NAME}=${encodeURIComponent(rawToken)}; ${attrs.join('; ')}`
      );
    }
  }

  return {
    user: {
      id: found.user.id,
      email: found.user.email,
      role: found.user.role,
      hasPassword: found.user.hasPassword,
      disabled: found.user.disabled,
      createdAt: found.user.createdAt,
      lastLoginAt: found.user.lastLoginAt,
    },
    sessionId: found.session.id,
    expiresAt,
  };
}

export function attachOptionalAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  const active = getActiveSessionUser(req, res);
  if (active) {
    req.user = active.user;
    req.sessionId = active.sessionId;
    req.sessionExpiresAt = active.expiresAt;
  }
  return next();
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const active = getActiveSessionUser(req, res);
  if (!active) {
    return res.status(401).json({
      error: 'Sign in to use this feature.',
      code: 'SESSION_EXPIRED',
    });
  }

  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
    if (!verifyCsrfProtection(req)) {
      return res.status(403).json({
        error: 'Request origin check failed.',
        code: 'CSRF_FAILED',
      });
    }
  }

  req.user = active.user;
  req.sessionId = active.sessionId;
  req.sessionExpiresAt = active.expiresAt;
  return next();
}

export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({
      error: 'Administrator privileges are required.',
      code: 'FORBIDDEN',
    });
  }
  return next();
}

export function invalidateUserSessions(userId: string, keepSessionId?: string): void {
  deleteSessionsForUser(userId, keepSessionId);
}
