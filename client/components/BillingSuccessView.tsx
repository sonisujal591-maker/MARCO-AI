import React, { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, Receipt, RefreshCw } from 'lucide-react';
import { UI_STRINGS } from '../../shared/i18n';
import type { BillingStatusResponse, UiLanguage, UserPublic } from '../../shared/types';
import { MarcoLogo } from './MarcoLogo';

interface BillingSuccessViewProps {
  currentUser: UserPublic | null;
  billing: BillingStatusResponse | null;
  language: UiLanguage;
  onRefreshBilling: () => Promise<BillingStatusResponse | null>;
  onOpenSignIn: () => void;
  onGoChat: () => void;
  onGoSettings: () => void;
  onGoBillingDashboard?: () => void;
}

export const BillingSuccessView: React.FC<BillingSuccessViewProps> = ({
  currentUser,
  billing,
  language,
  onRefreshBilling,
  onOpenSignIn,
  onGoChat,
  onGoSettings,
  onGoBillingDashboard,
}) => {
  const strings = UI_STRINGS[language];
  const [refreshing, setRefreshing] = useState(true);
  const [latestBilling, setLatestBilling] = useState<BillingStatusResponse | null>(billing);

  useEffect(() => {
    let active = true;
    setRefreshing(true);
    onRefreshBilling()
      .then((res) => {
        if (active && res) setLatestBilling(res);
      })
      .finally(() => {
        if (active) setRefreshing(false);
      });
    return () => {
      active = false;
    };
  }, [onRefreshBilling]);

  const effective = latestBilling || billing;

  return (
    <div className="flex-1 overflow-y-auto bg-[#F6F7FB] dark:bg-[#050507] flex flex-col relative">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 marco-aurora-backdrop" />
      <div className="relative z-10 flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-lg rounded-[24px] border border-slate-200 dark:border-white/10 bg-white/90 dark:bg-[#0D0F16]/90 backdrop-blur-xl p-8 text-center space-y-5 shadow-2xl">
          <div className="flex justify-center">
            <MarcoLogo variant="full" className="w-36" heroGlow />
          </div>

          <div className="inline-flex items-center justify-center w-11 h-11 rounded-full bg-emerald-500/15 text-emerald-500 mx-auto">
            {refreshing ? (
              <RefreshCw className="w-5 h-5 animate-spin" />
            ) : (
              <CheckCircle2 className="w-6 h-6" />
            )}
          </div>

          <div className="space-y-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-[#F5F6FA]">
              Payment Confirmed — MARCO {effective?.plan ? effective.plan.toUpperCase() : 'AI'} Active
            </h1>
            <p className="text-xs text-slate-500 dark:text-[#909BB3] leading-relaxed">
              {refreshing
                ? strings.billingSuccessRefreshing
                : 'Your subscription and monthly AI credits have been activated on your account.'}
            </p>
          </div>

          {currentUser ? (
            effective && (
              <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#07080C] p-4 text-xs space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-[#909BB3]">{strings.currentPlan}</span>
                  <span className="font-semibold uppercase text-[#E8805A]">
                    {effective.plan} ({effective.status})
                  </span>
                </div>
                {effective.credits && (
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 dark:text-[#909BB3]">Available AI Credits</span>
                    <span className="font-mono-code font-semibold tabular-nums text-[#E8805A]">
                      {effective.credits.availableCredits.toLocaleString('en-IN')}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-[#909BB3]">{strings.usageToday}</span>
                  <span className="font-mono-code tabular-nums text-slate-800 dark:text-slate-200">
                    {effective.usageToday} / {effective.dailyLimit} {strings.messagesLabel}
                  </span>
                </div>
              </div>
            )
          ) : (
            <button
              type="button"
              onClick={onOpenSignIn}
              className="rounded-full marco-cta-gradient px-5 py-2 text-xs font-semibold text-white cursor-pointer"
            >
              Sign in to view your updated subscription
            </button>
          )}

          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={onGoChat}
              className="inline-flex items-center gap-1.5 rounded-full marco-cta-gradient px-5 py-2.5 text-xs font-semibold text-white cursor-pointer"
            >
              <span>{strings.backToChat}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            {currentUser && (
              <button
                type="button"
                onClick={onGoBillingDashboard || onGoSettings}
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 dark:border-white/15 hover:border-[#E8805A] px-4 py-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <Receipt className="w-3.5 h-3.5" />
                <span>Billing &amp; Invoices</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
