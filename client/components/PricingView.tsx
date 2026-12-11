import React, { useState } from 'react';
import {
  ArrowLeft,
  Check,
  CreditCard,
  History,
  Lock,
  Receipt,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Wallet,
  X,
} from 'lucide-react';
import { UI_STRINGS } from '../../shared/i18n';
import { PLANS, type BillingCycle } from '../../shared/plans';
import type {
  BillingStatusResponse,
  PaymentMethodType,
  PaymentTransactionRecord,
  UiLanguage,
  UserPublic,
} from '../../shared/types';
import {
  cancelLocalProPlan,
  listLocalTransactions,
  recordLocalProUpgrade,
} from '../services/localDb';
import { MarcoLogo } from './MarcoLogo';

interface PricingViewProps {
  currentUser: UserPublic | null;
  billing: BillingStatusResponse | null;
  language: UiLanguage;
  onClose: () => void;
  onOpenSignIn: () => void;
  onOpenSettings?: () => void;
  onRefreshBilling?: () => void;
}

export const PricingView: React.FC<PricingViewProps> = ({
  currentUser,
  billing,
  language,
  onClose,
  onOpenSignIn,
  onOpenSettings,
  onRefreshBilling,
}) => {
  const strings = UI_STRINGS[language];
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('monthly');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Checkout Modal State
  const [showCheckoutModal, setShowCheckoutModal] = useState(false);
  const [checkoutOrderId, setCheckoutOrderId] = useState<string | null>(null);
  const [checkoutAmountCents, setCheckoutAmountCents] = useState(1900);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodType>('card');
  const [cardHolder, setCardHolder] = useState(currentUser?.email.split('@')[0] || 'Valued Customer');
  const [cardLast4, setCardLast4] = useState('4242');
  const [cardExpiry, setCardExpiry] = useState('12/28');
  const [upiId, setUpiId] = useState('user@paytm');
  const [bankName, setBankName] = useState('HDFC Bank');
  const [walletProvider, setWalletProvider] = useState('Apple Pay / PayPal');

  // Transactions / Receipts History Modal
  const [showTransactionsModal, setShowTransactionsModal] = useState(false);
  const [transactions, setTransactions] = useState<PaymentTransactionRecord[]>([]);
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);

  const isPro = Boolean(currentUser && billing?.plan === 'pro');
  const isFreeSignedIn = Boolean(currentUser && !isPro);

  const handleStartUpgrade = () => {
    setError(null);
    if (!currentUser) {
      onOpenSignIn();
      return;
    }
    setCheckoutOrderId(`ORD-${Date.now().toString(36).toUpperCase()}`);
    setCheckoutAmountCents(billingCycle === 'yearly' ? 18000 : 1900);
    setShowCheckoutModal(true);
  };

  const handleConfirmPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser || !checkoutOrderId) return;
    setError(null);
    setBusyAction('pay');
    try {
      const masked =
        paymentMethod === 'card'
          ? `Visa •••• ${cardLast4}`
          : paymentMethod === 'upi'
          ? upiId
          : paymentMethod === 'netbanking'
          ? bankName
          : walletProvider;

      const res = await recordLocalProUpgrade({
        userId: currentUser.id,
        billingCycle,
        paymentMethod,
        paymentDetailsMasked: masked,
      });
      setShowCheckoutModal(false);
      setSuccessMessage(
        `Local workspace Pro plan activated via ${paymentMethod.toUpperCase()} (Receipt: ${
          res.transaction.receiptNumber || 'MARCO-RCPT'
        }).`
      );
      onRefreshBilling?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Payment processing failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCancelSubscription = async () => {
    if (!currentUser) return;
    setConfirmCancelOpen(false);
    setError(null);
    setBusyAction('cancel');
    try {
      await cancelLocalProPlan(currentUser.id);
      setSuccessMessage('Subscription canceled on this workspace.');
      onRefreshBilling?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel subscription.');
    } finally {
      setBusyAction(null);
    }
  };

  const loadTransactions = async () => {
    if (!currentUser) return;
    try {
      const list = await listLocalTransactions(currentUser.id);
      setTransactions(list);
      setShowTransactionsModal(true);
    } catch {
      setError('Unable to load transactions.');
    }
  };

  const freePlan = PLANS.free;
  const proPlan = PLANS.pro;
  const freeFeatures = language === 'gu' ? freePlan.featureListGu : freePlan.featureList;
  const proFeatures = language === 'gu' ? proPlan.featureListGu : proPlan.featureList;

  const proPriceDisplay =
    billingCycle === 'yearly'
      ? language === 'gu'
        ? '$180 / વર્ષ ($15 / મહિનો)'
        : '$180 / year ($15 / mo)'
      : language === 'gu'
      ? proPlan.priceLabelGu
      : proPlan.priceLabel;

  const scrollToTop = () => {
    const container = document.getElementById('marco-pricing-scroll');
    container?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div
      id="marco-pricing-scroll"
      className="flex-1 overflow-y-auto bg-[#F6F7FB] dark:bg-[#050507] flex flex-col relative"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 marco-aurora-backdrop"
      />

      <div className="relative z-10 flex-1 max-w-5xl w-full mx-auto p-4 sm:p-8 space-y-8 animate-marco-fade">
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 dark:border-white/10 bg-white/80 dark:bg-white/[0.04] px-3.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#E8805A]/60 transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{strings.backToChat}</span>
            </button>
            <div>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-[#F5F6FA]">
                {strings.plansAndPricing}
              </h1>
              <p className="text-xs text-slate-500 dark:text-[#909BB3] mt-0.5">
                {strings.proRequiredHint}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {currentUser && (
              <button
                type="button"
                onClick={loadTransactions}
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 dark:border-white/10 bg-white/80 dark:bg-white/[0.04] px-3.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#E8805A]/60 transition-colors cursor-pointer"
              >
                <History className="w-3.5 h-3.5 text-[#E8805A]" />
                <span>Transaction History</span>
              </button>
            )}
            {!currentUser && (
              <button
                type="button"
                onClick={onOpenSignIn}
                className="marco-gradient-border rounded-full px-4 py-1.5 text-xs font-semibold text-slate-900 dark:text-[#F5F6FA] cursor-pointer"
              >
                Sign in
              </button>
            )}
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-2xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-700 dark:text-red-300"
          >
            {error}
          </div>
        )}

        {successMessage && (
          <div
            role="status"
            className="rounded-2xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-700 dark:text-emerald-300"
          >
            {successMessage}
          </div>
        )}

        {/* Billing Cycle Toggle */}
        <div className="flex justify-center">
          <div className="inline-flex rounded-full border border-slate-200 dark:border-white/10 bg-white/85 dark:bg-[#0D0F16] p-1 shadow-xs">
            <button
              type="button"
              onClick={() => setBillingCycle('monthly')}
              className={`rounded-full px-4 py-2 text-xs font-medium cursor-pointer transition-colors ${
                billingCycle === 'monthly'
                  ? 'marco-cta-gradient text-white shadow-xs'
                  : 'text-slate-600 dark:text-[#909BB3] hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Monthly Billing
            </button>
            <button
              type="button"
              onClick={() => setBillingCycle('yearly')}
              className={`rounded-full px-4 py-2 text-xs font-medium cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                billingCycle === 'yearly'
                  ? 'marco-cta-gradient text-white shadow-xs'
                  : 'text-slate-600 dark:text-[#909BB3] hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <span>Yearly Billing</span>
              <span className="rounded-full bg-emerald-500/20 text-emerald-600 dark:text-emerald-300 px-2 py-0.5 text-[10px] font-semibold">
                Save 20%
              </span>
            </button>
          </div>
        </div>

        {/* Plan Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* Free Plan Card */}
          <div
            className={`relative overflow-hidden rounded-[20px] border bg-white/85 dark:bg-[#0D0F16]/85 backdrop-blur-md p-6 flex flex-col justify-between space-y-6 transition-all duration-200 hover:-translate-y-0.5 ${
              isFreeSignedIn
                ? 'border-[#E8805A]/55'
                : 'border-slate-200/85 dark:border-white/[0.08]'
            }`}
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-[#F5F6FA]">
                  {language === 'gu' ? freePlan.nameGu : freePlan.name}
                </h2>
                {isFreeSignedIn && (
                  <span className="rounded-full bg-[#E8805A]/15 text-[#c85e38] dark:text-[#F4A284] px-3 py-1 text-[11px] font-semibold">
                    {strings.activePlanBadge}
                  </span>
                )}
              </div>

              <div className="text-3xl font-bold tracking-tight text-slate-900 dark:text-[#F5F6FA] tabular-nums">
                {language === 'gu' ? freePlan.priceLabelGu : freePlan.priceLabel}
              </div>

              <ul className="space-y-2.5 text-xs text-slate-600 dark:text-[#909BB3]">
                {freeFeatures.map((item) => (
                  <li key={item} className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-[#E8805A] shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            {isFreeSignedIn ? (
              <div className="rounded-full border border-slate-200 dark:border-white/10 px-4 py-2.5 text-center text-xs font-medium text-slate-500 dark:text-[#909BB3]">
                {strings.activePlanBadge}
              </div>
            ) : !currentUser ? (
              <button
                type="button"
                onClick={onOpenSignIn}
                className="w-full rounded-full border border-slate-300 dark:border-white/15 hover:border-[#E8805A] px-4 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-200 transition-colors cursor-pointer"
              >
                Sign in to get started
              </button>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="w-full rounded-full border border-slate-300 dark:border-white/15 hover:border-[#E8805A] px-4 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-200 transition-colors cursor-pointer"
              >
                {strings.backToChat}
              </button>
            )}
          </div>

          {/* Pro Plan Card */}
          <div
            className={`relative overflow-hidden rounded-[20px] border bg-white/90 dark:bg-[#0D0F16]/90 backdrop-blur-md p-6 flex flex-col justify-between space-y-6 transition-all duration-200 hover:-translate-y-0.5 ${
              isPro
                ? 'border-[#E8805A] shadow-[0_20px_50px_-24px_rgba(232,128,90,0.45)]'
                : 'border-[#E8805A]/45 shadow-[0_18px_45px_-24px_rgba(232,128,90,0.3)]'
            }`}
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-[#E8805A]/12 via-violet-500/[0.05] to-transparent"
            />
            <div className="space-y-4 relative z-10">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#E8805A]" />
                  <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-[#F5F6FA]">
                    {language === 'gu' ? proPlan.nameGu : proPlan.name}
                  </h2>
                </div>
                {isPro && (
                  <span className="rounded-full marco-cta-gradient text-white px-3 py-1 text-[11px] font-semibold">
                    {strings.activePlanBadge}
                  </span>
                )}
              </div>

              <div className="text-3xl font-bold tracking-tight text-slate-900 dark:text-[#F5F6FA] tabular-nums">
                {proPriceDisplay}
              </div>

              <ul className="space-y-2.5 text-xs text-slate-700 dark:text-[#CBD4E6]">
                {proFeatures.map((item) => (
                  <li key={item} className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-[#E8805A] shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="relative z-10">
              {isPro ? (
                <div className="space-y-2">
                  <div className="rounded-full border border-[#E8805A]/40 bg-[#E8805A]/10 px-4 py-2.5 text-center text-xs font-medium text-[#c85e38] dark:text-[#F4A284]">
                    {strings.activePlanBadge}
                  </div>
                  <button
                    type="button"
                    onClick={() => setConfirmCancelOpen(true)}
                    disabled={busyAction === 'cancel'}
                    className="w-full text-center text-[11px] text-red-500 hover:underline cursor-pointer pt-1"
                  >
                    Cancel subscription
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleStartUpgrade}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-full marco-cta-gradient text-white px-4 py-2.5 text-xs font-semibold shadow-[0_8px_24px_-6px_rgba(232,128,90,0.65)] cursor-pointer"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>{!currentUser ? strings.signInToUpgrade : strings.upgradeToPro}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Four-Column Footer + Large Glowing Gradient Wordmark */}
      <footer className="relative z-10 border-t border-slate-200/80 dark:border-white/[0.08] bg-white/50 dark:bg-[#050507]/90 backdrop-blur-md mt-10">
        <div className="max-w-5xl mx-auto px-4 sm:px-8 pt-10 pb-8 space-y-10">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-8 text-xs">
            <div className="space-y-3">
              <h3 className="font-semibold text-slate-900 dark:text-[#F5F6FA]">Navigation</h3>
              <ul className="space-y-2 text-slate-600 dark:text-[#909BB3]">
                <li>
                  <button type="button" onClick={onClose} className="hover:text-[#E8805A] transition-colors cursor-pointer">
                    Workspace Home
                  </button>
                </li>
                <li>
                  <button type="button" onClick={scrollToTop} className="hover:text-[#E8805A] transition-colors cursor-pointer">
                    Plans & Pricing
                  </button>
                </li>
                <li>
                  <button type="button" onClick={onOpenSettings || onClose} className="hover:text-[#E8805A] transition-colors cursor-pointer">
                    Settings & API Keys
                  </button>
                </li>
                <li>
                  <button type="button" onClick={currentUser ? (onOpenSettings || onClose) : onOpenSignIn} className="hover:text-[#E8805A] transition-colors cursor-pointer">
                    {currentUser ? 'Account Profile' : 'Sign in'}
                  </button>
                </li>
              </ul>
            </div>

            <div className="space-y-3">
              <h3 className="font-semibold text-slate-900 dark:text-[#F5F6FA]">Product</h3>
              <ul className="space-y-2 text-slate-600 dark:text-[#909BB3]">
                <li>
                  <button type="button" onClick={onClose} className="hover:text-[#E8805A] transition-colors cursor-pointer">
                    Multi-Model Chat
                  </button>
                </li>
                <li>
                  <button type="button" onClick={onClose} className="hover:text-[#E8805A] transition-colors cursor-pointer">
                    Side-by-Side Compare
                  </button>
                </li>
                <li>
                  <button type="button" onClick={onClose} className="hover:text-[#E8805A] transition-colors cursor-pointer">
                    Live Code Artifacts
                  </button>
                </li>
                <li>
                  <button type="button" onClick={scrollToTop} className="hover:text-[#E8805A] transition-colors cursor-pointer">
                    Web & Image Pro
                  </button>
                </li>
              </ul>
            </div>

            <div className="space-y-3">
              <h3 className="font-semibold text-slate-900 dark:text-[#F5F6FA]">Resources</h3>
              <ul className="space-y-2 text-slate-600 dark:text-[#909BB3]">
                <li>
                  <button type="button" onClick={onOpenSettings || onClose} className="hover:text-[#E8805A] transition-colors cursor-pointer">
                    Provider Directory
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={currentUser ? loadTransactions : onOpenSignIn}
                    className="hover:text-[#E8805A] transition-colors cursor-pointer"
                  >
                    Billing & Receipts
                  </button>
                </li>
                <li>
                  <button type="button" onClick={onOpenSettings || onClose} className="hover:text-[#E8805A] transition-colors cursor-pointer">
                    Encryption & Privacy
                  </button>
                </li>
              </ul>
            </div>

            <div className="space-y-3">
              <h3 className="font-semibold text-slate-900 dark:text-[#F5F6FA]">Social Connect</h3>
              <ul className="space-y-2 text-slate-600 dark:text-[#909BB3]">
                <li>
                  <a href="mailto:support@marcoai.studio" className="hover:text-[#E8805A] transition-colors">
                    Contact Support
                  </a>
                </li>
                <li>
                  <button type="button" onClick={onClose} className="hover:text-[#E8805A] transition-colors cursor-pointer">
                    Studio Community
                  </button>
                </li>
                <li>
                  <button type="button" onClick={onOpenSettings || onClose} className="hover:text-[#E8805A] transition-colors cursor-pointer">
                    API Key Security
                  </button>
                </li>
              </ul>
            </div>
          </div>

          <div className="pt-6 border-t border-slate-200/70 dark:border-white/[0.06] flex flex-col items-center text-center space-y-3">
            <div className="relative inline-flex items-center justify-center">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -inset-x-10 -inset-y-3 rounded-full bg-gradient-to-r from-[#5B8DEF]/15 via-[#E8805A]/22 to-[#8B5CF6]/15 blur-2xl"
              />
              <span className="relative font-serif-display text-[clamp(2.4rem,8vw,5.25rem)] font-bold tracking-tight leading-none bg-gradient-to-r from-slate-900 via-[#E8805A] to-violet-600 dark:from-[#F5F6FA] dark:via-[#E8805A] dark:to-[#8B5CF6] bg-clip-text text-transparent select-none">
                MARCO AI
              </span>
            </div>
            <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-[#7E89A3]">
              <MarcoLogo variant="compact" size={18} />
              <span>Multi-Model AI Studio · Local-First Workspace</span>
            </div>
          </div>
        </div>
      </footer>

      {/* Cancel Subscription Confirmation Modal */}
      {confirmCancelOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs"
          onClick={() => setConfirmCancelOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0D0F16] p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-[#F5F6FA]">
              Cancel Pro subscription?
            </h3>
            <p className="text-xs text-slate-600 dark:text-[#909BB3]">
              Your local workspace Pro status will switch back to Free.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmCancelOpen(false)}
                className="rounded-full border border-slate-300 dark:border-white/15 px-4 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Keep Pro
              </button>
              <button
                type="button"
                onClick={handleCancelSubscription}
                className="rounded-full bg-red-600 hover:bg-red-700 px-4 py-1.5 text-xs font-semibold text-white cursor-pointer"
              >
                Confirm Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Transactions History Modal */}
      {showTransactionsModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs"
          onClick={() => setShowTransactionsModal(false)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0D0F16] p-6 shadow-2xl space-y-4 max-h-[85vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Receipt className="w-5 h-5 text-[#E8805A]" />
                <h3 className="text-lg font-bold text-slate-900 dark:text-[#F5F6FA]">
                  Transaction History & Receipts
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowTransactionsModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {transactions.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">No payment transactions recorded yet.</p>
            ) : (
              <div className="space-y-3">
                {transactions.map((txn) => (
                  <div
                    key={txn.id}
                    className="rounded-xl border border-slate-200 dark:border-white/[0.08] p-4 text-xs space-y-2 bg-slate-50 dark:bg-[#07080C]"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono-code font-semibold">{txn.orderId}</span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase bg-emerald-500/15 text-emerald-500">
                        {txn.status}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between text-slate-500 dark:text-[#909BB3]">
                      <span>Plan: <strong className="uppercase text-slate-800 dark:text-slate-200">{txn.plan} ({txn.billingCycle})</strong></span>
                      <span className="font-mono-code font-semibold tabular-nums text-slate-900 dark:text-white">
                        ${(txn.amountCents / 100).toFixed(2)} {txn.currency}
                      </span>
                    </div>
                    {txn.receiptNumber && (
                      <div className="flex items-center justify-between pt-1 border-t border-slate-200 dark:border-white/[0.06] text-[11px]">
                        <span>Receipt: <strong className="font-mono-code text-[#E8805A]">{txn.receiptNumber}</strong></span>
                        <span>{new Date(txn.createdAt).toLocaleString()}</span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Checkout Gateway Modal */}
      {showCheckoutModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs"
          onClick={() => setShowCheckoutModal(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0D0F16] p-6 shadow-2xl space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-[#E8805A]" />
                <h3 className="text-lg font-bold text-slate-900 dark:text-[#F5F6FA]">
                  MARCO Pay Sandbox Checkout
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowCheckoutModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl border border-[#E8805A]/30 bg-[#E8805A]/10 p-3.5 text-xs flex items-center justify-between">
              <div>
                <div className="font-semibold text-slate-900 dark:text-white">MARCO Pro Plan ({billingCycle})</div>
                <div className="text-slate-500 dark:text-[#909BB3] text-[11px]">Order ID: {checkoutOrderId}</div>
              </div>
              <div className="text-base font-semibold font-mono-code tabular-nums text-[#E8805A]">
                ${(checkoutAmountCents / 100).toFixed(2)} USD
              </div>
            </div>

            <form onSubmit={handleConfirmPayment} className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Select Payment Method
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setPaymentMethod('card')}
                    className={`inline-flex items-center gap-1.5 rounded-xl border p-2 text-xs font-medium cursor-pointer ${
                      paymentMethod === 'card'
                        ? 'border-[#E8805A] bg-[#E8805A]/15 text-[#c85e38] dark:text-[#F4A284]'
                        : 'border-slate-300 dark:border-white/10 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <CreditCard className="w-3.5 h-3.5" />
                    <span>Credit / Debit Card</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentMethod('upi')}
                    className={`inline-flex items-center gap-1.5 rounded-xl border p-2 text-xs font-medium cursor-pointer ${
                      paymentMethod === 'upi'
                        ? 'border-[#E8805A] bg-[#E8805A]/15 text-[#c85e38] dark:text-[#F4A284]'
                        : 'border-slate-300 dark:border-white/10 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    <span>UPI ID</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentMethod('netbanking')}
                    className={`inline-flex items-center gap-1.5 rounded-xl border p-2 text-xs font-medium cursor-pointer ${
                      paymentMethod === 'netbanking'
                        ? 'border-[#E8805A] bg-[#E8805A]/15 text-[#c85e38] dark:text-[#F4A284]'
                        : 'border-slate-300 dark:border-white/10 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>Net Banking</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentMethod('wallet')}
                    className={`inline-flex items-center gap-1.5 rounded-xl border p-2 text-xs font-medium cursor-pointer ${
                      paymentMethod === 'wallet'
                        ? 'border-[#E8805A] bg-[#E8805A]/15 text-[#c85e38] dark:text-[#F4A284]'
                        : 'border-slate-300 dark:border-white/10 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Wallet className="w-3.5 h-3.5" />
                    <span>Wallets / Apple Pay</span>
                  </button>
                </div>
              </div>

              {paymentMethod === 'card' && (
                <div className="space-y-3 pt-1">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Cardholder Name
                    </label>
                    <input
                      type="text"
                      value={cardHolder}
                      onChange={(e) => setCardHolder(e.target.value)}
                      required
                      className="w-full rounded-xl border border-slate-300 dark:border-white/10 bg-slate-50 dark:bg-[#07080C] px-3 py-2 text-xs"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div className="col-span-2">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Card Number (Sandbox)
                      </label>
                      <input
                        type="text"
                        value={`•••• •••• •••• ${cardLast4}`}
                        onChange={(e) => setCardLast4(e.target.value.slice(-4))}
                        maxLength={19}
                        required
                        className="w-full rounded-xl border border-slate-300 dark:border-white/10 bg-slate-50 dark:bg-[#07080C] px-3 py-2 text-xs font-mono-code"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Expiry (MM/YY)
                      </label>
                      <input
                        type="text"
                        value={cardExpiry}
                        onChange={(e) => setCardExpiry(e.target.value)}
                        maxLength={5}
                        required
                        className="w-full rounded-xl border border-slate-300 dark:border-white/10 bg-slate-50 dark:bg-[#07080C] px-3 py-2 text-xs font-mono-code"
                      />
                    </div>
                  </div>
                </div>
              )}

              {paymentMethod === 'upi' && (
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    UPI ID (e.g. name@okaxis)
                  </label>
                  <input
                    type="text"
                    value={upiId}
                    onChange={(e) => setUpiId(e.target.value)}
                    placeholder="name@bank"
                    required
                    className="w-full rounded-xl border border-slate-300 dark:border-white/10 bg-slate-50 dark:bg-[#07080C] px-3 py-2 text-xs"
                  />
                </div>
              )}

              {paymentMethod === 'netbanking' && (
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Select Bank
                  </label>
                  <select
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-white/10 bg-slate-50 dark:bg-[#07080C] px-3 py-2 text-xs"
                  >
                    <option value="HDFC Bank">HDFC Bank</option>
                    <option value="ICICI Bank">ICICI Bank</option>
                    <option value="SBI">State Bank of India</option>
                    <option value="Axis Bank">Axis Bank</option>
                    <option value="Chase">Chase Bank</option>
                  </select>
                </div>
              )}

              {paymentMethod === 'wallet' && (
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Wallet / Express Pay
                  </label>
                  <select
                    value={walletProvider}
                    onChange={(e) => setWalletProvider(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-white/10 bg-slate-50 dark:bg-[#07080C] px-3 py-2 text-xs"
                  >
                    <option value="Apple Pay">Apple Pay</option>
                    <option value="PayPal">PayPal</option>
                    <option value="Google Pay">Google Pay</option>
                    <option value="Paytm">Paytm Wallet</option>
                  </select>
                </div>
              )}

              <button
                type="submit"
                disabled={busyAction === 'pay'}
                className="w-full rounded-full marco-cta-gradient text-white px-4 py-2.5 text-xs font-semibold shadow-sm cursor-pointer disabled:opacity-60"
              >
                {busyAction === 'pay' ? 'Processing...' : `Activate Local Pro ($${(checkoutAmountCents / 100).toFixed(2)})`}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
