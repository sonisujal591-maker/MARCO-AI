import React, { useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  KeyRound,
  Lock,
  RefreshCw,
  Shield,
  Sliders,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { UI_STRINGS } from '../../shared/i18n';
import type {
  BillingStatusResponse,
  GuestConfig,
  IntegrationKeyId,
  IntegrationKeyStatus,
  LlmProviderId,
  MarcoSettings,
  ProviderSummary,
  UiLanguage,
  UserPublic,
} from '../../shared/types';
import {
  changeOwnPassword,
  createBillingCheckout,
  createBillingPortal,
  removeIntegrationKey,
  syncModels,
  updateSettings,
  verifyGuestByokKey,
  verifyIntegrationKey,
} from '../services/api';
import { ProviderLogo } from './ProviderLogo';

interface SettingsViewProps {
  currentUser: UserPublic | null;
  billing: BillingStatusResponse | null;
  language: UiLanguage;
  sharedKeysEnabled: boolean;
  guestConfig: GuestConfig;
  settings: MarcoSettings;
  providers: ProviderSummary[];
  keys: IntegrationKeyStatus[];
  onClose: () => void;
  onOpenSignIn: () => void;
  onOpenPricing: () => void;
  onSettingsUpdated: (next: MarcoSettings) => void;
  onProvidersUpdated: (next: ProviderSummary[]) => void;
  onKeysUpdated: (next: IntegrationKeyStatus[]) => void;
  onSaveGuestByok: (providerId: LlmProviderId, apiKey: string, summary: ProviderSummary) => void;
  onRemoveGuestByok: (providerId: LlmProviderId) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  currentUser,
  billing,
  language,
  sharedKeysEnabled,
  guestConfig,
  settings,
  providers,
  keys,
  onClose,
  onOpenSignIn,
  onOpenPricing,
  onSettingsUpdated,
  onProvidersUpdated,
  onKeysUpdated,
  onSaveGuestByok,
  onRemoveGuestByok,
}) => {
  const strings = UI_STRINGS[language];
  const [draft, setDraft] = useState<MarcoSettings>(settings);
  const [keyInputs, setKeyInputs] = useState<Record<string, string>>({});
  const [saveAsShared, setSaveAsShared] = useState<Record<string, boolean>>({});
  const [verifying, setVerifying] = useState<Record<string, boolean>>({});
  const [keyErrors, setKeyErrors] = useState<Record<string, string>>({});
  const [keyMessages, setKeyMessages] = useState<Record<string, string>>({});
  const [savingSettings, setSavingSettings] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);
  const [billingBusy, setBillingBusy] = useState<'checkout' | 'portal' | null>(null);
  const [billingError, setBillingError] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [pwNotice, setPwNotice] = useState<string | null>(null);
  const [pwError, setPwError] = useState<string | null>(null);
  const [changingPw, setChangingPw] = useState(false);

  const isAdmin = currentUser?.role === 'admin';
  const isGuest = !currentUser;
  const isGuestByok = isGuest && guestConfig.mode === 'byok';

  const handleOpenCheckout = async () => {
    setBillingError(null);
    setBillingBusy('checkout');
    try {
      const res = await createBillingCheckout();
      window.location.assign(res.url);
    } catch (err) {
      setBillingError(err instanceof Error ? err.message : 'Unable to start checkout right now.');
      setBillingBusy(null);
    }
  };

  const handleOpenPortal = async () => {
    setBillingError(null);
    setBillingBusy('portal');
    try {
      const res = await createBillingPortal();
      window.location.assign(res.url);
    } catch (err) {
      setBillingError(err instanceof Error ? err.message : 'Unable to open billing portal.');
      setBillingBusy(null);
    }
  };

  const handleVerifyKey = async (id: IntegrationKeyId) => {
    const rawKey = (keyInputs[id] || '').trim();
    if (!rawKey) return;
    setVerifying((p) => ({ ...p, [id]: true }));
    setKeyErrors((p) => ({ ...p, [id]: '' }));
    setKeyMessages((p) => ({ ...p, [id]: '' }));
    try {
      if (isGuest) {
        if (guestConfig.mode !== 'byok') {
          throw new Error('Sign in or ask your administrator to enable guest BYOK keys.');
        }
        const llmId = id as LlmProviderId;
        const res = await verifyGuestByokKey(llmId, rawKey);
        setKeyInputs((p) => ({ ...p, [id]: '' }));
        onSaveGuestByok(llmId, rawKey, res.providerSummary);
        setKeyMessages((p) => ({
          ...p,
          [id]: `Connected in browser — ${res.providerSummary.models.length} models auto-detected`,
        }));
      } else {
        const shared = Boolean(isAdmin && sharedKeysEnabled && saveAsShared[id]);
        const res = await verifyIntegrationKey(id, rawKey, shared);
        setKeyInputs((p) => ({ ...p, [id]: '' }));
        onKeysUpdated(keys.map((k) => (k.id === id ? res.status : k)));
        if (res.providerSummary) {
          onProvidersUpdated(
            providers.map((p) => (p.id === res.providerSummary!.id ? res.providerSummary! : p))
          );
          setKeyMessages((p) => ({
            ...p,
            [id]: `Connected — ${res.providerSummary!.models.length} models auto-detected`,
          }));
        } else {
          setKeyMessages((p) => ({ ...p, [id]: 'Connected' }));
        }
      }
    } catch (err) {
      setKeyErrors((p) => ({
        ...p,
        [id]: err instanceof Error ? err.message : 'Verification failed.',
      }));
    } finally {
      setVerifying((p) => ({ ...p, [id]: false }));
    }
  };

  const handleRemoveKey = async (item: IntegrationKeyStatus) => {
    if (isGuest) {
      onRemoveGuestByok(item.id as LlmProviderId);
      setKeyMessages((p) => ({ ...p, [item.id]: '' }));
      return;
    }
    try {
      const res = await removeIntegrationKey(item.id, item.source === 'shared');
      onKeysUpdated(keys.map((k) => (k.id === item.id ? res.status : k)));
      if (
        item.id === 'groq' ||
        item.id === 'openai' ||
        item.id === 'anthropic' ||
        item.id === 'gemini'
      ) {
        const synced = await syncModels();
        onProvidersUpdated(synced.providers);
      }
      setKeyMessages((p) => ({ ...p, [item.id]: '' }));
    } catch {
      // Ignore error
    }
  };

  const handleSyncAll = async () => {
    setSyncingAll(true);
    try {
      const res = await syncModels();
      if (!isGuest) {
        onProvidersUpdated(res.providers);
      } else if (guestConfig.mode === 'admin') {
        onProvidersUpdated(res.providers);
      }
    } finally {
      setSyncingAll(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setSaveNotice(null);
    try {
      if (isGuest) {
        onSettingsUpdated(draft);
        setSaveNotice('Preferences saved to your browser.');
      } else {
        const res = await updateSettings(draft);
        onSettingsUpdated(res.settings);
        setSaveNotice('Settings saved.');
      }
      setTimeout(() => setSaveNotice(null), 2400);
    } catch (err) {
      setSaveNotice(err instanceof Error ? err.message : 'Could not save settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;
    setPwError(null);
    setPwNotice(null);
    if (newPassword.length < 10) {
      setPwError('New password must be at least 10 characters.');
      return;
    }
    if (newPassword.toLowerCase() === currentUser.email.toLowerCase()) {
      setPwError('Password must not equal your email address.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPwError('New passwords do not match.');
      return;
    }

    setChangingPw(true);
    try {
      await changeOwnPassword(currentPassword, newPassword, confirmNewPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setPwNotice('Password updated. Other active sessions were signed out.');
    } catch (err) {
      setPwError(err instanceof Error ? err.message : 'Could not change password.');
    } finally {
      setChangingPw(false);
    }
  };

  const allAvailableModels = providers.flatMap((p) => p.models);

  const renderKeyGroup = (title: string, subtitle: string, items: IntegrationKeyStatus[]) => (
    <section className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#181512] p-5 space-y-4">
      <div>
        <h3 className="text-base font-semibold text-stone-900 dark:text-[#F5EFE6]">{title}</h3>
        <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">{subtitle}</p>
      </div>
      <div className="space-y-3">
        {items.map((item) => {
          const isLlm =
            item.id === 'groq' ||
            item.id === 'openai' ||
            item.id === 'anthropic' ||
            item.id === 'gemini';
          const canDelete = isGuest
            ? isGuestByok && isLlm && item.connected
            : item.source === 'vault' || (item.source === 'shared' && isAdmin);
          const allowInput = !isGuest || (isGuestByok && isLlm);

          return (
            <div
              key={item.id}
              className="rounded-xl border border-stone-200/80 dark:border-stone-800 bg-stone-50/70 dark:bg-[#12100E] p-3.5 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  {isLlm ? (
                    <ProviderLogo
                      providerId={item.id as LlmProviderId}
                      className="w-4 h-4 text-[#E07A5F]"
                    />
                  ) : (
                    <KeyRound className="w-4 h-4 text-[#E07A5F]" />
                  )}
                  <div>
                    <div className="text-sm font-medium text-stone-900 dark:text-[#F5EFE6]">
                      {item.name}
                    </div>
                    <div className="text-[11px] text-stone-500 dark:text-stone-400">
                      {item.description}
                    </div>
                  </div>
                </div>

                {item.connected ? (
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 px-2.5 py-1 text-xs font-medium">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {item.last4 ? `Connected ••••${item.last4}` : 'Ready'}
                      {isGuest && isGuestByok
                        ? ' (browser only)'
                        : item.source === 'shared'
                        ? ' (shared)'
                        : item.source === 'env'
                        ? ' (server)'
                        : ''}
                    </span>
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => handleRemoveKey(item)}
                        title="Remove API key"
                        className="p-1.5 rounded-lg text-stone-400 hover:text-red-500 hover:bg-red-500/10 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ) : (
                  <span className="text-xs text-stone-400">Not connected</span>
                )}
              </div>

              {allowInput && (
                <div className="flex items-center gap-2">
                  <input
                    type="password"
                    value={keyInputs[item.id] || ''}
                    onChange={(e) => setKeyInputs((p) => ({ ...p, [item.id]: e.target.value }))}
                    placeholder={
                      isGuest
                        ? `Paste ${item.name} key (saved in browser only)...`
                        : `Paste ${item.name} API key to verify & encrypt...`
                    }
                    autoComplete="off"
                    className="flex-1 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#181512] px-3 py-2 text-xs text-stone-900 dark:text-[#F5EFE6] placeholder:text-stone-400 focus:outline-none focus:border-[#E07A5F]"
                  />
                  <button
                    type="button"
                    onClick={() => handleVerifyKey(item.id)}
                    disabled={verifying[item.id] || !(keyInputs[item.id] || '').trim()}
                    className="rounded-xl bg-[#E07A5F] hover:bg-[#cf6a4f] disabled:opacity-50 px-4 py-2 text-xs font-medium text-white transition-colors cursor-pointer"
                  >
                    {verifying[item.id] ? 'Verifying...' : 'Verify'}
                  </button>
                </div>
              )}

              {!isGuest && isAdmin && sharedKeysEnabled && (
                <label className="inline-flex items-center gap-2 text-[11px] text-stone-500 dark:text-stone-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(saveAsShared[item.id])}
                    onChange={(e) =>
                      setSaveAsShared((p) => ({ ...p, [item.id]: e.target.checked }))
                    }
                    className="accent-[#E07A5F]"
                  />
                  <span>Save as shared key for all workspace users (SHARED_API_KEYS=true)</span>
                </label>
              )}

              {keyErrors[item.id] && (
                <p className="text-xs text-red-600 dark:text-red-400">{keyErrors[item.id]}</p>
              )}
              {keyMessages[item.id] && (
                <p className="text-xs text-emerald-600 dark:text-emerald-400">
                  {keyMessages[item.id]}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );

  const renderSignInToUseCard = (title: string, description: string) => (
    <section className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#181512] p-5 flex flex-wrap items-center justify-between gap-4">
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <Lock className="w-4 h-4 text-[#E07A5F]" />
          <h3 className="text-base font-semibold text-stone-900 dark:text-[#F5EFE6]">{title}</h3>
        </div>
        <p className="text-xs text-stone-500 dark:text-stone-400">{description}</p>
      </div>
      <button
        type="button"
        onClick={onOpenSignIn}
        className="rounded-xl bg-[#E07A5F] hover:bg-[#cf6a4f] px-4 py-2 text-xs font-medium text-white cursor-pointer"
      >
        Sign in
      </button>
    </section>
  );

  return (
    <div className="flex-1 overflow-y-auto bg-[#F9F6F2] dark:bg-[#11100E] p-4 sm:p-8">
      <div className="max-w-4xl mx-auto space-y-6 pb-12">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 dark:border-stone-700 px-3 py-1.5 text-xs font-medium text-stone-700 dark:text-stone-200 hover:border-[#E07A5F] cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to chat</span>
            </button>
            <div>
              <h1 className="font-serif-display text-2xl font-medium text-stone-900 dark:text-[#F5EFE6]">
                MARCO AI Settings
              </h1>
              <p className="text-xs text-stone-500 dark:text-stone-400">
                {currentUser ? (
                  <>
                    Signed in as <strong>{currentUser.email}</strong> ({currentUser.role}). Keys are encrypted per account with AES-256-GCM.
                  </>
                ) : (
                  'Guest mode (saved in your browser). Sign in to save chats and encrypted keys across devices.'
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isGuest && (
              <button
                type="button"
                onClick={onOpenSignIn}
                className="rounded-xl bg-[#E07A5F] hover:bg-[#cf6a4f] px-3.5 py-2 text-xs font-medium text-white cursor-pointer"
              >
                Sign in
              </button>
            )}
            <button
              type="button"
              onClick={handleSyncAll}
              disabled={syncingAll}
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 dark:border-stone-700 px-3 py-2 text-xs font-medium text-stone-700 dark:text-stone-200 hover:border-[#E07A5F] cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingAll ? 'animate-spin' : ''}`} />
              <span>Re-sync all models</span>
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-[#E07A5F]/30 bg-[#E07A5F]/8 px-4 py-3 flex items-center gap-2.5 text-xs text-stone-700 dark:text-stone-300">
          <Shield className="w-4 h-4 text-[#E07A5F] shrink-0" />
          <span>
            {isGuest
              ? guestConfig.mode === 'byok'
                ? 'Guest BYOK mode: Your API keys stay in this browser, are sent only per chat request, and are never stored or logged on the server.'
                : guestConfig.mode === 'admin'
                ? 'Guest mode uses administrator-configured server keys. Sign in to connect and encrypt your own personal keys.'
                : 'Sign in or add your own API key in Settings to chat.'
              : sharedKeysEnabled
              ? 'Keys never reach the browser. Shared workspace keys are enabled (SHARED_API_KEYS=true); your personal keys take priority.'
              : 'Keys never reach the browser. Each signed-in user maintains their own private encrypted keys.'}
          </span>
        </div>

        {/* Billing & Subscription */}
        {isGuest ? (
          <section className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#181512] p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-[#E07A5F]" />
                <h3 className="text-base font-semibold text-stone-900 dark:text-[#F5EFE6]">
                  {strings.billingTitle}
                </h3>
              </div>
              <p className="text-xs text-stone-500 dark:text-stone-400">{strings.billingSubtitle}</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onOpenPricing}
                className="rounded-xl border border-stone-300 dark:border-stone-700 hover:border-[#E07A5F] px-3.5 py-2 text-xs font-medium text-stone-700 dark:text-stone-200 cursor-pointer"
              >
                {strings.plansAndPricing}
              </button>
              <button
                type="button"
                onClick={onOpenSignIn}
                className="rounded-xl bg-[#E07A5F] hover:bg-[#cf6a4f] px-4 py-2 text-xs font-medium text-white cursor-pointer"
              >
                Sign in
              </button>
            </div>
          </section>
        ) : (
          <section className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#181512] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-[#E07A5F]" />
                  <h3 className="text-base font-semibold text-stone-900 dark:text-[#F5EFE6]">
                    {strings.billingTitle}
                  </h3>
                </div>
                <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                  {strings.billingSubtitle}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={onOpenPricing}
                  className="rounded-xl border border-stone-300 dark:border-stone-700 hover:border-[#E07A5F] px-3 py-1.5 text-xs font-medium text-stone-700 dark:text-stone-200 cursor-pointer"
                >
                  {strings.plansAndPricing}
                </button>
                {billing?.hasStripeCustomer && (
                  <button
                    type="button"
                    onClick={handleOpenPortal}
                    disabled={billingBusy === 'portal'}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E07A5F] text-[#c85d41] dark:text-[#f29f88] hover:bg-[#E07A5F]/10 px-3.5 py-1.5 text-xs font-medium cursor-pointer disabled:opacity-60"
                  >
                    <span>
                      {billingBusy === 'portal' ? 'Opening...' : strings.manageSubscription}
                    </span>
                    <ExternalLink className="w-3 h-3" />
                  </button>
                )}
                {billing?.plan !== 'pro' && (
                  <button
                    type="button"
                    onClick={handleOpenCheckout}
                    disabled={billingBusy === 'checkout'}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#E07A5F] hover:bg-[#cf6a4f] text-white px-3.5 py-1.5 text-xs font-medium cursor-pointer disabled:opacity-60"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>
                      {billingBusy === 'checkout' ? 'Redirecting...' : strings.upgradeToPro}
                    </span>
                  </button>
                )}
              </div>
            </div>

            {billing && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="rounded-xl border border-stone-200/80 dark:border-stone-800 bg-stone-50/70 dark:bg-[#12100E] p-3">
                  <div className="text-[11px] text-stone-500 dark:text-stone-400">
                    {strings.currentPlan}
                  </div>
                  <div className="mt-1 flex items-center gap-2 font-semibold text-stone-900 dark:text-[#F5EFE6] uppercase">
                    <span>{billing.plan}</span>
                    <span className="rounded bg-[#E07A5F]/15 text-[#c85d41] dark:text-[#f29f88] px-1.5 py-0.5 text-[10px]">
                      {billing.status}
                    </span>
                  </div>
                </div>

                <div className="rounded-xl border border-stone-200/80 dark:border-stone-800 bg-stone-50/70 dark:bg-[#12100E] p-3">
                  <div className="text-[11px] text-stone-500 dark:text-stone-400">
                    {strings.renewalDate}
                  </div>
                  <div className="mt-1 font-medium text-stone-900 dark:text-[#F5EFE6]">
                    {billing.currentPeriodEnd
                      ? new Date(billing.currentPeriodEnd).toLocaleDateString()
                      : billing.manualGrantReason
                      ? `Admin granted (${billing.manualGrantReason})`
                      : '—'}
                  </div>
                </div>

                <div className="rounded-xl border border-stone-200/80 dark:border-stone-800 bg-stone-50/70 dark:bg-[#12100E] p-3">
                  <div className="text-[11px] text-stone-500 dark:text-stone-400">
                    {strings.usageToday}
                  </div>
                  <div className="mt-1 font-mono-code tabular-nums font-semibold text-stone-900 dark:text-[#F5EFE6]">
                    {billing.usageToday} / {billing.dailyLimit} {strings.messagesLabel}
                  </div>
                </div>
              </div>
            )}

            {billingError && (
              <p className="text-xs text-red-600 dark:text-red-400">{billingError}</p>
            )}
          </section>
        )}

        {isGuest && guestConfig.mode === 'none'
          ? renderSignInToUseCard(
              'AI Model Providers',
              'Sign in or add your own API key in Settings to chat. Guest server keys are disabled on this workspace.'
            )
          : renderKeyGroup(
              'AI Model Providers',
              isGuest
                ? guestConfig.mode === 'byok'
                  ? 'Paste your own API key and click Verify. Stored in browser localStorage only and never saved on the server.'
                  : 'Server-provided guest providers ready for immediate chat.'
                : 'Paste a key and click Verify to query each provider model-list endpoint and auto-classify chat, vision, reasoning, and image models.',
              keys.filter((k) => k.category === 'llm')
            )}

        {isGuest
          ? renderSignInToUseCard(
              'Saved Search, Weather & Places Keys',
              'Sign in to use this — connecting saved Tavily, Brave, OpenWeather, and Google Places keys requires an account.'
            )
          : (
            <>
              {renderKeyGroup(
                'Web Search Grounding (Optional)',
                'Connect Tavily or Brave Search to enable live cited web results inside chat.',
                keys.filter((k) => k.category === 'search')
              )}

              {renderKeyGroup(
                'Optional Utility Cards',
                'Enable live weather and places lookup cards directly from the MARCO AI studio.',
                keys.filter((k) => k.category === 'optional')
              )}
            </>
          )}

        <form
          onSubmit={handleSaveSettings}
          className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#181512] p-5 space-y-5"
        >
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-[#E07A5F]" />
            <h3 className="text-base font-semibold text-stone-900 dark:text-[#F5EFE6]">
              Model & Workspace Preferences
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1">
                Default Model
              </label>
              <select
                value={`${draft.defaultProvider}:${draft.defaultModel}`}
                onChange={(e) => {
                  const [prov, ...rest] = e.target.value.split(':');
                  setDraft({
                    ...draft,
                    defaultProvider: prov as LlmProviderId,
                    defaultModel: rest.join(':'),
                  });
                }}
                className="w-full rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-[#11100E] px-3 py-2 text-xs text-stone-900 dark:text-[#F5EFE6]"
              >
                {allAvailableModels.length === 0 ? (
                  <option value={`${draft.defaultProvider}:${draft.defaultModel}`}>
                    {draft.defaultModel} (connect provider above)
                  </option>
                ) : (
                  allAvailableModels.map((m) => (
                    <option key={`${m.providerId}:${m.id}`} value={`${m.providerId}:${m.id}`}>
                      [{m.providerId.toUpperCase()}] {m.label} ({m.capability})
                    </option>
                  ))
                )}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1">
                Max Output Tokens ({draft.maxTokens})
              </label>
              <input
                type="number"
                min={64}
                max={32768}
                step={64}
                value={draft.maxTokens}
                onChange={(e) =>
                  setDraft({ ...draft, maxTokens: Math.max(64, Number(e.target.value) || 2048) })
                }
                className="w-full rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-[#11100E] px-3 py-2 text-xs text-stone-900 dark:text-[#F5EFE6]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1">
                Temperature ({draft.temperature.toFixed(2)})
              </label>
              <input
                type="range"
                min={0}
                max={2}
                step={0.05}
                value={draft.temperature}
                onChange={(e) => setDraft({ ...draft, temperature: Number(e.target.value) })}
                className="w-full accent-[#E07A5F]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1">
                Top-P ({draft.topP.toFixed(2)})
              </label>
              <input
                type="range"
                min={0.05}
                max={1}
                step={0.05}
                value={draft.topP}
                onChange={(e) => setDraft({ ...draft, topP: Number(e.target.value) })}
                className="w-full accent-[#E07A5F]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1">
              Global System Prompt
            </label>
            <textarea
              rows={3}
              value={draft.systemPrompt}
              onChange={(e) => setDraft({ ...draft, systemPrompt: e.target.value })}
              className="w-full rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-[#11100E] px-3 py-2 text-xs text-stone-900 dark:text-[#F5EFE6] focus:outline-none focus:border-[#E07A5F]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.showHiddenModels}
                onChange={(e) => setDraft({ ...draft, showHiddenModels: e.target.checked })}
                className="accent-[#E07A5F]"
              />
              <span className="text-stone-700 dark:text-stone-300">
                Show collapsed &quot;Other models (hidden)&quot; toggle in dropdown
              </span>
            </label>

            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.features.webSearch}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    features: { ...draft.features, webSearch: e.target.checked },
                  })
                }
                className="accent-[#E07A5F]"
              />
              <span className="text-stone-700 dark:text-stone-300">Enable Web Search button</span>
            </label>

            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.features.imageGen}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    features: { ...draft.features, imageGen: e.target.checked },
                  })
                }
                className="accent-[#E07A5F]"
              />
              <span className="text-stone-700 dark:text-stone-300">
                Enable Image Generation mode
              </span>
            </label>

            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.features.codePreview}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    features: { ...draft.features, codePreview: e.target.checked },
                  })
                }
                className="accent-[#E07A5F]"
              />
              <span className="text-stone-700 dark:text-stone-300">
                Enable HTML / React / Python / JS Artifact Preview
              </span>
            </label>

            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.features.voice}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    features: { ...draft.features, voice: e.target.checked },
                  })
                }
                className="accent-[#E07A5F]"
              />
              <span className="text-stone-700 dark:text-stone-300">
                Enable Voice Input & Read-Aloud
              </span>
            </label>
          </div>

          <div className="flex items-center justify-between pt-2">
            <span className="text-xs text-emerald-600 dark:text-emerald-400">
              {saveNotice || ''}
            </span>
            <button
              type="submit"
              disabled={savingSettings}
              className="rounded-xl bg-[#E07A5F] hover:bg-[#cf6a4f] px-5 py-2.5 text-xs font-medium text-white shadow-sm cursor-pointer disabled:opacity-50"
            >
              {savingSettings ? 'Saving...' : 'Save Preferences'}
            </button>
          </div>
        </form>

        {/* Change Password */}
        {isGuest ? (
          renderSignInToUseCard(
            'Change Password',
            'Sign in to use this — manage and update your account password.'
          )
        ) : (
          <form
            onSubmit={handleChangePassword}
            className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#181512] p-5 space-y-4"
          >
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-[#E07A5F]" />
              <h3 className="text-base font-semibold text-stone-900 dark:text-[#F5EFE6]">
                Change Password
              </h3>
            </div>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              Minimum 10 characters and must not equal your email ({currentUser.email}).
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Current password"
                autoComplete="current-password"
                required
                className="rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-[#11100E] px-3 py-2 text-xs text-stone-900 dark:text-[#F5EFE6]"
              />
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="New password (min 10 chars)"
                autoComplete="new-password"
                required
                className="rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-[#11100E] px-3 py-2 text-xs text-stone-900 dark:text-[#F5EFE6]"
              />
              <input
                type="password"
                value={confirmNewPassword}
                onChange={(e) => setConfirmNewPassword(e.target.value)}
                placeholder="Confirm new password"
                autoComplete="new-password"
                required
                className="rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-[#11100E] px-3 py-2 text-xs text-stone-900 dark:text-[#F5EFE6]"
              />
            </div>

            {pwError && <p className="text-xs text-red-600 dark:text-red-400">{pwError}</p>}
            {pwNotice && <p className="text-xs text-emerald-600 dark:text-emerald-400">{pwNotice}</p>}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={changingPw}
                className="rounded-xl border border-stone-300 dark:border-stone-700 hover:border-[#E07A5F] px-4 py-2 text-xs font-medium text-stone-800 dark:text-stone-200 cursor-pointer disabled:opacity-50"
              >
                {changingPw ? 'Updating...' : 'Update Password'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
