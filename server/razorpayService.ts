import crypto from 'node:crypto';
import type { PaymentSettingsAdminView } from '../shared/types';
import { getMarcoDb } from './db';
import { decryptApiKey, encryptApiKey } from './encryption';
import { ProviderFriendlyError } from './adapters/types';

export interface ResolvedRazorpayConfig {
  mode: 'test' | 'live';
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  recurringEnabled: boolean;
  promoBadgeEnabled: boolean;
  promoBadgeText: string;
  lastVerifiedAt: string | null;
  lastError: string | null;
}

interface DbPaymentSettingsRow {
  id: string;
  gateway: string;
  mode: 'test' | 'live';
  razorpay_key_id: string | null;
  encrypted_key_secret: string | null;
  encrypted_webhook_secret: string | null;
  recurring_enabled: number;
  last_verified_at: string | null;
  last_error: string | null;
  promo_badge_enabled: number;
  promo_badge_text: string;
  updated_at: string;
}

function getRazorpayBaseUrl(): string {
  return (process.env.RAZORPAY_API_BASE || 'https://api.razorpay.com/v1').replace(/\/+$/, '');
}

export function resolveRazorpayConfig(): ResolvedRazorpayConfig {
  const db = getMarcoDb();
  const row = db
    .prepare('SELECT * FROM payment_settings WHERE id = ?')
    .get('default') as DbPaymentSettingsRow | undefined;

  const dbKeyId = (row?.razorpay_key_id || '').trim();
  const dbKeySecret = row?.encrypted_key_secret ? decryptApiKey(row.encrypted_key_secret).trim() : '';
  const dbWebhookSecret = row?.encrypted_webhook_secret
    ? decryptApiKey(row.encrypted_webhook_secret).trim()
    : '';

  const keyId = dbKeyId || (process.env.RAZORPAY_KEY_ID || '').trim();
  const keySecret = dbKeySecret || (process.env.RAZORPAY_KEY_SECRET || '').trim();
  const webhookSecret = dbWebhookSecret || (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();

  return {
    mode: row?.mode === 'live' || keyId.startsWith('rzp_live_') ? 'live' : 'test',
    keyId,
    keySecret,
    webhookSecret,
    recurringEnabled: row ? Boolean(row.recurring_enabled) : true,
    promoBadgeEnabled: row ? Boolean(row.promo_badge_enabled) : true,
    promoBadgeText: row?.promo_badge_text || 'Launch Offer: Save 20% on Annual Plans',
    lastVerifiedAt: row?.last_verified_at || null,
    lastError: row?.last_error || null,
  };
}

export function getPaymentSettingsAdminView(): PaymentSettingsAdminView {
  const cfg = resolveRazorpayConfig();
  return {
    gateway: 'razorpay',
    mode: cfg.mode,
    razorpayKeyId: cfg.keyId,
    keySecretConfigured: Boolean(cfg.keySecret),
    keySecretHint: cfg.keySecret ? `••••${cfg.keySecret.slice(-4)}` : null,
    webhookSecretConfigured: Boolean(cfg.webhookSecret),
    webhookSecretHint: cfg.webhookSecret ? `••••${cfg.webhookSecret.slice(-4)}` : null,
    recurringEnabled: cfg.recurringEnabled,
    lastVerifiedAt: cfg.lastVerifiedAt,
    lastError: cfg.lastError,
    promoBadgeEnabled: cfg.promoBadgeEnabled,
    promoBadgeText: cfg.promoBadgeText,
    webhookUrlPath: '/api/webhooks/razorpay',
  };
}

export function savePaymentSettings(input: {
  mode: 'test' | 'live';
  razorpayKeyId?: string;
  razorpayKeySecret?: string;
  razorpayWebhookSecret?: string;
  recurringEnabled: boolean;
  promoBadgeEnabled: boolean;
  promoBadgeText: string;
}): PaymentSettingsAdminView {
  const db = getMarcoDb();
  const existing = db
    .prepare('SELECT razorpay_key_id, encrypted_key_secret, encrypted_webhook_secret FROM payment_settings WHERE id = ?')
    .get('default') as
    | {
        razorpay_key_id: string | null;
        encrypted_key_secret: string | null;
        encrypted_webhook_secret: string | null;
      }
    | undefined;

  const nextKeyId =
    typeof input.razorpayKeyId === 'string' && input.razorpayKeyId.trim()
      ? input.razorpayKeyId.trim()
      : input.razorpayKeyId === ''
      ? ''
      : existing?.razorpay_key_id || '';

  const nextEncryptedKeySecret =
    input.razorpayKeySecret && input.razorpayKeySecret.trim()
      ? encryptApiKey(input.razorpayKeySecret.trim())
      : existing?.encrypted_key_secret || '';

  const nextEncryptedWebhookSecret =
    input.razorpayWebhookSecret && input.razorpayWebhookSecret.trim()
      ? encryptApiKey(input.razorpayWebhookSecret.trim())
      : existing?.encrypted_webhook_secret || '';

  const nowIso = new Date().toISOString();
  db.prepare(
    `UPDATE payment_settings
     SET mode = ?, razorpay_key_id = ?, encrypted_key_secret = ?, encrypted_webhook_secret = ?,
         recurring_enabled = ?, promo_badge_enabled = ?, promo_badge_text = ?, updated_at = ?
     WHERE id = 'default'`
  ).run(
    input.mode,
    nextKeyId,
    nextEncryptedKeySecret,
    nextEncryptedWebhookSecret,
    input.recurringEnabled ? 1 : 0,
    input.promoBadgeEnabled ? 1 : 0,
    input.promoBadgeText,
    nowIso
  );

  return getPaymentSettingsAdminView();
}

function buildBasicAuthHeader(keyId: string, keySecret: string): string {
  return `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`;
}

export function assertRazorpayConfigured(): ResolvedRazorpayConfig {
  const cfg = resolveRazorpayConfig();
  if (!cfg.keyId || !cfg.keySecret) {
    throw new ProviderFriendlyError(
      'Razorpay is not configured yet. Admin must save Razorpay Key ID & Key Secret in Admin → Pricing & Payments.',
      { code: 'RAZORPAY_NOT_CONFIGURED', statusCode: 503 }
    );
  }
  return cfg;
}

export function timingSafeEqualHex(expectedHex: string, actualHex: string): boolean {
  const a = Buffer.from(expectedHex.trim().toLowerCase(), 'utf8');
  const b = Buffer.from(actualHex.trim().toLowerCase(), 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function verifyRazorpayPaymentSignature(opts: {
  razorpayOrderId?: string | null;
  razorpaySubscriptionId?: string | null;
  razorpayPaymentId: string;
  razorpaySignature: string;
}): boolean {
  const cfg = assertRazorpayConfigured();
  if (opts.razorpaySubscriptionId) {
    const payload = `${opts.razorpayPaymentId}|${opts.razorpaySubscriptionId}`;
    const expected = crypto.createHmac('sha256', cfg.keySecret).update(payload).digest('hex');
    if (timingSafeEqualHex(expected, opts.razorpaySignature)) {
      return true;
    }
  }
  if (opts.razorpayOrderId) {
    const payload = `${opts.razorpayOrderId}|${opts.razorpayPaymentId}`;
    const expected = crypto.createHmac('sha256', cfg.keySecret).update(payload).digest('hex');
    return timingSafeEqualHex(expected, opts.razorpaySignature);
  }
  return false;
}

export function verifyRazorpayWebhookSignature(
  rawBody: Buffer | string,
  signatureHeader: string | undefined
): boolean {
  if (!signatureHeader || !signatureHeader.trim()) return false;
  const cfg = resolveRazorpayConfig();
  const secret = cfg.webhookSecret || cfg.keySecret;
  if (!secret) return false;

  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  return timingSafeEqualHex(expected, signatureHeader);
}

async function razorpayFetch<T>(
  path: string,
  init: { method?: 'GET' | 'POST'; body?: unknown } = {}
): Promise<T> {
  const cfg = assertRazorpayConfigured();
  const base = getRazorpayBaseUrl();
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, {
      method: init.method || 'GET',
      headers: {
        Authorization: buildBasicAuthHeader(cfg.keyId, cfg.keySecret),
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new ProviderFriendlyError('Network error communicating with Razorpay API.', {
      code: 'RAZORPAY_NETWORK_ERROR',
      statusCode: 502,
    });
  }

  const text = await res.text().catch(() => '');
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    parsed = {};
  }

  if (!res.ok) {
    const errObj = parsed.error as { description?: string; reason?: string; code?: string } | undefined;
    const msg = errObj?.description || `Razorpay API returned HTTP ${res.status}`;
    throw new ProviderFriendlyError(msg, {
      code: res.status === 401 ? 'RAZORPAY_AUTH_FAILED' : 'RAZORPAY_API_ERROR',
      statusCode: res.status >= 400 && res.status < 500 ? res.status : 502,
    });
  }

  return parsed as T;
}

export async function createRazorpayOrderApi(opts: {
  amountPaise: number;
  currency?: string;
  receipt: string;
  notes?: Record<string, string>;
}): Promise<{ id: string; amount: number; currency: string; receipt: string; status: string }> {
  return razorpayFetch('/orders', {
    method: 'POST',
    body: {
      amount: opts.amountPaise,
      currency: opts.currency || 'INR',
      receipt: opts.receipt,
      payment_capture: 1,
      ...(opts.notes ? { notes: opts.notes } : {}),
    },
  });
}

export async function createRazorpaySubscriptionApi(opts: {
  razorpayPlanId: string;
  totalCount: number;
  notes?: Record<string, string>;
}): Promise<{ id: string; plan_id: string; status: string; short_url?: string }> {
  return razorpayFetch('/subscriptions', {
    method: 'POST',
    body: {
      plan_id: opts.razorpayPlanId,
      customer_notify: 1,
      total_count: opts.totalCount,
      ...(opts.notes ? { notes: opts.notes } : {}),
    },
  });
}

export async function cancelRazorpaySubscriptionApi(
  subscriptionId: string,
  cancelAtCycleEnd = true
): Promise<{ id: string; status: string }> {
  return razorpayFetch(`/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`, {
    method: 'POST',
    body: { cancel_at_cycle_end: cancelAtCycleEnd ? 1 : 0 },
  });
}

export async function fetchRazorpayPaymentApi(paymentId: string): Promise<{
  id: string;
  amount: number;
  currency: string;
  status: string;
  order_id?: string | null;
  method?: string | null;
  vpa?: string | null;
  bank?: string | null;
  wallet?: string | null;
  card?: { last4?: string; network?: string } | null;
  error_description?: string | null;
}> {
  return razorpayFetch(`/payments/${encodeURIComponent(paymentId)}`);
}

export async function refundRazorpayPaymentApi(opts: {
  paymentId: string;
  amountPaise?: number;
  notes?: Record<string, string>;
}): Promise<{ id: string; payment_id: string; amount: number; status: string }> {
  return razorpayFetch(`/payments/${encodeURIComponent(opts.paymentId)}/refund`, {
    method: 'POST',
    body: {
      ...(opts.amountPaise ? { amount: opts.amountPaise } : {}),
      ...(opts.notes ? { notes: opts.notes } : {}),
    },
  });
}

export async function testRazorpayConnectionApi(): Promise<{
  ok: boolean;
  mode: 'test' | 'live';
  message: string;
}> {
  const db = getMarcoDb();
  const cfg = assertRazorpayConfigured();
  const nowIso = new Date().toISOString();
  try {
    await razorpayFetch('/orders?count=1');
    db.prepare(
      `UPDATE payment_settings SET last_verified_at = ?, last_error = NULL, updated_at = ? WHERE id = 'default'`
    ).run(nowIso, nowIso);
    return {
      ok: true,
      mode: cfg.mode,
      message: `Connected cleanly to Razorpay (${cfg.mode.toUpperCase()} mode).`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Razorpay verification failed.';
    db.prepare(
      `UPDATE payment_settings SET last_error = ?, updated_at = ? WHERE id = 'default'`
    ).run(msg, nowIso);
    return {
      ok: false,
      mode: cfg.mode,
      message: msg,
    };
  }
}
