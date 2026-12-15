import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Calculator,
  Check,
  CreditCard,
  Lock,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import { PLANS, formatInrFromPaise, type BillingCycle, type PaidPlanId } from '../../shared/plans';
import type {
  BillingStatusResponse,
  CouponValidationResult,
  DynamicPlanConfig,
  ModelCreditRateRecord,
  PublicPricingResponse,
  UiLanguage,
  UserPublic,
} from '../../shared/types';
import {
  createRazorpayOrder,
  fetchPublicPricing,
  reportRazorpayPaymentFailure,
  validateBillingCoupon,
  verifyRazorpayPayment,
} from '../services/api';
import { MarcoLogo } from './MarcoLogo';

interface RazorpayHandlerResponse {
  razorpay_payment_id: string;
  razorpay_order_id?: string;
  razorpay_subscription_id?: string;
  razorpay_signature: string;
}

interface RazorpayFailureEvent {
  error?: {
    code?: string;
    description?: string;
    reason?: string;
  };
}

interface RazorpayCheckoutInstance {
  open: () => void;
  on: (event: 'payment.failed', cb: (resp: RazorpayFailureEvent) => void) => void;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayCheckoutInstance;
  }
}

let razorpaySdkPromise: Promise<void> | null = null;

function loadRazorpayCheckoutScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Window unavailable.'));
  }
  if (window.Razorpay) {
    return Promise.resolve();
  }
  if (razorpaySdkPromise) {
    return razorpaySdkPromise;
  }
  razorpaySdkPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => {
          razorpaySdkPromise = null;
          reject(new Error('Failed to load Razorpay Checkout SDK.'));
        },
        { once: true }
      );
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      razorpaySdkPromise = null;
      reject(new Error('Could not load Razorpay Checkout. Check network or CSP settings.'));
    };
    document.head.appendChild(script);
  });
  return razorpaySdkPromise;
}

const COMPARISON_ROWS: Array<{ key: string; label: string }> = [
  { key: 'chat_access', label: 'AI Chat Access' },
  { key: 'premium_models', label: 'Premium Reasoning & Vision' },
  { key: 'image_gen', label: 'AI Image Generation' },
  { key: 'video_gen', label: 'AI Video Studio' },
  { key: 'video_models', label: 'Supported Video Models' },
  { key: 'image_resolution', label: 'Max Image Resolution' },
  { key: 'video_duration', label: 'Max Video Duration' },
  { key: 'monthly_credits', label: 'Monthly AI Credits' },
  { key: 'priority_processing', label: 'Priority Processing' },
  { key: 'history', label: 'Workspace & Chat History' },
  { key: 'storage', label: 'Cloud Workspace Storage' },
  { key: 'commercial_usage', label: 'Commercial Usage Rights' },
  { key: 'support_level', label: 'Support Level' },
];

const FALLBACK_PLANS: DynamicPlanConfig[] = (['basic', 'pro', 'ultra'] as const).map((id, idx) => {
  const def = PLANS[id];
  return {
    id,
    slug: id,
    name: def.name,
    nameGu: def.nameGu,
    tagline: def.tagline,
    monthlyPriceInrPaise: def.monthlyPriceInrPaise,
    yearlyPriceInrPaise: def.yearlyPriceInrPaise,
    monthlyDiscountPct: 0,
    yearlyDiscountPct: 20,
    monthlyCredits: def.monthlyCredits,
    dailyMessageLimit: def.dailyMessageLimit,
    maxUploadBytes: def.maxUploadBytes,
    imageLimitMonthly: def.imageLimitMonthly,
    videoLimitMonthly: def.videoLimitMonthly,
    modelCategories: def.modelCategories,
    maxImageResolution: def.maxImageResolution,
    maxVideoDurationSec: def.maxVideoDurationSec,
    storageLimitMb: def.storageLimitMb,
    priorityQueue: def.features.priorityQueue,
    commercialRights: def.features.commercialRights,
    supportLevel: def.supportLevel,
    razorpayMonthlyPlanId: null,
    razorpayYearlyPlanId: null,
    isRecommended: id === 'pro',
    enabled: true,
    sortOrder: idx + 1,
    features: def.featureList.map((label, fIdx) => ({
      id: `${id}-${fIdx}`,
      planId: id,
      label,
      included: true,
      sortOrder: fIdx,
    })),
    comparisonMap: {
      chat_access: id === 'basic' ? 'Standard Chat' : 'All Chat + Reasoning',
      premium_models: id === 'basic' ? 'Standard tier' : 'Full Access',
      image_gen: `${def.imageLimitMonthly.toLocaleString('en-IN')} / mo`,
      video_gen: `${def.videoLimitMonthly.toLocaleString('en-IN')} / mo`,
      video_models: id === 'basic' ? 'Standard (5s)' : 'All Studio Models',
      image_resolution: def.maxImageResolution,
      video_duration: `${def.maxVideoDurationSec} sec`,
      monthly_credits: `${def.monthlyCredits.toLocaleString('en-IN')} credits`,
      priority_processing: def.features.priorityQueue ? 'Priority Queue' : 'Standard',
      history: 'Synced Unlimited',
      storage: `${Math.round(def.storageLimitMb / 1024)} GB`,
      commercial_usage: def.features.commercialRights ? 'Included' : 'Personal only',
      support_level: def.supportLevel,
    },
  };
});

interface PricingViewProps {
  currentUser: UserPublic | null;
  billing: BillingStatusResponse | null;
  language: UiLanguage;
  onClose: () => void;
  onOpenSignIn: () => void;
  onOpenBillingDashboard?: () => void;
  onOpenSettings?: () => void;
  onPaymentCompleted?: () => void;
  onRefreshBilling?: () => void;
}

export const PricingView: React.FC<PricingViewProps> = ({
  currentUser,
  billing,
  onClose,
  onOpenSignIn,
  onOpenBillingDashboard,
  onOpenSettings,
  onPaymentCompleted,
  onRefreshBilling,
}) => {
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('monthly');
  const [pricingData, setPricingData] = useState<PublicPricingResponse | null>(null);
  const [loading, setLoading] = useState(true);

  // Modal notice (never window.alert)
  const [modalNotice, setModalNotice] = useState<{ title: string; body: string; isError?: boolean } | null>(
    null
  );

  // Checkout Review Modal
  const [checkoutPlan, setCheckoutPlan] = useState<DynamicPlanConfig | null>(null);
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<CouponValidationResult | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [couponBusy, setCouponBusy] = useState(false);
  const [recurringConsent, setRecurringConsent] = useState(false);
  const [customerGstin, setCustomerGstin] = useState('');
  const [customerState, setCustomerState] = useState('24');
  const [checkoutBusy, setCheckoutBusy] = useState(false);

  // Usage Calculator State
  const [calcFocus, setCalcFocus] = useState<'all' | 'chat' | 'image' | 'video'>('all');
  const [calcStdChats, setCalcStdChats] = useState(120);
  const [calcAdvChats, setCalcAdvChats] = useState(40);
  const [calcImages, setCalcImages] = useState(50);
  const [calcVideos, setCalcVideos] = useState(12);
  const [calcVideoDuration, setCalcVideoDuration] = useState<'5' | '10'>('5');
  const [calcModelTier, setCalcModelTier] = useState<'standard' | 'premium'>('standard');

  const loadPricing = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchPublicPricing();
      setPricingData({
        plans: res.plans,
        creditRates: res.creditRates,
        promoBanner: res.promoBanner,
        gst: res.gst,
        razorpay: res.razorpay,
      });
    } catch {
      // Fall back to static defaults gracefully
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPricing();
  }, [loadPricing]);

  const plans = useMemo<DynamicPlanConfig[]>(() => {
    if (pricingData?.plans && pricingData.plans.length > 0) {
      return pricingData.plans.filter((p) => p.id !== 'free' && p.enabled);
    }
    return FALLBACK_PLANS;
  }, [pricingData]);

  const creditRates = useMemo<ModelCreditRateRecord[]>(() => {
    return pricingData?.creditRates || [];
  }, [pricingData]);

  const gstRatePct = pricingData?.gst?.gstRatePct ?? 18;

  // Live credit calculator computation
  const calcStats = useMemo(() => {
    const findRate = (cat: ModelCreditRateRecord['category'], fallback: number): ModelCreditRateRecord => {
      const found = creditRates.find((r) => r.category === cat && r.enabled);
      return (
        found || {
          id: cat,
          category: cat,
          modelPattern: '*',
          displayName: cat,
          creditsPerUnit: fallback,
          durationMultipliers: { '5': 1, '10': 2 },
          enabled: true,
          updatedAt: '',
        }
      );
    };

    const stdChatRate = findRate('basic_chat', 1).creditsPerUnit;
    const advChatRate = findRate('advanced_chat', 3).creditsPerUnit;
    const imgRate = findRate('image', 10).creditsPerUnit;
    const vidRateObj = findRate('video', 50);
    const vidMultiplier = Number(vidRateObj.durationMultipliers?.[calcVideoDuration] ?? (calcVideoDuration === '10' ? 2 : 1));
    const vidPerUnit = Math.round(vidRateObj.creditsPerUnit * vidMultiplier * (calcModelTier === 'premium' ? 1.25 : 1));
    const imgPerUnit = Math.round(imgRate * (calcModelTier === 'premium' ? 1.2 : 1));

    const chatCredits =
      calcFocus === 'image' || calcFocus === 'video'
        ? 0
        : calcStdChats * stdChatRate + calcAdvChats * advChatRate;
    const imageCredits = calcFocus === 'chat' || calcFocus === 'video' ? 0 : calcImages * imgPerUnit;
    const videoCredits = calcFocus === 'chat' || calcFocus === 'image' ? 0 : calcVideos * vidPerUnit;
    const totalCredits = chatCredits + imageCredits + videoCredits;

    const sortedPaid = [...plans].sort((a, b) => a.monthlyCredits - b.monthlyCredits);
    const recommendedPlan =
      sortedPaid.find(
        (p) =>
          p.monthlyCredits >= totalCredits &&
          (calcFocus !== 'video' || calcVideos === 0 || calcVideoDuration === '5' || p.maxVideoDurationSec >= 10)
      ) || sortedPaid[sortedPaid.length - 1];

    return {
      chatCredits,
      imageCredits,
      videoCredits,
      totalCredits,
      recommendedPlan,
    };
  }, [calcAdvChats, calcFocus, calcImages, calcModelTier, calcStdChats, calcVideoDuration, calcVideos, creditRates, plans]);

  const openCheckoutForPlan = (plan: DynamicPlanConfig) => {
    if (!currentUser) {
      onOpenSignIn();
      return;
    }
    if (!pricingData?.razorpay?.configured) {
      setModalNotice({
        title: 'Payment Gateway Not Configured',
        body: 'Razorpay credentials are not configured yet. Ask the administrator to add Razorpay Test/Live keys in Admin → Pricing & Payments.',
        isError: true,
      });
      return;
    }
    setCheckoutPlan(plan);
    setCouponInput('');
    setAppliedCoupon(null);
    setCouponError(null);
    setRecurringConsent(false);
  };

  const checkoutSummary = useMemo(() => {
    if (!checkoutPlan) return null;
    if (appliedCoupon && appliedCoupon.valid) {
      return {
        subtotalPaise: appliedCoupon.subtotalPaise,
        discountPaise: appliedCoupon.discountPaise,
        taxablePaise: appliedCoupon.taxablePaise,
        gstRatePct: appliedCoupon.gstRatePct,
        gstPaise: appliedCoupon.gstPaise,
        totalPaise: appliedCoupon.totalPaise,
      };
    }
    const subtotalPaise =
      billingCycle === 'yearly'
        ? checkoutPlan.yearlyPriceInrPaise
        : checkoutPlan.monthlyPriceInrPaise;
    const discountPaise = 0;
    const taxablePaise = subtotalPaise;
    const gstPaise = Math.round((taxablePaise * gstRatePct) / 100);
    return {
      subtotalPaise,
      discountPaise,
      taxablePaise,
      gstRatePct,
      gstPaise,
      totalPaise: taxablePaise + gstPaise,
    };
  }, [appliedCoupon, billingCycle, checkoutPlan, gstRatePct]);

  const handleApplyCoupon = async () => {
    if (!checkoutPlan || !couponInput.trim()) return;
    setCouponBusy(true);
    setCouponError(null);
    try {
      const res = await validateBillingCoupon({
        code: couponInput.trim(),
        planId: checkoutPlan.id as PaidPlanId,
        billingCycle,
      });
      if (!res.valid) {
        setAppliedCoupon(null);
        setCouponError(res.reason || 'Coupon is not valid for this plan.');
      } else {
        setAppliedCoupon(res);
      }
    } catch (err) {
      setAppliedCoupon(null);
      setCouponError(err instanceof Error ? err.message : 'Unable to apply coupon.');
    } finally {
      setCouponBusy(false);
    }
  };

  const handleLaunchRazorpay = async () => {
    if (!checkoutPlan || !currentUser) return;
    setCheckoutBusy(true);
    try {
      const [{ checkout }] = await Promise.all([
        createRazorpayOrder({
          planId: checkoutPlan.id as PaidPlanId,
          billingCycle,
          couponCode: appliedCoupon?.valid ? appliedCoupon.code : undefined,
          recurringConsent,
          customerGstin: customerGstin.trim() || undefined,
          customerState: customerState.trim() || undefined,
        }),
        loadRazorpayCheckoutScript(),
      ]);

      if (!window.Razorpay) {
        throw new Error('Razorpay Checkout SDK failed to initialize.');
      }

      const options: Record<string, unknown> = {
        key: checkout.razorpayKeyId,
        amount: checkout.totalPaise,
        currency: checkout.currency,
        name: 'MARCO AI',
        description: `${checkout.planName} (${checkout.billingCycle}) + ${checkoutPlan.monthlyCredits.toLocaleString('en-IN')} AI Credits`,
        prefill: checkout.prefill,
        theme: { color: '#E8805A' },
        notes: {
          marcoOrderId: checkout.orderId,
          planId: checkout.planId,
          billingCycle: checkout.billingCycle,
        },
        modal: {
          ondismiss: () => {
            reportRazorpayPaymentFailure({
              orderId: checkout.orderId,
              reason: 'Customer dismissed Razorpay Checkout',
            }).catch(() => undefined);
            setCheckoutBusy(false);
          },
        },
        handler: async (resp: RazorpayHandlerResponse) => {
          try {
            const verifyRes = await verifyRazorpayPayment({
              orderId: checkout.orderId,
              razorpay_order_id: resp.razorpay_order_id,
              razorpay_subscription_id: resp.razorpay_subscription_id,
              razorpay_payment_id: resp.razorpay_payment_id,
              razorpay_signature: resp.razorpay_signature,
              customerGstin: customerGstin.trim() || undefined,
              customerState: customerState.trim() || undefined,
            });
            setCheckoutPlan(null);
            setCheckoutBusy(false);
            onRefreshBilling?.();
            if (onPaymentCompleted) {
              onPaymentCompleted();
            } else {
              setModalNotice({
                title: `${checkout.planName} Activated`,
                body: `Payment verified! Invoice ${verifyRes.invoice.invoiceNumber} is ready in your Billing Dashboard.`,
              });
            }
          } catch (verifyErr) {
            setCheckoutBusy(false);
            setModalNotice({
              title: 'Payment Verification Failed',
              body:
                verifyErr instanceof Error
                  ? verifyErr.message
                  : 'We could not verify your Razorpay payment signature.',
              isError: true,
            });
          }
        },
      };

      if (checkout.flow === 'subscription' && checkout.razorpaySubscriptionId) {
        options.subscription_id = checkout.razorpaySubscriptionId;
      } else if (checkout.razorpayOrderId) {
        options.order_id = checkout.razorpayOrderId;
      }

      const rzp = new window.Razorpay(options);
      rzp.on('payment.failed', (evt: RazorpayFailureEvent) => {
        const reason =
          evt.error?.description || evt.error?.reason || 'Payment failed in Razorpay Checkout.';
        reportRazorpayPaymentFailure({
          orderId: checkout.orderId,
          reason,
        }).catch(() => undefined);
        setCheckoutBusy(false);
        setModalNotice({
          title: 'Payment Failed',
          body: `${reason} You can retry with another UPI ID, card, or net banking method.`,
          isError: true,
        });
      });

      rzp.open();
    } catch (err) {
      setCheckoutBusy(false);
      setModalNotice({
        title: 'Checkout Error',
        body: err instanceof Error ? err.message : 'Unable to start Razorpay checkout.',
        isError: true,
      });
    }
  };

  const canSubscribeRecurring = useMemo(() => {
    if (!checkoutPlan || !pricingData?.razorpay?.recurringEnabled) return false;
    const planId =
      billingCycle === 'yearly'
        ? checkoutPlan.razorpayYearlyPlanId
        : checkoutPlan.razorpayMonthlyPlanId;
    return Boolean(planId && planId.trim());
  }, [billingCycle, checkoutPlan, pricingData?.razorpay?.recurringEnabled]);

  const currentUserPlanActive = currentUser && billing && billing.status === 'active';

  return (
    <div className="flex-1 overflow-y-auto bg-[#050507] text-[#F5F6FA] flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#050507]/85 backdrop-blur-xl px-4 sm:px-8 py-3.5">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.12] bg-white/[0.03] px-3.5 py-1.5 text-xs font-medium text-[#D5DCEA] hover:border-[#E8805A]/60 transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{currentUser ? 'Workspace' : 'Home'}</span>
            </button>
            <div className="hidden sm:flex items-center gap-2">
              <MarcoLogo variant="compact" size={24} />
              <span className="font-serif-display text-sm font-semibold">MARCO AI</span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {currentUser ? (
              <>
                {billing?.credits && (
                  <div className="hidden md:inline-flex items-center gap-1.5 rounded-full border border-white/[0.1] bg-[#0D0F16] px-3 py-1.5 text-xs font-medium text-[#CBD4E6] tabular-nums">
                    <Sparkles className="w-3.5 h-3.5 text-[#E8805A]" />
                    <span>{billing.credits.availableCredits.toLocaleString('en-IN')} Credits</span>
                  </div>
                )}
                {onOpenBillingDashboard && (
                  <button
                    type="button"
                    onClick={onOpenBillingDashboard}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.12] bg-white/[0.04] px-3.5 py-1.5 text-xs font-medium text-[#E4E8F2] hover:border-[#E8805A]/60 transition-colors cursor-pointer"
                  >
                    <Receipt className="w-3.5 h-3.5 text-[#E8805A]" />
                    <span>Billing & Invoices</span>
                  </button>
                )}
              </>
            ) : (
              <button
                type="button"
                onClick={onOpenSignIn}
                className="rounded-full marco-cta-gradient px-4 py-1.5 text-xs font-semibold text-white cursor-pointer"
              >
                Sign in to Subscribe
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-8 py-10 sm:py-14 space-y-16">
        {/* HERO SECTION */}
        <section className="text-center space-y-6">
          {pricingData?.promoBanner?.enabled && pricingData.promoBanner.text && (
            <div className="inline-flex items-center gap-2 rounded-lg border border-[#E8805A]/40 bg-[#E8805A]/12 px-3.5 py-1.5 text-xs font-semibold text-[#F4BE88]">
              <Tag className="w-3.5 h-3.5 text-[#E8805A]" />
              <span>{pricingData.promoBanner.text}</span>
            </div>
          )}

          <div className="space-y-3 max-w-3xl mx-auto">
            <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-white text-balance leading-[1.08]">
              Choose Your Power. Create Without Limits.
            </h1>
            <p className="text-sm sm:text-base text-[#909BB3] max-w-2xl mx-auto">
              Unlock the full potential of MARCO AI with plans designed for every creator.
            </p>
          </div>

          {/* Monthly / Yearly Toggle */}
          <div className="flex justify-center pt-1">
            <div className="inline-flex items-center rounded-xl border border-white/[0.1] bg-[#0D0F16] p-1">
              <button
                type="button"
                onClick={() => setBillingCycle('monthly')}
                className={`rounded-lg px-4 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                  billingCycle === 'monthly'
                    ? 'bg-[#E8805A] text-white'
                    : 'text-[#909BB3] hover:text-white'
                }`}
              >
                Monthly
              </button>
              <button
                type="button"
                onClick={() => setBillingCycle('yearly')}
                className={`rounded-lg px-4 py-2 text-xs font-semibold transition-colors inline-flex items-center gap-2 cursor-pointer ${
                  billingCycle === 'yearly'
                    ? 'bg-[#E8805A] text-white'
                    : 'text-[#909BB3] hover:text-white'
                }`}
              >
                <span>Yearly</span>
                <span className="rounded px-1.5 py-0.5 text-[10px] font-bold bg-emerald-500/20 text-emerald-300">
                  Save 20%
                </span>
              </button>
            </div>
          </div>
        </section>

        {/* PRICING CARDS GRID (BASIC, PRO, ULTRA) */}
        <section aria-label="MARCO AI Subscription Plans">
          {loading && !pricingData ? (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {[0, 1, 2].map((idx) => (
                <div
                  key={idx}
                  className="h-[460px] rounded-2xl border border-white/[0.08] bg-[#0D0F16] p-6 animate-pulse"
                />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-stretch">
              {plans.map((plan) => {
                const isRec = plan.isRecommended;
                const pricePaise =
                  billingCycle === 'yearly'
                    ? Math.round(plan.yearlyPriceInrPaise / 12)
                    : plan.monthlyPriceInrPaise;
                const totalCyclePaise =
                  billingCycle === 'yearly'
                    ? plan.yearlyPriceInrPaise
                    : plan.monthlyPriceInrPaise;
                const isCurrentPlan =
                  Boolean(currentUserPlanActive && billing?.plan === plan.id);
                const discountPct =
                  billingCycle === 'yearly'
                    ? plan.yearlyDiscountPct
                    : plan.monthlyDiscountPct;

                return (
                  <div
                    key={plan.id}
                    className={`relative rounded-2xl border bg-[#0D0F16] p-6 sm:p-7 flex flex-col justify-between space-y-6 transition-transform duration-200 hover:-translate-y-0.5 ${
                      isRec
                        ? 'border-[#E8805A]/70 shadow-[0_24px_60px_-28px_rgba(232,128,90,0.45)]'
                        : 'border-white/[0.09]'
                    }`}
                  >
                    <div className="space-y-5">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <h2 className="text-xl font-bold text-white">{plan.name}</h2>
                          <p className="text-xs text-[#909BB3] mt-1 leading-relaxed">
                            {plan.tagline}
                          </p>
                        </div>
                        {isRec && (
                          <span className="shrink-0 rounded-md bg-[#E8805A]/20 border border-[#E8805A]/45 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-[#F4BE88]">
                            Most Popular
                          </span>
                        )}
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-baseline gap-2">
                          <span className="text-3xl sm:text-4xl font-bold tracking-tight text-white tabular-nums">
                            {formatInrFromPaise(pricePaise)}
                          </span>
                          <span className="text-xs text-[#909BB3]">/ month</span>
                        </div>
                        <div className="text-[11px] text-[#8E99B2] tabular-nums">
                          {billingCycle === 'yearly'
                            ? `Billed ${formatInrFromPaise(totalCyclePaise)} yearly`
                            : 'Billed monthly'}
                          {discountPct > 0 ? ` · ${discountPct}% off` : ''} · +{gstRatePct}% GST
                        </div>
                      </div>

                      {/* Credit Highlight Box */}
                      <div className="rounded-xl border border-white/[0.08] bg-[#07080D] p-3.5 flex items-center justify-between">
                        <div>
                          <div className="text-[11px] text-[#909BB3]">Monthly AI Credits</div>
                          <div className="text-base font-bold text-[#F4BE88] tabular-nums">
                            {plan.monthlyCredits.toLocaleString('en-IN')} Credits
                          </div>
                        </div>
                        <div className="text-right text-[11px] text-[#8E99B2] tabular-nums">
                          <div>{plan.imageLimitMonthly} images</div>
                          <div>{plan.videoLimitMonthly} videos</div>
                        </div>
                      </div>

                      <ul className="space-y-2.5 text-xs text-[#CBD4E6]">
                        {plan.features.map((feat) => (
                          <li key={feat.id} className="flex items-start gap-2.5">
                            <Check className="w-4 h-4 text-[#E8805A] shrink-0 mt-0.5" />
                            <span>{feat.label}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="pt-2 space-y-2">
                      {isCurrentPlan ? (
                        <button
                          type="button"
                          onClick={onOpenBillingDashboard || onClose}
                          className="w-full rounded-xl border border-[#E8805A]/50 bg-[#E8805A]/15 py-3 text-xs font-semibold text-[#F4BE88] cursor-pointer"
                        >
                          Current Active Plan · Manage
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => openCheckoutForPlan(plan)}
                          className={`w-full inline-flex items-center justify-center gap-2 rounded-xl py-3 px-4 text-xs font-semibold transition-colors cursor-pointer ${
                            isRec
                              ? 'marco-cta-gradient text-white shadow-[0_8px_24px_-8px_rgba(232,128,90,0.65)]'
                              : 'border border-white/15 bg-white/[0.05] hover:border-[#E8805A]/70 text-white'
                          }`}
                        >
                          <span>{currentUser ? `Get ${plan.name}` : `Sign in for ${plan.name}`}</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <div className="text-center text-[11px] text-[#7E89A3]">
                        UPI, Cards, NetBanking &amp; Wallets via Razorpay
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* INTERACTIVE CREDIT & USAGE CALCULATOR */}
        <section className="rounded-2xl border border-white/[0.09] bg-[#0D0F16] p-6 sm:p-8 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/[0.07] pb-5">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#E8805A]/15 border border-[#E8805A]/30 flex items-center justify-center text-[#E8805A]">
                <Calculator className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-lg sm:text-xl font-bold text-white">
                  AI Usage &amp; Credit Calculator
                </h2>
                <p className="text-xs text-[#909BB3]">
                  Estimate monthly AI credits based on live credit rates and pick the right plan.
                </p>
              </div>
            </div>

            <div className="inline-flex flex-wrap rounded-xl border border-white/[0.08] bg-[#07080D] p-1 gap-1 text-xs">
              {(
                [
                  ['all', 'All Tools'],
                  ['chat', 'Chat'],
                  ['image', 'Images'],
                  ['video', 'Video'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setCalcFocus(key)}
                  className={`rounded-lg px-3 py-1.5 font-medium cursor-pointer transition-colors ${
                    calcFocus === key
                      ? 'bg-[#E8805A] text-white'
                      : 'text-[#909BB3] hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-5 text-xs">
              {(calcFocus === 'all' || calcFocus === 'chat') && (
                <>
                  <div className="space-y-2 rounded-xl border border-white/[0.07] bg-[#07080D] p-4">
                    <div className="flex justify-between">
                      <span className="text-[#CBD4E6] font-medium">Standard Chat Replies</span>
                      <span className="font-mono-code font-semibold text-[#F4BE88] tabular-nums">
                        {calcStdChats} / mo
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1500}
                      step={20}
                      value={calcStdChats}
                      onChange={(e) => setCalcStdChats(Number(e.target.value))}
                      className="w-full accent-[#E8805A]"
                    />
                  </div>

                  <div className="space-y-2 rounded-xl border border-white/[0.07] bg-[#07080D] p-4">
                    <div className="flex justify-between">
                      <span className="text-[#CBD4E6] font-medium">Reasoning / Vision Replies</span>
                      <span className="font-mono-code font-semibold text-[#F4BE88] tabular-nums">
                        {calcAdvChats} / mo
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={500}
                      step={10}
                      value={calcAdvChats}
                      onChange={(e) => setCalcAdvChats(Number(e.target.value))}
                      className="w-full accent-[#E8805A]"
                    />
                  </div>
                </>
              )}

              {(calcFocus === 'all' || calcFocus === 'image') && (
                <div className="space-y-2 rounded-xl border border-white/[0.07] bg-[#07080D] p-4">
                  <div className="flex justify-between">
                    <span className="text-[#CBD4E6] font-medium">AI Images Generated</span>
                    <span className="font-mono-code font-semibold text-[#F4BE88] tabular-nums">
                      {calcImages} / mo
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={600}
                    step={5}
                    value={calcImages}
                    onChange={(e) => setCalcImages(Number(e.target.value))}
                    className="w-full accent-[#E8805A]"
                  />
                </div>
              )}

              {(calcFocus === 'all' || calcFocus === 'video') && (
                <div className="space-y-2 rounded-xl border border-white/[0.07] bg-[#07080D] p-4">
                  <div className="flex justify-between">
                    <span className="text-[#CBD4E6] font-medium">AI Videos Generated</span>
                    <span className="font-mono-code font-semibold text-[#F4BE88] tabular-nums">
                      {calcVideos} / mo
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={150}
                    step={2}
                    value={calcVideos}
                    onChange={(e) => setCalcVideos(Number(e.target.value))}
                    className="w-full accent-[#E8805A]"
                  />
                </div>
              )}

              <div className="space-y-2 rounded-xl border border-white/[0.07] bg-[#07080D] p-4">
                <div className="text-[#CBD4E6] font-medium mb-1">Video Duration</div>
                <div className="flex gap-2">
                  {(['5', '10'] as const).map((dur) => (
                    <button
                      key={dur}
                      type="button"
                      onClick={() => setCalcVideoDuration(dur)}
                      className={`flex-1 rounded-lg border py-1.5 font-medium cursor-pointer ${
                        calcVideoDuration === dur
                          ? 'border-[#E8805A] bg-[#E8805A]/15 text-[#F4BE88]'
                          : 'border-white/10 text-[#909BB3]'
                      }`}
                    >
                      {dur} Seconds
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2 rounded-xl border border-white/[0.07] bg-[#07080D] p-4">
                <div className="text-[#CBD4E6] font-medium mb-1">Model Quality Tier</div>
                <div className="flex gap-2">
                  {(['standard', 'premium'] as const).map((tier) => (
                    <button
                      key={tier}
                      type="button"
                      onClick={() => setCalcModelTier(tier)}
                      className={`flex-1 rounded-lg border py-1.5 font-medium capitalize cursor-pointer ${
                        calcModelTier === tier
                          ? 'border-[#E8805A] bg-[#E8805A]/15 text-[#F4BE88]'
                          : 'border-white/10 text-[#909BB3]'
                      }`}
                    >
                      {tier}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Calculator Output Card */}
            <div className="lg:col-span-5 rounded-xl border border-[#E8805A]/40 bg-[#07080D] p-5 space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-[#909BB3]">
                  Estimated Monthly Need
                </span>
                <span className="text-2xl font-bold text-white tabular-nums">
                  {calcStats.totalCredits.toLocaleString('en-IN')} Credits
                </span>
              </div>

              <div className="space-y-1.5 text-xs border-y border-white/[0.07] py-3 tabular-nums">
                <div className="flex justify-between text-[#909BB3]">
                  <span>Chat &amp; Reasoning</span>
                  <span>{calcStats.chatCredits.toLocaleString('en-IN')} credits</span>
                </div>
                <div className="flex justify-between text-[#909BB3]">
                  <span>AI Image Studio</span>
                  <span>{calcStats.imageCredits.toLocaleString('en-IN')} credits</span>
                </div>
                <div className="flex justify-between text-[#909BB3]">
                  <span>AI Video Studio ({calcVideoDuration}s)</span>
                  <span>{calcStats.videoCredits.toLocaleString('en-IN')} credits</span>
                </div>
              </div>

              {calcStats.recommendedPlan && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-[11px] text-[#909BB3]">Recommended Plan</div>
                      <div className="text-lg font-bold text-[#F4BE88]">
                        MARCO {calcStats.recommendedPlan.name}
                      </div>
                    </div>
                    <div className="text-right tabular-nums">
                      <div className="text-sm font-bold text-white">
                        {formatInrFromPaise(
                          billingCycle === 'yearly'
                            ? Math.round(calcStats.recommendedPlan.yearlyPriceInrPaise / 12)
                            : calcStats.recommendedPlan.monthlyPriceInrPaise
                        )}
                        /mo
                      </div>
                      <div className="text-[11px] text-[#909BB3]">
                        Includes {calcStats.recommendedPlan.monthlyCredits.toLocaleString('en-IN')} credits
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openCheckoutForPlan(calcStats.recommendedPlan!)}
                    className="w-full rounded-xl marco-cta-gradient py-2.5 text-xs font-semibold text-white cursor-pointer"
                  >
                    Continue with {calcStats.recommendedPlan.name}
                  </button>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* FEATURE COMPARISON MATRIX (13 ROWS) */}
        <section className="space-y-5">
          <div className="text-center space-y-2">
            <h2 className="text-2xl sm:text-3xl font-bold text-white">
              Compare Plans Feature by Feature
            </h2>
            <p className="text-xs sm:text-sm text-[#909BB3]">
              Clear limits, credit allocations, and commercial terms across all tiers.
            </p>
          </div>

          <div className="rounded-2xl border border-white/[0.09] bg-[#0D0F16] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/[0.09] bg-[#07080D]">
                    <th className="py-4 px-5 font-semibold text-[#909BB3]">Capability</th>
                    {plans.map((p) => (
                      <th
                        key={p.id}
                        className={`py-4 px-5 font-bold ${
                          p.isRecommended ? 'text-[#F4BE88]' : 'text-white'
                        }`}
                      >
                        {p.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {COMPARISON_ROWS.map((row) => (
                    <tr key={row.key} className="hover:bg-white/[0.02]">
                      <td className="py-3.5 px-5 font-medium text-[#D5DCEA]">{row.label}</td>
                      {plans.map((p) => (
                        <td
                          key={p.id}
                          className="py-3.5 px-5 text-[#9AA5BC] tabular-nums"
                        >
                          {p.comparisonMap?.[row.key] || '—'}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* TRUST / PAYMENT SECURITY STRIP */}
        <section className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <div className="rounded-xl border border-white/[0.08] bg-[#0D0F16] p-4 flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-[#E8805A] shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-white">Verified Razorpay Payments</div>
              <p className="text-[#909BB3] mt-1">
                256-bit TLS checkout with server-verified HMAC-SHA256 signatures and duplicate webhook protection.
              </p>
            </div>
          </div>
          <div className="rounded-xl border border-white/[0.08] bg-[#0D0F16] p-4 flex items-start gap-3">
            <Receipt className="w-5 h-5 text-[#E8805A] shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-white">GST Compliant PDF Invoices</div>
              <p className="text-[#909BB3] mt-1">
                Automatic tax breakdown (CGST/SGST or IGST) with downloadable PDF invoices for every payment.
              </p>
            </div>
          </div>
          <div className="rounded-xl border border-white/[0.08] bg-[#0D0F16] p-4 flex items-start gap-3">
            <Lock className="w-5 h-5 text-[#E8805A] shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-white">Cancel Anytime</div>
              <p className="text-[#909BB3] mt-1">
                Switch plans or cancel recurring billing cleanly from your Billing Dashboard with no lock-in.
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-white/[0.08] bg-[#050507] px-4 sm:px-8 py-8">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#7E89A3]">
          <div className="flex items-center gap-2.5">
            <MarcoLogo variant="compact" size={20} />
            <span>MARCO AI · Powered by Verified Razorpay Checkout</span>
          </div>
          <div className="flex items-center gap-4">
            <button type="button" onClick={onClose} className="hover:text-[#E8805A] cursor-pointer">
              Back to Workspace
            </button>
            {onOpenSettings && (
              <button
                type="button"
                onClick={onOpenSettings}
                className="hover:text-[#E8805A] cursor-pointer"
              >
                API Settings
              </button>
            )}
          </div>
        </div>
      </footer>

      {/* CHECKOUT REVIEW & COUPON MODAL */}
      {checkoutPlan && checkoutSummary && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
          onClick={() => !checkoutBusy && setCheckoutPlan(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-white/[0.12] bg-[#0D0F16] p-6 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <CreditCard className="w-5 h-5 text-[#E8805A]" />
                <div>
                  <h3 className="text-base font-bold text-white">
                    MARCO {checkoutPlan.name} Checkout
                  </h3>
                  <p className="text-[11px] text-[#909BB3]">
                    {billingCycle === 'yearly' ? 'Annual Plan' : 'Monthly Plan'} ·{' '}
                    {checkoutPlan.monthlyCredits.toLocaleString('en-IN')} AI Credits/month
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={checkoutBusy}
                onClick={() => setCheckoutPlan(null)}
                className="p-1.5 rounded-lg text-[#909BB3] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Coupon Code Input */}
            <div className="space-y-2">
              <label className="block text-xs font-medium text-[#CBD4E6]">
                Have a promo coupon?
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={couponInput}
                  onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                  placeholder="Enter coupon code"
                  className="flex-1 rounded-xl border border-white/[0.12] bg-[#07080D] px-3 py-2 text-xs text-white font-mono-code focus:outline-none focus:border-[#E8805A]"
                />
                <button
                  type="button"
                  onClick={handleApplyCoupon}
                  disabled={couponBusy || !couponInput.trim()}
                  className="rounded-xl border border-white/[0.15] bg-white/[0.06] hover:border-[#E8805A] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
                >
                  {couponBusy ? 'Checking...' : 'Apply'}
                </button>
              </div>
              {couponError && <p className="text-[11px] text-red-400">{couponError}</p>}
              {appliedCoupon?.valid && (
                <p className="text-[11px] text-emerald-400">
                  Coupon {appliedCoupon.code} applied (-{formatInrFromPaise(appliedCoupon.discountPaise)}).
                </p>
              )}
            </div>

            {/* Optional GST Fields */}
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-[11px] text-[#909BB3] mb-1">
                  Business GSTIN (Optional)
                </label>
                <input
                  type="text"
                  value={customerGstin}
                  onChange={(e) => setCustomerGstin(e.target.value.toUpperCase())}
                  placeholder="24ABCDE1234F1Z5"
                  className="w-full rounded-xl border border-white/[0.1] bg-[#07080D] px-3 py-2 text-xs text-white font-mono-code focus:outline-none focus:border-[#E8805A]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#909BB3] mb-1">
                  Billing State Code
                </label>
                <input
                  type="text"
                  value={customerState}
                  onChange={(e) => setCustomerState(e.target.value)}
                  placeholder="24 (GJ) / 27 (MH)"
                  className="w-full rounded-xl border border-white/[0.1] bg-[#07080D] px-3 py-2 text-xs text-white font-mono-code focus:outline-none focus:border-[#E8805A]"
                />
              </div>
            </div>

            {canSubscribeRecurring && (
              <label className="flex items-start gap-2.5 rounded-xl border border-white/[0.08] bg-[#07080D] p-3 text-xs text-[#CBD4E6] cursor-pointer">
                <input
                  type="checkbox"
                  checked={recurringConsent}
                  onChange={(e) => setRecurringConsent(e.target.checked)}
                  className="mt-0.5 accent-[#E8805A]"
                />
                <span>
                  Enable automatic recurring {billingCycle} renewal via Razorpay Subscription
                  (cancel anytime from Billing Dashboard).
                </span>
              </label>
            )}

            {/* Price & GST Summary */}
            <div className="rounded-xl border border-white/[0.08] bg-[#07080D] p-4 space-y-2 text-xs tabular-nums">
              <div className="flex justify-between text-[#909BB3]">
                <span>Plan Subtotal</span>
                <span>{formatInrFromPaise(checkoutSummary.subtotalPaise)}</span>
              </div>
              {checkoutSummary.discountPaise > 0 && (
                <div className="flex justify-between text-emerald-400">
                  <span>Coupon Discount</span>
                  <span>-{formatInrFromPaise(checkoutSummary.discountPaise)}</span>
                </div>
              )}
              <div className="flex justify-between text-[#909BB3]">
                <span>GST ({checkoutSummary.gstRatePct}%)</span>
                <span>{formatInrFromPaise(checkoutSummary.gstPaise)}</span>
              </div>
              <div className="pt-2 border-t border-white/[0.08] flex justify-between text-sm font-bold text-white">
                <span>Total Payable</span>
                <span className="text-[#F4BE88]">{formatInrFromPaise(checkoutSummary.totalPaise)}</span>
              </div>
            </div>

            <button
              type="button"
              onClick={handleLaunchRazorpay}
              disabled={checkoutBusy}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl marco-cta-gradient py-3 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
            >
              {checkoutBusy && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
              <span>
                {checkoutBusy
                  ? 'Opening Razorpay Checkout...'
                  : `Pay ${formatInrFromPaise(checkoutSummary.totalPaise)} via Razorpay`}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* IN-APP MODAL DIALOG (NO alert()) */}
      {modalNotice && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
          onClick={() => setModalNotice(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-white/[0.12] bg-[#0D0F16] p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3
              className={`text-sm font-bold ${
                modalNotice.isError ? 'text-red-400' : 'text-white'
              }`}
            >
              {modalNotice.title}
            </h3>
            <p className="text-xs text-[#9AA5BC] leading-relaxed">{modalNotice.body}</p>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setModalNotice(null)}
                className="rounded-xl marco-cta-gradient px-5 py-2 text-xs font-semibold text-white cursor-pointer"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
