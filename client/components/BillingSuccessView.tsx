import React, { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, RefreshCw, Settings } from 'lucide-react';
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
}

export const BillingSuccessView: React.FC<BillingSuccessViewProps> = ({
  currentUser,
  billing,
  language,
  onRefreshBilling,
  onOpenSignIn,
  onGoChat,
  onGoSettings,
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
    <div className="flex-1 overflow-y-auto bg-[#F9F6F2] dark:bg-[#11100E] flex flex-col">
      <div className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-lg rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#181512] p-8 text-center space-y-5 shadow-xl">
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
            <h1 className="font-serif-display text-2xl font-medium text-stone-900 dark:text-[#F5EFE6]">
              {strings.billingSuccessTitle}
            </h1>
            <p className="text-xs text-stone-500 dark:text-stone-400 leading-relaxed">
              {refreshing ? strings.billingSuccessRefreshing : strings.billingSuccessSubtitle}
            </p>
          </div>

          {currentUser ? (
            effective && (
              <div className="rounded-xl border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-[#12100E] p-4 text-xs space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-stone-500 dark:text-stone-400">{strings.currentPlan}</span>
                  <span className="font-semibold uppercase text-[#E07A5F]">
                    {effective.plan} ({effective.status})
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-stone-500 dark:text-stone-400">{strings.usageToday}</span>
                  <span className="font-mono-code tabular-nums text-stone-800 dark:text-stone-200">
                    {effective.usageToday} / {effective.dailyLimit} {strings.messagesLabel}
                  </span>
                </div>
              </div>
            )
          ) : (
            <button
              type="button"
              onClick={onOpenSignIn}
              className="rounded-xl bg-[#E07A5F] hover:bg-[#cf6a4f] px-4 py-2 text-xs font-medium text-white cursor-pointer"
            >
              Sign in to view your updated subscription
            </button>
          )}

          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={onGoChat}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#E07A5F] hover:bg-[#cf6a4f] px-4 py-2.5 text-xs font-medium text-white cursor-pointer"
            >
              <span>{strings.backToChat}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            {currentUser && (
              <button
                type="button"
                onClick={onGoSettings}
                className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 dark:border-stone-700 hover:border-[#E07A5F] px-4 py-2.5 text-xs font-medium text-stone-700 dark:text-stone-200 cursor-pointer"
              >
                <Settings className="w-3.5 h-3.5" />
                <span>{strings.viewBillingSettings}</span>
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
