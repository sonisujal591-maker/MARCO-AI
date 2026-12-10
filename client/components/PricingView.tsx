import React, { useState } from 'react';
import { ArrowLeft, Check, CreditCard, ExternalLink, Sparkles } from 'lucide-react';
import { UI_STRINGS } from '../../shared/i18n';
import { PLANS } from '../../shared/plans';
import type { BillingStatusResponse, UiLanguage, UserPublic } from '../../shared/types';
import { createBillingCheckout, createBillingPortal } from '../services/api';
import { MarcoLogo } from './MarcoLogo';

interface PricingViewProps {
  currentUser: UserPublic | null;
  billing: BillingStatusResponse | null;
  language: UiLanguage;
  onClose: () => void;
  onOpenSignIn: () => void;
}

export const PricingView: React.FC<PricingViewProps> = ({
  currentUser,
  billing,
  language,
  onClose,
  onOpenSignIn,
}) => {
  const strings = UI_STRINGS[language];
  const [busyAction, setBusyAction] = useState<'checkout' | 'portal' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isPro = Boolean(currentUser && billing?.plan === 'pro');
  const isFreeSignedIn = Boolean(currentUser && !isPro);

  const handleUpgrade = async () => {
    setError(null);
    if (!currentUser) {
      onOpenSignIn();
      return;
    }
    setBusyAction('checkout');
    try {
      const res = await createBillingCheckout();
      window.location.assign(res.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start checkout right now.');
      setBusyAction(null);
    }
  };

  const handlePortal = async () => {
    setError(null);
    setBusyAction('portal');
    try {
      const res = await createBillingPortal();
      window.location.assign(res.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open billing portal right now.');
      setBusyAction(null);
    }
  };

  const freePlan = PLANS.free;
  const proPlan = PLANS.pro;
  const freeFeatures = language === 'gu' ? freePlan.featureListGu : freePlan.featureList;
  const proFeatures = language === 'gu' ? proPlan.featureListGu : proPlan.featureList;

  return (
    <div className="flex-1 overflow-y-auto bg-[#F9F6F2] dark:bg-[#11100E] flex flex-col">
      <div className="flex-1 max-w-5xl w-full mx-auto p-4 sm:p-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 dark:border-stone-700 px-3 py-1.5 text-xs font-medium text-stone-700 dark:text-stone-200 hover:border-[#E07A5F] cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{strings.backToChat}</span>
            </button>
            <div>
              <h1 className="font-serif-display text-2xl sm:text-3xl font-medium text-stone-900 dark:text-[#F5EFE6]">
                {strings.plansAndPricing}
              </h1>
              <p className="text-xs text-stone-500 dark:text-stone-400">
                {strings.proRequiredHint}
              </p>
            </div>
          </div>

          {!currentUser && (
            <button
              type="button"
              onClick={onOpenSignIn}
              className="rounded-xl bg-[#E07A5F] hover:bg-[#cf6a4f] px-4 py-2 text-xs font-medium text-white cursor-pointer"
            >
              Sign in
            </button>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-300"
          >
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* Free Plan Card */}
          <div
            className={`rounded-2xl border bg-white dark:bg-[#181512] p-6 flex flex-col justify-between space-y-6 ${
              isFreeSignedIn
                ? 'border-[#E07A5F]/60 shadow-sm'
                : 'border-stone-200 dark:border-stone-800'
            }`}
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-serif-display text-xl font-medium text-stone-900 dark:text-[#F5EFE6]">
                  {language === 'gu' ? freePlan.nameGu : freePlan.name}
                </h2>
                {isFreeSignedIn && (
                  <span className="rounded-lg bg-[#E07A5F]/15 text-[#c85d41] dark:text-[#f29f88] px-2.5 py-1 text-[11px] font-semibold">
                    {strings.activePlanBadge}
                  </span>
                )}
              </div>

              <div className="text-3xl font-semibold tracking-tight text-stone-900 dark:text-[#F5EFE6]">
                {language === 'gu' ? freePlan.priceLabelGu : freePlan.priceLabel}
              </div>

              <ul className="space-y-2.5 text-xs text-stone-600 dark:text-stone-300">
                {freeFeatures.map((item) => (
                  <li key={item} className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-[#E07A5F] shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            {isFreeSignedIn ? (
              <div className="rounded-xl border border-stone-200 dark:border-stone-800 px-4 py-2.5 text-center text-xs font-medium text-stone-500 dark:text-stone-400">
                {strings.activePlanBadge}
              </div>
            ) : !currentUser ? (
              <button
                type="button"
                onClick={onOpenSignIn}
                className="w-full rounded-xl border border-stone-300 dark:border-stone-700 hover:border-[#E07A5F] px-4 py-2.5 text-xs font-medium text-stone-800 dark:text-stone-200 cursor-pointer"
              >
                Sign in to get started
              </button>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="w-full rounded-xl border border-stone-300 dark:border-stone-700 hover:border-[#E07A5F] px-4 py-2.5 text-xs font-medium text-stone-800 dark:text-stone-200 cursor-pointer"
              >
                {strings.backToChat}
              </button>
            )}
          </div>

          {/* Pro Plan Card */}
          <div
            className={`rounded-2xl border bg-white dark:bg-[#181512] p-6 flex flex-col justify-between space-y-6 relative overflow-hidden ${
              isPro
                ? 'border-[#E07A5F] shadow-lg'
                : 'border-[#E07A5F]/55 shadow-md'
            }`}
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#E07A5F]" />
                  <h2 className="font-serif-display text-xl font-medium text-stone-900 dark:text-[#F5EFE6]">
                    {language === 'gu' ? proPlan.nameGu : proPlan.name}
                  </h2>
                </div>
                {isPro && (
                  <span className="rounded-lg bg-[#E07A5F] text-white px-2.5 py-1 text-[11px] font-semibold">
                    {strings.activePlanBadge}
                  </span>
                )}
              </div>

              <div className="text-3xl font-semibold tracking-tight text-stone-900 dark:text-[#F5EFE6]">
                {language === 'gu' ? proPlan.priceLabelGu : proPlan.priceLabel}
              </div>

              <ul className="space-y-2.5 text-xs text-stone-700 dark:text-stone-200">
                {proFeatures.map((item) => (
                  <li key={item} className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-[#E07A5F] shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            {isPro ? (
              billing?.hasStripeCustomer ? (
                <button
                  type="button"
                  onClick={handlePortal}
                  disabled={busyAction === 'portal'}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-[#E07A5F] text-[#c85d41] dark:text-[#f29f88] hover:bg-[#E07A5F]/10 px-4 py-2.5 text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  <CreditCard className="w-4 h-4" />
                  <span>
                    {busyAction === 'portal' ? 'Opening portal...' : strings.manageSubscription}
                  </span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              ) : (
                <div className="rounded-xl border border-[#E07A5F]/40 bg-[#E07A5F]/10 px-4 py-2.5 text-center text-xs font-medium text-[#c85d41] dark:text-[#f29f88]">
                  {strings.activePlanBadge}
                  {billing?.manualGrantReason ? ` (${billing.manualGrantReason})` : ''}
                </div>
              )
            ) : (
              <button
                type="button"
                onClick={handleUpgrade}
                disabled={busyAction === 'checkout'}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#E07A5F] hover:bg-[#cf6a4f] text-white px-4 py-2.5 text-xs font-semibold shadow-sm cursor-pointer disabled:opacity-60"
              >
                <Sparkles className="w-4 h-4" />
                <span>
                  {!currentUser
                    ? strings.signInToUpgrade
                    : busyAction === 'checkout'
                    ? 'Redirecting to Stripe...'
                    : strings.upgradeToPro}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>

      <footer className="border-t border-stone-200/80 dark:border-stone-800/80 py-4 px-6 flex items-center justify-center gap-3 text-xs text-stone-500 dark:text-stone-400">
        <MarcoLogo variant="full" className="w-20" />
        <span>MARCO AI</span>
      </footer>
    </div>
  );
};
