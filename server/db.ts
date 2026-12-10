import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { INTEGRATIONS } from '../shared/modelClassifier';
import { getServerPlanLimit, type PlanId, type SubscriptionStatus } from '../shared/plans';
import type {
  AllowedEmailEntry,
  AuditLogEntry,
  ClassifiedModel,
  Conversation,
  IntegrationKeyId,
  LlmProviderId,
  MarcoSettings,
  Project,
  PromptTemplate,
  UserPublic,
  UserRole,
  UserSubscriptionSummary,
} from '../shared/types';
import { decryptApiKey, encryptApiKey, type EncryptedBlob } from './cryptoVault';

export const DEFAULT_SETTINGS: MarcoSettings = {
  defaultProvider: 'gemini',
  defaultModel: 'gemini-2.5-flash',
  temperature: 0.7,
  maxTokens: 2048,
  topP: 1,
  systemPrompt:
    'You are MARCO AI, a precise, helpful AI assistant. Format replies cleanly in Markdown and cite sources whenever web results are provided.',
  showHiddenModels: false,
  theme: 'dark',
  language: 'en',
  features: {
    webSearch: true,
    imageGen: true,
    codePreview: true,
    voice: true,
  },
};

export interface UserRecord extends UserPublic {
  passwordHash: string | null;
}

export interface SessionRecord {
  id: string;
  userId: string;
  expiresAt: number;
}

export interface LockoutRecord {
  scopeKey: string;
  failedCount: number;
  windowStartedAt: number;
  lockedUntil: number | null;
}

let sqlite: Database.Database | null = null;

function createSchema(db: Database.Database): void {
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  // If upgrading from legacy username-based table on disk, replace auth/audit tables cleanly
  const usersTableInfo = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  if (usersTableInfo.length > 0 && !usersTableInfo.some((c) => c.name === 'email')) {
    db.pragma('foreign_keys = OFF');
    db.exec(`
      DROP TABLE IF EXISTS sessions;
      DROP TABLE IF EXISTS audit_logs;
      DROP TABLE IF EXISTS users;
    `);
    db.pragma('foreign_keys = ON');
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT,
      role TEXT NOT NULL CHECK(role IN ('admin', 'user')),
      disabled INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      last_login_at TEXT
    );

    CREATE TABLE IF NOT EXISTS allowed_emails (
      email TEXT PRIMARY KEY COLLATE NOCASE,
      role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('admin', 'user')),
      added_by TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS login_lockouts (
      scope_key TEXT PRIMARY KEY,
      failed_count INTEGER NOT NULL DEFAULT 0,
      window_started_at INTEGER NOT NULL,
      locked_until INTEGER
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_user_id TEXT,
      actor_email TEXT NOT NULL,
      action TEXT NOT NULL,
      target_email TEXT,
      details TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS api_keys (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      provider_id TEXT NOT NULL,
      is_shared INTEGER NOT NULL DEFAULT 0,
      iv TEXT NOT NULL,
      tag TEXT NOT NULL,
      ciphertext TEXT NOT NULL,
      last4 TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_api_keys_user_provider
      ON api_keys(user_id, provider_id) WHERE is_shared = 0;

    CREATE UNIQUE INDEX IF NOT EXISTS idx_api_keys_shared_provider
      ON api_keys(provider_id) WHERE is_shared = 1;

    CREATE TABLE IF NOT EXISTS model_cache (
      cache_key TEXT PRIMARY KEY,
      models_json TEXT NOT NULL,
      hidden_models_json TEXT NOT NULL,
      last_synced_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS runtime_hidden_models (
      provider_model TEXT PRIMARY KEY,
      reason TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_settings (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      settings_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      pinned INTEGER NOT NULL DEFAULT 0,
      project_id TEXT,
      system_prompt TEXT,
      provider_id TEXT NOT NULL,
      model_id TEXT NOT NULL,
      share_id TEXT,
      messages_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_conversations_user_updated
      ON conversations(user_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      custom_instruction TEXT NOT NULL,
      files_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS prompts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      tag TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS subscriptions (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      plan TEXT NOT NULL DEFAULT 'free' CHECK(plan IN ('free', 'pro')),
      status TEXT NOT NULL DEFAULT 'free',
      stripe_customer_id TEXT,
      stripe_subscription_id TEXT,
      current_period_end TEXT,
      manual_grant_reason TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_subscriptions_stripe_customer
      ON subscriptions(stripe_customer_id);

    CREATE INDEX IF NOT EXISTS idx_subscriptions_stripe_sub
      ON subscriptions(stripe_subscription_id);

    CREATE TABLE IF NOT EXISTS usage (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      date TEXT NOT NULL,
      message_count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, date)
    );

    CREATE TABLE IF NOT EXISTS stripe_webhook_events (
      event_id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      processed_at TEXT NOT NULL
    );
  `);
}

export function initDatabase(customDbPath?: string): Database.Database {
  if (sqlite) {
    try {
      sqlite.close();
    } catch {
      // Ignore close errors
    }
    sqlite = null;
  }

  const targetPath =
    customDbPath ||
    (process.env.MARCO_DB_PATH || '').trim() ||
    path.resolve(process.cwd(), 'data', 'marco.sqlite');

  if (targetPath !== ':memory:') {
    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  sqlite = new Database(targetPath);
  createSchema(sqlite);
  return sqlite;
}

export function getDb(): Database.Database {
  if (!sqlite) {
    return initDatabase();
  }
  return sqlite;
}

export function isSharedApiKeysEnabled(): boolean {
  return String(process.env.SHARED_API_KEYS || '').toLowerCase() === 'true';
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function parseEnvAllowedEmails(): string[] {
  const raw = (process.env.ALLOWED_EMAILS || '').trim();
  const list = raw
    .split(',')
    .map((e) => normalizeEmail(e))
    .filter((e) => e.includes('@'));
  return Array.from(new Set(list));
}

/* ------------------------------ Users & Allowlist -------------------------- */

function mapUserRow(row: {
  id: string;
  email: string;
  password_hash: string | null;
  role: UserRole;
  disabled: number;
  created_at: string;
  last_login_at: string | null;
}): UserRecord {
  return {
    id: row.id,
    email: normalizeEmail(row.email),
    passwordHash: row.password_hash,
    role: row.role,
    hasPassword: Boolean(row.password_hash),
    disabled: Boolean(row.disabled),
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
  };
}

export function countAdmins(): number {
  const row = getDb()
    .prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'admin'")
    .get() as { cnt: number };
  return row.cnt;
}

export function countAllUsers(): number {
  const row = getDb().prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
  return row.cnt;
}

export function findUserByEmail(email: string): UserRecord | null {
  const row = getDb()
    .prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE')
    .get(normalizeEmail(email)) as
    | {
        id: string;
        email: string;
        password_hash: string | null;
        role: UserRole;
        disabled: number;
        created_at: string;
        last_login_at: string | null;
      }
    | undefined;
  return row ? mapUserRow(row) : null;
}

export function findUserById(id: string): UserRecord | null {
  const row = getDb().prepare('SELECT * FROM users WHERE id = ?').get(id) as
    | {
        id: string;
        email: string;
        password_hash: string | null;
        role: UserRole;
        disabled: number;
        created_at: string;
        last_login_at: string | null;
      }
    | undefined;
  return row ? mapUserRow(row) : null;
}

export function createUserRecord(opts: {
  email: string;
  passwordHash: string | null;
  role: UserRole;
}): UserPublic {
  const id = `usr-${crypto.randomUUID()}`;
  const cleanEmail = normalizeEmail(opts.email);
  const createdAt = new Date().toISOString();
  getDb()
    .prepare(
      'INSERT INTO users (id, email, password_hash, role, disabled, created_at, last_login_at) VALUES (?, ?, ?, ?, 0, ?, NULL)'
    )
    .run(id, cleanEmail, opts.passwordHash, opts.role, createdAt);

  return {
    id,
    email: cleanEmail,
    role: opts.role,
    hasPassword: Boolean(opts.passwordHash),
    disabled: false,
    createdAt,
    lastLoginAt: null,
  };
}

export function listUsersPublic(): UserPublic[] {
  const rows = getDb()
    .prepare(
      `SELECT u.id, u.email, u.password_hash, u.role, u.disabled, u.created_at, u.last_login_at,
              s.plan AS sub_plan, s.status AS sub_status, s.current_period_end AS sub_period_end,
              s.manual_grant_reason AS sub_manual_reason
       FROM users u
       LEFT JOIN subscriptions s ON s.user_id = u.id
       ORDER BY u.created_at ASC`
    )
    .all() as Array<{
    id: string;
    email: string;
    password_hash: string | null;
    role: UserRole;
    disabled: number;
    created_at: string;
    last_login_at: string | null;
    sub_plan: PlanId | null;
    sub_status: SubscriptionStatus | null;
    sub_period_end: string | null;
    sub_manual_reason: string | null;
  }>;

  return rows.map((r) => {
    const rawPlan = r.sub_plan || 'free';
    const rawStatus = r.sub_status || 'free';
    const effectivePlan: PlanId =
      rawPlan === 'pro' && (rawStatus === 'active' || rawStatus === 'trialing') ? 'pro' : 'free';
    return {
      id: r.id,
      email: normalizeEmail(r.email),
      role: r.role,
      hasPassword: Boolean(r.password_hash),
      disabled: Boolean(r.disabled),
      createdAt: r.created_at,
      lastLoginAt: r.last_login_at,
      subscription: {
        plan: effectivePlan,
        status: rawStatus,
        currentPeriodEnd: r.sub_period_end,
        manualGrantReason: r.sub_manual_reason,
      },
    };
  });
}

export function updateUserLastLogin(userId: string): void {
  getDb()
    .prepare('UPDATE users SET last_login_at = ? WHERE id = ?')
    .run(new Date().toISOString(), userId);
}

export function updateUserDisabled(userId: string, disabled: boolean): void {
  getDb().prepare('UPDATE users SET disabled = ? WHERE id = ?').run(disabled ? 1 : 0, userId);
  if (disabled) {
    deleteSessionsForUser(userId);
  }
}

export function updateUserPasswordHash(userId: string, passwordHash: string | null): void {
  getDb().prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, userId);
}

export function deleteUserRecord(userId: string): void {
  const user = findUserById(userId);
  getDb().prepare('DELETE FROM users WHERE id = ?').run(userId);
  if (user) {
    getDb().prepare('DELETE FROM allowed_emails WHERE email = ? COLLATE NOCASE').run(user.email);
  }
}

/* ------------------------------- Allowlist --------------------------------- */

export function addAllowedEmail(
  email: string,
  role: UserRole,
  addedBy: string | null
): void {
  const cleanEmail = normalizeEmail(email);
  getDb()
    .prepare(
      `INSERT INTO allowed_emails (email, role, added_by, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(email) DO UPDATE SET role = excluded.role`
    )
    .run(cleanEmail, role, addedBy, new Date().toISOString());
}

export function removeAllowedEmail(email: string): void {
  getDb().prepare('DELETE FROM allowed_emails WHERE email = ? COLLATE NOCASE').run(normalizeEmail(email));
}

export function checkEmailAllowlisted(email: string): { allowed: boolean; role: UserRole } {
  const cleanEmail = normalizeEmail(email);
  const dbEntry = getDb()
    .prepare('SELECT role FROM allowed_emails WHERE email = ? COLLATE NOCASE')
    .get(cleanEmail) as { role: UserRole } | undefined;

  if (dbEntry) {
    return { allowed: true, role: dbEntry.role };
  }

  const envAllowed = parseEnvAllowedEmails();
  if (envAllowed.includes(cleanEmail)) {
    return { allowed: true, role: 'user' };
  }

  return { allowed: false, role: 'user' };
}

export function listAllowedEmailsMerged(): AllowedEmailEntry[] {
  const dbRows = getDb()
    .prepare('SELECT email, role, created_at FROM allowed_emails ORDER BY created_at DESC')
    .all() as Array<{ email: string; role: UserRole; created_at: string }>;

  const users = listUsersPublic();
  const userMap = new Map(users.map((u) => [u.email.toLowerCase(), u]));
  const resultMap = new Map<string, AllowedEmailEntry>();

  for (const row of dbRows) {
    const clean = normalizeEmail(row.email);
    const u = userMap.get(clean);
    resultMap.set(clean, {
      email: clean,
      role: u?.role || row.role,
      source: 'admin',
      hasAccount: Boolean(u),
      hasPassword: Boolean(u?.hasPassword),
      createdAt: row.created_at,
    });
  }

  for (const envEmail of parseEnvAllowedEmails()) {
    if (!resultMap.has(envEmail)) {
      const u = userMap.get(envEmail);
      resultMap.set(envEmail, {
        email: envEmail,
        role: u?.role || 'user',
        source: 'env',
        hasAccount: Boolean(u),
        hasPassword: Boolean(u?.hasPassword),
        createdAt: null,
      });
    }
  }

  return Array.from(resultMap.values());
}

/* ------------------------------- Audit Logs -------------------------------- */

export function writeAuditLog(entry: {
  actorUserId: string | null;
  actorEmail: string;
  action: string;
  targetEmail?: string | null;
  details: string;
}): void {
  getDb()
    .prepare(
      'INSERT INTO audit_logs (actor_user_id, actor_email, action, target_email, details, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(
      entry.actorUserId,
      entry.actorEmail,
      entry.action,
      entry.targetEmail ?? null,
      entry.details,
      new Date().toISOString()
    );
}

export function listAuditLogs(limit = 100): AuditLogEntry[] {
  const rows = getDb()
    .prepare(
      'SELECT id, actor_user_id, actor_email, action, target_email, details, created_at FROM audit_logs ORDER BY id DESC LIMIT ?'
    )
    .all(limit) as Array<{
    id: number;
    actor_user_id: string | null;
    actor_email: string;
    action: string;
    target_email: string | null;
    details: string;
    created_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    actorUserId: r.actor_user_id,
    actorEmail: r.actor_email,
    action: r.action,
    targetEmail: r.target_email,
    details: r.details,
    createdAt: r.created_at,
  }));
}

/* -------------------------------- Sessions --------------------------------- */

export function insertSession(opts: {
  tokenHash: string;
  userId: string;
  expiresAt: number;
}): SessionRecord {
  const id = `ses-${crypto.randomUUID()}`;
  const nowIso = new Date().toISOString();
  getDb()
    .prepare(
      'INSERT INTO sessions (id, token_hash, user_id, expires_at, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(id, opts.tokenHash, opts.userId, opts.expiresAt, nowIso, nowIso);
  return { id, userId: opts.userId, expiresAt: opts.expiresAt };
}

export function findValidSessionWithUser(tokenHash: string): {
  session: SessionRecord;
  user: UserRecord;
} | null {
  const now = Date.now();
  const row = getDb()
    .prepare(
      `SELECT s.id AS s_id, s.user_id AS s_user_id, s.expires_at AS s_expires_at,
              u.id, u.email, u.password_hash, u.role, u.disabled, u.created_at, u.last_login_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`
    )
    .get(tokenHash, now) as
    | {
        s_id: string;
        s_user_id: string;
        s_expires_at: number;
        id: string;
        email: string;
        password_hash: string | null;
        role: UserRole;
        disabled: number;
        created_at: string;
        last_login_at: string | null;
      }
    | undefined;

  if (!row || row.disabled) return null;
  return {
    session: { id: row.s_id, userId: row.s_user_id, expiresAt: row.s_expires_at },
    user: mapUserRow(row),
  };
}

export function slideSessionExpiry(sessionId: string, nextExpiresAt: number): void {
  getDb()
    .prepare('UPDATE sessions SET expires_at = ?, last_seen_at = ? WHERE id = ?')
    .run(nextExpiresAt, new Date().toISOString(), sessionId);
}

export function deleteSessionByTokenHash(tokenHash: string): void {
  getDb().prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export function deleteSessionsForUser(userId: string, exceptSessionId?: string): void {
  if (exceptSessionId) {
    getDb()
      .prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?')
      .run(userId, exceptSessionId);
  } else {
    getDb().prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  }
}

export function pruneExpiredSessions(): void {
  getDb().prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
}

/* ----------------------------- Login Lockouts ------------------------------ */

export function getLockoutRecord(scopeKey: string): LockoutRecord | null {
  const row = getDb()
    .prepare(
      'SELECT scope_key, failed_count, window_started_at, locked_until FROM login_lockouts WHERE scope_key = ?'
    )
    .get(scopeKey) as
    | {
        scope_key: string;
        failed_count: number;
        window_started_at: number;
        locked_until: number | null;
      }
    | undefined;
  if (!row) return null;
  return {
    scopeKey: row.scope_key,
    failedCount: row.failed_count,
    windowStartedAt: row.window_started_at,
    lockedUntil: row.locked_until,
  };
}

export function upsertLockoutRecord(rec: LockoutRecord): void {
  getDb()
    .prepare(
      `INSERT INTO login_lockouts (scope_key, failed_count, window_started_at, locked_until)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(scope_key) DO UPDATE SET
         failed_count = excluded.failed_count,
         window_started_at = excluded.window_started_at,
         locked_until = excluded.locked_until`
    )
    .run(rec.scopeKey, rec.failedCount, rec.windowStartedAt, rec.lockedUntil);
}

export function deleteLockoutRecord(scopeKey: string): void {
  getDb().prepare('DELETE FROM login_lockouts WHERE scope_key = ?').run(scopeKey);
}

/* --------------------------- Encrypted API Keys ---------------------------- */

export function saveUserIntegrationKey(opts: {
  userId: string;
  providerId: IntegrationKeyId;
  rawKey: string;
  isShared?: boolean;
}): void {
  const blob = encryptApiKey(opts.rawKey);
  const sharedFlag = opts.isShared ? 1 : 0;
  const db = getDb();

  if (sharedFlag === 1) {
    db.prepare('DELETE FROM api_keys WHERE provider_id = ? AND is_shared = 1').run(opts.providerId);
    db.prepare(
      'INSERT INTO api_keys (id, user_id, provider_id, is_shared, iv, tag, ciphertext, last4, updated_at) VALUES (?, NULL, ?, 1, ?, ?, ?, ?, ?)'
    ).run(
      `key-${crypto.randomUUID()}`,
      opts.providerId,
      blob.iv,
      blob.tag,
      blob.ciphertext,
      blob.last4,
      blob.updatedAt
    );
  } else {
    db.prepare('DELETE FROM api_keys WHERE user_id = ? AND provider_id = ? AND is_shared = 0').run(
      opts.userId,
      opts.providerId
    );
    db.prepare(
      'INSERT INTO api_keys (id, user_id, provider_id, is_shared, iv, tag, ciphertext, last4, updated_at) VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?)'
    ).run(
      `key-${crypto.randomUUID()}`,
      opts.userId,
      opts.providerId,
      blob.iv,
      blob.tag,
      blob.ciphertext,
      blob.last4,
      blob.updatedAt
    );
  }
}

export function deleteUserIntegrationKey(opts: {
  userId: string;
  providerId: IntegrationKeyId;
  isShared?: boolean;
}): void {
  if (opts.isShared) {
    getDb()
      .prepare('DELETE FROM api_keys WHERE provider_id = ? AND is_shared = 1')
      .run(opts.providerId);
  } else {
    getDb()
      .prepare('DELETE FROM api_keys WHERE user_id = ? AND provider_id = ? AND is_shared = 0')
      .run(opts.userId, opts.providerId);
  }
}

export function resolveUserIntegrationKey(
  userId: string,
  id: IntegrationKeyId
): {
  apiKey: string | null;
  source: 'vault' | 'shared' | 'env' | 'none';
  last4?: string;
} {
  const db = getDb();
  const userRow = db
    .prepare(
      'SELECT iv, tag, ciphertext, last4, updated_at FROM api_keys WHERE user_id = ? AND provider_id = ? AND is_shared = 0'
    )
    .get(userId, id) as
    | { iv: string; tag: string; ciphertext: string; last4: string; updated_at: string }
    | undefined;

  if (userRow) {
    const blob: EncryptedBlob = {
      iv: userRow.iv,
      tag: userRow.tag,
      ciphertext: userRow.ciphertext,
      last4: userRow.last4,
      updatedAt: userRow.updated_at,
    };
    const decrypted = decryptApiKey(blob);
    if (decrypted) {
      return { apiKey: decrypted, source: 'vault', last4: userRow.last4 };
    }
  }

  if (isSharedApiKeysEnabled() && getUserEffectivePlan(userId).plan === 'pro') {
    const sharedRow = db
      .prepare(
        'SELECT iv, tag, ciphertext, last4, updated_at FROM api_keys WHERE provider_id = ? AND is_shared = 1'
      )
      .get(id) as
      | { iv: string; tag: string; ciphertext: string; last4: string; updated_at: string }
      | undefined;
    if (sharedRow) {
      const decrypted = decryptApiKey({
        iv: sharedRow.iv,
        tag: sharedRow.tag,
        ciphertext: sharedRow.ciphertext,
        last4: sharedRow.last4,
        updatedAt: sharedRow.updated_at,
      });
      if (decrypted) {
        return { apiKey: decrypted, source: 'shared', last4: sharedRow.last4 };
      }
    }

    const descriptor = INTEGRATIONS.find((i) => i.id === id);
    const envVal = descriptor ? (process.env[descriptor.envVarName] || '').trim() : '';
    if (envVal) {
      return { apiKey: envVal, source: 'env', last4: envVal.slice(-4) };
    }
  }

  return { apiKey: null, source: 'none' };
}

/* ------------------------------- Model Cache ------------------------------- */

function buildCacheKey(providerId: LlmProviderId, apiKey: string): string {
  const fingerprint = crypto.createHash('sha256').update(apiKey).digest('hex').slice(0, 16);
  return `${providerId}:${fingerprint}`;
}

export function getCachedModelsForKey(
  providerId: LlmProviderId,
  apiKey: string
): {
  models: ClassifiedModel[];
  hiddenModels: ClassifiedModel[];
  lastSyncedAt: string;
} | null {
  const row = getDb()
    .prepare(
      'SELECT models_json, hidden_models_json, last_synced_at FROM model_cache WHERE cache_key = ?'
    )
    .get(buildCacheKey(providerId, apiKey)) as
    | { models_json: string; hidden_models_json: string; last_synced_at: string }
    | undefined;
  if (!row) return null;
  try {
    return {
      models: JSON.parse(row.models_json) as ClassifiedModel[],
      hiddenModels: JSON.parse(row.hidden_models_json) as ClassifiedModel[],
      lastSyncedAt: row.last_synced_at,
    };
  } catch {
    return null;
  }
}

export function setCachedModelsForKey(
  providerId: LlmProviderId,
  apiKey: string,
  entry: {
    models: ClassifiedModel[];
    hiddenModels: ClassifiedModel[];
    lastSyncedAt: string;
  }
): void {
  getDb()
    .prepare(
      `INSERT INTO model_cache (cache_key, models_json, hidden_models_json, last_synced_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(cache_key) DO UPDATE SET
         models_json = excluded.models_json,
         hidden_models_json = excluded.hidden_models_json,
         last_synced_at = excluded.last_synced_at`
    )
    .run(
      buildCacheKey(providerId, apiKey),
      JSON.stringify(entry.models),
      JSON.stringify(entry.hiddenModels),
      entry.lastSyncedAt
    );
}

export function getRuntimeHiddenReason(
  providerId: LlmProviderId,
  modelId: string
): string | undefined {
  const row = getDb()
    .prepare('SELECT reason FROM runtime_hidden_models WHERE provider_model = ?')
    .get(`${providerId}:${modelId}`) as { reason: string } | undefined;
  return row?.reason;
}

export function markModelRuntimeHidden(
  providerId: LlmProviderId,
  modelId: string,
  reason: string
): void {
  getDb()
    .prepare(
      `INSERT INTO runtime_hidden_models (provider_model, reason)
       VALUES (?, ?)
       ON CONFLICT(provider_model) DO UPDATE SET reason = excluded.reason`
    )
    .run(`${providerId}:${modelId}`, reason);
}

/* ----------------------------- User Settings ------------------------------- */

export function getUserSettings(userId: string): MarcoSettings {
  const row = getDb()
    .prepare('SELECT settings_json FROM user_settings WHERE user_id = ?')
    .get(userId) as { settings_json: string } | undefined;
  if (!row) {
    return { ...DEFAULT_SETTINGS, features: { ...DEFAULT_SETTINGS.features } };
  }
  try {
    const parsed = JSON.parse(row.settings_json) as Partial<MarcoSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      features: { ...DEFAULT_SETTINGS.features, ...(parsed.features ?? {}) },
    };
  } catch {
    return { ...DEFAULT_SETTINGS, features: { ...DEFAULT_SETTINGS.features } };
  }
}

export function saveUserSettings(userId: string, next: MarcoSettings): MarcoSettings {
  const clean: MarcoSettings = { ...next, features: { ...next.features } };
  getDb()
    .prepare(
      `INSERT INTO user_settings (user_id, settings_json)
       VALUES (?, ?)
       ON CONFLICT(user_id) DO UPDATE SET settings_json = excluded.settings_json`
    )
    .run(userId, JSON.stringify(clean));
  return getUserSettings(userId);
}

/* ---------------------- Per-User Conversations / Chats --------------------- */

export function listUserConversations(userId: string): Conversation[] {
  const rows = getDb()
    .prepare(
      `SELECT id, title, pinned, project_id, system_prompt, provider_id, model_id, share_id, messages_json, created_at, updated_at
       FROM conversations
       WHERE user_id = ?
       ORDER BY pinned DESC, updated_at DESC
       LIMIT 150`
    )
    .all(userId) as Array<{
    id: string;
    title: string;
    pinned: number;
    project_id: string | null;
    system_prompt: string | null;
    provider_id: LlmProviderId;
    model_id: string;
    share_id: string | null;
    messages_json: string;
    created_at: string;
    updated_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    pinned: Boolean(r.pinned),
    projectId: r.project_id,
    systemPrompt: r.system_prompt ?? undefined,
    providerId: r.provider_id,
    modelId: r.model_id,
    shareId: r.share_id,
    messages: JSON.parse(r.messages_json),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function getUserConversationById(userId: string, id: string): Conversation | null {
  const r = getDb()
    .prepare(
      `SELECT id, title, pinned, project_id, system_prompt, provider_id, model_id, share_id, messages_json, created_at, updated_at
       FROM conversations
       WHERE id = ? AND user_id = ?`
    )
    .get(id, userId) as
    | {
        id: string;
        title: string;
        pinned: number;
        project_id: string | null;
        system_prompt: string | null;
        provider_id: LlmProviderId;
        model_id: string;
        share_id: string | null;
        messages_json: string;
        created_at: string;
        updated_at: string;
      }
    | undefined;
  if (!r) return null;
  return {
    id: r.id,
    title: r.title,
    pinned: Boolean(r.pinned),
    projectId: r.project_id,
    systemPrompt: r.system_prompt ?? undefined,
    providerId: r.provider_id,
    modelId: r.model_id,
    shareId: r.share_id,
    messages: JSON.parse(r.messages_json),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function upsertUserConversation(userId: string, conv: Conversation): Conversation {
  const existing = getDb()
    .prepare('SELECT user_id FROM conversations WHERE id = ?')
    .get(conv.id) as { user_id: string } | undefined;
  if (existing && existing.user_id !== userId) {
    throw new Error('Forbidden');
  }

  getDb()
    .prepare(
      `INSERT INTO conversations (id, user_id, title, pinned, project_id, system_prompt, provider_id, model_id, share_id, messages_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         pinned = excluded.pinned,
         project_id = excluded.project_id,
         system_prompt = excluded.system_prompt,
         provider_id = excluded.provider_id,
         model_id = excluded.model_id,
         share_id = excluded.share_id,
         messages_json = excluded.messages_json,
         updated_at = excluded.updated_at`
    )
    .run(
      conv.id,
      userId,
      conv.title,
      conv.pinned ? 1 : 0,
      conv.projectId ?? null,
      conv.systemPrompt ?? null,
      conv.providerId,
      conv.modelId,
      conv.shareId ?? null,
      JSON.stringify(conv.messages),
      conv.createdAt,
      conv.updatedAt
    );

  return conv;
}

export function deleteUserConversation(userId: string, id: string): boolean {
  const res = getDb()
    .prepare('DELETE FROM conversations WHERE id = ? AND user_id = ?')
    .run(id, userId);
  return res.changes > 0;
}

export function getUserConversationByShareId(userId: string, shareId: string): Conversation | null {
  const r = getDb()
    .prepare(
      `SELECT id, title, pinned, project_id, system_prompt, provider_id, model_id, share_id, messages_json, created_at, updated_at
       FROM conversations
       WHERE share_id = ? AND user_id = ?`
    )
    .get(shareId, userId) as
    | {
        id: string;
        title: string;
        pinned: number;
        project_id: string | null;
        system_prompt: string | null;
        provider_id: LlmProviderId;
        model_id: string;
        share_id: string | null;
        messages_json: string;
        created_at: string;
        updated_at: string;
      }
    | undefined;
  if (!r) return null;
  return {
    id: r.id,
    title: r.title,
    pinned: Boolean(r.pinned),
    projectId: r.project_id,
    systemPrompt: r.system_prompt ?? undefined,
    providerId: r.provider_id,
    modelId: r.model_id,
    shareId: r.share_id,
    messages: JSON.parse(r.messages_json),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/* --------------------------- Per-User Projects ----------------------------- */

export function listUserProjects(userId: string): Project[] {
  const rows = getDb()
    .prepare(
      'SELECT id, name, custom_instruction, files_json, created_at, updated_at FROM projects WHERE user_id = ? ORDER BY updated_at DESC'
    )
    .all(userId) as Array<{
    id: string;
    name: string;
    custom_instruction: string;
    files_json: string;
    created_at: string;
    updated_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    customInstruction: r.custom_instruction,
    files: JSON.parse(r.files_json),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function upsertUserProject(userId: string, project: Project): Project {
  const existing = getDb()
    .prepare('SELECT user_id FROM projects WHERE id = ?')
    .get(project.id) as { user_id: string } | undefined;
  if (existing && existing.user_id !== userId) {
    throw new Error('Forbidden');
  }

  getDb()
    .prepare(
      `INSERT INTO projects (id, user_id, name, custom_instruction, files_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         custom_instruction = excluded.custom_instruction,
         files_json = excluded.files_json,
         updated_at = excluded.updated_at`
    )
    .run(
      project.id,
      userId,
      project.name,
      project.customInstruction,
      JSON.stringify(project.files),
      project.createdAt,
      project.updatedAt
    );

  return project;
}

export function deleteUserProject(userId: string, id: string): void {
  getDb().prepare('DELETE FROM projects WHERE id = ? AND user_id = ?').run(id, userId);
  getDb()
    .prepare('UPDATE conversations SET project_id = NULL WHERE project_id = ? AND user_id = ?')
    .run(id, userId);
}

/* ------------------------ Per-User Prompt Library -------------------------- */

export function listUserPromptTemplates(userId: string): PromptTemplate[] {
  const db = getDb();
  const rows = db
    .prepare(
      'SELECT id, title, tag, content, created_at FROM prompts WHERE user_id = ? ORDER BY created_at DESC'
    )
    .all(userId) as Array<{
    id: string;
    title: string;
    tag: string;
    content: string;
    created_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    tag: r.tag,
    content: r.content,
    createdAt: r.created_at,
  }));
}

export function upsertUserPromptTemplate(
  userId: string,
  prompt: PromptTemplate
): PromptTemplate {
  const existing = getDb()
    .prepare('SELECT user_id FROM prompts WHERE id = ?')
    .get(prompt.id) as { user_id: string } | undefined;
  if (existing && existing.user_id !== userId) {
    throw new Error('Forbidden');
  }

  getDb()
    .prepare(
      `INSERT INTO prompts (id, user_id, title, tag, content, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         tag = excluded.tag,
         content = excluded.content`
    )
    .run(prompt.id, userId, prompt.title, prompt.tag, prompt.content, prompt.createdAt);

  return prompt;
}

export function deleteUserPromptTemplate(userId: string, id: string): void {
  getDb().prepare('DELETE FROM prompts WHERE id = ? AND user_id = ?').run(id, userId);
}

/* ------------------------ Subscriptions & Daily Usage ----------------------- */

export interface SubscriptionRawRecord extends UserSubscriptionSummary {
  userId: string;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  updatedAt: string;
}

export function getUtcDateKey(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function getUserSubscriptionRaw(userId: string): SubscriptionRawRecord | null {
  const row = getDb()
    .prepare(
      `SELECT user_id, plan, status, stripe_customer_id, stripe_subscription_id,
              current_period_end, manual_grant_reason, updated_at
       FROM subscriptions WHERE user_id = ?`
    )
    .get(userId) as
    | {
        user_id: string;
        plan: PlanId;
        status: SubscriptionStatus;
        stripe_customer_id: string | null;
        stripe_subscription_id: string | null;
        current_period_end: string | null;
        manual_grant_reason: string | null;
        updated_at: string;
      }
    | undefined;

  if (!row) return null;
  return {
    userId: row.user_id,
    plan: row.plan,
    status: row.status,
    stripeCustomerId: row.stripe_customer_id,
    stripeSubscriptionId: row.stripe_subscription_id,
    currentPeriodEnd: row.current_period_end,
    manualGrantReason: row.manual_grant_reason,
    updatedAt: row.updated_at,
  };
}

export function getUserEffectivePlan(userId: string): UserSubscriptionSummary & {
  hasStripeCustomer: boolean;
} {
  const raw = getUserSubscriptionRaw(userId);
  if (!raw) {
    return {
      plan: 'free',
      status: 'free',
      currentPeriodEnd: null,
      manualGrantReason: null,
      hasStripeCustomer: false,
    };
  }
  const activePro =
    raw.plan === 'pro' && (raw.status === 'active' || raw.status === 'trialing');
  return {
    plan: activePro ? 'pro' : 'free',
    status: raw.status,
    currentPeriodEnd: raw.currentPeriodEnd,
    manualGrantReason: raw.manualGrantReason ?? null,
    hasStripeCustomer: Boolean(raw.stripeCustomerId),
  };
}

export function upsertUserSubscription(opts: {
  userId: string;
  plan: PlanId;
  status: SubscriptionStatus;
  stripeCustomerId?: string | null;
  stripeSubscriptionId?: string | null;
  currentPeriodEnd?: string | null;
  manualGrantReason?: string | null;
}): void {
  const existing = getUserSubscriptionRaw(opts.userId);
  const nowIso = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO subscriptions (
         user_id, plan, status, stripe_customer_id, stripe_subscription_id,
         current_period_end, manual_grant_reason, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         plan = excluded.plan,
         status = excluded.status,
         stripe_customer_id = excluded.stripe_customer_id,
         stripe_subscription_id = excluded.stripe_subscription_id,
         current_period_end = excluded.current_period_end,
         manual_grant_reason = excluded.manual_grant_reason,
         updated_at = excluded.updated_at`
    )
    .run(
      opts.userId,
      opts.plan,
      opts.status,
      opts.stripeCustomerId !== undefined
        ? opts.stripeCustomerId
        : (existing?.stripeCustomerId ?? null),
      opts.stripeSubscriptionId !== undefined
        ? opts.stripeSubscriptionId
        : (existing?.stripeSubscriptionId ?? null),
      opts.currentPeriodEnd !== undefined
        ? opts.currentPeriodEnd
        : (existing?.currentPeriodEnd ?? null),
      opts.manualGrantReason !== undefined
        ? opts.manualGrantReason
        : (existing?.manualGrantReason ?? null),
      nowIso
    );
}

export function findUserIdByStripeIdentifiers(
  customerId?: string | null,
  subscriptionId?: string | null
): string | null {
  const db = getDb();
  if (subscriptionId) {
    const bySub = db
      .prepare('SELECT user_id FROM subscriptions WHERE stripe_subscription_id = ?')
      .get(subscriptionId) as { user_id: string } | undefined;
    if (bySub) return bySub.user_id;
  }
  if (customerId) {
    const byCust = db
      .prepare('SELECT user_id FROM subscriptions WHERE stripe_customer_id = ?')
      .get(customerId) as { user_id: string } | undefined;
    if (byCust) return byCust.user_id;
  }
  return null;
}

export function recordStripeWebhookEventIfNew(eventId: string, eventType: string): boolean {
  const res = getDb()
    .prepare(
      `INSERT OR IGNORE INTO stripe_webhook_events (event_id, event_type, processed_at)
       VALUES (?, ?, ?)`
    )
    .run(eventId, eventType, new Date().toISOString());
  return res.changes > 0;
}

export function getUserDailyUsage(userId: string, dateKey: string = getUtcDateKey()): number {
  const row = getDb()
    .prepare('SELECT message_count FROM usage WHERE user_id = ? AND date = ?')
    .get(userId, dateKey) as { message_count: number } | undefined;
  return row?.message_count ?? 0;
}

export function checkUserDailyQuota(
  userId: string,
  dateKey: string = getUtcDateKey()
): { allowed: boolean; usageToday: number; dailyLimit: number; plan: PlanId } {
  const sub = getUserEffectivePlan(userId);
  const dailyLimit = getServerPlanLimit(sub.plan);
  const usageToday = getUserDailyUsage(userId, dateKey);
  return {
    allowed: usageToday < dailyLimit,
    usageToday,
    dailyLimit,
    plan: sub.plan,
  };
}

export function consumeUserDailyMessageQuota(
  userId: string,
  dateKey: string = getUtcDateKey()
): { allowed: boolean; usageToday: number; dailyLimit: number; plan: PlanId } {
  const db = getDb();
  const tx = db.transaction(() => {
    const sub = getUserEffectivePlan(userId);
    const dailyLimit = getServerPlanLimit(sub.plan);
    const current = getUserDailyUsage(userId, dateKey);
    if (current >= dailyLimit) {
      return {
        allowed: false,
        usageToday: current,
        dailyLimit,
        plan: sub.plan,
      };
    }
    db.prepare(
      `INSERT INTO usage (user_id, date, message_count)
       VALUES (?, ?, 1)
       ON CONFLICT(user_id, date) DO UPDATE SET
         message_count = message_count + 1`
    ).run(userId, dateKey);
    return {
      allowed: true,
      usageToday: current + 1,
      dailyLimit,
      plan: sub.plan,
    };
  });
  return tx();
}

