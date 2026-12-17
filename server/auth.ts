import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { NextFunction, Request, Response } from 'express';
import { getServerPlanDefinition, type PlanId, type SubscriptionStatus } from '../shared/plans';
import type { AuthProviderKind, BillingStatusResponse, UserPublic, UserRole } from '../shared/types';
import { getMarcoDb } from './db';
import { getClientIp } from './rateLimit';

export const SESSION_COOKIE_NAME = 'marco_session';
const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
const SESSION_TOUCH_INTERVAL_MS = 60 * 1000; // Update last_seen_at at most once per 60s
const EXPIRED_SWEEP_INTERVAL_MS = 15 * 60 * 1000; // Sweep expired sessions at most once per 15m
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;
const LOCKOUT_MAX_ATTEMPTS = 8;
const BCRYPT_ROUNDS = 12;

let lastExpiredSweepAt = 0;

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

interface PreloadedSubscriptionRow {
  sub_plan: PlanId | null;
  sub_status: SubscriptionStatus | null;
  sub_billing_cycle: 'monthly' | 'yearly' | null;
  sub_current_period_start: string | null;
  sub_current_period_end: string | null;
  sub_cancel_at_period_end: number | null;
  sub_razorpay_subscription_id: string | null;
  sub_manual_grant_reason: string | null;
}

export function dbRowToUserPublic(
  row: DbUserRow & Partial<PreloadedSubscriptionRow>,
  hasPreloadedSub = false
): UserPublic {
  let sub:
    | {
        plan: PlanId;
        status: SubscriptionStatus;
        billing_cycle?: 'monthly' | 'yearly';
        current_period_start?: string | null;
        current_period_end: string | null;
        cancel_at_period_end?: number;
        razorpay_subscription_id?: string | null;
        manual_grant_reason: string | null;
      }
    | undefined;

  if (hasPreloadedSub) {
    if (row.sub_plan) {
      sub = {
        plan: row.sub_plan,
        status: row.sub_status || 'free',
        billing_cycle: row.sub_billing_cycle || 'monthly',
        current_period_start: row.sub_current_period_start || null,
        current_period_end: row.sub_current_period_end ?? null,
        cancel_at_period_end: row.sub_cancel_at_period_end ?? 0,
        razorpay_subscription_id: row.sub_razorpay_subscription_id || null,
        manual_grant_reason: row.sub_manual_grant_reason ?? null,
      };
    }
  } else {
    const db = getMarcoDb();
    sub = db
      .prepare(
        `SELECT plan, status, billing_cycle, current_period_start, current_period_end,
                cancel_at_period_end, razorpay_subscription_id, manual_grant_reason
         FROM subscriptions WHERE user_id = ?`
      )
      .get(row.id) as typeof sub;
  }

  return {
    id: row.id,
    email: row.email,
    name: row.name,
    phoneNumber: row.phone_e164,
    phoneVerified: Boolean(row.phone_verified),
    emailVerified: Boolean(row.email_verified),
    authProvider: (row.auth_provider as AuthProviderKind) || 'password',
    role: row.role,
    isOwnerAdmin: isVerifiedOwnerUser(row),
    hasPassword: Boolean(row.password_hash),
    disabled: Boolean(row.disabled),
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
    subscription: sub
      ? {
          plan: sub.plan,
          status: sub.status,
          billingCycle: sub.billing_cycle || 'monthly',
          currentPeriodStart: sub.current_period_start || null,
          currentPeriodEnd: sub.current_period_end,
          cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end),
          razorpaySubscriptionId: sub.razorpay_subscription_id || null,
          manualGrantReason: sub.manual_grant_reason,
        }
      : { plan: 'free', status: 'free', currentPeriodEnd: null },
  };
}

export function ensureCreditWalletRow(userId: string, initialCredits?: number): {
  userId: string;
  availableCredits: number;
  reservedCredits: number;
  usedCredits: number;
  remainingCredits: number;
  lifetimeGranted: number;
  cycleStart: string | null;
  cycleEnd: string | null;
  updatedAt: string;
} {
  const db = getMarcoDb();
  const existing = db
    .prepare(
      `SELECT user_id, available_credits, reserved_credits, used_credits, lifetime_granted,
              cycle_start, cycle_end, updated_at
       FROM credit_wallets WHERE user_id = ?`
    )
    .get(userId) as
    | {
        user_id: string;
        available_credits: number;
        reserved_credits: number;
        used_credits: number;
        lifetime_granted: number;
        cycle_start: string | null;
        cycle_end: string | null;
        updated_at: string;
      }
    | undefined;

  if (existing) {
    return {
      userId: existing.user_id,
      availableCredits: existing.available_credits,
      reservedCredits: existing.reserved_credits,
      usedCredits: existing.used_credits,
      remainingCredits: Math.max(0, existing.available_credits - existing.reserved_credits),
      lifetimeGranted: existing.lifetime_granted,
      cycleStart: existing.cycle_start,
      cycleEnd: existing.cycle_end,
      updatedAt: existing.updated_at,
    };
  }

  const nowIso = new Date().toISOString();
  const userRow = db.prepare('SELECT role FROM users WHERE id = ?').get(userId) as
    | { role: string }
    | undefined;
  const starterCredits =
    typeof initialCredits === 'number'
      ? initialCredits
      : userRow?.role === 'admin'
      ? 5000
      : 100;

  db.transaction(() => {
    db.prepare(
      `INSERT OR IGNORE INTO credit_wallets (
        user_id, available_credits, reserved_credits, used_credits, lifetime_granted,
        cycle_start, cycle_end, updated_at
      ) VALUES (?, ?, 0, 0, ?, ?, NULL, ?)`
    ).run(userId, starterCredits, starterCredits, nowIso, nowIso);

    if (starterCredits > 0) {
      db.prepare(
        `INSERT OR IGNORE INTO credit_transactions (
          id, user_id, kind, amount, balance_after, feature_type, model_id, idempotency_key,
          reference_id, description, created_at
        ) VALUES (?, ?, 'grant', ?, ?, 'subscription', NULL, ?, 'starter-credits', ?, ?)`
      ).run(
        `ctxn-${crypto.randomUUID()}`,
        userId,
        starterCredits,
        starterCredits,
        `starter:${userId}`,
        `Initial starter credits (${starterCredits})`,
        nowIso
      );
    }
  })();

  return ensureCreditWalletRow(userId, starterCredits);
}

export function getUserBillingStatus(userId: string): BillingStatusResponse {
  const db = getMarcoDb();
  const sub = db
    .prepare(
      `SELECT plan, status, billing_cycle, current_period_start, current_period_end,
              cancel_at_period_end, razorpay_subscription_id, manual_grant_reason
       FROM subscriptions WHERE user_id = ?`
    )
    .get(userId) as
    | {
        plan: PlanId;
        status: SubscriptionStatus;
        billing_cycle?: 'monthly' | 'yearly';
        current_period_start?: string | null;
        current_period_end: string | null;
        cancel_at_period_end?: number;
        razorpay_subscription_id?: string | null;
        manual_grant_reason: string | null;
      }
    | undefined;

  // Handle expiry check for active canceled or past-due subscriptions automatically
  let effectivePlan: PlanId =
    sub?.plan && ['free', 'basic', 'pro', 'ultra'].includes(sub.plan) ? sub.plan : 'free';
  let effectiveStatus: SubscriptionStatus = sub?.status || 'free';
  if (
    sub &&
    effectivePlan !== 'free' &&
    sub.current_period_end &&
    (effectiveStatus === 'active' || effectiveStatus === 'canceled') &&
    Date.now() > new Date(sub.current_period_end).getTime() &&
    (Boolean(sub.cancel_at_period_end) || effectiveStatus === 'canceled')
  ) {
    effectivePlan = 'free';
    effectiveStatus = 'expired';
    db.prepare(
      `UPDATE subscriptions SET plan = 'free', status = 'expired', cancel_at_period_end = 0, updated_at = ?
       WHERE user_id = ?`
    ).run(new Date().toISOString(), userId);
  }

  const dbPlan = db
    .prepare(
      `SELECT daily_message_limit, max_upload_bytes, image_limit_monthly, video_limit_monthly,
              priority_queue, commercial_rights
       FROM plans WHERE id = ?`
    )
    .get(effectivePlan) as
    | {
        daily_message_limit: number;
        max_upload_bytes: number;
        image_limit_monthly: number;
        video_limit_monthly: number;
        priority_queue: number;
        commercial_rights: number;
      }
    | undefined;

  const def = getServerPlanDefinition(effectivePlan);
  const dailyLimit = dbPlan?.daily_message_limit ?? def.dailyMessageLimit;
  const maxUploadBytes = dbPlan?.max_upload_bytes ?? def.maxUploadBytes;
  const isPaidActive = effectivePlan !== 'free' && effectiveStatus === 'active';
  const features = {
    ...def.features,
    byokOnly: effectivePlan === 'free',
    imageGen: isPaidActive ? (dbPlan ? dbPlan.image_limit_monthly > 0 : def.features.imageGen) : false,
    webSearch: isPaidActive ? def.features.webSearch : false,
    videoGen: isPaidActive ? (dbPlan ? dbPlan.video_limit_monthly > 0 : def.features.videoGen) : false,
    priorityQueue: isPaidActive ? Boolean(dbPlan?.priority_queue ?? def.features.priorityQueue) : false,
    commercialRights: isPaidActive
      ? Boolean(dbPlan?.commercial_rights ?? def.features.commercialRights)
      : false,
    sharedKeysWhenAdminEnabled: isPaidActive,
  };

  const usageRow = db
    .prepare('SELECT message_count FROM usage WHERE user_id = ? AND date = ?')
    .get(userId, todayUtcDateKey()) as { message_count: number } | undefined;

  const credits = ensureCreditWalletRow(userId);

  return {
    plan: effectivePlan,
    status: effectiveStatus,
    billingCycle: sub?.billing_cycle || 'monthly',
    currentPeriodStart: sub?.current_period_start || null,
    currentPeriodEnd: sub?.current_period_end || null,
    cancelAtPeriodEnd: Boolean(sub?.cancel_at_period_end),
    razorpaySubscriptionId: sub?.razorpay_subscription_id || null,
    manualGrantReason: sub?.manual_grant_reason || null,
    usageToday: usageRow?.message_count ?? 0,
    dailyLimit,
    maxUploadBytes,
    canUseImageGen: features.imageGen,
    canUseWebSearch: features.webSearch,
    canUseVideoGen: features.videoGen,
    hasStripeCustomer: false,
    features,
    credits,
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

  if (now - lastExpiredSweepAt > EXPIRED_SWEEP_INTERVAL_MS) {
    lastExpiredSweepAt = now;
    try {
      db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
    } catch {
      // Ignore transient sweep errors
    }
  }

  const row = db
    .prepare(
      `SELECT s.id as session_id, s.expires_at, s.last_seen_at as session_last_seen_at,
              u.*,
              sub.plan as sub_plan,
              sub.status as sub_status,
              sub.billing_cycle as sub_billing_cycle,
              sub.current_period_start as sub_current_period_start,
              sub.current_period_end as sub_current_period_end,
              sub.cancel_at_period_end as sub_cancel_at_period_end,
              sub.razorpay_subscription_id as sub_razorpay_subscription_id,
              sub.manual_grant_reason as sub_manual_grant_reason
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN subscriptions sub ON sub.user_id = u.id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as
    | ({
        session_id: string;
        expires_at: number;
        session_last_seen_at: string | null;
      } & DbUserRow &
        PreloadedSubscriptionRow)
    | undefined;

  if (!row) return null;
  if (now > row.expires_at || row.disabled) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(row.session_id);
    return null;
  }

  const lastSeenMs = row.session_last_seen_at ? Date.parse(row.session_last_seen_at) : 0;
  if (!Number.isFinite(lastSeenMs) || now - lastSeenMs >= SESSION_TOUCH_INTERVAL_MS) {
    db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(
      new Date(now).toISOString(),
      row.session_id
    );
  }

  return {
    user: dbRowToUserPublic(row, true),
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

export function getConfiguredOwnerUserId(): string | null {
  const envId = process.env.MARCO_OWNER_USER_ID?.trim();
  return envId ? envId : null;
}

export function getConfiguredOwnerEmail(): string | null {
  const envEmail = process.env.MARCO_OWNER_EMAIL?.trim() || process.env.ADMIN_EMAIL?.trim();
  return envEmail ? envEmail.toLowerCase() : null;
}

export function getSystemOwnerConfig(): { owner_user_id: string | null; owner_email: string | null } {
  const db = getMarcoDb();
  try {
    const row = db.prepare('SELECT owner_user_id, owner_email FROM system_owner_config WHERE id = ?').get('default') as
      | { owner_user_id: string | null; owner_email: string | null }
      | undefined;
    return row || { owner_user_id: null, owner_email: null };
  } catch {
    return { owner_user_id: null, owner_email: null };
  }
}

export function bindSystemOwner(userId: string, email: string): void {
  const db = getMarcoDb();
  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT INTO system_owner_config (id, owner_user_id, owner_email, bound_at)
     VALUES ('default', ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET owner_user_id = ?, owner_email = ?, bound_at = ?`
  ).run(userId, email.toLowerCase(), nowIso, userId, email.toLowerCase(), nowIso);
}

export function isVerifiedOwnerUser(userOrRow: { id: string; email: string; role: string; disabled?: number | boolean } | null | undefined): boolean {
  if (!userOrRow || userOrRow.disabled || userOrRow.role !== 'admin') {
    return false;
  }
  const configuredId = getConfiguredOwnerUserId();
  if (configuredId) {
    return userOrRow.id === configuredId;
  }
  const config = getSystemOwnerConfig();
  if (config.owner_user_id) {
    return userOrRow.id === config.owner_user_id;
  }
  const configuredEmail = getConfiguredOwnerEmail();
  if (configuredEmail && userOrRow.email.toLowerCase() === configuredEmail) {
    bindSystemOwner(userOrRow.id, userOrRow.email);
    return true;
  }
  if (!configuredEmail) {
    bindSystemOwner(userOrRow.id, userOrRow.email);
    return true;
  }
  return false;
}

export function determineUserRole(_email: string, _forceAdmin = false): UserRole {
  return 'user';
}

export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  requireAuth(req, res, () => {
    if (!req.authUser || !isVerifiedOwnerUser(req.authUser)) {
      return res.status(403).json({
        error: 'Owner Admin access required. Only the verified owner account can access this area.',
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
