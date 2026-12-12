import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

let dbInstance: Database.Database | null = null;
let currentDbPath: string | null = null;

function resolveDbPath(): string {
  const configured = process.env.MARCO_DB_PATH?.trim();
  if (configured) {
    return path.resolve(configured);
  }
  return path.resolve(process.cwd(), 'data', 'marco.sqlite');
}

function hasColumn(db: Database.Database, table: string, column: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return cols.some((c) => c.name === column);
}

function runAdditiveMigrations(db: Database.Database): void {
  // Base tables preserved identically + non-destructive CREATE IF NOT EXISTS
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

    CREATE TABLE IF NOT EXISTS usage (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      date TEXT NOT NULL,
      message_count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, date)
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

    CREATE TABLE IF NOT EXISTS otp_challenges (
      id TEXT PRIMARY KEY,
      channel TEXT NOT NULL CHECK(channel IN ('sms', 'email')),
      purpose TEXT NOT NULL CHECK(purpose IN ('signup', 'login', 'reset_password', 'verify_phone')),
      target TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 5,
      last_sent_at INTEGER NOT NULL,
      consumed_at INTEGER,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS otp_action_tokens (
      token_hash TEXT PRIMARY KEY,
      channel TEXT NOT NULL CHECK(channel IN ('sms', 'email')),
      purpose TEXT NOT NULL,
      target TEXT NOT NULL,
      user_id TEXT,
      expires_at INTEGER NOT NULL,
      consumed_at INTEGER,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payment_transactions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      order_id TEXT NOT NULL,
      plan TEXT NOT NULL,
      billing_cycle TEXT NOT NULL,
      amount_cents INTEGER NOT NULL,
      currency TEXT NOT NULL,
      gateway TEXT NOT NULL,
      payment_method TEXT NOT NULL,
      payment_details_masked TEXT,
      status TEXT NOT NULL,
      receipt_number TEXT,
      failure_reason TEXT,
      created_at TEXT NOT NULL,
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS app_config (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS video_generations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      prompt TEXT NOT NULL,
      negative_prompt TEXT,
      model_id TEXT NOT NULL,
      video_url TEXT NOT NULL,
      image_url TEXT,
      aspect_ratio TEXT,
      duration TEXT,
      created_at TEXT NOT NULL
    );
  `);

  // Safe additive column migrations on existing users table (never drops or resets existing data)
  if (!hasColumn(db, 'users', 'name')) {
    db.exec('ALTER TABLE users ADD COLUMN name TEXT');
  }
  if (!hasColumn(db, 'users', 'phone_e164')) {
    db.exec('ALTER TABLE users ADD COLUMN phone_e164 TEXT');
  }
  if (!hasColumn(db, 'users', 'phone_verified')) {
    db.exec('ALTER TABLE users ADD COLUMN phone_verified INTEGER NOT NULL DEFAULT 0');
  }
  if (!hasColumn(db, 'users', 'email_verified')) {
    db.exec('ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0');
  }
  if (!hasColumn(db, 'users', 'auth_provider')) {
    db.exec("ALTER TABLE users ADD COLUMN auth_provider TEXT NOT NULL DEFAULT 'password'");
  }
  if (!hasColumn(db, 'users', 'google_sub')) {
    db.exec('ALTER TABLE users ADD COLUMN google_sub TEXT');
  }

  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_phone_e164
      ON users(phone_e164)
      WHERE phone_e164 IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub
      ON users(google_sub)
      WHERE google_sub IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_otp_target_purpose
      ON otp_challenges(channel, purpose, target);
    CREATE INDEX IF NOT EXISTS idx_conversations_user
      ON conversations(user_id, updated_at);
    CREATE INDEX IF NOT EXISTS idx_sessions_user
      ON sessions(user_id);
  `);
}

export function getMarcoDb(): Database.Database {
  const dbPath = resolveDbPath();
  if (dbInstance && currentDbPath === dbPath) {
    return dbInstance;
  }

  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // Ignore close error
    }
    dbInstance = null;
  }

  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  runAdditiveMigrations(db);

  dbInstance = db;
  currentDbPath = dbPath;
  return db;
}

export function closeMarcoDb(): void {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // Ignore
    }
    dbInstance = null;
    currentDbPath = null;
  }
}
