import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Coins,
  CreditCard,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Tag,
  Trash2,
} from 'lucide-react';
import { formatInrFromPaise, type PlanId } from '../../shared/plans';
import type {
  AdminBillingOverview,
  CouponRecord,
  DynamicPlanConfig,
  GstSettingsRecord,
  ModelCreditRateRecord,
  PaymentHistoryRecord,
  PaymentSettingsAdminView,
} from '../../shared/types';
import {
  adjustAdminUserCredits,
  deleteAdminCoupon,
  fetchAdminBillingOverview,
  issueAdminRefund,
  saveAdminCoupon,
  saveAdminCreditRate,
  saveAdminGstSettings,
  saveAdminPaymentSettings,
  saveAdminPlan,
  testAdminRazorpayConnection,
} from '../services/api';

interface AdminPricingViewProps {
  embedded?: boolean;
  onClose?: () => void;
}

export const AdminPricingView: React.FC<AdminPricingViewProps> = ({ embedded = false, onClose }) => {
  const [subTab, setSubTab] = useState<'overview' | 'plans' | 'credits' | 'coupons' | 'gateway'>(
    'overview'
  );
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [plans, setPlans] = useState<DynamicPlanConfig[]>([]);
  const [creditRates, setCreditRates] = useState<ModelCreditRateRecord[]>([]);
  const [coupons, setCoupons] = useState<CouponRecord[]>([]);
  const [paymentSettings, setPaymentSettings] = useState<PaymentSettingsAdminView | null>(null);
  const [gstSettings, setGstSettings] = useState<GstSettingsRecord | null>(null);
  const [overview, setOverview] = useState<AdminBillingOverview | null>(null);

  // Gateway form fields (secret inputs start blank so secrets are never leaked)
  const [rzpKeyId, setRzpKeyId] = useState('');
  const [rzpKeySecret, setRzpKeySecret] = useState('');
  const [rzpWebhookSecret, setRzpWebhookSecret] = useState('');
  const [rzpMode, setRzpMode] = useState<'test' | 'live'>('test');
  const [rzpRecurring, setRzpRecurring] = useState(false);
  const [promoEnabled, setPromoEnabled] = useState(true);
  const [promoText, setPromoText] = useState('');

  // Coupon form
  const [couponCode, setCouponCode] = useState('');
  const [couponType, setCouponType] = useState<'percentage' | 'fixed_inr'>('percentage');
  const [couponValue, setCouponValue] = useState(20);
  const [couponFirstOnly, setCouponFirstOnly] = useState(false);
  const [couponPlans, setCouponPlans] = useState<string[]>(['basic', 'pro', 'ultra']);

  // Refund & credit adjustment modals
  const [refundTarget, setRefundTarget] = useState<PaymentHistoryRecord | null>(null);
  const [refundReason, setRefundReason] = useState('Customer requested refund');
  const [refundRevokePlan, setRefundRevokePlan] = useState(true);

  const [creditAdjustTarget, setCreditAdjustTarget] = useState<{
    userId: string;
    email: string;
  } | null>(null);
  const [creditDelta, setCreditDelta] = useState(500);
  const [creditReason, setCreditReason] = useState('Support bonus credits');

  const [modalNotice, setModalNotice] = useState<{ title: string; body: string; isError?: boolean } | null>(
    null
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchAdminBillingOverview();
      setPlans(res.plans);
      setCreditRates(res.creditRates);
      setCoupons(res.coupons);
      setPaymentSettings(res.paymentSettings);
      setGstSettings(res.gstSettings);
      setOverview(res.overview);

      setRzpKeyId(res.paymentSettings.razorpayKeyId || '');
      setRzpMode(res.paymentSettings.mode);
      setRzpRecurring(res.paymentSettings.recurringEnabled);
      setPromoEnabled(res.paymentSettings.promoBadgeEnabled);
      setPromoText(res.paymentSettings.promoBadgeText || '');
      setRzpKeySecret('');
      setRzpWebhookSecret('');
    } catch (err) {
      setModalNotice({
        title: 'Admin Load Failed',
        body: err instanceof Error ? err.message : 'Unable to fetch billing administration data.',
        isError: true,
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleSavePlan = async (plan: DynamicPlanConfig) => {
    setBusy(true);
    try {
      await saveAdminPlan({
        id: plan.id as PlanId,
        name: plan.name,
        nameGu: plan.nameGu,
        tagline: plan.tagline,
        monthlyPriceInrPaise: plan.monthlyPriceInrPaise,
        yearlyPriceInrPaise: plan.yearlyPriceInrPaise,
        monthlyDiscountPct: plan.monthlyDiscountPct,
        yearlyDiscountPct: plan.yearlyDiscountPct,
        monthlyCredits: plan.monthlyCredits,
        dailyMessageLimit: plan.dailyMessageLimit,
        maxUploadBytes: plan.maxUploadBytes,
        imageLimitMonthly: plan.imageLimitMonthly,
        videoLimitMonthly: plan.videoLimitMonthly,
        modelCategories: plan.modelCategories,
        maxImageResolution: plan.maxImageResolution,
        maxVideoDurationSec: plan.maxVideoDurationSec,
        storageLimitMb: plan.storageLimitMb,
        priorityQueue: plan.priorityQueue,
        commercialRights: plan.commercialRights,
        supportLevel: plan.supportLevel,
        razorpayMonthlyPlanId: plan.razorpayMonthlyPlanId,
        razorpayYearlyPlanId: plan.razorpayYearlyPlanId,
        isRecommended: plan.isRecommended,
        enabled: plan.enabled,
        sortOrder: plan.sortOrder,
        features: plan.features.map((f) => ({
          id: f.id,
          label: f.label,
          comparisonKey: f.comparisonKey,
          comparisonValue: f.comparisonValue,
          included: f.included,
        })),
      });
      await loadAll();
      setModalNotice({
        title: 'Plan Saved',
        body: `${plan.name} plan settings and pricing updated cleanly.`,
      });
    } catch (err) {
      setModalNotice({
        title: 'Save Plan Error',
        body: err instanceof Error ? err.message : 'Could not update plan.',
        isError: true,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCreditRate = async (rate: ModelCreditRateRecord) => {
    setBusy(true);
    try {
      const res = await saveAdminCreditRate({
        id: rate.id,
        category: rate.category,
        modelPattern: rate.modelPattern,
        displayName: rate.displayName,
        creditsPerUnit: rate.creditsPerUnit,
        durationMultipliers: rate.durationMultipliers,
        enabled: rate.enabled,
      });
      setCreditRates(res.creditRates);
      setModalNotice({
        title: 'Credit Rate Updated',
        body: `${rate.displayName} now deducts ${rate.creditsPerUnit} credits per unit.`,
      });
    } catch (err) {
      setModalNotice({
        title: 'Credit Rate Error',
        body: err instanceof Error ? err.message : 'Unable to save credit rate.',
        isError: true,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!couponCode.trim()) return;
    setBusy(true);
    try {
      await saveAdminCoupon({
        code: couponCode.trim().toUpperCase(),
        discountType: couponType,
        discountValue: couponType === 'fixed_inr' ? couponValue * 100 : couponValue,
        applicablePlans: couponPlans,
        firstPurchaseOnly: couponFirstOnly,
        enabled: true,
      });
      setCouponCode('');
      await loadAll();
      setModalNotice({ title: 'Coupon Created', body: 'Promo coupon saved and ready for checkout.' });
    } catch (err) {
      setModalNotice({
        title: 'Coupon Error',
        body: err instanceof Error ? err.message : 'Could not save coupon.',
        isError: true,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveGateway = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await saveAdminPaymentSettings({
        mode: rzpMode,
        razorpayKeyId: rzpKeyId.trim() || undefined,
        razorpayKeySecret: rzpKeySecret.trim() || undefined,
        razorpayWebhookSecret: rzpWebhookSecret.trim() || undefined,
        recurringEnabled: rzpRecurring,
        promoBadgeEnabled: promoEnabled,
        promoBadgeText: promoText.trim(),
      });
      setPaymentSettings(res.paymentSettings);
      setRzpKeySecret('');
      setRzpWebhookSecret('');
      setModalNotice({
        title: 'Payment Settings Saved',
        body: 'Razorpay credentials encrypted and stored safely.',
      });
    } catch (err) {
      setModalNotice({
        title: 'Gateway Save Failed',
        body: err instanceof Error ? err.message : 'Unable to save payment settings.',
        isError: true,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleTestRazorpay = async () => {
    setBusy(true);
    try {
      const res = await testAdminRazorpayConnection();
      setModalNotice({
        title: res.ok ? 'Razorpay Connected' : 'Razorpay Check Failed',
        body: res.message,
        isError: !res.ok,
      });
    } catch (err) {
      setModalNotice({
        title: 'Razorpay Test Error',
        body: err instanceof Error ? err.message : 'Razorpay connectivity check failed.',
        isError: true,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveGst = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!gstSettings) return;
    setBusy(true);
    try {
      const res = await saveAdminGstSettings({
        businessName: gstSettings.businessName,
        businessAddress: gstSettings.businessAddress,
        gstin: gstSettings.gstin,
        stateCode: gstSettings.stateCode,
        gstRatePct: gstSettings.gstRatePct,
        invoicePrefix: gstSettings.invoicePrefix,
      });
      setGstSettings(res.gstSettings);
      setModalNotice({ title: 'GST Invoice Settings Saved', body: 'Tax invoice defaults updated.' });
    } catch (err) {
      setModalNotice({
        title: 'GST Save Failed',
        body: err instanceof Error ? err.message : 'Could not update GST settings.',
        isError: true,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmRefund = async () => {
    if (!refundTarget) return;
    setBusy(true);
    try {
      const res = await issueAdminRefund(refundTarget.id, {
        reason: refundReason,
        revokePlan: refundRevokePlan,
      });
      setRefundTarget(null);
      await loadAll();
      setModalNotice({
        title: 'Refund Issued',
        body: `Razorpay refund ${res.refundId} processed successfully.`,
      });
    } catch (err) {
      setModalNotice({
        title: 'Refund Failed',
        body: err instanceof Error ? err.message : 'Unable to process Razorpay refund.',
        isError: true,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmCreditAdjust = async () => {
    if (!creditAdjustTarget) return;
    setBusy(true);
    try {
      await adjustAdminUserCredits({
        userId: creditAdjustTarget.userId,
        delta: creditDelta,
        reason: creditReason,
      });
      setCreditAdjustTarget(null);
      await loadAll();
      setModalNotice({
        title: 'Credits Adjusted',
        body: `Applied ${creditDelta >= 0 ? `+${creditDelta}` : creditDelta} credits to ${creditAdjustTarget.email}.`,
      });
    } catch (err) {
      setModalNotice({
        title: 'Credit Adjustment Error',
        body: err instanceof Error ? err.message : 'Could not adjust credits.',
        isError: true,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={
        embedded
          ? 'max-w-5xl space-y-6'
          : 'flex-1 overflow-y-auto bg-[#050507] text-[#F5F6FA] p-4 sm:p-8'
      }
    >
      <div className={embedded ? 'space-y-6' : 'max-w-6xl mx-auto space-y-6'}>
        {!embedded && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
            <div className="flex items-center gap-3">
              {onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.12] bg-white/[0.04] px-3.5 py-1.5 text-xs font-medium text-[#D5DCEA] hover:border-[#E8805A]/60 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Workspace</span>
                </button>
              )}
              <div>
                <h1 className="text-xl font-bold text-white">Pricing, Credits &amp; Razorpay Admin</h1>
                <p className="text-xs text-[#909BB3]">
                  Manage plans, credit rules, promo coupons, GST invoices, refunds, and Razorpay keys.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={loadAll}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.12] bg-[#0D0F16] px-3.5 py-1.5 text-xs text-[#D5DCEA] cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        )}

        {/* Admin Billing Sub-navigation */}
        <div className="flex flex-wrap gap-2">
          {(
            [
              ['overview', 'Revenue & Ledger'],
              ['plans', 'Plans & Features'],
              ['credits', 'Credit Rates'],
              ['coupons', 'Promo Coupons'],
              ['gateway', 'Razorpay & GST'],
            ] as const
          ).map(([tabKey, label]) => (
            <button
              key={tabKey}
              type="button"
              onClick={() => setSubTab(tabKey)}
              className={`rounded-xl px-4 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                subTab === tabKey
                  ? 'bg-[#E8805A] text-white'
                  : 'border border-white/[0.1] bg-[#0D0F16] text-[#909BB3] hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* 1. OVERVIEW / SUBSCRIPTIONS / PAYMENTS */}
        {subTab === 'overview' && overview && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
              <div className="rounded-2xl border border-white/[0.08] bg-[#0D0F16] p-4">
                <div className="text-[#909BB3]">Total Revenue</div>
                <div className="mt-1 text-xl font-bold text-white tabular-nums">
                  {formatInrFromPaise(overview.totalRevenuePaise)}
                </div>
              </div>
              <div className="rounded-2xl border border-white/[0.08] bg-[#0D0F16] p-4">
                <div className="text-[#909BB3]">Active Paid Subscriptions</div>
                <div className="mt-1 text-xl font-bold text-[#F4BE88] tabular-nums">
                  {overview.activeSubscriptionsCount}
                </div>
              </div>
              <div className="rounded-2xl border border-white/[0.08] bg-[#0D0F16] p-4">
                <div className="text-[#909BB3]">Credits Granted / Used</div>
                <div className="mt-1 text-base font-bold text-white tabular-nums">
                  {overview.totalCreditsGranted.toLocaleString('en-IN')} /{' '}
                  {overview.totalCreditsUsed.toLocaleString('en-IN')}
                </div>
              </div>
              <div className="rounded-2xl border border-white/[0.08] bg-[#0D0F16] p-4">
                <div className="text-[#909BB3]">Failed / Refunded</div>
                <div className="mt-1 text-base font-bold text-red-300 tabular-nums">
                  {overview.failedPaymentsCount} failed · {formatInrFromPaise(overview.refundedAmountPaise)}
                </div>
              </div>
            </div>

            {/* Payments & Refunds Table */}
            <div className="rounded-2xl border border-white/[0.09] bg-[#0D0F16] overflow-hidden">
              <div className="px-5 py-3.5 border-b border-white/[0.08] text-sm font-bold text-white">
                Payments &amp; Refunds
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.07] bg-[#07080D] text-[#909BB3]">
                      <th className="py-3 px-4">User</th>
                      <th className="py-3 px-4">Order</th>
                      <th className="py-3 px-4">Plan</th>
                      <th className="py-3 px-4">Amount</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {overview.payments.map((p) => (
                      <tr key={p.id}>
                        <td className="py-3 px-4 text-[#D5DCEA]">{p.userEmail || p.userId}</td>
                        <td className="py-3 px-4 font-mono-code text-[#909BB3]">{p.orderId}</td>
                        <td className="py-3 px-4 uppercase">{p.planId}</td>
                        <td className="py-3 px-4 font-semibold tabular-nums">
                          {formatInrFromPaise(p.amountPaise)}
                        </td>
                        <td className="py-3 px-4 uppercase text-[10px] font-semibold">{p.status}</td>
                        <td className="py-3 px-4 text-right">
                          {p.status === 'captured' && p.razorpayPaymentId && (
                            <button
                              type="button"
                              onClick={() => setRefundTarget(p)}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-500/35 bg-red-500/10 px-2.5 py-1 text-[11px] text-red-300 cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Refund</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* User Subscriptions & Credit Adjustment Table */}
            <div className="rounded-2xl border border-white/[0.09] bg-[#0D0F16] overflow-hidden">
              <div className="px-5 py-3.5 border-b border-white/[0.08] text-sm font-bold text-white">
                User Subscriptions &amp; Credit Wallets
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.07] bg-[#07080D] text-[#909BB3]">
                      <th className="py-3 px-4">User</th>
                      <th className="py-3 px-4">Plan</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Available Credits</th>
                      <th className="py-3 px-4 text-right">Adjust</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {overview.subscriptions.map((sub) => (
                      <tr key={sub.userId}>
                        <td className="py-3 px-4 text-[#D5DCEA]">{sub.email}</td>
                        <td className="py-3 px-4 uppercase font-semibold">{sub.plan}</td>
                        <td className="py-3 px-4 text-[#909BB3]">{sub.status}</td>
                        <td className="py-3 px-4 font-mono-code text-[#F4BE88] tabular-nums">
                          {sub.availableCredits.toLocaleString('en-IN')}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              setCreditAdjustTarget({ userId: sub.userId, email: sub.email })
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-white/[0.12] bg-white/[0.04] px-2.5 py-1 text-[11px] text-white cursor-pointer"
                          >
                            <Coins className="w-3 h-3 text-[#E8805A]" />
                            <span>Adjust Credits</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* 2. PLANS EDITOR */}
        {subTab === 'plans' && (
          <div className="space-y-4">
            {plans.map((plan) => (
              <div
                key={plan.id}
                className="rounded-2xl border border-white/[0.09] bg-[#0D0F16] p-5 space-y-4 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <span className="text-sm font-bold uppercase text-white">{plan.id}</span>
                    <span className="ml-2 text-[#909BB3]">{plan.tagline}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={plan.isRecommended}
                        onChange={(e) =>
                          setPlans((prev) =>
                            prev.map((p) =>
                              p.id === plan.id ? { ...p, isRecommended: e.target.checked } : p
                            )
                          )
                        }
                        className="accent-[#E8805A]"
                      />
                      <span>Recommended</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={plan.enabled}
                        onChange={(e) =>
                          setPlans((prev) =>
                            prev.map((p) =>
                              p.id === plan.id ? { ...p, enabled: e.target.checked } : p
                            )
                          )
                        }
                        className="accent-[#E8805A]"
                      />
                      <span>Enabled</span>
                    </label>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11px] text-[#909BB3] mb-1">
                      Monthly Price (INR ₹)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={Math.round(plan.monthlyPriceInrPaise / 100)}
                      onChange={(e) =>
                        setPlans((prev) =>
                          prev.map((p) =>
                            p.id === plan.id
                              ? { ...p, monthlyPriceInrPaise: Number(e.target.value) * 100 }
                              : p
                          )
                        )
                      }
                      className="w-full rounded-xl border border-white/[0.1] bg-[#07080D] px-3 py-1.5 text-white tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#909BB3] mb-1">
                      Yearly Price (INR ₹)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={Math.round(plan.yearlyPriceInrPaise / 100)}
                      onChange={(e) =>
                        setPlans((prev) =>
                          prev.map((p) =>
                            p.id === plan.id
                              ? { ...p, yearlyPriceInrPaise: Number(e.target.value) * 100 }
                              : p
                          )
                        )
                      }
                      className="w-full rounded-xl border border-white/[0.1] bg-[#07080D] px-3 py-1.5 text-white tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#909BB3] mb-1">Monthly Credits</label>
                    <input
                      type="number"
                      min={0}
                      value={plan.monthlyCredits}
                      onChange={(e) =>
                        setPlans((prev) =>
                          prev.map((p) =>
                            p.id === plan.id ? { ...p, monthlyCredits: Number(e.target.value) } : p
                          )
                        )
                      }
                      className="w-full rounded-xl border border-white/[0.1] bg-[#07080D] px-3 py-1.5 text-white tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#909BB3] mb-1">Daily Messages</label>
                    <input
                      type="number"
                      min={1}
                      value={plan.dailyMessageLimit}
                      onChange={(e) =>
                        setPlans((prev) =>
                          prev.map((p) =>
                            p.id === plan.id
                              ? { ...p, dailyMessageLimit: Number(e.target.value) }
                              : p
                          )
                        )
                      }
                      className="w-full rounded-xl border border-white/[0.1] bg-[#07080D] px-3 py-1.5 text-white tabular-nums"
                    />
                  </div>
                </div>

                {plan.id !== 'free' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-[#909BB3] mb-1">
                        Razorpay Monthly Plan ID (for Recurring)
                      </label>
                      <input
                        type="text"
                        value={plan.razorpayMonthlyPlanId || ''}
                        onChange={(e) =>
                          setPlans((prev) =>
                            prev.map((p) =>
                              p.id === plan.id
                                ? { ...p, razorpayMonthlyPlanId: e.target.value || null }
                                : p
                            )
                          )
                        }
                        placeholder="plan_..."
                        className="w-full rounded-xl border border-white/[0.1] bg-[#07080D] px-3 py-1.5 font-mono-code text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#909BB3] mb-1">
                        Razorpay Yearly Plan ID
                      </label>
                      <input
                        type="text"
                        value={plan.razorpayYearlyPlanId || ''}
                        onChange={(e) =>
                          setPlans((prev) =>
                            prev.map((p) =>
                              p.id === plan.id
                                ? { ...p, razorpayYearlyPlanId: e.target.value || null }
                                : p
                            )
                          )
                        }
                        placeholder="plan_..."
                        className="w-full rounded-xl border border-white/[0.1] bg-[#07080D] px-3 py-1.5 font-mono-code text-white"
                      />
                    </div>
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleSavePlan(plan)}
                    className="rounded-xl marco-cta-gradient px-4 py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                  >
                    Save {plan.name}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* 3. CREDIT RATES EDITOR */}
        {subTab === 'credits' && (
          <div className="space-y-4">
            {creditRates.map((rate) => (
              <div
                key={rate.id}
                className="rounded-2xl border border-white/[0.09] bg-[#0D0F16] p-5 grid grid-cols-1 sm:grid-cols-12 gap-4 items-end text-xs"
              >
                <div className="sm:col-span-4">
                  <div className="text-[11px] uppercase text-[#E8805A] font-semibold">
                    {rate.category}
                  </div>
                  <div className="font-bold text-white mt-0.5">{rate.displayName}</div>
                  <div className="text-[11px] font-mono-code text-[#7E89A3]">{rate.modelPattern}</div>
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-[11px] text-[#909BB3] mb-1">Credits / Request</label>
                  <input
                    type="number"
                    min={1}
                    value={rate.creditsPerUnit}
                    onChange={(e) =>
                      setCreditRates((prev) =>
                        prev.map((r) =>
                          r.id === rate.id ? { ...r, creditsPerUnit: Number(e.target.value) } : r
                        )
                      )
                    }
                    className="w-full rounded-xl border border-white/[0.1] bg-[#07080D] px-3 py-1.5 text-white tabular-nums"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rate.enabled}
                      onChange={(e) =>
                        setCreditRates((prev) =>
                          prev.map((r) =>
                            r.id === rate.id ? { ...r, enabled: e.target.checked } : r
                          )
                        )
                      }
                      className="accent-[#E8805A]"
                    />
                    <span>Rule Enabled</span>
                  </label>
                </div>
                <div className="sm:col-span-2 flex justify-end">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleSaveCreditRate(rate)}
                    className="rounded-xl marco-cta-gradient px-4 py-2 font-semibold text-white cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* 4. COUPONS CRUD */}
        {subTab === 'coupons' && (
          <div className="space-y-6 text-xs">
            <form
              onSubmit={handleCreateCoupon}
              className="rounded-2xl border border-white/[0.09] bg-[#0D0F16] p-5 space-y-4"
            >
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <Tag className="w-4 h-4 text-[#E8805A]" />
                <span>Create / Update Coupon</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] text-[#909BB3] mb-1">Coupon Code</label>
                  <input
                    type="text"
                    value={couponCode}
                    onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                    placeholder="MARCO20"
                    required
                    className="w-full rounded-xl border border-white/[0.1] bg-[#07080D] px-3 py-2 font-mono-code text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#909BB3] mb-1">Discount Type</label>
                  <select
                    value={couponType}
                    onChange={(e) => setCouponType(e.target.value as 'percentage' | 'fixed_inr')}
                    className="w-full rounded-xl border border-white/[0.1] bg-[#07080D] px-3 py-2 text-white"
                  >
                    <option value="percentage">Percentage (%)</option>
                    <option value="fixed_inr">Fixed INR (₹)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[#909BB3] mb-1">
                    {couponType === 'percentage' ? 'Percent Off' : 'INR Off (₹)'}
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={couponValue}
                    onChange={(e) => setCouponValue(Number(e.target.value))}
                    required
                    className="w-full rounded-xl border border-white/[0.1] bg-[#07080D] px-3 py-2 text-white tabular-nums"
                  />
                </div>
                <div className="flex items-end">
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl marco-cta-gradient py-2 text-xs font-semibold text-white cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Save Coupon</span>
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={couponFirstOnly}
                    onChange={(e) => setCouponFirstOnly(e.target.checked)}
                    className="accent-[#E8805A]"
                  />
                  <span>First purchase only</span>
                </label>
                {(['basic', 'pro', 'ultra'] as const).map((pid) => (
                  <label key={pid} className="inline-flex items-center gap-1.5 uppercase cursor-pointer">
                    <input
                      type="checkbox"
                      checked={couponPlans.includes(pid)}
                      onChange={(e) =>
                        setCouponPlans((prev) =>
                          e.target.checked ? [...prev, pid] : prev.filter((x) => x !== pid)
                        )
                      }
                      className="accent-[#E8805A]"
                    />
                    <span>{pid}</span>
                  </label>
                ))}
              </div>
            </form>

            <div className="rounded-2xl border border-white/[0.09] bg-[#0D0F16] overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/[0.07] bg-[#07080D] text-[#909BB3]">
                    <th className="py-3 px-4">Code</th>
                    <th className="py-3 px-4">Discount</th>
                    <th className="py-3 px-4">Plans</th>
                    <th className="py-3 px-4">Redeemed</th>
                    <th className="py-3 px-4 text-right">Delete</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {coupons.map((c) => (
                    <tr key={c.id}>
                      <td className="py-3 px-4 font-mono-code font-bold text-[#F4BE88]">{c.code}</td>
                      <td className="py-3 px-4 tabular-nums">
                        {c.discountType === 'percentage'
                          ? `${c.discountValue}% off`
                          : `${formatInrFromPaise(c.discountValue)} off`}
                      </td>
                      <td className="py-3 px-4 uppercase text-[#909BB3]">
                        {c.applicablePlans.length ? c.applicablePlans.join(', ') : 'All'}
                      </td>
                      <td className="py-3 px-4 tabular-nums">{c.redeemedCount}</td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteAdminCoupon(c.id);
                            await loadAll();
                          }}
                          className="p-1.5 rounded-lg text-red-400 hover:bg-red-500/10 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 5. RAZORPAY GATEWAY & GST SETTINGS */}
        {subTab === 'gateway' && paymentSettings && gstSettings && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
            <form
              onSubmit={handleSaveGateway}
              className="rounded-2xl border border-white/[0.09] bg-[#0D0F16] p-6 space-y-4"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-bold text-white">
                  <CreditCard className="w-4 h-4 text-[#E8805A]" />
                  <span>Razorpay Gateway Credentials</span>
                </div>
                <button
                  type="button"
                  onClick={handleTestRazorpay}
                  disabled={busy}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/[0.12] px-3 py-1.5 text-[11px] font-semibold text-[#F4BE88] cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Test Connection</span>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-[#909BB3] mb-1">Mode</label>
                  <select
                    value={rzpMode}
                    onChange={(e) => setRzpMode(e.target.value as 'test' | 'live')}
                    className="w-full rounded-xl border border-white/[0.1] bg-[#07080D] px-3 py-2 text-white"
                  >
                    <option value="test">Test Mode</option>
                    <option value="live">Live Mode</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[#909BB3] mb-1">Razorpay Key ID</label>
                  <input
                    type="text"
                    value={rzpKeyId}
                    onChange={(e) => setRzpKeyId(e.target.value)}
                    placeholder="rzp_test_..."
                    className="w-full rounded-xl border border-white/[0.1] bg-[#07080D] px-3 py-2 font-mono-code text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] text-[#909BB3] mb-1">
                  Razorpay Key Secret{' '}
                  {paymentSettings.keySecretConfigured
                    ? `(Stored: ${paymentSettings.keySecretHint || 'encrypted'})`
                    : '(Not set)'}
                </label>
                <input
                  type="password"
                  value={rzpKeySecret}
                  onChange={(e) => setRzpKeySecret(e.target.value)}
                  placeholder="Leave blank to keep existing secret"
                  className="w-full rounded-xl border border-white/[0.1] bg-[#07080D] px-3 py-2 font-mono-code text-white"
                />
              </div>

              <div>
                <label className="block text-[11px] text-[#909BB3] mb-1">
                  Webhook Secret{' '}
                  {paymentSettings.webhookSecretConfigured
                    ? `(Stored: ${paymentSettings.webhookSecretHint || 'encrypted'})`
                    : '(Not set)'}
                </label>
                <input
                  type="password"
                  value={rzpWebhookSecret}
                  onChange={(e) => setRzpWebhookSecret(e.target.value)}
                  placeholder="Leave blank to keep existing webhook secret"
                  className="w-full rounded-xl border border-white/[0.1] bg-[#07080D] px-3 py-2 font-mono-code text-white"
                />
                <div className="mt-1 text-[10px] text-[#7E89A3] font-mono-code">
                  Webhook Endpoint: {paymentSettings.webhookUrlPath}
                </div>
              </div>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={rzpRecurring}
                  onChange={(e) => setRzpRecurring(e.target.checked)}
                  className="accent-[#E8805A]"
                />
                <span>Enable Razorpay Recurring Subscriptions</span>
              </label>

              <div className="pt-2 border-t border-white/[0.07] space-y-2">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={promoEnabled}
                    onChange={(e) => setPromoEnabled(e.target.checked)}
                    className="accent-[#E8805A]"
                  />
                  <span>Show Promo Banner on Pricing Page</span>
                </label>
                <input
                  type="text"
                  value={promoText}
                  onChange={(e) => setPromoText(e.target.value)}
                  placeholder="Save 20% with yearly billing"
                  className="w-full rounded-xl border border-white/[0.1] bg-[#07080D] px-3 py-2 text-white"
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-xl marco-cta-gradient py-2.5 text-xs font-semibold text-white cursor-pointer"
              >
                Save Razorpay Settings
              </button>
            </form>

            {/* GST SETTINGS FORM */}
            <form
              onSubmit={handleSaveGst}
              className="rounded-2xl border border-white/[0.09] bg-[#0D0F16] p-6 space-y-4"
            >
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <ShieldCheck className="w-4 h-4 text-[#E8805A]" />
                <span>GST &amp; Tax Invoice Configuration</span>
              </div>

              <div>
                <label className="block text-[11px] text-[#909BB3] mb-1">Business Legal Name</label>
                <input
                  type="text"
                  value={gstSettings.businessName}
                  onChange={(e) =>
                    setGstSettings({ ...gstSettings, businessName: e.target.value })
                  }
                  required
                  className="w-full rounded-xl border border-white/[0.1] bg-[#07080D] px-3 py-2 text-white"
                />
              </div>

              <div>
                <label className="block text-[11px] text-[#909BB3] mb-1">Business Address</label>
                <input
                  type="text"
                  value={gstSettings.businessAddress}
                  onChange={(e) =>
                    setGstSettings({ ...gstSettings, businessAddress: e.target.value })
                  }
                  required
                  className="w-full rounded-xl border border-white/[0.1] bg-[#07080D] px-3 py-2 text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-[#909BB3] mb-1">Business GSTIN</label>
                  <input
                    type="text"
                    value={gstSettings.gstin}
                    onChange={(e) =>
                      setGstSettings({ ...gstSettings, gstin: e.target.value.toUpperCase() })
                    }
                    className="w-full rounded-xl border border-white/[0.1] bg-[#07080D] px-3 py-2 font-mono-code text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#909BB3] mb-1">Origin State Code</label>
                  <input
                    type="text"
                    value={gstSettings.stateCode}
                    onChange={(e) =>
                      setGstSettings({ ...gstSettings, stateCode: e.target.value })
                    }
                    className="w-full rounded-xl border border-white/[0.1] bg-[#07080D] px-3 py-2 font-mono-code text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-[#909BB3] mb-1">GST Rate (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={gstSettings.gstRatePct}
                    onChange={(e) =>
                      setGstSettings({ ...gstSettings, gstRatePct: Number(e.target.value) })
                    }
                    className="w-full rounded-xl border border-white/[0.1] bg-[#07080D] px-3 py-2 text-white tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#909BB3] mb-1">Invoice Prefix</label>
                  <input
                    type="text"
                    value={gstSettings.invoicePrefix}
                    onChange={(e) =>
                      setGstSettings({ ...gstSettings, invoicePrefix: e.target.value })
                    }
                    className="w-full rounded-xl border border-white/[0.1] bg-[#07080D] px-3 py-2 font-mono-code text-white"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-xl marco-cta-gradient py-2.5 text-xs font-semibold text-white cursor-pointer"
              >
                Save GST Invoice Settings
              </button>
            </form>
          </div>
        )}
      </div>

      {/* REFUND MODAL */}
      {refundTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
          onClick={() => setRefundTarget(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-white/[0.12] bg-[#0D0F16] p-6 space-y-4 text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-white">Issue Razorpay Refund</h3>
            <p className="text-[#9AA5BC]">
              Refund {formatInrFromPaise(refundTarget.amountPaise)} for order{' '}
              <span className="font-mono-code text-white">{refundTarget.orderId}</span>?
            </p>
            <input
              type="text"
              value={refundReason}
              onChange={(e) => setRefundReason(e.target.value)}
              placeholder="Refund reason"
              className="w-full rounded-xl border border-white/[0.1] bg-[#07080D] px-3 py-2 text-white"
            />
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={refundRevokePlan}
                onChange={(e) => setRefundRevokePlan(e.target.checked)}
                className="accent-[#E8805A]"
              />
              <span>Revert user plan to Free immediately</span>
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRefundTarget(null)}
                className="rounded-xl border border-white/[0.12] px-4 py-2 text-[#CBD4E6] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmRefund}
                className="rounded-xl bg-red-600 px-4 py-2 font-semibold text-white cursor-pointer"
              >
                Process Refund
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CREDIT ADJUST MODAL */}
      {creditAdjustTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
          onClick={() => setCreditAdjustTarget(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-white/[0.12] bg-[#0D0F16] p-6 space-y-4 text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-white">Adjust User Credits</h3>
            <p className="text-[#9AA5BC]">Account: {creditAdjustTarget.email}</p>
            <div>
              <label className="block text-[11px] text-[#909BB3] mb-1">
                Credit Delta (+ to grant, - to deduct)
              </label>
              <input
                type="number"
                value={creditDelta}
                onChange={(e) => setCreditDelta(Number(e.target.value))}
                className="w-full rounded-xl border border-white/[0.1] bg-[#07080D] px-3 py-2 text-white tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#909BB3] mb-1">Reason</label>
              <input
                type="text"
                value={creditReason}
                onChange={(e) => setCreditReason(e.target.value)}
                className="w-full rounded-xl border border-white/[0.1] bg-[#07080D] px-3 py-2 text-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreditAdjustTarget(null)}
                className="rounded-xl border border-white/[0.12] px-4 py-2 text-[#CBD4E6] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy || creditDelta === 0}
                onClick={handleConfirmCreditAdjust}
                className="rounded-xl marco-cta-gradient px-4 py-2 font-semibold text-white cursor-pointer"
              >
                Apply Adjustment
              </button>
            </div>
          </div>
        </div>
      )}

      {/* IN-APP MODAL DIALOG */}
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
            <h3 className={`text-sm font-bold ${modalNotice.isError ? 'text-red-400' : 'text-white'}`}>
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
