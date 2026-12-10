import type { Request } from 'express';
import Stripe from 'stripe';
import { getServerPlanDefinition, type SubscriptionStatus } from '../shared/plans';
import type { BillingStatusResponse } from '../shared/types';
import {
  findUserById,
  findUserIdByStripeIdentifiers,
  getUserDailyUsage,
  getUserEffectivePlan,
  getUserSubscriptionRaw,
  getUtcDateKey,
  recordStripeWebhookEventIfNew,
  upsertUserSubscription,
} from './db';
import { logInfo, logWarn } from './logger';

export class BillingError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(message: string, statusCode = 400, code = 'BILLING_ERROR') {
    super(message);
    this.name = 'BillingError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function getStripeClient(secretKeyOverride?: string): Stripe | null {
  const key = (secretKeyOverride || process.env.STRIPE_SECRET_KEY || '').trim();
  if (!key) return null;
  return new Stripe(key);
}

export function resolveAppBaseUrl(req?: Request): string {
  const configured = (process.env.APP_BASE_URL || process.env.APP_URL || '').trim();
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.origin;
      }
    } catch {
      // Fallback to request origin below
    }
  }
  if (req) {
    const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'http')
      .toString()
      .split(',')[0]
      .trim();
    const host = (req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000')
      .toString()
      .split(',')[0]
      .trim();
    if (host) {
      return `${proto === 'https' ? 'https' : 'http'}://${host}`;
    }
  }
  return 'http://localhost:3000';
}

export function getBillingStatusForUser(
  userId: string,
  dateKey: string = getUtcDateKey()
): BillingStatusResponse {
  const sub = getUserEffectivePlan(userId);
  const def = getServerPlanDefinition(sub.plan);
  const usageToday = getUserDailyUsage(userId, dateKey);

  return {
    plan: sub.plan,
    status: sub.status,
    currentPeriodEnd: sub.currentPeriodEnd,
    manualGrantReason: sub.manualGrantReason ?? null,
    usageToday,
    dailyLimit: def.dailyMessageLimit,
    maxUploadBytes: def.maxUploadBytes,
    canUseImageGen: def.features.imageGen,
    canUseWebSearch: def.features.webSearch,
    hasStripeCustomer: sub.hasStripeCustomer,
    features: { ...def.features },
  };
}

export async function createCheckoutSessionForUser(
  userId: string,
  req: Request
): Promise<{ url: string }> {
  const stripe = getStripeClient();
  const priceId = (process.env.STRIPE_PRICE_PRO_MONTHLY || '').trim();
  if (!stripe || !priceId) {
    throw new BillingError(
      'Stripe billing is not configured on this server yet.',
      503,
      'STRIPE_NOT_CONFIGURED'
    );
  }

  const user = findUserById(userId);
  if (!user) {
    throw new BillingError('Account not found.', 404, 'USER_NOT_FOUND');
  }

  const existing = getUserSubscriptionRaw(userId);
  const baseUrl = resolveAppBaseUrl(req);

  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    line_items: [{ price: priceId, quantity: 1 }],
    client_reference_id: user.id,
    metadata: { userId: user.id },
    ...(existing?.stripeCustomerId
      ? { customer: existing.stripeCustomerId }
      : { customer_email: user.email }),
    subscription_data: {
      metadata: { userId: user.id },
    },
    success_url: `${baseUrl}/billing/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${baseUrl}/pricing`,
  });

  if (!session.url) {
    throw new BillingError('Unable to create Stripe checkout session.', 502, 'CHECKOUT_FAILED');
  }

  logInfo('billing_checkout_created', { userId });
  return { url: session.url };
}

export async function createPortalSessionForUser(
  userId: string,
  req: Request
): Promise<{ url: string }> {
  const stripe = getStripeClient();
  if (!stripe) {
    throw new BillingError(
      'Stripe billing is not configured on this server yet.',
      503,
      'STRIPE_NOT_CONFIGURED'
    );
  }

  const existing = getUserSubscriptionRaw(userId);
  if (!existing?.stripeCustomerId) {
    throw new BillingError(
      'No Stripe billing profile is linked to your account yet.',
      400,
      'NO_STRIPE_CUSTOMER'
    );
  }

  const baseUrl = resolveAppBaseUrl(req);
  const portal = await stripe.billingPortal.sessions.create({
    customer: existing.stripeCustomerId,
    return_url: `${baseUrl}/settings`,
  });

  logInfo('billing_portal_created', { userId });
  return { url: portal.url };
}

function mapStripeSubscriptionStatus(status: string | undefined): SubscriptionStatus {
  switch (status) {
    case 'active':
      return 'active';
    case 'trialing':
      return 'trialing';
    case 'past_due':
      return 'past_due';
    case 'canceled':
    case 'unpaid':
    case 'incomplete_expired':
      return 'canceled';
    case 'incomplete':
      return 'incomplete';
    default:
      return 'free';
  }
}

function extractPeriodEndIso(sub: Stripe.Subscription): string | null {
  const legacyTs = (sub as unknown as { current_period_end?: number }).current_period_end;
  const itemTs = sub.items?.data?.[0]?.current_period_end;
  const unixSeconds = typeof legacyTs === 'number' ? legacyTs : itemTs;
  if (typeof unixSeconds === 'number' && Number.isFinite(unixSeconds) && unixSeconds > 0) {
    return new Date(unixSeconds * 1000).toISOString();
  }
  return null;
}

function extractId(val: unknown): string | null {
  if (typeof val === 'string' && val.trim()) return val.trim();
  if (val && typeof val === 'object' && 'id' in val && typeof (val as { id?: unknown }).id === 'string') {
    return (val as { id: string }).id;
  }
  return null;
}

export async function processVerifiedStripeEvent(
  event: Stripe.Event,
  stripeClient?: Stripe | null
): Promise<{ duplicate: boolean }> {
  const isNew = recordStripeWebhookEventIfNew(event.id, event.type);
  if (!isNew) {
    return { duplicate: true };
  }

  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object as Stripe.Checkout.Session;
      const userId =
        session.client_reference_id ||
        session.metadata?.userId ||
        findUserIdByStripeIdentifiers(extractId(session.customer), extractId(session.subscription));

      if (!userId || !findUserById(userId)) {
        logWarn('stripe_webhook_user_unresolved', { eventType: event.type, eventId: event.id });
        break;
      }

      const customerId = extractId(session.customer);
      const subscriptionId = extractId(session.subscription);
      let periodEnd: string | null = null;
      let status: SubscriptionStatus = 'active';

      if (subscriptionId && stripeClient) {
        try {
          const sub = await stripeClient.subscriptions.retrieve(subscriptionId);
          status = mapStripeSubscriptionStatus(sub.status);
          periodEnd = extractPeriodEndIso(sub);
        } catch {
          // Proceed with active Pro grant from verified checkout.session.completed event
        }
      }

      const plan = status === 'active' || status === 'trialing' ? 'pro' : 'free';
      upsertUserSubscription({
        userId,
        plan,
        status,
        stripeCustomerId: customerId,
        stripeSubscriptionId: subscriptionId,
        currentPeriodEnd: periodEnd,
        manualGrantReason: null,
      });
      logInfo('billing_subscription_activated', { userId, plan, status });
      break;
    }

    case 'customer.subscription.updated': {
      const sub = event.data.object as Stripe.Subscription;
      const customerId = extractId(sub.customer);
      const subscriptionId = sub.id;
      const userId =
        sub.metadata?.userId || findUserIdByStripeIdentifiers(customerId, subscriptionId);

      if (!userId || !findUserById(userId)) {
        logWarn('stripe_webhook_user_unresolved', { eventType: event.type, eventId: event.id });
        break;
      }

      const status = mapStripeSubscriptionStatus(sub.status);
      const plan = status === 'active' || status === 'trialing' ? 'pro' : 'free';
      upsertUserSubscription({
        userId,
        plan,
        status,
        stripeCustomerId: customerId,
        stripeSubscriptionId: subscriptionId,
        currentPeriodEnd: extractPeriodEndIso(sub),
      });
      logInfo('billing_subscription_updated', { userId, plan, status });
      break;
    }

    case 'customer.subscription.deleted': {
      const sub = event.data.object as Stripe.Subscription;
      const customerId = extractId(sub.customer);
      const subscriptionId = sub.id;
      const userId =
        sub.metadata?.userId || findUserIdByStripeIdentifiers(customerId, subscriptionId);

      if (!userId || !findUserById(userId)) {
        logWarn('stripe_webhook_user_unresolved', { eventType: event.type, eventId: event.id });
        break;
      }

      upsertUserSubscription({
        userId,
        plan: 'free',
        status: 'canceled',
        stripeCustomerId: customerId,
        stripeSubscriptionId: null,
        currentPeriodEnd: null,
        manualGrantReason: null,
      });
      logInfo('billing_subscription_deleted', { userId });
      break;
    }

    case 'invoice.payment_failed': {
      const invoice = event.data.object as Stripe.Invoice;
      const customerId = extractId(invoice.customer);
      const subFromLegacy = extractId(
        (invoice as unknown as { subscription?: unknown }).subscription
      );
      const subFromParent = extractId(
        (invoice as unknown as { parent?: { subscription_details?: { subscription?: unknown } } })
          .parent?.subscription_details?.subscription
      );
      const subscriptionId = subFromLegacy || subFromParent;
      const userId = findUserIdByStripeIdentifiers(customerId, subscriptionId);

      if (!userId || !findUserById(userId)) {
        logWarn('stripe_webhook_user_unresolved', { eventType: event.type, eventId: event.id });
        break;
      }

      upsertUserSubscription({
        userId,
        plan: 'free',
        status: 'past_due',
        stripeCustomerId: customerId,
        stripeSubscriptionId: subscriptionId,
      });
      logWarn('billing_invoice_payment_failed', { userId });
      break;
    }

    default:
      break;
  }

  return { duplicate: false };
}

export async function handleStripeWebhookRequest(opts: {
  rawBody: Buffer;
  signatureHeader: string | undefined;
  webhookSecretOverride?: string;
  stripeSecretOverride?: string;
}): Promise<{ received: true; duplicate: boolean }> {
  const webhookSecret = (
    opts.webhookSecretOverride ||
    process.env.STRIPE_WEBHOOK_SECRET ||
    ''
  ).trim();
  if (!webhookSecret) {
    throw new BillingError('Webhook secret is not configured.', 400, 'WEBHOOK_NOT_CONFIGURED');
  }
  if (!opts.signatureHeader) {
    throw new BillingError('Missing Stripe signature header.', 400, 'INVALID_SIGNATURE');
  }

  // Offline HMAC signature verification only uses webhookSecret; no API calls are made with this key
  const stripe = getStripeClient(opts.stripeSecretOverride || 'stripe_local_hmac_verify');
  if (!stripe) {
    throw new BillingError('Stripe verification unavailable.', 400, 'INVALID_SIGNATURE');
  }

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(opts.rawBody, opts.signatureHeader, webhookSecret);
  } catch {
    throw new BillingError('Invalid webhook signature.', 400, 'INVALID_SIGNATURE');
  }

  const realStripe = getStripeClient(opts.stripeSecretOverride);
  const outcome = await processVerifiedStripeEvent(event, realStripe);
  return { received: true, duplicate: outcome.duplicate };
}
