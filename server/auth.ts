import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { NextFunction, Request, Response } from 'express';
import { getServerPlanDefinition, type PlanId, type SubscriptionStatus } from '../shared/plans';
import type { AuthProviderKind, BillingStatusResponse, UserPublic, UserRole } from '../shared/types';
import { getMarcoDb } from './db';
import { getClientIp } from './rateLimit';

export const SESSION_COOKIE_NAME = 'marco_session';
const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;
const LOCKOUT_MAX_ATTEMPTS = 8;
const BCRYPT_ROUNDS = 12;

export interface AuthenticatedRequest extends Request {
  authUser?: UserPublic;
  authSessionId?: string;
}

interface DbUserRow {
  id: string;
  email: string;
  name: string | null;
  phone_e164: string | null;
  phone_verified: number;
  email_verified: number;
  auth_provider: string | null;
  google_sub: string | null;
  password_hash: string | null;
  role: UserRole;
  disabled: number;
  created_at: string;
  last_login_at: string | null;
}

export function normalizeE164Phone(countryCode: string, phoneNumber: string): string {
  const cc = countryCode.trim().startsWith('+') ? countryCode.trim() : `+${countryCode.trim()}`;
  const digits = phoneNumber.replace(/\D/g, '');
  return `${cc}${digits}`;
}

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, BCRYPT_ROUNDS);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function todayUtcDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const result: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

function isHttpsRequest(req?: Request): boolean {
  if (!req) return process.env.NODE_ENV === 'production';
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0].trim().toLowerCase() === 'https') {
    return true;
  }
  return Boolean(req.secure);
}

export function setSessionCookie(
  res: Response,
  rawToken: string,
  expiresAtMs: number,
  req?: Request
): void {
  const maxAgeSec = Math.max(60, Math.floor((expiresAtMs - Date.now()) / 1000));
  const secure = isHttpsRequest(req);
  const cookieParts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    ...(secure ? ['Secure', 'SameSite=None', 'Partitioned'] : ['SameSite=Lax']),
    `Max-Age=${maxAgeSec}`,
  ];
  res.append('Set-Cookie', cookieParts.join('; '));
}

export function clearSessionCookie(res: Response, req?: Request): void {
  const secure = isHttpsRequest(req);
  const flags = secure
    ? 'Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0'
    : 'Path=/; HttpOnly; SameSite=Lax; Max-Age=0';
  res.append('Set-Cookie', `${SESSION_COOKIE_NAME}=; ${flags}`);
}

function extractSessionToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  const cookies = parseCookies(req);
  return cookies[SESSION_COOKIE_NAME] || null;
}

export function needsAdminBootstrap(): boolean {
  const db = getMarcoDb();
  const row = db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number };
  return row.c === 0;
}

export function isLoginLockedOut(scopeKey: string): { locked: boolean; retryAfterSeconds?: number } {
  const db = getMarcoDb();
  const now = Date.now();
  const row = db
    .prepare('SELECT failed_count, window_started_at, locked_until FROM login_lockouts WHERE scope_key = ?')
    .get(scopeKey) as
    | { failed_count: number; window_started_at: number; locked_until: number | null }
    | undefined;

  if (!row) return { locked: false };
  if (row.locked_until && now < row.locked_until) {
    return {
      locked: true,
      retryAfterSeconds: Math.ceil((row.locked_until - now) / 1000),
    };
  }
  return { locked: false };
}

export function recordFailedLoginAttempt(scopeKey: string): void {
  const db = getMarcoDb();
  const now = Date.now();
  const existing = db
    .prepare('SELECT failed_count, window_started_at FROM login_lockouts WHERE scope_key = ?')
    .get(scopeKey) as { failed_count: number; window_started_at: number } | undefined;

  if (!existing || now - existing.window_started_at > LOCKOUT_WINDOW_MS) {
    db.prepare(
      `INSERT INTO login_lockouts (scope_key, failed_count, window_started_at, locked_until)
       VALUES (?, 1, ?, NULL)
       ON CONFLICT(scope_key) DO UPDATE SET failed_count = 1, window_started_at = ?, locked_until = NULL`
    ).run(scopeKey, now, now);
    return;
  }

  const nextCount = existing.failed_count + 1;
  const lockedUntil = nextCount >= LOCKOUT_MAX_ATTEMPTS ? now + LOCKOUT_DURATION_MS : null;
  db.prepare('UPDATE login_lockouts SET failed_count = ?, locked_until = ? WHERE scope_key = ?').run(
    nextCount,
    lockedUntil,
    scopeKey
  );
}

export function clearLoginLockout(scopeKey: string): void {
  const db = getMarcoDb();
  db.prepare('DELETE FROM login_lockouts WHERE scope_key = ?').run(scopeKey);
}

export function dbRowToUserPublic(row: DbUserRow): UserPublic {
  const db = getMarcoDb();
  const sub = db
    .prepare(
      'SELECT plan, status, current_period_end, manual_grant_reason FROM subscriptions WHERE user_id = ?'
    )
    .get(row.id) as
    | {
        plan: PlanId;
        status: SubscriptionStatus;
        current_period_end: string | null;
        manual_grant_reason: string | null;
      }
    | undefined;

  return {
    id: row.id,
    email: row.email,
    name: row.name,
    phoneNumber: row.phone_e164,
    phoneVerified: Boolean(row.phone_verified),
    emailVerified: Boolean(row.email_verified),
    authProvider: (row.auth_provider as AuthProviderKind) || 'password',
    role: row.role,
    hasPassword: Boolean(row.password_hash),
    disabled: Boolean(row.disabled),
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
    subscription: sub
      ? {
          plan: sub.plan,
          status: sub.status,
          currentPeriodEnd: sub.current_period_end,
          manualGrantReason: sub.manual_grant_reason,
        }
      : { plan: 'free', status: 'free', currentPeriodEnd: null },
  };
}

export function getUserBillingStatus(userId: string): BillingStatusResponse {
  const db = getMarcoDb();
  const sub = db
    .prepare(
      'SELECT plan, status, current_period_end, manual_grant_reason FROM subscriptions WHERE user_id = ?'
    )
    .get(userId) as
    | {
        plan: PlanId;
        status: SubscriptionStatus;
        current_period_end: string | null;
        manual_grant_reason: string | null;
      }
    | undefined;

  const plan: PlanId = sub?.plan === 'pro' ? 'pro' : 'free';
  const def = getServerPlanDefinition(plan);
  const usageRow = db
    .prepare('SELECT message_count FROM usage WHERE user_id = ? AND date = ?')
    .get(userId, todayUtcDateKey()) as { message_count: number } | undefined;

  return {
    plan,
    status: sub?.status || 'free',
    currentPeriodEnd: sub?.current_period_end || null,
    manualGrantReason: sub?.manual_grant_reason || null,
    usageToday: usageRow?.message_count ?? 0,
    dailyLimit: def.dailyMessageLimit,
    maxUploadBytes: def.maxUploadBytes,
    canUseImageGen: def.features.imageGen,
    canUseWebSearch: def.features.webSearch,
    hasStripeCustomer: false,
    features: def.features,
  };
}

export function incrementUserDailyUsage(userId: string): void {
  const db = getMarcoDb();
  const today = todayUtcDateKey();
  db.prepare(
    `INSERT INTO usage (user_id, date, message_count) VALUES (?, ?, 1)
     ON CONFLICT(user_id, date) DO UPDATE SET message_count = message_count + 1`
  ).run(userId, today);
}

export function createSessionForUser(
  userId: string,
  res: Response,
  req?: Request
): { rawToken: string; expiresAt: number } {
  const db = getMarcoDb();
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(rawToken);
  const id = `sess-${crypto.randomUUID()}`;
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const expiresAt = now + SESSION_TTL_MS;

  db.prepare(
    `INSERT INTO sessions (id, token_hash, user_id, expires_at, created_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, tokenHash, userId, expiresAt, nowIso, nowIso);

  db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso, userId);
  setSessionCookie(res, rawToken, expiresAt, req);
  return { rawToken, expiresAt };
}

export function revokeSession(req: Request, res: Response): void {
  const raw = extractSessionToken(req);
  if (raw) {
    const db = getMarcoDb();
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashSessionToken(raw));
  }
  clearSessionCookie(res, req);
}

export function revokeAllUserSessions(userId: string): void {
  const db = getMarcoDb();
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

export function resolveAuthenticatedSession(req: Request): {
  user: UserPublic;
  sessionId: string;
  expiresAt: string;
} | null {
  const raw = extractSessionToken(req);
  if (!raw) return null;

  const db = getMarcoDb();
  const tokenHash = hashSessionToken(raw);
  const now = Date.now();

  const row = db
    .prepare(
      `SELECT s.id as session_id, s.expires_at, u.*
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as ({ session_id: string; expires_at: number } & DbUserRow) | undefined;

  if (!row) return null;
  if (now > row.expires_at || row.disabled) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(row.session_id);
    return null;
  }

  db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(
    new Date(now).toISOString(),
    row.session_id
  );

  return {
    user: dbRowToUserPublic(row),
    sessionId: row.session_id,
    expiresAt: new Date(row.expires_at).toISOString(),
  };
}

export function getUserRowByEmail(email: string): DbUserRow | undefined {
  const db = getMarcoDb();
  return db.prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE').get(email.trim().toLowerCase()) as
    | DbUserRow
    | undefined;
}

export function getUserRowByPhone(phoneE164: string): DbUserRow | undefined {
  const db = getMarcoDb();
  return db.prepare('SELECT * FROM users WHERE phone_e164 = ?').get(phoneE164) as
    | DbUserRow
    | undefined;
}

export function getUserRowByGoogleSub(sub: string): DbUserRow | undefined {
  const db = getMarcoDb();
  return db.prepare('SELECT * FROM users WHERE google_sub = ?').get(sub) as DbUserRow | undefined;
}

export function getUserRowById(id: string): DbUserRow | undefined {
  const db = getMarcoDb();
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id) as DbUserRow | undefined;
}

export function determineUserRole(email: string, _forceAdmin = false): UserRole {
  const targetEmail = (email || '').trim().toLowerCase();
  if (targetEmail === 'sonisujal591@gmail.com') {
    return 'admin';
  }
  return 'user';
}

export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  requireAuth(req, res, () => {
    if (
      !req.authUser ||
      req.authUser.email.toLowerCase() !== 'sonisujal591@gmail.com' ||
      req.authUser.role !== 'admin'
    ) {
      return res.status(403).json({
        error: 'Super Admin access required.',
        code: 'ADMIN_REQUIRED',
      });
    }
    next();
  });
}

export function createUserAccount(opts: {
  email: string;
  name: string;
  passwordHash: string | null;
  role: UserRole;
  phoneE164?: string | null;
  phoneVerified?: boolean;
  emailVerified?: boolean;
  authProvider: AuthProviderKind;
  googleSub?: string | null;
}): UserPublic {
  const db = getMarcoDb();
  const id = `usr-${crypto.randomUUID()}`;
  const nowIso = new Date().toISOString();
  const initialPlan: PlanId = opts.role === 'admin' ? 'pro' : 'free';
  const initialStatus: SubscriptionStatus = opts.role === 'admin' ? 'active' : 'free';

  const insertTx = db.transaction(() => {
    db.prepare(
      `INSERT INTO users (
        id, email, name, phone_e164, phone_verified, email_verified,
        auth_provider, google_sub, password_hash, role, disabled, created_at, last_login_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
    ).run(
      id,
      opts.email.trim().toLowerCase(),
      opts.name.trim(),
      opts.phoneE164 || null,
      opts.phoneVerified ? 1 : 0,
      opts.emailVerified ? 1 : 0,
      opts.authProvider,
      opts.googleSub || null,
      opts.passwordHash,
      opts.role,
      nowIso,
      nowIso
    );

    db.prepare(
      `INSERT INTO subscriptions (user_id, plan, status, current_period_end, updated_at)
       VALUES (?, ?, ?, NULL, ?)`
    ).run(id, initialPlan, initialStatus, nowIso);
  });

  insertTx();
  const created = getUserRowById(id)!;
  return dbRowToUserPublic(created);
}

export function recordAudit(opts: {
  actorUserId: string | null;
  actorEmail: string;
  action: string;
  targetEmail?: string | null;
  details: string;
}): void {
  const db = getMarcoDb();
  db.prepare(
    `INSERT INTO audit_logs (actor_user_id, actor_email, action, target_email, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    opts.actorUserId,
    opts.actorEmail,
    opts.action,
    opts.targetEmail || null,
    opts.details,
    new Date().toISOString()
  );
}

/**
 * Mandatory server-side authentication middleware protecting all AI & user workspace endpoints.
 * Rejects unauthenticated requests cleanly with 401 AUTH_REQUIRED.
 */
export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  // Enforce lightweight CSRF mitigation on mutating cookie requests
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
    const hasCustomHeader = req.headers['x-requested-with'] === 'marco-ai';
    const hasAuthHeader = typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ');
    const origin = req.headers.origin;
    const referer = req.headers.referer;
    const host = (req.headers['x-forwarded-host'] || req.headers.host || '').toString().split(',')[0].trim();
    let sameOrigin = false;
    if (origin && host) {
      try {
        sameOrigin = new URL(origin).host === host;
      } catch {
        sameOrigin = false;
      }
    } else if (!origin && referer && host) {
      try {
        sameOrigin = new URL(referer).host === host;
      } catch {
        sameOrigin = false;
      }
    } else if (!origin && !referer) {
      sameOrigin = true;
    }
    if (!hasCustomHeader && !hasAuthHeader && !sameOrigin) {
      res.status(403).json({
        error: 'Missing required request verification header.',
        code: 'CSRF_CHECK_FAILED',
      });
      return;
    }
  }

  const session = resolveAuthenticatedSession(req);
  if (!session) {
    res.status(401).json({
      error: 'Authentication required. Sign in to access MARCO AI.',
      code: 'AUTH_REQUIRED',
    });
    return;
  }

  req.authUser = session.user;
  req.authSessionId = session.sessionId;
  next();
}

export function requireAuthScopeKey(req: Request, identifier: string): string {
  return `${getClientIp(req)}:${identifier.toLowerCase()}`;
}
