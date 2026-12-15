import crypto from 'node:crypto';
import type { CreditTransactionRecord, CreditWalletSummary, ModelCreditRateRecord } from '../shared/types';
import { ensureCreditWalletRow } from './auth';
import { ProviderFriendlyError } from './adapters/types';
import { getMarcoDb } from './db';

interface DbCreditRateRow {
  id: string;
  category: 'basic_chat' | 'advanced_chat' | 'image' | 'video';
  model_pattern: string;
  display_name: string;
  credits_per_unit: number;
  duration_multiplier_json: string;
  enabled: number;
  updated_at: string;
}

export function listModelCreditRates(): ModelCreditRateRecord[] {
  const db = getMarcoDb();
  const rows = db
    .prepare(
      `SELECT id, category, model_pattern, display_name, credits_per_unit, duration_multiplier_json, enabled, updated_at
       FROM model_credit_rates ORDER BY category ASC, id ASC`
    )
    .all() as DbCreditRateRow[];

  return rows.map((r) => {
    let multipliers: Record<string, number> = { '5': 1, '10': 2 };
    try {
      multipliers = JSON.parse(r.duration_multiplier_json) as Record<string, number>;
    } catch {
      multipliers = { '5': 1, '10': 2 };
    }
    return {
      id: r.id,
      category: r.category,
      modelPattern: r.model_pattern,
      displayName: r.display_name,
      creditsPerUnit: r.credits_per_unit,
      durationMultipliers: multipliers,
      enabled: Boolean(r.enabled),
      updatedAt: r.updated_at,
    };
  });
}

export function isAdvancedChatModel(modelId?: string): boolean {
  if (!modelId) return false;
  if (/(mini|nano|flash|haiku|lite|fast)/i.test(modelId)) return false;
  return /(reasoning|gpt-4|gpt-5|o1|o3|o4|claude-3|claude-sonnet-4|claude-opus-4|gemini-2\.5-pro|deepseek-r1)/i.test(
    modelId
  );
}

export function resolveCreditsRequired(opts: {
  featureType: 'chat' | 'image' | 'video';
  modelId?: string;
  durationSec?: number | string;
}): number {
  const rates = listModelCreditRates().filter((r) => r.enabled);
  const model = (opts.modelId || '').toLowerCase();

  let targetCategory: ModelCreditRateRecord['category'];
  if (opts.featureType === 'image') {
    targetCategory = 'image';
  } else if (opts.featureType === 'video') {
    targetCategory = 'video';
  } else {
    targetCategory = isAdvancedChatModel(model) ? 'advanced_chat' : 'basic_chat';
  }

  const categoryRates = rates.filter((r) => r.category === targetCategory);
  // Prefer specific non-default regex pattern match first
  const specific = categoryRates.find((r) => {
    if (!r.modelPattern || r.modelPattern === 'default') return false;
    try {
      return new RegExp(r.modelPattern, 'i').test(model);
    } catch {
      return model.includes(r.modelPattern.toLowerCase());
    }
  });

  const matched =
    specific ||
    categoryRates.find((r) => r.modelPattern === 'default') ||
    categoryRates[0];

  const base = matched?.creditsPerUnit ?? (opts.featureType === 'video' ? 40 : opts.featureType === 'image' ? 8 : targetCategory === 'advanced_chat' ? 3 : 1);

  if (opts.featureType === 'video') {
    const durKey = String(opts.durationSec || '5');
    const mult = matched?.durationMultipliers?.[durKey] ?? (Number(durKey) >= 10 ? 2 : 1);
    return Math.max(1, Math.round(base * mult));
  }

  return Math.max(1, base);
}

export function getCreditWallet(userId: string): CreditWalletSummary {
  return ensureCreditWalletRow(userId);
}

export function assertHasCredits(userId: string, requiredCredits: number): CreditWalletSummary {
  const wallet = ensureCreditWalletRow(userId);
  if (wallet.remainingCredits < requiredCredits) {
    throw new ProviderFriendlyError(
      `Insufficient AI credits (${wallet.remainingCredits} available, ${requiredCredits} required). Upgrade your plan on /pricing or top up credits to continue.`,
      {
        code: 'INSUFFICIENT_CREDITS',
        statusCode: 402,
      }
    );
  }
  return wallet;
}

export function deductCreditsIdempotent(opts: {
  userId: string;
  amount: number;
  featureType: 'chat' | 'image' | 'video';
  modelId?: string;
  idempotencyKey: string;
  referenceId?: string;
  description: string;
}): { deducted: boolean; wallet: CreditWalletSummary } {
  const db = getMarcoDb();
  ensureCreditWalletRow(opts.userId);
  const nowIso = new Date().toISOString();

  const tx = db.transaction(() => {
    const existingTxn = db
      .prepare('SELECT id FROM credit_transactions WHERE idempotency_key = ?')
      .get(opts.idempotencyKey) as { id: string } | undefined;
    if (existingTxn) {
      return { deducted: false, wallet: ensureCreditWalletRow(opts.userId) };
    }

    const row = db
      .prepare('SELECT available_credits, reserved_credits, used_credits FROM credit_wallets WHERE user_id = ?')
      .get(opts.userId) as { available_credits: number; reserved_credits: number; used_credits: number };

    const remaining = Math.max(0, row.available_credits - row.reserved_credits);
    if (remaining < opts.amount) {
      throw new ProviderFriendlyError(
        `Insufficient AI credits (${remaining} available, ${opts.amount} required). Upgrade your plan on /pricing.`,
        {
          code: 'INSUFFICIENT_CREDITS',
          statusCode: 402,
        }
      );
    }

    const nextAvailable = row.available_credits - opts.amount;
    const nextUsed = row.used_credits + opts.amount;

    db.prepare(
      `UPDATE credit_wallets
       SET available_credits = ?, used_credits = ?, updated_at = ?
       WHERE user_id = ?`
    ).run(nextAvailable, nextUsed, nowIso, opts.userId);

    db.prepare(
      `INSERT INTO credit_transactions (
        id, user_id, kind, amount, balance_after, feature_type, model_id, idempotency_key,
        reference_id, description, created_at
      ) VALUES (?, ?, 'deduct', ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `ctxn-${crypto.randomUUID()}`,
      opts.userId,
      -Math.abs(opts.amount),
      nextAvailable,
      opts.featureType,
      opts.modelId || null,
      opts.idempotencyKey,
      opts.referenceId || null,
      opts.description,
      nowIso
    );

    return { deducted: true, wallet: ensureCreditWalletRow(opts.userId) };
  });

  return tx();
}

export function reserveCreditsIdempotent(opts: {
  userId: string;
  amount: number;
  featureType: 'video' | 'image';
  modelId?: string;
  reserveKey: string;
  referenceId?: string;
  description: string;
}): { reserved: boolean; wallet: CreditWalletSummary } {
  const db = getMarcoDb();
  ensureCreditWalletRow(opts.userId);
  const nowIso = new Date().toISOString();

  const tx = db.transaction(() => {
    const existing = db
      .prepare('SELECT id FROM credit_transactions WHERE idempotency_key = ?')
      .get(`reserve:${opts.reserveKey}`) as { id: string } | undefined;
    if (existing) {
      return { reserved: false, wallet: ensureCreditWalletRow(opts.userId) };
    }

    const row = db
      .prepare('SELECT available_credits, reserved_credits FROM credit_wallets WHERE user_id = ?')
      .get(opts.userId) as { available_credits: number; reserved_credits: number };

    const remaining = Math.max(0, row.available_credits - row.reserved_credits);
    if (remaining < opts.amount) {
      throw new ProviderFriendlyError(
        `Insufficient AI credits (${remaining} available, ${opts.amount} required for generation). Upgrade on /pricing.`,
        {
          code: 'INSUFFICIENT_CREDITS',
          statusCode: 402,
        }
      );
    }

    const nextReserved = row.reserved_credits + opts.amount;
    db.prepare(
      'UPDATE credit_wallets SET reserved_credits = ?, updated_at = ? WHERE user_id = ?'
    ).run(nextReserved, nowIso, opts.userId);

    db.prepare(
      `INSERT INTO credit_transactions (
        id, user_id, kind, amount, balance_after, feature_type, model_id, idempotency_key,
        reference_id, description, created_at
      ) VALUES (?, ?, 'reserve', ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `ctxn-${crypto.randomUUID()}`,
      opts.userId,
      -Math.abs(opts.amount),
      Math.max(0, row.available_credits - nextReserved),
      opts.featureType,
      opts.modelId || null,
      `reserve:${opts.reserveKey}`,
      opts.referenceId || null,
      opts.description,
      nowIso
    );

    return { reserved: true, wallet: ensureCreditWalletRow(opts.userId) };
  });

  return tx();
}

export function settleReservedCredits(opts: {
  userId: string;
  amount: number;
  featureType: 'video' | 'image';
  modelId?: string;
  reserveKey: string;
  referenceId?: string;
  description: string;
}): CreditWalletSummary {
  const db = getMarcoDb();
  const nowIso = new Date().toISOString();

  const tx = db.transaction(() => {
    const alreadySettled = db
      .prepare('SELECT id FROM credit_transactions WHERE idempotency_key = ?')
      .get(`settle:${opts.reserveKey}`) as { id: string } | undefined;
    if (alreadySettled) {
      return ensureCreditWalletRow(opts.userId);
    }

    const row = db
      .prepare('SELECT available_credits, reserved_credits, used_credits FROM credit_wallets WHERE user_id = ?')
      .get(opts.userId) as { available_credits: number; reserved_credits: number; used_credits: number };

    const release = Math.min(row.reserved_credits, opts.amount);
    const nextAvailable = Math.max(0, row.available_credits - opts.amount);
    const nextReserved = Math.max(0, row.reserved_credits - release);
    const nextUsed = row.used_credits + opts.amount;

    db.prepare(
      `UPDATE credit_wallets
       SET available_credits = ?, reserved_credits = ?, used_credits = ?, updated_at = ?
       WHERE user_id = ?`
    ).run(nextAvailable, nextReserved, nextUsed, nowIso, opts.userId);

    db.prepare(
      `INSERT INTO credit_transactions (
        id, user_id, kind, amount, balance_after, feature_type, model_id, idempotency_key,
        reference_id, description, created_at
      ) VALUES (?, ?, 'settle', ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `ctxn-${crypto.randomUUID()}`,
      opts.userId,
      -Math.abs(opts.amount),
      nextAvailable,
      opts.featureType,
      opts.modelId || null,
      `settle:${opts.reserveKey}`,
      opts.referenceId || null,
      opts.description,
      nowIso
    );

    return ensureCreditWalletRow(opts.userId);
  });

  return tx();
}

export function refundReservedCredits(opts: {
  userId: string;
  amount: number;
  featureType: 'video' | 'image';
  modelId?: string;
  reserveKey: string;
  referenceId?: string;
  description: string;
}): CreditWalletSummary {
  const db = getMarcoDb();
  const nowIso = new Date().toISOString();

  const tx = db.transaction(() => {
    const alreadyDone = db
      .prepare('SELECT id FROM credit_transactions WHERE idempotency_key IN (?, ?)')
      .get(`refund:${opts.reserveKey}`, `settle:${opts.reserveKey}`) as { id: string } | undefined;
    if (alreadyDone) {
      return ensureCreditWalletRow(opts.userId);
    }

    const row = db
      .prepare('SELECT available_credits, reserved_credits FROM credit_wallets WHERE user_id = ?')
      .get(opts.userId) as { available_credits: number; reserved_credits: number };

    const release = Math.min(row.reserved_credits, opts.amount);
    const nextReserved = Math.max(0, row.reserved_credits - release);

    db.prepare(
      `UPDATE credit_wallets SET reserved_credits = ?, updated_at = ? WHERE user_id = ?`
    ).run(nextReserved, nowIso, opts.userId);

    db.prepare(
      `INSERT INTO credit_transactions (
        id, user_id, kind, amount, balance_after, feature_type, model_id, idempotency_key,
        reference_id, description, created_at
      ) VALUES (?, ?, 'refund', ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `ctxn-${crypto.randomUUID()}`,
      opts.userId,
      Math.abs(release),
      Math.max(0, row.available_credits - nextReserved),
      opts.featureType,
      opts.modelId || null,
      `refund:${opts.reserveKey}`,
      opts.referenceId || null,
      opts.description,
      nowIso
    );

    return ensureCreditWalletRow(opts.userId);
  });

  return tx();
}

export function grantSubscriptionCredits(opts: {
  userId: string;
  credits: number;
  kind: 'grant' | 'renewal';
  idempotencyKey: string;
  referenceId: string;
  cycleStart: string;
  cycleEnd: string;
  description: string;
}): { granted: boolean; wallet: CreditWalletSummary } {
  const db = getMarcoDb();
  ensureCreditWalletRow(opts.userId);
  const nowIso = new Date().toISOString();

  const tx = db.transaction(() => {
    const existing = db
      .prepare('SELECT id FROM credit_transactions WHERE idempotency_key = ?')
      .get(opts.idempotencyKey) as { id: string } | undefined;
    if (existing) {
      return { granted: false, wallet: ensureCreditWalletRow(opts.userId) };
    }

    const row = db
      .prepare('SELECT available_credits, lifetime_granted FROM credit_wallets WHERE user_id = ?')
      .get(opts.userId) as { available_credits: number; lifetime_granted: number };

    const nextAvailable = row.available_credits + opts.credits;
    const nextLifetime = row.lifetime_granted + opts.credits;

    db.prepare(
      `UPDATE credit_wallets
       SET available_credits = ?, lifetime_granted = ?, cycle_start = ?, cycle_end = ?, updated_at = ?
       WHERE user_id = ?`
    ).run(nextAvailable, nextLifetime, opts.cycleStart, opts.cycleEnd, nowIso, opts.userId);

    db.prepare(
      `INSERT INTO credit_transactions (
        id, user_id, kind, amount, balance_after, feature_type, model_id, idempotency_key,
        reference_id, description, created_at
      ) VALUES (?, ?, ?, ?, ?, 'subscription', NULL, ?, ?, ?, ?)`
    ).run(
      `ctxn-${crypto.randomUUID()}`,
      opts.userId,
      opts.kind,
      opts.credits,
      nextAvailable,
      opts.idempotencyKey,
      opts.referenceId,
      opts.description,
      nowIso
    );

    return { granted: true, wallet: ensureCreditWalletRow(opts.userId) };
  });

  return tx();
}

export function adjustUserCreditsAdmin(opts: {
  userId: string;
  delta: number;
  reason: string;
  actorEmail: string;
}): CreditWalletSummary {
  const db = getMarcoDb();
  ensureCreditWalletRow(opts.userId);
  const nowIso = new Date().toISOString();

  const tx = db.transaction(() => {
    const row = db
      .prepare('SELECT available_credits, lifetime_granted FROM credit_wallets WHERE user_id = ?')
      .get(opts.userId) as { available_credits: number; lifetime_granted: number };

    const nextAvailable = Math.max(0, row.available_credits + opts.delta);
    const nextLifetime =
      opts.delta > 0 ? row.lifetime_granted + opts.delta : row.lifetime_granted;

    db.prepare(
      `UPDATE credit_wallets
       SET available_credits = ?, lifetime_granted = ?, updated_at = ?
       WHERE user_id = ?`
    ).run(nextAvailable, nextLifetime, nowIso, opts.userId);

    db.prepare(
      `INSERT INTO credit_transactions (
        id, user_id, kind, amount, balance_after, feature_type, model_id, idempotency_key,
        reference_id, description, created_at
      ) VALUES (?, ?, 'admin_adjust', ?, ?, 'admin', NULL, ?, ?, ?, ?)`
    ).run(
      `ctxn-${crypto.randomUUID()}`,
      opts.userId,
      opts.delta,
      nextAvailable,
      `admin:${crypto.randomUUID()}`,
      opts.actorEmail,
      opts.reason,
      nowIso
    );

    return ensureCreditWalletRow(opts.userId);
  });

  return tx();
}

export function listUserCreditTransactions(userId: string, limit = 50): CreditTransactionRecord[] {
  const db = getMarcoDb();
  const rows = db
    .prepare(
      `SELECT id, user_id, kind, amount, balance_after, feature_type, model_id, reference_id, description, created_at
       FROM credit_transactions
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(userId, limit) as Array<{
    id: string;
    user_id: string;
    kind: CreditTransactionRecord['kind'];
    amount: number;
    balance_after: number;
    feature_type: string | null;
    model_id: string | null;
    reference_id: string | null;
    description: string;
    created_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    kind: r.kind,
    amount: r.amount,
    balanceAfter: r.balance_after,
    featureType: r.feature_type,
    modelId: r.model_id,
    referenceId: r.reference_id,
    description: r.description,
    createdAt: r.created_at,
  }));
}
