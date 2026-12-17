import crypto from 'node:crypto';
import type { BillingCycle, PlanId } from '../shared/plans';
import type {
  AdminBillingOverview,
  CouponRecord,
  CouponValidationResult,
  DynamicPlanConfig,
  InvoiceRecord,
  ModelCreditRateRecord,
  PaymentHistoryRecord,
  PublicPricingResponse,
  RazorpayCheckoutOrderPayload,
} from '../shared/types';
import { ProviderFriendlyError } from './adapters/types';
import { getUserBillingStatus, recordAudit } from './auth';
import { grantSubscriptionCredits, listModelCreditRates } from './creditService';
import { getMarcoDb } from './db';
import { computeGstAmounts, createInvoiceForPaymentTx, getGstSettings } from './invoiceService';
import { logError, logInfo } from './logger';
import {
  assertRazorpayConfigured,
  cancelRazorpaySubscriptionApi,
  createRazorpayOrderApi,
  createRazorpaySubscriptionApi,
  fetchRazorpayPaymentApi,
  refundRazorpayPaymentApi,
  resolveRazorpayConfig,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from './razorpayService';

interface DbPlanRow {
  id: PlanId;
  slug: string;
  name: string;
  name_gu: string;
  tagline: string;
  monthly_price_inr_paise: number;
  yearly_price_inr_paise: number;
  monthly_discount_pct: number;
  yearly_discount_pct: number;
  monthly_credits: number;
  daily_message_limit: number;
  max_upload_bytes: number;
  image_limit_monthly: number;
  video_limit_monthly: number;
  model_categories_json: string;
  max_image_resolution: string;
  max_video_duration_sec: number;
  storage_limit_mb: number;
  priority_queue: number;
  commercial_rights: number;
  support_level: string;
  razorpay_monthly_plan_id: string | null;
  razorpay_yearly_plan_id: string | null;
  is_recommended: number;
  enabled: number;
  sort_order: number;
}

interface DbPlanFeatureRow {
  id: string;
  plan_id: string;
  label: string;
  label_gu: string | null;
  comparison_key: string | null;
  comparison_value: string | null;
  included: number;
  sort_order: number;
}

export function listPlans(includeDisabled = false): DynamicPlanConfig[] {
  const db = getMarcoDb();
  const planRows = (
    includeDisabled
      ? db.prepare('SELECT * FROM plans ORDER BY sort_order ASC').all()
      : db.prepare('SELECT * FROM plans WHERE enabled = 1 ORDER BY sort_order ASC').all()
  ) as DbPlanRow[];

  const featRows = db
    .prepare('SELECT * FROM plan_features ORDER BY sort_order ASC')
    .all() as DbPlanFeatureRow[];

  const featByPlan = new Map<string, DbPlanFeatureRow[]>();
  for (const f of featRows) {
    const arr = featByPlan.get(f.plan_id) || [];
    arr.push(f);
    featByPlan.set(f.plan_id, arr);
  }

  return planRows.map((p) => buildPlanConfig(p, featByPlan.get(p.id) || []));
}

function buildPlanConfig(p: DbPlanRow, feats: DbPlanFeatureRow[]): DynamicPlanConfig {
  let modelCategories: string[] = ['basic_chat'];
  try {
    modelCategories = JSON.parse(p.model_categories_json) as string[];
  } catch {
    modelCategories = ['basic_chat'];
  }
  const comparisonMap: Record<string, string> = {};
  for (const f of feats) {
    if (f.comparison_key && f.comparison_value) {
      comparisonMap[f.comparison_key] = f.comparison_value;
    }
  }
  return {
    id: p.id,
    slug: p.slug,
    name: p.name,
    nameGu: p.name_gu || p.name,
    tagline: p.tagline,
    monthlyPriceInrPaise: p.monthly_price_inr_paise,
    yearlyPriceInrPaise: p.yearly_price_inr_paise,
    monthlyDiscountPct: p.monthly_discount_pct,
    yearlyDiscountPct: p.yearly_discount_pct,
    monthlyCredits: p.monthly_credits,
    dailyMessageLimit: p.daily_message_limit,
    maxUploadBytes: p.max_upload_bytes,
    imageLimitMonthly: p.image_limit_monthly,
    videoLimitMonthly: p.video_limit_monthly,
    modelCategories,
    maxImageResolution: p.max_image_resolution,
    maxVideoDurationSec: p.max_video_duration_sec,
    storageLimitMb: p.storage_limit_mb,
    priorityQueue: Boolean(p.priority_queue),
    commercialRights: Boolean(p.commercial_rights),
    supportLevel: p.support_level,
    razorpayMonthlyPlanId: p.razorpay_monthly_plan_id,
    razorpayYearlyPlanId: p.razorpay_yearly_plan_id,
    isRecommended: Boolean(p.is_recommended),
    enabled: Boolean(p.enabled),
    sortOrder: p.sort_order,
    features: feats.map((f) => ({
      id: f.id,
      planId: f.plan_id,
      label: f.label,
      labelGu: f.label_gu,
      comparisonKey: f.comparison_key,
      comparisonValue: f.comparison_value,
      included: Boolean(f.included),
      sortOrder: f.sort_order,
    })),
    comparisonMap,
  };
}

export function getPlanById(planId: PlanId, activeOnly = true): DynamicPlanConfig | null {
  const db = getMarcoDb();
  const planRow = (
    activeOnly
      ? db.prepare('SELECT * FROM plans WHERE id = ? AND enabled = 1').get(planId)
      : db.prepare('SELECT * FROM plans WHERE id = ?').get(planId)
  ) as DbPlanRow | undefined;
  if (!planRow) return null;
  const feats = db
    .prepare('SELECT * FROM plan_features WHERE plan_id = ? ORDER BY sort_order ASC')
    .all(planId) as DbPlanFeatureRow[];
  return buildPlanConfig(planRow, feats);
}

export function getPublicPricingOverview(): PublicPricingResponse {
  const plans = listPlans(false).filter((p) => p.id !== 'free');
  const creditRates = listModelCreditRates();
  const rzp = resolveRazorpayConfig();
  const gst = getGstSettings();

  return {
    plans,
    creditRates,
    promoBanner: {
      enabled: rzp.promoBadgeEnabled,
      text: rzp.promoBadgeText,
    },
    gst: {
      gstRatePct: gst.gstRatePct,
      businessName: gst.businessName,
    },
    razorpay: {
      configured: Boolean(rzp.keyId && rzp.keySecret),
      mode: rzp.mode,
      recurringEnabled: rzp.recurringEnabled,
    },
  };
}

export function upsertAdminPlan(input: {
  id: PlanId;
  name: string;
  nameGu?: string;
  tagline: string;
  monthlyPriceInrPaise: number;
  yearlyPriceInrPaise: number;
  monthlyDiscountPct: number;
  yearlyDiscountPct: number;
  monthlyCredits: number;
  dailyMessageLimit: number;
  maxUploadBytes: number;
  imageLimitMonthly: number;
  videoLimitMonthly: number;
  modelCategories: string[];
  maxImageResolution: string;
  maxVideoDurationSec: number;
  storageLimitMb: number;
  priorityQueue: boolean;
  commercialRights: boolean;
  supportLevel: string;
  razorpayMonthlyPlanId?: string | null;
  razorpayYearlyPlanId?: string | null;
  isRecommended: boolean;
  enabled: boolean;
  sortOrder: number;
  features?: Array<{
    id?: string;
    label: string;
    comparisonKey?: string | null;
    comparisonValue?: string | null;
    included: boolean;
  }>;
}): DynamicPlanConfig {
  const db = getMarcoDb();
  const nowIso = new Date().toISOString();

  db.transaction(() => {
    if (input.isRecommended) {
      db.prepare('UPDATE plans SET is_recommended = 0 WHERE id != ?').run(input.id);
    }

    db.prepare(
      `INSERT INTO plans (
        id, slug, name, name_gu, tagline, monthly_price_inr_paise, yearly_price_inr_paise,
        monthly_discount_pct, yearly_discount_pct, monthly_credits, daily_message_limit,
        max_upload_bytes, image_limit_monthly, video_limit_monthly, model_categories_json,
        max_image_resolution, max_video_duration_sec, storage_limit_mb, priority_queue,
        commercial_rights, support_level, razorpay_monthly_plan_id, razorpay_yearly_plan_id,
        is_recommended, enabled, sort_order, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        name_gu = excluded.name_gu,
        tagline = excluded.tagline,
        monthly_price_inr_paise = excluded.monthly_price_inr_paise,
        yearly_price_inr_paise = excluded.yearly_price_inr_paise,
        monthly_discount_pct = excluded.monthly_discount_pct,
        yearly_discount_pct = excluded.yearly_discount_pct,
        monthly_credits = excluded.monthly_credits,
        daily_message_limit = excluded.daily_message_limit,
        max_upload_bytes = excluded.max_upload_bytes,
        image_limit_monthly = excluded.image_limit_monthly,
        video_limit_monthly = excluded.video_limit_monthly,
        model_categories_json = excluded.model_categories_json,
        max_image_resolution = excluded.max_image_resolution,
        max_video_duration_sec = excluded.max_video_duration_sec,
        storage_limit_mb = excluded.storage_limit_mb,
        priority_queue = excluded.priority_queue,
        commercial_rights = excluded.commercial_rights,
        support_level = excluded.support_level,
        razorpay_monthly_plan_id = excluded.razorpay_monthly_plan_id,
        razorpay_yearly_plan_id = excluded.razorpay_yearly_plan_id,
        is_recommended = excluded.is_recommended,
        enabled = excluded.enabled,
        sort_order = excluded.sort_order,
        updated_at = excluded.updated_at`
    ).run(
      input.id,
      input.id,
      input.name,
      input.nameGu || input.name,
      input.tagline,
      input.monthlyPriceInrPaise,
      input.yearlyPriceInrPaise,
      input.monthlyDiscountPct,
      input.yearlyDiscountPct,
      input.monthlyCredits,
      input.dailyMessageLimit,
      input.maxUploadBytes,
      input.imageLimitMonthly,
      input.videoLimitMonthly,
      JSON.stringify(input.modelCategories),
      input.maxImageResolution,
      input.maxVideoDurationSec,
      input.storageLimitMb,
      input.priorityQueue ? 1 : 0,
      input.commercialRights ? 1 : 0,
      input.supportLevel,
      input.razorpayMonthlyPlanId || null,
      input.razorpayYearlyPlanId || null,
      input.isRecommended ? 1 : 0,
      input.enabled ? 1 : 0,
      input.sortOrder,
      nowIso,
      nowIso
    );

    if (input.features) {
      db.prepare('DELETE FROM plan_features WHERE plan_id = ?').run(input.id);
      const insertFeat = db.prepare(
        `INSERT INTO plan_features (id, plan_id, label, label_gu, comparison_key, comparison_value, included, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );
      input.features.forEach((f, idx) => {
        insertFeat.run(
          f.id || `feat-${input.id}-${idx}-${crypto.randomUUID().slice(0, 6)}`,
          input.id,
          f.label,
          f.label,
          f.comparisonKey || null,
          f.comparisonValue || null,
          f.included ? 1 : 0,
          idx
        );
      });
    }
  })();

  const updated = listPlans(true).find((p) => p.id === input.id);
  if (!updated) throw new Error('Failed to load updated plan.');
  return updated;
}

export function upsertAdminCreditRate(input: {
  id: string;
  category: 'basic_chat' | 'advanced_chat' | 'image' | 'video';
  modelPattern: string;
  displayName: string;
  creditsPerUnit: number;
  durationMultipliers: Record<string, number>;
  enabled: boolean;
}): ModelCreditRateRecord[] {
  const db = getMarcoDb();
  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT INTO model_credit_rates (
      id, category, model_pattern, display_name, credits_per_unit, duration_multiplier_json, enabled, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      category = excluded.category,
      model_pattern = excluded.model_pattern,
      display_name = excluded.display_name,
      credits_per_unit = excluded.credits_per_unit,
      duration_multiplier_json = excluded.duration_multiplier_json,
      enabled = excluded.enabled,
      updated_at = excluded.updated_at`
  ).run(
    input.id,
    input.category,
    input.modelPattern,
    input.displayName,
    input.creditsPerUnit,
    JSON.stringify(input.durationMultipliers),
    input.enabled ? 1 : 0,
    nowIso
  );
  return listModelCreditRates();
}

export function listCoupons(): CouponRecord[] {
  const db = getMarcoDb();
  const rows = db
    .prepare('SELECT * FROM coupons ORDER BY created_at DESC')
    .all() as Array<{
    id: string;
    code: string;
    discount_type: 'percentage' | 'fixed_inr';
    discount_value: number;
    applicable_plans_json: string;
    first_purchase_only: number;
    max_redemptions: number | null;
    redeemed_count: number;
    expires_at: string | null;
    enabled: number;
    created_at: string;
    updated_at: string;
  }>;

  return rows.map((r) => {
    let applicablePlans: string[] = [];
    try {
      applicablePlans = JSON.parse(r.applicable_plans_json) as string[];
    } catch {
      applicablePlans = [];
    }
    return {
      id: r.id,
      code: r.code,
      discountType: r.discount_type,
      discountValue: r.discount_value,
      applicablePlans,
      firstPurchaseOnly: Boolean(r.first_purchase_only),
      maxRedemptions: r.max_redemptions,
      redeemedCount: r.redeemed_count,
      expiresAt: r.expires_at,
      enabled: Boolean(r.enabled),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  });
}

export function upsertCoupon(input: {
  id?: string;
  code: string;
  discountType: 'percentage' | 'fixed_inr';
  discountValue: number;
  applicablePlans: string[];
  firstPurchaseOnly: boolean;
  maxRedemptions?: number | null;
  expiresAt?: string | null;
  enabled: boolean;
}): CouponRecord {
  const db = getMarcoDb();
  const nowIso = new Date().toISOString();
  const normalizedCode = input.code.trim().toUpperCase();
  const id = input.id || `cpn-${crypto.randomUUID()}`;

  if (input.discountType === 'percentage' && (input.discountValue < 1 || input.discountValue > 95)) {
    throw new ProviderFriendlyError('Percentage coupon must be between 1% and 95%.', {
      code: 'VALIDATION_ERROR',
      statusCode: 400,
    });
  }

  db.prepare(
    `INSERT INTO coupons (
      id, code, discount_type, discount_value, applicable_plans_json,
      first_purchase_only, max_redemptions, redeemed_count, expires_at, enabled, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
    ON CONFLICT(code) DO UPDATE SET
      discount_type = excluded.discount_type,
      discount_value = excluded.discount_value,
      applicable_plans_json = excluded.applicable_plans_json,
      first_purchase_only = excluded.first_purchase_only,
      max_redemptions = excluded.max_redemptions,
      expires_at = excluded.expires_at,
      enabled = excluded.enabled,
      updated_at = excluded.updated_at`
  ).run(
    id,
    normalizedCode,
    input.discountType,
    input.discountValue,
    JSON.stringify(input.applicablePlans || []),
    input.firstPurchaseOnly ? 1 : 0,
    input.maxRedemptions ?? null,
    input.expiresAt || null,
    input.enabled ? 1 : 0,
    nowIso,
    nowIso
  );

  return listCoupons().find((c) => c.code === normalizedCode)!;
}

export function deleteCoupon(id: string): boolean {
  const db = getMarcoDb();
  const info = db.prepare('DELETE FROM coupons WHERE id = ?').run(id);
  return info.changes > 0;
}

export function validateCouponAndComputeOrderTotals(opts: {
  userId: string;
  planId: 'basic' | 'pro' | 'ultra';
  billingCycle: BillingCycle;
  couponCode?: string | null;
  customerState?: string | null;
  customerGstin?: string | null;
}): CouponValidationResult & {
  plan: DynamicPlanConfig;
  appliedCouponCode: string | null;
} {
  const db = getMarcoDb();
  const plan = getPlanById(opts.planId, true);
  if (!plan) {
    throw new ProviderFriendlyError('Selected plan is unavailable.', {
      code: 'PLAN_UNAVAILABLE',
      statusCode: 404,
    });
  }

  const subtotalPaise =
    opts.billingCycle === 'yearly' ? plan.yearlyPriceInrPaise : plan.monthlyPriceInrPaise;

  const gst = getGstSettings();
  let discountPaise = 0;
  let appliedCouponCode: string | null = null;
  let discountType: 'percentage' | 'fixed_inr' = 'percentage';
  let discountValue = 0;
  let valid = true;
  let reason: string | undefined;

  if (opts.couponCode && opts.couponCode.trim()) {
    const code = opts.couponCode.trim().toUpperCase();
    const couponRow = db
      .prepare('SELECT * FROM coupons WHERE code = ? COLLATE NOCASE')
      .get(code) as
      | {
          id: string;
          code: string;
          discount_type: 'percentage' | 'fixed_inr';
          discount_value: number;
          applicable_plans_json: string;
          first_purchase_only: number;
          max_redemptions: number | null;
          redeemed_count: number;
          expires_at: string | null;
          enabled: number;
          created_at: string;
          updated_at: string;
        }
      | undefined;
    const cpn: CouponRecord | undefined = couponRow
      ? {
          id: couponRow.id,
          code: couponRow.code,
          discountType: couponRow.discount_type,
          discountValue: couponRow.discount_value,
          applicablePlans: (() => {
            try {
              return JSON.parse(couponRow.applicable_plans_json) as string[];
            } catch {
              return [];
            }
          })(),
          firstPurchaseOnly: Boolean(couponRow.first_purchase_only),
          maxRedemptions: couponRow.max_redemptions,
          redeemedCount: couponRow.redeemed_count,
          expiresAt: couponRow.expires_at,
          enabled: Boolean(couponRow.enabled),
          createdAt: couponRow.created_at,
          updatedAt: couponRow.updated_at,
        }
      : undefined;
    if (!cpn || !cpn.enabled) {
      valid = false;
      reason = 'Coupon code is invalid or inactive.';
    } else if (cpn.expiresAt && Date.now() > new Date(cpn.expiresAt).getTime()) {
      valid = false;
      reason = 'Coupon code has expired.';
    } else if (cpn.maxRedemptions !== null && cpn.redeemedCount >= cpn.maxRedemptions) {
      valid = false;
      reason = 'Coupon redemption limit reached.';
    } else if (cpn.applicablePlans.length > 0 && !cpn.applicablePlans.includes(opts.planId)) {
      valid = false;
      reason = `Coupon is not applicable to the ${plan.name} plan.`;
    } else if (cpn.firstPurchaseOnly) {
      const priorPaid = db
        .prepare("SELECT COUNT(*) as c FROM payments WHERE user_id = ? AND status = 'captured'")
        .get(opts.userId) as { c: number };
      if (priorPaid.c > 0) {
        valid = false;
        reason = 'Coupon is valid on first purchase only.';
      }
    }

    if (valid && cpn) {
      appliedCouponCode = cpn.code;
      discountType = cpn.discountType;
      discountValue = cpn.discountValue;
      discountPaise =
        cpn.discountType === 'percentage'
          ? Math.round((subtotalPaise * cpn.discountValue) / 100)
          : cpn.discountValue;
      discountPaise = Math.min(discountPaise, Math.max(0, subtotalPaise - 100));
    }
  }

  const taxablePaise = Math.max(100, subtotalPaise - discountPaise);
  const gstBreakdown = computeGstAmounts({
    taxablePaise,
    gstRatePct: gst.gstRatePct,
    customerState: opts.customerState,
    customerGstin: opts.customerGstin,
    businessStateCode: gst.stateCode,
  });

  return {
    valid,
    code: appliedCouponCode || (opts.couponCode || '').trim().toUpperCase(),
    discountType,
    discountValue,
    subtotalPaise,
    discountPaise,
    taxablePaise,
    gstRatePct: gst.gstRatePct,
    gstPaise: gstBreakdown.gstPaise,
    totalPaise: gstBreakdown.totalPaise,
    reason,
    plan,
    appliedCouponCode,
  };
}

export async function createRazorpayCheckoutOrder(opts: {
  userId: string;
  userEmail: string;
  userName: string | null;
  userPhone: string | null;
  planId: 'basic' | 'pro' | 'ultra';
  billingCycle: BillingCycle;
  couponCode?: string;
  recurringConsent?: boolean;
  customerGstin?: string;
  customerState?: string;
}): Promise<RazorpayCheckoutOrderPayload> {
  const cfg = assertRazorpayConfigured();
  const pricing = validateCouponAndComputeOrderTotals({
    userId: opts.userId,
    planId: opts.planId,
    billingCycle: opts.billingCycle,
    couponCode: opts.couponCode,
    customerState: opts.customerState,
    customerGstin: opts.customerGstin,
  });

  if (opts.couponCode && opts.couponCode.trim() && !pricing.valid) {
    throw new ProviderFriendlyError(pricing.reason || 'Invalid coupon code.', {
      code: 'INVALID_COUPON',
      statusCode: 400,
    });
  }

  const orderId = `ORD-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const recurringPlanId =
    opts.billingCycle === 'yearly'
      ? pricing.plan.razorpayYearlyPlanId
      : pricing.plan.razorpayMonthlyPlanId;

  let razorpayOrderId: string | null = null;
  let razorpaySubscriptionId: string | null = null;
  let flow: 'order' | 'subscription' = 'order';

  if (
    opts.recurringConsent &&
    cfg.recurringEnabled &&
    recurringPlanId &&
    !pricing.appliedCouponCode
  ) {
    const rzpSub = await createRazorpaySubscriptionApi({
      razorpayPlanId: recurringPlanId,
      totalCount: opts.billingCycle === 'yearly' ? 5 : 24,
      notes: {
        marco_order_id: orderId,
        user_id: opts.userId,
        plan_id: opts.planId,
        billing_cycle: opts.billingCycle,
      },
    });
    razorpaySubscriptionId = rzpSub.id;
    flow = 'subscription';
  } else {
    const rzpOrder = await createRazorpayOrderApi({
      amountPaise: pricing.totalPaise,
      currency: 'INR',
      receipt: orderId,
      notes: {
        marco_order_id: orderId,
        user_id: opts.userId,
        plan_id: opts.planId,
        billing_cycle: opts.billingCycle,
        ...(pricing.appliedCouponCode ? { coupon_code: pricing.appliedCouponCode } : {}),
      },
    });
    razorpayOrderId = rzpOrder.id;
  }

  const db = getMarcoDb();
  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT INTO payment_orders (
      id, user_id, plan_id, billing_cycle, gateway, razorpay_order_id, razorpay_subscription_id,
      coupon_code, subtotal_paise, discount_paise, taxable_paise, gst_rate_pct, gst_paise,
      total_paise, currency, recurring_consent, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'razorpay', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'INR', ?, 'created', ?, ?)`
  ).run(
    orderId,
    opts.userId,
    opts.planId,
    opts.billingCycle,
    razorpayOrderId,
    razorpaySubscriptionId,
    pricing.appliedCouponCode,
    pricing.subtotalPaise,
    pricing.discountPaise,
    pricing.taxablePaise,
    pricing.gstRatePct,
    pricing.gstPaise,
    pricing.totalPaise,
    opts.recurringConsent ? 1 : 0,
    nowIso,
    nowIso
  );

  logInfo('razorpay_order_created', {
    orderId,
    planId: opts.planId,
    billingCycle: opts.billingCycle,
    flow,
    totalPaise: pricing.totalPaise,
  });

  return {
    orderId,
    razorpayOrderId,
    razorpaySubscriptionId,
    razorpayKeyId: cfg.keyId,
    mode: cfg.mode,
    flow,
    planId: opts.planId,
    planName: pricing.plan.name,
    billingCycle: opts.billingCycle,
    subtotalPaise: pricing.subtotalPaise,
    discountPaise: pricing.discountPaise,
    taxablePaise: pricing.taxablePaise,
    gstRatePct: pricing.gstRatePct,
    gstPaise: pricing.gstPaise,
    totalPaise: pricing.totalPaise,
    currency: 'INR',
    couponCode: pricing.appliedCouponCode,
    prefill: {
      name: opts.userName || opts.userEmail.split('@')[0],
      email: opts.userEmail,
      contact: opts.userPhone || '',
    },
  };
}

interface DbOrderRow {
  id: string;
  user_id: string;
  plan_id: PlanId;
  billing_cycle: BillingCycle;
  gateway: string;
  razorpay_order_id: string | null;
  razorpay_subscription_id: string | null;
  coupon_code: string | null;
  subtotal_paise: number;
  discount_paise: number;
  taxable_paise: number;
  gst_rate_pct: number;
  gst_paise: number;
  total_paise: number;
  currency: string;
  recurring_consent: number;
  status: string;
}

export function settleVerifiedPayment(opts: {
  orderId: string;
  razorpayPaymentId: string;
  razorpayOrderId?: string | null;
  razorpaySubscriptionId?: string | null;
  razorpaySignature?: string | null;
  method?: string | null;
  methodDetails?: string | null;
  verifiedVia: 'checkout_verify' | 'webhook';
  customerGstin?: string | null;
  customerState?: string | null;
}): {
  alreadyProcessed: boolean;
  paymentId: string;
  invoice: InvoiceRecord;
  planId: PlanId;
} {
  const db = getMarcoDb();
  const nowIso = new Date().toISOString();

  const tx = db.transaction(() => {
    const order = db
      .prepare('SELECT * FROM payment_orders WHERE id = ? OR razorpay_order_id = ? OR razorpay_subscription_id = ?')
      .get(opts.orderId, opts.razorpayOrderId || opts.orderId, opts.razorpaySubscriptionId || '') as
      | DbOrderRow
      | undefined;

    if (!order) {
      throw new ProviderFriendlyError('Payment order not found.', {
        code: 'ORDER_NOT_FOUND',
        statusCode: 404,
      });
    }

    const existingPayment = db
      .prepare('SELECT id, status FROM payments WHERE razorpay_payment_id = ?')
      .get(opts.razorpayPaymentId) as { id: string; status: string } | undefined;

    if (
      existingPayment &&
      (existingPayment.status === 'captured' || existingPayment.status === 'refunded')
    ) {
      const existingInv = db
        .prepare('SELECT * FROM invoices WHERE payment_id = ?')
        .get(existingPayment.id) as
        | {
            id: string;
            invoice_number: string;
            payment_id: string;
            order_id: string;
            user_id: string;
            customer_name: string;
            customer_email: string;
            customer_gstin: string | null;
            customer_state: string | null;
            plan_name: string;
            billing_cycle: string;
            subtotal_paise: number;
            discount_paise: number;
            taxable_paise: number;
            cgst_paise: number;
            sgst_paise: number;
            igst_paise: number;
            total_paise: number;
            currency: string;
            issued_at: string;
          }
        | undefined;

      const userRow = db
        .prepare('SELECT email, name FROM users WHERE id = ?')
        .get(order.user_id) as { email: string; name: string | null };
      const planRow = listPlans(true).find((p) => p.id === order.plan_id);

      const inv = existingInv
        ? {
            id: existingInv.id,
            invoiceNumber: existingInv.invoice_number,
            paymentId: existingInv.payment_id,
            orderId: existingInv.order_id,
            userId: existingInv.user_id,
            customerName: existingInv.customer_name,
            customerEmail: existingInv.customer_email,
            customerGstin: existingInv.customer_gstin,
            customerState: existingInv.customer_state,
            planName: existingInv.plan_name,
            billingCycle: existingInv.billing_cycle,
            subtotalPaise: existingInv.subtotal_paise,
            discountPaise: existingInv.discount_paise,
            taxablePaise: existingInv.taxable_paise,
            cgstPaise: existingInv.cgst_paise,
            sgstPaise: existingInv.sgst_paise,
            igstPaise: existingInv.igst_paise,
            totalPaise: existingInv.total_paise,
            currency: existingInv.currency,
            issuedAt: existingInv.issued_at,
          }
        : createInvoiceForPaymentTx(db, {
            paymentId: existingPayment.id,
            orderId: order.id,
            userId: order.user_id,
            customerName: userRow?.name || userRow?.email || 'MARCO User',
            customerEmail: userRow?.email || '',
            customerGstin: opts.customerGstin,
            customerState: opts.customerState,
            planName: planRow?.name || order.plan_id.toUpperCase(),
            billingCycle: order.billing_cycle,
            subtotalPaise: order.subtotal_paise,
            discountPaise: order.discount_paise,
            taxablePaise: order.taxable_paise,
            gstRatePct: order.gst_rate_pct,
            totalPaise: order.total_paise,
            currency: order.currency,
          });

      return {
        alreadyProcessed: true,
        paymentId: existingPayment.id,
        invoice: inv,
        planId: order.plan_id,
      };
    }

    const paymentId = existingPayment?.id || `pay-${crypto.randomUUID()}`;
    if (existingPayment) {
      db.prepare(
        `UPDATE payments SET
          order_id = ?,
          user_id = ?,
          plan_id = ?,
          billing_cycle = ?,
          razorpay_order_id = ?,
          razorpay_subscription_id = ?,
          razorpay_signature = ?,
          method = ?,
          method_details = ?,
          amount_paise = ?,
          currency = ?,
          status = 'captured',
          failure_reason = NULL,
          verified_via = ?,
          updated_at = ?
         WHERE id = ?`
      ).run(
        order.id,
        order.user_id,
        order.plan_id,
        order.billing_cycle,
        opts.razorpayOrderId || order.razorpay_order_id || null,
        opts.razorpaySubscriptionId || order.razorpay_subscription_id || null,
        opts.razorpaySignature || null,
        opts.method || 'razorpay',
        opts.methodDetails || null,
        order.total_paise,
        order.currency,
        opts.verifiedVia,
        nowIso,
        paymentId
      );
    } else {
      db.prepare(
        `INSERT INTO payments (
          id, order_id, user_id, plan_id, billing_cycle, razorpay_payment_id,
          razorpay_order_id, razorpay_subscription_id, razorpay_signature,
          method, method_details, amount_paise, currency, status, verified_via, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'captured', ?, ?, ?)`
      ).run(
        paymentId,
        order.id,
        order.user_id,
        order.plan_id,
        order.billing_cycle,
        opts.razorpayPaymentId,
        opts.razorpayOrderId || order.razorpay_order_id || null,
        opts.razorpaySubscriptionId || order.razorpay_subscription_id || null,
        opts.razorpaySignature || null,
        opts.method || 'razorpay',
        opts.methodDetails || null,
        order.total_paise,
        order.currency,
        opts.verifiedVia,
        nowIso,
        nowIso
      );
    }

    db.prepare(
      `UPDATE payment_orders SET status = 'paid', updated_at = ? WHERE id = ?`
    ).run(nowIso, order.id);

    if (order.coupon_code) {
      db.prepare(
        `UPDATE coupons SET redeemed_count = redeemed_count + 1, updated_at = ? WHERE code = ?`
      ).run(nowIso, order.coupon_code);
    }

    const existingSub = db
      .prepare('SELECT current_period_end, status FROM subscriptions WHERE user_id = ?')
      .get(order.user_id) as { current_period_end: string | null; status: string } | undefined;

    const days = order.billing_cycle === 'yearly' ? 365 : 30;
    const baseTimeMs =
      existingSub?.status === 'active' &&
      existingSub.current_period_end &&
      new Date(existingSub.current_period_end).getTime() > Date.now() &&
      Boolean(opts.razorpaySubscriptionId || order.razorpay_subscription_id)
        ? new Date(existingSub.current_period_end).getTime()
        : Date.now();
    const periodEndIso = new Date(baseTimeMs + days * 24 * 60 * 60 * 1000).toISOString();

    db.prepare(
      `INSERT INTO subscriptions (
        user_id, plan, status, billing_cycle, razorpay_subscription_id,
        current_period_start, current_period_end, cancel_at_period_end,
        last_payment_error, manual_grant_reason, updated_at
      ) VALUES (?, ?, 'active', ?, ?, ?, ?, 0, NULL, 'Razorpay Verified', ?)
      ON CONFLICT(user_id) DO UPDATE SET
        plan = excluded.plan,
        status = 'active',
        billing_cycle = excluded.billing_cycle,
        razorpay_subscription_id = COALESCE(excluded.razorpay_subscription_id, subscriptions.razorpay_subscription_id),
        current_period_start = excluded.current_period_start,
        current_period_end = excluded.current_period_end,
        cancel_at_period_end = 0,
        last_payment_error = NULL,
        manual_grant_reason = 'Razorpay Verified',
        updated_at = excluded.updated_at`
    ).run(
      order.user_id,
      order.plan_id,
      order.billing_cycle,
      opts.razorpaySubscriptionId || order.razorpay_subscription_id || null,
      nowIso,
      periodEndIso,
      nowIso
    );

    const userRow = db
      .prepare('SELECT email, name FROM users WHERE id = ?')
      .get(order.user_id) as { email: string; name: string | null };
    const planConfig = listPlans(true).find((p) => p.id === order.plan_id);
    const planMonthlyCredits = planConfig?.monthlyCredits ?? 1000;
    const creditsToGrant =
      order.billing_cycle === 'yearly' && !order.razorpay_subscription_id
        ? planMonthlyCredits * 12
        : planMonthlyCredits;

    grantSubscriptionCredits({
      userId: order.user_id,
      credits: creditsToGrant,
      kind: 'grant',
      idempotencyKey: `rzp-grant:${opts.razorpayPaymentId}`,
      referenceId: paymentId,
      cycleStart: nowIso,
      cycleEnd: periodEndIso,
      description: `${planConfig?.name || order.plan_id.toUpperCase()} plan (${order.billing_cycle}) — ${creditsToGrant} AI Credits`,
    });

    const invoice = createInvoiceForPaymentTx(db, {
      paymentId,
      orderId: order.id,
      userId: order.user_id,
      customerName: userRow?.name || userRow?.email || 'MARCO User',
      customerEmail: userRow?.email || '',
      customerGstin: opts.customerGstin,
      customerState: opts.customerState,
      planName: planConfig?.name || order.plan_id.toUpperCase(),
      billingCycle: order.billing_cycle,
      subtotalPaise: order.subtotal_paise,
      discountPaise: order.discount_paise,
      taxablePaise: order.taxable_paise,
      gstRatePct: order.gst_rate_pct,
      totalPaise: order.total_paise,
      currency: order.currency,
    });

    // Legacy summary table sync for backward compatibility
    db.prepare(
      `INSERT OR IGNORE INTO payment_transactions (
        id, user_id, order_id, plan, billing_cycle, amount_cents, currency, gateway,
        payment_method, payment_details_masked, status, receipt_number, failure_reason, created_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'razorpay', 'razorpay', ?, 'succeeded', ?, NULL, ?, ?)`
    ).run(
      paymentId,
      order.user_id,
      order.id,
      order.plan_id,
      order.billing_cycle,
      order.total_paise,
      order.currency,
      opts.methodDetails || opts.method || 'Razorpay',
      invoice.invoiceNumber,
      nowIso,
      nowIso
    );

    return {
      alreadyProcessed: false,
      paymentId,
      invoice,
      planId: order.plan_id,
    };
  });

  return tx();
}

export async function verifyAndCaptureRazorpayPayment(opts: {
  userId: string;
  userEmail: string;
  orderId: string;
  razorpayOrderId?: string;
  razorpaySubscriptionId?: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
  customerGstin?: string;
  customerState?: string;
}) {
  const db = getMarcoDb();
  const order = db
    .prepare('SELECT * FROM payment_orders WHERE id = ? AND user_id = ?')
    .get(opts.orderId, opts.userId) as DbOrderRow | undefined;

  if (!order) {
    throw new ProviderFriendlyError('Order not found for this account.', {
      code: 'ORDER_NOT_FOUND',
      statusCode: 404,
    });
  }

  const validSig = verifyRazorpayPaymentSignature({
    razorpayOrderId: opts.razorpayOrderId || order.razorpay_order_id,
    razorpaySubscriptionId: opts.razorpaySubscriptionId || order.razorpay_subscription_id,
    razorpayPaymentId: opts.razorpayPaymentId,
    razorpaySignature: opts.razorpaySignature,
  });

  if (!validSig) {
    recordPaymentFailure({
      orderId: order.id,
      userId: opts.userId,
      reason: `Razorpay HMAC signature verification failed (${opts.razorpayPaymentId}).`,
    });
    throw new ProviderFriendlyError(
      'Payment signature verification failed. Payment was not activated.',
      { code: 'INVALID_PAYMENT_SIGNATURE', statusCode: 400 }
    );
  }

  // Cross-verify captured status & amount directly with Razorpay Orders/Payments API
  let method = 'razorpay';
  let methodDetails: string | null = null;
  try {
    const rzpPay = await fetchRazorpayPaymentApi(opts.razorpayPaymentId);
    if (rzpPay.status === 'failed') {
      const reason = rzpPay.error_description || 'Razorpay reported payment failed.';
      recordPaymentFailure({
        orderId: order.id,
        userId: opts.userId,
        razorpayPaymentId: opts.razorpayPaymentId,
        reason,
      });
      throw new ProviderFriendlyError(reason, {
        code: 'PAYMENT_FAILED',
        statusCode: 402,
      });
    }
    if (rzpPay.status !== 'captured' && rzpPay.status !== 'authorized') {
      throw new ProviderFriendlyError(
        `Unexpected Razorpay payment status: ${rzpPay.status}.`,
        { code: 'PAYMENT_NOT_CAPTURED', statusCode: 402 }
      );
    }
    if (typeof rzpPay.amount === 'number' && rzpPay.amount > 0 && rzpPay.amount < order.total_paise) {
      throw new ProviderFriendlyError(
        'Captured payment amount does not match expected order total.',
        { code: 'AMOUNT_MISMATCH', statusCode: 400 }
      );
    }
    method = rzpPay.method || 'razorpay';
    if (rzpPay.vpa) methodDetails = rzpPay.vpa;
    else if (rzpPay.card?.last4) methodDetails = `${rzpPay.card.network || 'Card'} •••• ${rzpPay.card.last4}`;
    else if (rzpPay.bank) methodDetails = rzpPay.bank;
    else if (rzpPay.wallet) methodDetails = rzpPay.wallet;
  } catch (err) {
    if (err instanceof ProviderFriendlyError) throw err;
    throw new ProviderFriendlyError('Could not verify payment status with Razorpay API.', {
      code: 'RAZORPAY_VERIFY_ERROR',
      statusCode: 502,
    });
  }

  const settled = settleVerifiedPayment({
    orderId: order.id,
    razorpayPaymentId: opts.razorpayPaymentId,
    razorpayOrderId: opts.razorpayOrderId || order.razorpay_order_id,
    razorpaySubscriptionId: opts.razorpaySubscriptionId || order.razorpay_subscription_id,
    razorpaySignature: opts.razorpaySignature,
    method,
    methodDetails,
    verifiedVia: 'checkout_verify',
    customerGstin: opts.customerGstin,
    customerState: opts.customerState,
  });

  if (!settled.alreadyProcessed) {
    recordAudit({
      actorUserId: opts.userId,
      actorEmail: opts.userEmail,
      action: 'razorpay_payment_verified',
      targetEmail: opts.userEmail,
      details: `Verified ${order.plan_id} (${order.billing_cycle}) via ${method}. Invoice: ${settled.invoice.invoiceNumber}`,
    });
  }

  const { payments } = listUserPaymentsAndInvoices(opts.userId);
  const payment = payments.find((p) => p.id === settled.paymentId) || null;

  return {
    billing: getUserBillingStatus(opts.userId),
    invoice: settled.invoice,
    payment,
    paymentId: settled.paymentId,
    alreadyProcessed: settled.alreadyProcessed,
  };
}

export function recordPaymentFailure(opts: {
  orderId: string;
  userId?: string;
  razorpayPaymentId?: string;
  reason: string;
}): void {
  const db = getMarcoDb();
  const nowIso = new Date().toISOString();
  const order = db
    .prepare('SELECT * FROM payment_orders WHERE id = ? OR razorpay_order_id = ?')
    .get(opts.orderId, opts.orderId) as DbOrderRow | undefined;

  if (!order) return;
  if (opts.userId && order.user_id !== opts.userId) return;
  if (order.status === 'paid') return;

  db.transaction(() => {
    db.prepare(
      `UPDATE payment_orders SET status = 'failed', failure_reason = ?, updated_at = ? WHERE id = ?`
    ).run(opts.reason, nowIso, order.id);

    const payId = `pay-${crypto.randomUUID()}`;
    if (opts.razorpayPaymentId) {
      db.prepare(
        `INSERT OR IGNORE INTO payments (
          id, order_id, user_id, plan_id, billing_cycle, razorpay_payment_id,
          razorpay_order_id, amount_paise, currency, status, failure_reason, verified_via, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'failed', ?, 'checkout_verify', ?, ?)`
      ).run(
        payId,
        order.id,
        order.user_id,
        order.plan_id,
        order.billing_cycle,
        opts.razorpayPaymentId,
        order.razorpay_order_id,
        order.total_paise,
        order.currency,
        opts.reason,
        nowIso,
        nowIso
      );
    } else {
      db.prepare(
        `INSERT INTO payments (
          id, order_id, user_id, plan_id, billing_cycle, razorpay_payment_id,
          razorpay_order_id, amount_paise, currency, status, failure_reason, verified_via, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, 'failed', ?, 'checkout_verify', ?, ?)`
      ).run(
        payId,
        order.id,
        order.user_id,
        order.plan_id,
        order.billing_cycle,
        order.razorpay_order_id,
        order.total_paise,
        order.currency,
        opts.reason,
        nowIso,
        nowIso
      );
    }
  })();
}

export function processRazorpayWebhookEvent(opts: {
  rawBody: Buffer | string;
  signatureHeader: string | undefined;
  eventIdHeader?: string | undefined;
}): { ok: boolean; duplicate?: boolean; status: string; eventType?: string } {
  if (!verifyRazorpayWebhookSignature(opts.rawBody, opts.signatureHeader)) {
    throw new ProviderFriendlyError('Invalid Razorpay webhook signature.', {
      code: 'INVALID_WEBHOOK_SIGNATURE',
      statusCode: 401,
    });
  }

  const rawStr = Buffer.isBuffer(opts.rawBody) ? opts.rawBody.toString('utf8') : opts.rawBody;
  let payload: {
    event?: string;
    payload?: {
      payment?: {
        entity?: {
          id?: string;
          order_id?: string;
          amount?: number;
          method?: string;
          vpa?: string;
          bank?: string;
          wallet?: string;
          card?: { last4?: string; network?: string };
          error_description?: string;
          notes?: Record<string, string>;
        };
      };
      subscription?: {
        entity?: {
          id?: string;
          status?: string;
          plan_id?: string;
          current_end?: number;
          notes?: Record<string, string>;
        };
      };
      order?: {
        entity?: {
          id?: string;
          notes?: Record<string, string>;
        };
      };
    };
  };

  try {
    payload = JSON.parse(rawStr);
  } catch {
    throw new ProviderFriendlyError('Invalid JSON payload in webhook.', {
      code: 'VALIDATION_ERROR',
      statusCode: 400,
    });
  }

  const eventType = payload.event || 'unknown';
  const payEntity = payload.payload?.payment?.entity;
  const subEntity = payload.payload?.subscription?.entity;
  const ordEntity = payload.payload?.order?.entity;

  const fallbackDigest = crypto.createHash('sha256').update(rawStr).digest('hex').slice(0, 24);
  const eventId =
    (opts.eventIdHeader && opts.eventIdHeader.trim()) ||
    (payEntity?.id ? `${eventType}:${payEntity.id}` : subEntity?.id ? `${eventType}:${subEntity.id}:${fallbackDigest}` : `evt:${fallbackDigest}`);

  const db = getMarcoDb();
  const alreadyProcessed = db
    .prepare('SELECT id, status FROM webhook_events WHERE event_id = ?')
    .get(eventId) as { id: string; status: string } | undefined;

  if (alreadyProcessed) {
    return { ok: true, duplicate: true, status: 'duplicate_ignored', eventType };
  }

  const nowIso = new Date().toISOString();
  let handleStatus = 'processed';

  try {
    if (eventType === 'payment.captured' || eventType === 'order.paid') {
      const rzpPayId = payEntity?.id;
      const rzpOrdId = payEntity?.order_id || ordEntity?.id;
      const marcoOrderId =
        payEntity?.notes?.marco_order_id || ordEntity?.notes?.marco_order_id || rzpOrdId || '';

      if (rzpPayId && (marcoOrderId || rzpOrdId)) {
        const ordRow = db
          .prepare('SELECT id FROM payment_orders WHERE id = ? OR razorpay_order_id = ?')
          .get(marcoOrderId, rzpOrdId || marcoOrderId) as { id: string } | undefined;

        if (ordRow) {
          const methodDetails =
            payEntity?.vpa ||
            (payEntity?.card?.last4
              ? `${payEntity.card.network || 'Card'} •••• ${payEntity.card.last4}`
              : payEntity?.bank || payEntity?.wallet || null);
          settleVerifiedPayment({
            orderId: ordRow.id,
            razorpayPaymentId: rzpPayId,
            razorpayOrderId: rzpOrdId || null,
            method: payEntity?.method || 'razorpay',
            methodDetails,
            verifiedVia: 'webhook',
          });
        } else {
          handleStatus = 'ignored';
        }
      } else {
        handleStatus = 'ignored';
      }
    } else if (eventType === 'payment.failed') {
      const rzpOrdId = payEntity?.order_id;
      const marcoOrderId = payEntity?.notes?.marco_order_id || rzpOrdId || '';
      if (marcoOrderId) {
        recordPaymentFailure({
          orderId: marcoOrderId,
          razorpayPaymentId: payEntity?.id,
          reason: payEntity?.error_description || 'Payment failed at gateway.',
        });
      }
    } else if (eventType === 'subscription.activated' || eventType === 'subscription.charged') {
      const rzpSubId = subEntity?.id;
      const rzpPayId = payEntity?.id || (rzpSubId ? `subpay_${rzpSubId}_${Date.now()}` : '');
      const marcoOrderId = subEntity?.notes?.marco_order_id || '';
      const ordRow = db
        .prepare(
          'SELECT id, user_id, plan_id, billing_cycle FROM payment_orders WHERE razorpay_subscription_id = ? OR id = ?'
        )
        .get(rzpSubId || '', marcoOrderId) as
        | { id: string; user_id: string; plan_id: PlanId; billing_cycle: BillingCycle }
        | undefined;

      if (ordRow && rzpPayId) {
        settleVerifiedPayment({
          orderId: ordRow.id,
          razorpayPaymentId: rzpPayId,
          razorpaySubscriptionId: rzpSubId || null,
          method: payEntity?.method || 'subscription',
          verifiedVia: 'webhook',
        });
      } else if (rzpSubId) {
        // Renewal charge on existing subscription without a new payment_orders row
        const subRow = db
          .prepare('SELECT user_id, plan, billing_cycle FROM subscriptions WHERE razorpay_subscription_id = ?')
          .get(rzpSubId) as
          | { user_id: string; plan: PlanId; billing_cycle: BillingCycle }
          | undefined;
        if (subRow && payEntity?.id) {
          const days = subRow.billing_cycle === 'yearly' ? 365 : 30;
          const nextEnd = subEntity?.current_end
            ? new Date(subEntity.current_end * 1000).toISOString()
            : new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
          const planCfg = listPlans(true).find((p) => p.id === subRow.plan);
          db.prepare(
            `UPDATE subscriptions
             SET status = 'active', current_period_start = ?, current_period_end = ?, last_payment_error = NULL, updated_at = ?
             WHERE user_id = ?`
          ).run(nowIso, nextEnd, nowIso, subRow.user_id);

          grantSubscriptionCredits({
            userId: subRow.user_id,
            credits: planCfg?.monthlyCredits ?? 1000,
            kind: 'renewal',
            idempotencyKey: `rzp-grant:${payEntity.id}`,
            referenceId: payEntity.id,
            cycleStart: nowIso,
            cycleEnd: nextEnd,
            description: `${planCfg?.name || subRow.plan} renewal credit allocation`,
          });
        } else {
          handleStatus = 'ignored';
        }
      }
    } else if (
      eventType === 'subscription.cancelled' ||
      eventType === 'subscription.halted' ||
      eventType === 'subscription.completed'
    ) {
      const rzpSubId = subEntity?.id;
      if (rzpSubId) {
        const nextStatus =
          eventType === 'subscription.halted'
            ? 'halted'
            : eventType === 'subscription.completed'
            ? 'expired'
            : 'canceled';
        db.prepare(
          `UPDATE subscriptions SET status = ?, plan = CASE WHEN ? = 'expired' THEN 'free' ELSE plan END, updated_at = ?
           WHERE razorpay_subscription_id = ?`
        ).run(nextStatus, nextStatus, nowIso, rzpSubId);
      }
    } else {
      handleStatus = 'ignored';
    }
  } catch (err) {
    handleStatus = 'failed';
    logError('razorpay_webhook_processing_error', {
      eventId,
      eventType,
      error: err instanceof Error ? err.message : 'Unknown webhook error',
    });
  }

  db.prepare(
    `INSERT OR IGNORE INTO webhook_events (id, gateway, event_id, event_type, payload_json, processed_at, status)
     VALUES (?, 'razorpay', ?, ?, ?, ?, ?)`
  ).run(`wh-${crypto.randomUUID()}`, eventId, eventType, rawStr.slice(0, 60_000), nowIso, handleStatus);

  logInfo('razorpay_webhook_handled', { eventId, eventType, status: handleStatus });
  return { ok: true, status: handleStatus, eventType };
}

export async function cancelUserSubscription(opts: {
  userId: string;
  userEmail: string;
  immediate?: boolean;
}) {
  const db = getMarcoDb();
  const nowIso = new Date().toISOString();
  const existing = db
    .prepare('SELECT plan, status, current_period_end, razorpay_subscription_id FROM subscriptions WHERE user_id = ?')
    .get(opts.userId) as
    | {
        plan: PlanId;
        status: string;
        current_period_end: string | null;
        razorpay_subscription_id: string | null;
      }
    | undefined;

  if (existing?.razorpay_subscription_id) {
    await cancelRazorpaySubscriptionApi(existing.razorpay_subscription_id, !opts.immediate).catch(
      () => undefined
    );
  }

  if (opts.immediate) {
    db.prepare(
      `INSERT INTO subscriptions (user_id, plan, status, current_period_end, cancel_at_period_end, manual_grant_reason, updated_at)
       VALUES (?, 'free', 'canceled', NULL, 0, NULL, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         plan = 'free',
         status = 'canceled',
         current_period_end = NULL,
         cancel_at_period_end = 0,
         manual_grant_reason = NULL,
         updated_at = excluded.updated_at`
    ).run(opts.userId, nowIso);
  } else {
    db.prepare(
      `INSERT INTO subscriptions (user_id, plan, status, current_period_end, cancel_at_period_end, updated_at)
       VALUES (?, 'free', 'canceled', NULL, 0, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         cancel_at_period_end = CASE WHEN subscriptions.plan != 'free' AND subscriptions.current_period_end IS NOT NULL THEN 1 ELSE 0 END,
         status = 'canceled',
         updated_at = excluded.updated_at`
    ).run(opts.userId, nowIso);
  }

  recordAudit({
    actorUserId: opts.userId,
    actorEmail: opts.userEmail,
    action: 'subscription_canceled',
    targetEmail: opts.userEmail,
    details: opts.immediate ? 'Canceled subscription immediately.' : 'Scheduled subscription cancellation.',
  });

  return getUserBillingStatus(opts.userId);
}

export function listUserPaymentsAndInvoices(userId: string): {
  payments: PaymentHistoryRecord[];
  invoices: InvoiceRecord[];
} {
  const db = getMarcoDb();
  const payRows = db
    .prepare(
      `SELECT p.*, i.id as invoice_id, i.invoice_number, pl.name as plan_name
       FROM payments p
       LEFT JOIN invoices i ON i.payment_id = p.id
       LEFT JOIN plans pl ON pl.id = p.plan_id
       WHERE p.user_id = ?
       ORDER BY p.created_at DESC
       LIMIT 100`
    )
    .all(userId) as Array<{
    id: string;
    order_id: string;
    user_id: string;
    plan_id: string;
    plan_name: string | null;
    billing_cycle: BillingCycle;
    razorpay_payment_id: string | null;
    razorpay_order_id: string | null;
    razorpay_subscription_id: string | null;
    method: string | null;
    method_details: string | null;
    amount_paise: number;
    currency: string;
    status: PaymentHistoryRecord['status'];
    refund_id: string | null;
    refund_amount_paise: number;
    refund_reason: string | null;
    refunded_at: string | null;
    failure_reason: string | null;
    verified_via: string | null;
    invoice_id: string | null;
    invoice_number: string | null;
    created_at: string;
    updated_at: string;
  }>;

  const invRows = db
    .prepare('SELECT * FROM invoices WHERE user_id = ? ORDER BY issued_at DESC LIMIT 100')
    .all(userId) as Array<{
    id: string;
    invoice_number: string;
    payment_id: string;
    order_id: string;
    user_id: string;
    customer_name: string;
    customer_email: string;
    customer_gstin: string | null;
    customer_state: string | null;
    plan_name: string;
    billing_cycle: string;
    subtotal_paise: number;
    discount_paise: number;
    taxable_paise: number;
    cgst_paise: number;
    sgst_paise: number;
    igst_paise: number;
    total_paise: number;
    currency: string;
    issued_at: string;
  }>;

  return {
    payments: payRows.map((p) => ({
      id: p.id,
      orderId: p.order_id,
      userId: p.user_id,
      planId: p.plan_id,
      planName: p.plan_name || p.plan_id.toUpperCase(),
      billingCycle: p.billing_cycle,
      razorpayPaymentId: p.razorpay_payment_id,
      razorpayOrderId: p.razorpay_order_id,
      razorpaySubscriptionId: p.razorpay_subscription_id,
      method: p.method,
      methodDetails: p.method_details,
      amountPaise: p.amount_paise,
      currency: p.currency,
      status: p.status,
      refundId: p.refund_id,
      refundAmountPaise: p.refund_amount_paise,
      refundReason: p.refund_reason,
      refundedAt: p.refunded_at,
      failureReason: p.failure_reason,
      verifiedVia: p.verified_via,
      invoiceId: p.invoice_id,
      invoiceNumber: p.invoice_number,
      createdAt: p.created_at,
      updatedAt: p.updated_at,
    })),
    invoices: invRows.map((i) => ({
      id: i.id,
      invoiceNumber: i.invoice_number,
      paymentId: i.payment_id,
      orderId: i.order_id,
      userId: i.user_id,
      customerName: i.customer_name,
      customerEmail: i.customer_email,
      customerGstin: i.customer_gstin,
      customerState: i.customer_state,
      planName: i.plan_name,
      billingCycle: i.billing_cycle,
      subtotalPaise: i.subtotal_paise,
      discountPaise: i.discount_paise,
      taxablePaise: i.taxable_paise,
      cgstPaise: i.cgst_paise,
      sgstPaise: i.sgst_paise,
      igstPaise: i.igst_paise,
      totalPaise: i.total_paise,
      currency: i.currency,
      issuedAt: i.issued_at,
    })),
  };
}

export function getAdminBillingOverview(): AdminBillingOverview {
  const db = getMarcoDb();
  const totalRevenuePaise =
    (
      db
        .prepare("SELECT COALESCE(SUM(amount_paise), 0) as s FROM payments WHERE status = 'captured'")
        .get() as { s: number }
    ).s || 0;

  const monthPrefix = new Date().toISOString().slice(0, 7);
  const monthlyRevenuePaise =
    (
      db
        .prepare(
          "SELECT COALESCE(SUM(amount_paise), 0) as s FROM payments WHERE status = 'captured' AND created_at LIKE ?"
        )
        .get(`${monthPrefix}%`) as { s: number }
    ).s || 0;

  const refundedAmountPaise =
    (
      db
        .prepare("SELECT COALESCE(SUM(refund_amount_paise), 0) as s FROM payments WHERE status = 'refunded'")
        .get() as { s: number }
    ).s || 0;

  const activeSubscriptionsCount =
    (
      db
        .prepare("SELECT COUNT(*) as c FROM subscriptions WHERE plan != 'free' AND status = 'active'")
        .get() as { c: number }
    ).c || 0;

  const failedPaymentsCount =
    (db.prepare("SELECT COUNT(*) as c FROM payments WHERE status = 'failed'").get() as { c: number })
      .c || 0;

  const creditTotals = db
    .prepare(
      'SELECT COALESCE(SUM(lifetime_granted), 0) as granted, COALESCE(SUM(used_credits), 0) as used FROM credit_wallets'
    )
    .get() as { granted: number; used: number };

  const subRows = db
    .prepare(
      `SELECT u.id as user_id, u.email, u.name, s.plan, s.status, s.billing_cycle,
              s.current_period_end, s.cancel_at_period_end,
              COALESCE(w.available_credits, 0) as available_credits,
              COALESCE(w.used_credits, 0) as used_credits
       FROM subscriptions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN credit_wallets w ON w.user_id = u.id
       ORDER BY s.updated_at DESC
       LIMIT 100`
    )
    .all() as Array<{
    user_id: string;
    email: string;
    name: string | null;
    plan: string;
    status: string;
    billing_cycle: string;
    current_period_end: string | null;
    cancel_at_period_end: number;
    available_credits: number;
    used_credits: number;
  }>;

  const payRows = db
    .prepare(
      `SELECT p.*, u.email as user_email, u.name as user_name, i.id as invoice_id, i.invoice_number, pl.name as plan_name
       FROM payments p
       JOIN users u ON u.id = p.user_id
       LEFT JOIN invoices i ON i.payment_id = p.id
       LEFT JOIN plans pl ON pl.id = p.plan_id
       ORDER BY p.created_at DESC
       LIMIT 100`
    )
    .all() as Array<{
    id: string;
    order_id: string;
    user_id: string;
    user_email: string;
    user_name: string | null;
    plan_id: string;
    plan_name: string | null;
    billing_cycle: BillingCycle;
    razorpay_payment_id: string | null;
    razorpay_order_id: string | null;
    razorpay_subscription_id: string | null;
    method: string | null;
    method_details: string | null;
    amount_paise: number;
    currency: string;
    status: PaymentHistoryRecord['status'];
    refund_id: string | null;
    refund_amount_paise: number;
    refund_reason: string | null;
    refunded_at: string | null;
    failure_reason: string | null;
    verified_via: string | null;
    invoice_id: string | null;
    invoice_number: string | null;
    created_at: string;
    updated_at: string;
  }>;

  const webhookEvents = db
    .prepare(
      'SELECT id, event_id, event_type, status, processed_at FROM webhook_events ORDER BY processed_at DESC LIMIT 50'
    )
    .all() as Array<{
    id: string;
    event_id: string;
    event_type: string;
    status: string;
    processed_at: string;
  }>;

  return {
    totalRevenuePaise,
    monthlyRevenuePaise,
    activeSubscriptionsCount,
    failedPaymentsCount,
    refundedAmountPaise,
    totalCreditsGranted: creditTotals.granted || 0,
    totalCreditsUsed: creditTotals.used || 0,
    subscriptions: subRows.map((s) => ({
      userId: s.user_id,
      email: s.email,
      name: s.name,
      plan: s.plan,
      status: s.status,
      billingCycle: s.billing_cycle || 'monthly',
      currentPeriodEnd: s.current_period_end,
      cancelAtPeriodEnd: Boolean(s.cancel_at_period_end),
      availableCredits: s.available_credits,
      usedCredits: s.used_credits,
    })),
    payments: payRows.map((p) => ({
      id: p.id,
      orderId: p.order_id,
      userId: p.user_id,
      userEmail: p.user_email,
      userName: p.user_name,
      planId: p.plan_id,
      planName: p.plan_name || p.plan_id.toUpperCase(),
      billingCycle: p.billing_cycle,
      razorpayPaymentId: p.razorpay_payment_id,
      razorpayOrderId: p.razorpay_order_id,
      razorpaySubscriptionId: p.razorpay_subscription_id,
      method: p.method,
      methodDetails: p.method_details,
      amountPaise: p.amount_paise,
      currency: p.currency,
      status: p.status,
      refundId: p.refund_id,
      refundAmountPaise: p.refund_amount_paise,
      refundReason: p.refund_reason,
      refundedAt: p.refunded_at,
      failureReason: p.failure_reason,
      verifiedVia: p.verified_via,
      invoiceId: p.invoice_id,
      invoiceNumber: p.invoice_number,
      createdAt: p.created_at,
      updatedAt: p.updated_at,
    })),
    webhookEvents: webhookEvents.map((w) => ({
      id: w.id,
      eventId: w.event_id,
      eventType: w.event_type,
      status: w.status,
      processedAt: w.processed_at,
    })),
  };
}

export async function issueAdminRefund(opts: {
  paymentId: string;
  reason: string;
  revokePlan: boolean;
  actorUserId: string;
  actorEmail: string;
}): Promise<{ refundId: string; paymentId: string; payment: PaymentHistoryRecord | null }> {
  const db = getMarcoDb();
  const pay = db
    .prepare('SELECT * FROM payments WHERE id = ?')
    .get(opts.paymentId) as
    | {
        id: string;
        order_id: string;
        user_id: string;
        razorpay_payment_id: string | null;
        amount_paise: number;
        status: string;
      }
    | undefined;

  if (!pay) {
    throw new ProviderFriendlyError('Payment record not found.', {
      code: 'NOT_FOUND',
      statusCode: 404,
    });
  }
  if (pay.status !== 'captured') {
    throw new ProviderFriendlyError('Only captured payments can be refunded.', {
      code: 'INVALID_REFUND_STATE',
      statusCode: 400,
    });
  }

  let refundId = `rfnd-${crypto.randomUUID().slice(0, 12)}`;
  if (pay.razorpay_payment_id) {
    const rzpRefund = await refundRazorpayPaymentApi({
      paymentId: pay.razorpay_payment_id,
      amountPaise: pay.amount_paise,
      notes: { reason: opts.reason, order_id: pay.order_id },
    });
    refundId = rzpRefund.id;
  }

  const nowIso = new Date().toISOString();
  db.transaction(() => {
    db.prepare(
      `UPDATE payments
       SET status = 'refunded', refund_id = ?, refund_amount_paise = amount_paise,
           refund_reason = ?, refunded_at = ?, updated_at = ?
       WHERE id = ?`
    ).run(refundId, opts.reason, nowIso, nowIso, pay.id);

    db.prepare(`UPDATE payment_orders SET status = 'refunded', updated_at = ? WHERE id = ?`).run(
      nowIso,
      pay.order_id
    );

    if (opts.revokePlan) {
      db.prepare(
        `UPDATE subscriptions
         SET plan = 'free', status = 'canceled', current_period_end = NULL,
             cancel_at_period_end = 0, manual_grant_reason = NULL, updated_at = ?
         WHERE user_id = ?`
      ).run(nowIso, pay.user_id);
    }
  })();

  recordAudit({
    actorUserId: opts.actorUserId,
    actorEmail: opts.actorEmail,
    action: 'admin_issue_refund',
    details: `Issued refund ${refundId} for payment ${pay.id} (${opts.reason}).`,
  });

  const { payments } = listUserPaymentsAndInvoices(pay.user_id);
  const updatedPayment = payments.find((p) => p.id === pay.id) || null;

  return { refundId, paymentId: pay.id, payment: updatedPayment };
}
