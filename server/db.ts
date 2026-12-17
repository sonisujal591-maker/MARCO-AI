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

    CREATE TABLE IF NOT EXISTS provider_credentials (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider_id TEXT NOT NULL,
      category TEXT NOT NULL,
      encrypted_api_key TEXT NOT NULL,
      key_hint TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'connected' CHECK(status IN ('connected', 'error', 'disconnected')),
      last_error TEXT,
      last_verified_at TEXT,
      capabilities_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, provider_id)
    );

    CREATE TABLE IF NOT EXISTS provider_models (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider_id TEXT NOT NULL,
      raw_model_id TEXT NOT NULL,
      display_name TEXT NOT NULL,
      category TEXT NOT NULL,
      capability TEXT NOT NULL,
      endpoint TEXT NOT NULL,
      supported_modes_json TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS system_owner_config (
      id TEXT PRIMARY KEY DEFAULT 'default',
      owner_user_id TEXT,
      owner_email TEXT,
      bound_at TEXT
    );
  `);

  // Migrate subscriptions table if it still has the old CHECK(plan IN ('free', 'pro')) constraint
  const subSqlRow = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'subscriptions'")
    .get() as { sql?: string } | undefined;
  if (subSqlRow?.sql && subSqlRow.sql.includes("CHECK(plan IN ('free', 'pro'))")) {
    db.transaction(() => {
      db.exec(`
        CREATE TABLE subscriptions_new (
          user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          plan TEXT NOT NULL DEFAULT 'free',
          status TEXT NOT NULL DEFAULT 'free',
          billing_cycle TEXT NOT NULL DEFAULT 'monthly',
          stripe_customer_id TEXT,
          stripe_subscription_id TEXT,
          razorpay_customer_id TEXT,
          razorpay_subscription_id TEXT,
          razorpay_plan_id TEXT,
          current_period_start TEXT,
          current_period_end TEXT,
          cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
          grace_period_end TEXT,
          last_payment_error TEXT,
          manual_grant_reason TEXT,
          updated_at TEXT NOT NULL
        );
        INSERT INTO subscriptions_new (
          user_id, plan, status, stripe_customer_id, stripe_subscription_id,
          current_period_end, manual_grant_reason, updated_at
        )
        SELECT user_id, plan, status, stripe_customer_id, stripe_subscription_id,
               current_period_end, manual_grant_reason, updated_at
        FROM subscriptions;
        DROP TABLE subscriptions;
        ALTER TABLE subscriptions_new RENAME TO subscriptions;
      `);
    })();
  } else {
    if (!hasColumn(db, 'subscriptions', 'billing_cycle')) {
      db.exec("ALTER TABLE subscriptions ADD COLUMN billing_cycle TEXT NOT NULL DEFAULT 'monthly'");
    }
    if (!hasColumn(db, 'subscriptions', 'razorpay_customer_id')) {
      db.exec('ALTER TABLE subscriptions ADD COLUMN razorpay_customer_id TEXT');
    }
    if (!hasColumn(db, 'subscriptions', 'razorpay_subscription_id')) {
      db.exec('ALTER TABLE subscriptions ADD COLUMN razorpay_subscription_id TEXT');
    }
    if (!hasColumn(db, 'subscriptions', 'razorpay_plan_id')) {
      db.exec('ALTER TABLE subscriptions ADD COLUMN razorpay_plan_id TEXT');
    }
    if (!hasColumn(db, 'subscriptions', 'current_period_start')) {
      db.exec('ALTER TABLE subscriptions ADD COLUMN current_period_start TEXT');
    }
    if (!hasColumn(db, 'subscriptions', 'cancel_at_period_end')) {
      db.exec('ALTER TABLE subscriptions ADD COLUMN cancel_at_period_end INTEGER NOT NULL DEFAULT 0');
    }
    if (!hasColumn(db, 'subscriptions', 'grace_period_end')) {
      db.exec('ALTER TABLE subscriptions ADD COLUMN grace_period_end TEXT');
    }
    if (!hasColumn(db, 'subscriptions', 'last_payment_error')) {
      db.exec('ALTER TABLE subscriptions ADD COLUMN last_payment_error TEXT');
    }
  }

  // Normalized Pricing, Credits, Razorpay Orders/Payments/Webhooks, Coupons & GST Invoices
  db.exec(`
    CREATE TABLE IF NOT EXISTS plans (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      name_gu TEXT NOT NULL DEFAULT '',
      tagline TEXT NOT NULL DEFAULT '',
      monthly_price_inr_paise INTEGER NOT NULL DEFAULT 0,
      yearly_price_inr_paise INTEGER NOT NULL DEFAULT 0,
      monthly_discount_pct INTEGER NOT NULL DEFAULT 0,
      yearly_discount_pct INTEGER NOT NULL DEFAULT 20,
      monthly_credits INTEGER NOT NULL DEFAULT 0,
      daily_message_limit INTEGER NOT NULL DEFAULT 50,
      max_upload_bytes INTEGER NOT NULL DEFAULT 5242880,
      image_limit_monthly INTEGER NOT NULL DEFAULT 0,
      video_limit_monthly INTEGER NOT NULL DEFAULT 0,
      model_categories_json TEXT NOT NULL DEFAULT '["basic_chat"]',
      max_image_resolution TEXT NOT NULL DEFAULT '1024x1024',
      max_video_duration_sec INTEGER NOT NULL DEFAULT 0,
      storage_limit_mb INTEGER NOT NULL DEFAULT 250,
      priority_queue INTEGER NOT NULL DEFAULT 0,
      commercial_rights INTEGER NOT NULL DEFAULT 0,
      support_level TEXT NOT NULL DEFAULT 'Community',
      razorpay_monthly_plan_id TEXT,
      razorpay_yearly_plan_id TEXT,
      is_recommended INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS plan_features (
      id TEXT PRIMARY KEY,
      plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      label_gu TEXT,
      comparison_key TEXT,
      comparison_value TEXT,
      included INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS credit_wallets (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      available_credits INTEGER NOT NULL DEFAULT 0,
      reserved_credits INTEGER NOT NULL DEFAULT 0,
      used_credits INTEGER NOT NULL DEFAULT 0,
      lifetime_granted INTEGER NOT NULL DEFAULT 0,
      cycle_start TEXT,
      cycle_end TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS credit_transactions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK(kind IN ('grant','renewal','reserve','settle','refund','deduct','admin_adjust','expire')),
      amount INTEGER NOT NULL,
      balance_after INTEGER NOT NULL,
      feature_type TEXT,
      model_id TEXT,
      idempotency_key TEXT UNIQUE,
      reference_id TEXT,
      description TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS model_credit_rates (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL CHECK(category IN ('basic_chat','advanced_chat','image','video')),
      model_pattern TEXT NOT NULL,
      display_name TEXT NOT NULL,
      credits_per_unit INTEGER NOT NULL,
      duration_multiplier_json TEXT NOT NULL DEFAULT '{"5":1,"10":2}',
      enabled INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS coupons (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE COLLATE NOCASE,
      discount_type TEXT NOT NULL CHECK(discount_type IN ('percentage','fixed_inr')),
      discount_value INTEGER NOT NULL,
      applicable_plans_json TEXT NOT NULL DEFAULT '[]',
      first_purchase_only INTEGER NOT NULL DEFAULT 0,
      max_redemptions INTEGER,
      redeemed_count INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payment_orders (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      plan_id TEXT NOT NULL REFERENCES plans(id),
      billing_cycle TEXT NOT NULL CHECK(billing_cycle IN ('monthly','yearly')),
      gateway TEXT NOT NULL DEFAULT 'razorpay',
      razorpay_order_id TEXT UNIQUE,
      razorpay_subscription_id TEXT,
      coupon_code TEXT,
      subtotal_paise INTEGER NOT NULL,
      discount_paise INTEGER NOT NULL DEFAULT 0,
      taxable_paise INTEGER NOT NULL,
      gst_rate_pct REAL NOT NULL DEFAULT 18,
      gst_paise INTEGER NOT NULL DEFAULT 0,
      total_paise INTEGER NOT NULL,
      currency TEXT NOT NULL DEFAULT 'INR',
      recurring_consent INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'created' CHECK(status IN ('created','pending','paid','failed','refunded','canceled')),
      failure_reason TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL REFERENCES payment_orders(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      plan_id TEXT NOT NULL,
      billing_cycle TEXT NOT NULL,
      razorpay_payment_id TEXT UNIQUE,
      razorpay_order_id TEXT,
      razorpay_subscription_id TEXT,
      razorpay_signature TEXT,
      method TEXT,
      method_details TEXT,
      amount_paise INTEGER NOT NULL,
      currency TEXT NOT NULL DEFAULT 'INR',
      status TEXT NOT NULL CHECK(status IN ('captured','authorized','failed','refunded')),
      refund_id TEXT,
      refund_amount_paise INTEGER NOT NULL DEFAULT 0,
      refund_reason TEXT,
      refunded_at TEXT,
      failure_reason TEXT,
      verified_via TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS invoices (
      id TEXT PRIMARY KEY,
      invoice_number TEXT NOT NULL UNIQUE,
      payment_id TEXT NOT NULL UNIQUE REFERENCES payments(id) ON DELETE CASCADE,
      order_id TEXT NOT NULL REFERENCES payment_orders(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      customer_name TEXT NOT NULL,
      customer_email TEXT NOT NULL,
      customer_gstin TEXT,
      customer_state TEXT,
      plan_name TEXT NOT NULL,
      billing_cycle TEXT NOT NULL,
      subtotal_paise INTEGER NOT NULL,
      discount_paise INTEGER NOT NULL DEFAULT 0,
      taxable_paise INTEGER NOT NULL,
      cgst_paise INTEGER NOT NULL DEFAULT 0,
      sgst_paise INTEGER NOT NULL DEFAULT 0,
      igst_paise INTEGER NOT NULL DEFAULT 0,
      total_paise INTEGER NOT NULL,
      currency TEXT NOT NULL DEFAULT 'INR',
      business_snapshot_json TEXT NOT NULL,
      issued_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS webhook_events (
      id TEXT PRIMARY KEY,
      gateway TEXT NOT NULL DEFAULT 'razorpay',
      event_id TEXT NOT NULL UNIQUE,
      event_type TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      processed_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'processed'
    );

    CREATE TABLE IF NOT EXISTS payment_settings (
      id TEXT PRIMARY KEY,
      gateway TEXT NOT NULL DEFAULT 'razorpay',
      mode TEXT NOT NULL DEFAULT 'test' CHECK(mode IN ('test','live')),
      razorpay_key_id TEXT,
      encrypted_key_secret TEXT,
      encrypted_webhook_secret TEXT,
      recurring_enabled INTEGER NOT NULL DEFAULT 1,
      last_verified_at TEXT,
      last_error TEXT,
      promo_badge_enabled INTEGER NOT NULL DEFAULT 0,
      promo_badge_text TEXT NOT NULL DEFAULT 'Annual Plans Save 20%',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS gst_settings (
      id TEXT PRIMARY KEY,
      business_name TEXT NOT NULL,
      business_address TEXT NOT NULL,
      gstin TEXT NOT NULL,
      state_code TEXT NOT NULL DEFAULT '24',
      gst_rate_pct REAL NOT NULL DEFAULT 18,
      invoice_prefix TEXT NOT NULL DEFAULT 'MARCO-INV',
      next_sequence INTEGER NOT NULL DEFAULT 1001,
      updated_at TEXT NOT NULL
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

  // Migrate legacy global provider_credentials & provider_models to per-user ownership
  if (!hasColumn(db, 'provider_credentials', 'user_id')) {
    const firstAdmin = db
      .prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1")
      .get() as { id: string } | undefined;

    db.transaction(() => {
      db.exec(`
        CREATE TABLE provider_credentials_new (
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          provider_id TEXT NOT NULL,
          category TEXT NOT NULL,
          encrypted_api_key TEXT NOT NULL,
          key_hint TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'connected' CHECK(status IN ('connected', 'error', 'disconnected')),
          last_error TEXT,
          last_verified_at TEXT,
          capabilities_json TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (user_id, provider_id)
        );
      `);
      if (firstAdmin?.id) {
        db.prepare(
          `INSERT INTO provider_credentials_new (
            user_id, provider_id, category, encrypted_api_key, key_hint,
            status, last_error, last_verified_at, capabilities_json, updated_at
          )
          SELECT ?, provider_id, category, encrypted_api_key, key_hint,
                 status, last_error, last_verified_at, capabilities_json, updated_at
          FROM provider_credentials`
        ).run(firstAdmin.id);
      }
      db.exec('DROP TABLE provider_credentials;');
      db.exec('ALTER TABLE provider_credentials_new RENAME TO provider_credentials;');
    })();
  }

  if (!hasColumn(db, 'provider_models', 'user_id')) {
    const firstAdmin = db
      .prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1")
      .get() as { id: string } | undefined;

    db.transaction(() => {
      db.exec(`
        CREATE TABLE provider_models_new (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          provider_id TEXT NOT NULL,
          raw_model_id TEXT NOT NULL,
          display_name TEXT NOT NULL,
          category TEXT NOT NULL,
          capability TEXT NOT NULL,
          endpoint TEXT NOT NULL,
          supported_modes_json TEXT NOT NULL,
          enabled INTEGER NOT NULL DEFAULT 1,
          is_default INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
      if (firstAdmin?.id) {
        db.prepare(
          `INSERT INTO provider_models_new (
            id, user_id, provider_id, raw_model_id, display_name, category, capability,
            endpoint, supported_modes_json, enabled, is_default, created_at, updated_at
          )
          SELECT ? || ':' || provider_id || ':' || raw_model_id, ?, provider_id, raw_model_id,
                 display_name, category, capability, endpoint, supported_modes_json,
                 enabled, is_default, created_at, updated_at
          FROM provider_models`
        ).run(firstAdmin.id, firstAdmin.id);
      }
      db.exec('DROP TABLE provider_models;');
      db.exec('ALTER TABLE provider_models_new RENAME TO provider_models;');
    })();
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
    CREATE INDEX IF NOT EXISTS idx_provider_models_user_provider
      ON provider_models(user_id, provider_id);
    CREATE INDEX IF NOT EXISTS idx_credit_txns_user
      ON credit_transactions(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_payment_orders_user
      ON payment_orders(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_payments_user
      ON payments(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_invoices_user
      ON invoices(user_id, issued_at);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires
      ON sessions(expires_at);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_created
      ON audit_logs(created_at);
    CREATE INDEX IF NOT EXISTS idx_webhook_events_processed
      ON webhook_events(processed_at);
  `);

  seedBillingDefaults(db);
}

function seedBillingDefaults(db: Database.Database): void {
  const nowIso = new Date().toISOString();

  const existingPlanCount = (
    db.prepare('SELECT COUNT(*) as c FROM plans').get() as { c: number }
  ).c;

  if (existingPlanCount === 0) {
    const insertPlan = db.prepare(`
      INSERT OR IGNORE INTO plans (
        id, slug, name, name_gu, tagline, monthly_price_inr_paise, yearly_price_inr_paise,
        monthly_discount_pct, yearly_discount_pct, monthly_credits, daily_message_limit,
        max_upload_bytes, image_limit_monthly, video_limit_monthly, model_categories_json,
        max_image_resolution, max_video_duration_sec, storage_limit_mb, priority_queue,
        commercial_rights, support_level, is_recommended, enabled, sort_order, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertPlan.run(
      'free', 'free', 'Free', 'ફ્રી', 'Starter workspace with your own connected API keys',
      0, 0, 0, 0, 100, 50, 5 * 1024 * 1024, 0, 0, JSON.stringify(['basic_chat']),
      'BYOK Only', 0, 250, 0, 0, 'Community', 0, 1, 0, nowIso, nowIso
    );
    insertPlan.run(
      'basic', 'basic', 'Basic', 'બેસિક', 'For solo creators building daily chats and AI visuals',
      49900, 479000, 0, 20, 1000, 400, 10 * 1024 * 1024, 120, 15, JSON.stringify(['basic_chat', 'image']),
      '1024x1024 HD', 5, 2048, 0, 0, 'Email Support', 0, 1, 1, nowIso, nowIso
    );
    insertPlan.run(
      'pro', 'pro', 'Pro', 'પ્રો', 'For power creators scaling AI video, images & reasoning',
      149900, 1439000, 0, 20, 5000, 1500, 20 * 1024 * 1024, 600, 80, JSON.stringify(['basic_chat', 'advanced_chat', 'image', 'video']),
      '1792x1024 2K', 10, 10240, 1, 1, 'Priority Support', 1, 1, 2, nowIso, nowIso
    );
    insertPlan.run(
      'ultra', 'ultra', 'Ultra', 'અલ્ટ્રા', 'High-volume production credits for studios and agencies',
      349900, 3359000, 0, 20, 15000, 5000, 20 * 1024 * 1024, 1800, 250, JSON.stringify(['basic_chat', 'advanced_chat', 'image', 'video']),
      '4K / Max Provider Res', 10, 51200, 1, 1, 'Dedicated Concierge', 0, 1, 3, nowIso, nowIso
    );

    const insertFeat = db.prepare(`
      INSERT OR IGNORE INTO plan_features (id, plan_id, label, label_gu, comparison_key, comparison_value, included, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const featureMatrix: Array<{
      key: string;
      values: Record<'basic' | 'pro' | 'ultra', string>;
      labels: Record<'basic' | 'pro' | 'ultra', string>;
    }> = [
      {
        key: 'chat_access',
        values: { basic: 'Standard Chat', pro: 'All Chat + Web Search', ultra: 'All Chat + Web Search' },
        labels: { basic: 'Standard multi-model chat access', pro: 'Full chat access + live web search', ultra: 'Full chat access + live web search' },
      },
      {
        key: 'premium_models',
        values: { basic: 'Standard Models', pro: 'Reasoning + Vision Models', ultra: 'All Frontier & Flagship Models' },
        labels: { basic: 'Standard chat models included', pro: 'Premium reasoning & vision models', ultra: 'All flagship reasoning & vision models' },
      },
      {
        key: 'image_gen',
        values: { basic: 'Up to 120 / month', pro: 'Up to 600 / month', ultra: 'Up to 1,800 / month' },
        labels: { basic: 'Up to 120 AI images/mo', pro: 'Up to 600 AI images/mo', ultra: 'Up to 1,800 AI images/mo' },
      },
      {
        key: 'video_gen',
        values: { basic: 'Up to 15 / month', pro: 'Up to 80 / month', ultra: 'Up to 250 / month' },
        labels: { basic: 'Up to 15 short AI videos/mo', pro: 'Up to 80 AI videos/mo', ultra: 'Up to 250 AI videos/mo' },
      },
      {
        key: 'video_models',
        values: { basic: 'Standard Video (5s)', pro: 'Kling, Wan, Minimax (HD)', ultra: 'All Video Studio Models (4K/HD)' },
        labels: { basic: 'Standard video models', pro: 'Pro video models (Kling, Wan, Minimax)', ultra: 'All Video Studio engines enabled' },
      },
      {
        key: 'image_res',
        values: { basic: '1024x1024 HD', pro: '1792x1024 2K', ultra: '4K / Max Provider Res' },
        labels: { basic: '1024x1024 HD image output', pro: '1792x1024 2K image output', ultra: 'Up to 4K max resolution output' },
      },
      {
        key: 'video_duration',
        values: { basic: 'Up to 5 sec', pro: 'Up to 10 sec', ultra: 'Up to 10 sec HD' },
        labels: { basic: '5s video generation length', pro: '10s video generation length', ultra: '10s HD video generation length' },
      },
      {
        key: 'monthly_credits',
        values: { basic: '1,000 Credits', pro: '5,000 Credits', ultra: '15,000 Credits' },
        labels: { basic: '1,000 AI Credits / month', pro: '5,000 AI Credits / month', ultra: '15,000 AI Credits / month' },
      },
      {
        key: 'priority',
        values: { basic: 'Standard Queue', pro: 'Priority Processing', ultra: 'Fastest Dedicated Lane' },
        labels: { basic: 'Standard generation queue', pro: 'Priority generation queue', ultra: 'Fastest priority lane' },
      },
      {
        key: 'history',
        values: { basic: '90 Days Synced', pro: '1 Year Synced', ultra: 'Full Account History' },
        labels: { basic: '90-day synced chat & media history', pro: '1-year synced workspace history', ultra: 'Full synced workspace history' },
      },
      {
        key: 'storage',
        values: { basic: '2 GB', pro: '10 GB', ultra: '50 GB' },
        labels: { basic: '2 GB project & file storage', pro: '10 GB project & file storage', ultra: '50 GB project & file storage' },
      },
      {
        key: 'commercial',
        values: { basic: 'Personal Use', pro: 'Commercial Rights', ultra: 'Agency Commercial Rights' },
        labels: { basic: 'Personal & creator usage', pro: 'Commercial usage rights included', ultra: 'Full agency commercial rights' },
      },
      {
        key: 'support',
        values: { basic: 'Email Support', pro: 'Priority Support', ultra: 'Dedicated Concierge' },
        labels: { basic: 'Email support', pro: 'Priority support', ultra: 'Dedicated concierge support' },
      },
    ];

    featureMatrix.forEach((row, idx) => {
      (['basic', 'pro', 'ultra'] as const).forEach((pid) => {
        insertFeat.run(
          `feat-${pid}-${row.key}`,
          pid,
          row.labels[pid],
          row.labels[pid],
          row.key,
          row.values[pid],
          1,
          idx
        );
      });
    });
  }

  const rateCount = (
    db.prepare('SELECT COUNT(*) as c FROM model_credit_rates').get() as { c: number }
  ).c;
  if (rateCount === 0) {
    const insertRate = db.prepare(`
      INSERT OR IGNORE INTO model_credit_rates (
        id, category, model_pattern, display_name, credits_per_unit, duration_multiplier_json, enabled, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 1, ?)
    `);
    insertRate.run('rate-basic-chat', 'basic_chat', 'default', 'Standard Chat Message', 1, '{"5":1,"10":1}', nowIso);
    insertRate.run('rate-adv-chat', 'advanced_chat', 'reasoning|gpt-4|claude-3|claude-sonnet-4|gemini-2.5-pro|o1|o3', 'Advanced Reasoning / Vision Chat', 3, '{"5":1,"10":1}', nowIso);
    insertRate.run('rate-image-std', 'image', 'default', 'AI Image Generation', 8, '{"5":1,"10":1}', nowIso);
    insertRate.run('rate-video-std', 'video', 'default', 'AI Video Generation (5s base)', 40, '{"5":1,"10":2}', nowIso);
  }

  db.prepare(`
    INSERT OR IGNORE INTO payment_settings (
      id, gateway, mode, razorpay_key_id, encrypted_key_secret, encrypted_webhook_secret,
      recurring_enabled, promo_badge_enabled, promo_badge_text, updated_at
    ) VALUES ('default', 'razorpay', 'test', '', '', '', 1, 1, 'Launch Offer: Save 20% on Annual Plans', ?)
  `).run(nowIso);

  db.prepare(`
    INSERT OR IGNORE INTO gst_settings (
      id, business_name, business_address, gstin, state_code, gst_rate_pct, invoice_prefix, next_sequence, updated_at
    ) VALUES ('default', 'MARCO AI Studio', 'Ahmedabad, Gujarat, India', '24AABCM0000A1Z5', '24', 18, 'MARCO-INV', 1001, ?)
  `).run(nowIso);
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
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');
  db.pragma('cache_size = -16000');
  db.pragma('temp_store = MEMORY');
  runAdditiveMigrations(db);

  dbInstance = db;
  currentDbPath = dbPath;
  return db;
}

export function closeMarcoDb(): void {
  if (dbInstance) {
    try {
      dbInstance.pragma('wal_checkpoint(TRUNCATE)');
    } catch {
      // Ignore checkpoint error on read-only/closing db
    }
    try {
      dbInstance.close();
    } catch {
      // Ignore
    }
    dbInstance = null;
    currentDbPath = null;
  }
}
