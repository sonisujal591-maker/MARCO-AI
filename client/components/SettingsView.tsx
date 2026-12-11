import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  Database,
  Download,
  HardDrive,
  KeyRound,
  Lock,
  LogOut,
  RefreshCw,
  Shield,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
  User,
} from 'lucide-react';
import { UI_STRINGS } from '../../shared/i18n';
import type {
  BillingStatusResponse,
  CentralAiPublicConfig,
  IntegrationKeyId,
  IntegrationKeyStatus,
  LlmProviderId,
  MarcoSettings,
  ProviderSummary,
  UiLanguage,
  UserPublic,
} from '../../shared/types';
import {
  changeAccountPassword,
  discoverIntegrationKey,
  saveServerSettings,
  updateAccountProfile,
} from '../services/api';
import {
  clearAllLocalData,
  exportFullBackup,
  getStorageUsageEstimate,
  importFullBackup,
  removeEncryptedIntegrationKey,
  saveEncryptedIntegrationKey,
  saveLocalSettings,
} from '../services/localDb';
import { ProviderLogo } from './ProviderLogo';

interface SettingsViewProps {
  userId: string;
  currentUser: UserPublic | null;
  billing: BillingStatusResponse | null;
  centralAi?: CentralAiPublicConfig | null;
  language: UiLanguage;
  settings: MarcoSettings;
  providers: ProviderSummary[];
  keys: IntegrationKeyStatus[];
  onClose: () => void;
  onOpenSignIn: () => void;
  onOpenPricing: () => void;
  onSettingsUpdated: (next: MarcoSettings) => void;
  onUserUpdated?: (next: UserPublic) => void;
  onLogout?: () => void;
  onSyncModels: () => Promise<void>;
  onWorkspaceDataChanged: () => Promise<void>;
  onDataCleared: () => Promise<void>;
}

function formatBytesMb(bytes: number): string {
  if (!bytes || bytes <= 0) return '0.00 MB';
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  userId,
  currentUser,
  billing,
  centralAi,
  language,
  settings,
  providers,
  keys,
  onClose,
  onOpenSignIn,
  onOpenPricing,
  onSettingsUpdated,
  onUserUpdated,
  onLogout,
  onSyncModels,
  onWorkspaceDataChanged,
  onDataCleared,
}) => {
  const strings = UI_STRINGS[language];
  const [draft, setDraft] = useState<MarcoSettings>(settings);
  const [keyInputs, setKeyInputs] = useState<Record<string, string>>({});
  const [verifying, setVerifying] = useState<Record<string, boolean>>({});
  const [keyErrors, setKeyErrors] = useState<Record<string, string>>({});
  const [keyMessages, setKeyMessages] = useState<Record<string, string>>({});
  const [savingSettings, setSavingSettings] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);

  const [profileName, setProfileName] = useState(currentUser?.name || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [pwNotice, setPwNotice] = useState<string | null>(null);
  const [pwError, setPwError] = useState<string | null>(null);
  const [changingPw, setChangingPw] = useState(false);

  // Data & Privacy state
  const [storageStats, setStorageStats] = useState<{
    usageBytes: number;
    quotaBytes: number;
    persisted: boolean;
  }>({ usageBytes: 0, quotaBytes: 0, persisted: false });
  const [dataNotice, setDataNotice] = useState<string | null>(null);
  const [dataError, setDataError] = useState<string | null>(null);
  const [confirmClearModal, setConfirmClearModal] = useState(false);
  const [clearingData, setClearingData] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  useEffect(() => {
    setProfileName(currentUser?.name || '');
  }, [currentUser?.name]);

  useEffect(() => {
    getStorageUsageEstimate().then(setStorageStats).catch(() => undefined);
  }, []);

  const refreshStorageStats = () => {
    getStorageUsageEstimate().then(setStorageStats).catch(() => undefined);
  };

  const handleVerifyKey = async (id: IntegrationKeyId) => {
    const rawKey = (keyInputs[id] || '').trim();
    if (!rawKey) return;
    setVerifying((p) => ({ ...p, [id]: true }));
    setKeyErrors((p) => ({ ...p, [id]: '' }));
    setKeyMessages((p) => ({ ...p, [id]: '' }));
    try {
      const res = await discoverIntegrationKey(id, rawKey);
      await saveEncryptedIntegrationKey(userId, id, rawKey, res.providerSummary);
      setKeyInputs((p) => ({ ...p, [id]: '' }));
      await onWorkspaceDataChanged();
      refreshStorageStats();
      setKeyMessages((p) => ({
        ...p,
        [id]: res.providerSummary
          ? `Encrypted in browser (${res.providerSummary.models.length} models detected)`
          : 'Encrypted & saved in browser IndexedDB',
      }));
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
    await removeEncryptedIntegrationKey(userId, item.id);
    setKeyMessages((p) => ({ ...p, [item.id]: '' }));
    await onWorkspaceDataChanged();
    refreshStorageStats();
  };

  const handleSyncAll = async () => {
    setSyncingAll(true);
    try {
      await onSyncModels();
    } finally {
      setSyncingAll(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setSaveNotice(null);
    try {
      const saved = await saveLocalSettings(userId, draft);
      if (currentUser) {
        await saveServerSettings(saved);
      }
      onSettingsUpdated(saved);
      setSaveNotice(
        currentUser
          ? 'Preferences saved to your account & device.'
          : 'Preferences encrypted & saved on this device.'
      );
      window.setTimeout(() => setSaveNotice(null), 2400);
    } catch (err) {
      setSaveNotice(err instanceof Error ? err.message : 'Could not save preferences.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;
    setProfileError(null);
    setProfileNotice(null);
    const trimmed = profileName.trim();
    if (trimmed.length < 2) {
      setProfileError('Name must be at least 2 characters.');
      return;
    }
    setSavingProfile(true);
    try {
      const res = await updateAccountProfile({ name: trimmed });
      onUserUpdated?.(res.user);
      setProfileNotice('Profile name updated.');
      window.setTimeout(() => setProfileNotice(null), 2400);
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Could not update profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;
    setPwError(null);
    setPwNotice(null);
    if (newPassword.length < 8) {
      setPwError('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPwError('New passwords do not match.');
      return;
    }

    setChangingPw(true);
    try {
      const res = await changeAccountPassword({
        ...(currentUser.hasPassword ? { currentPassword } : {}),
        newPassword,
        confirmPassword: confirmNewPassword,
      });
      onUserUpdated?.(res.user);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setPwNotice(
        currentUser.hasPassword ? 'Account password updated.' : 'Account password set successfully.'
      );
    } catch (err) {
      setPwError(err instanceof Error ? err.message : 'Could not update password.');
    } finally {
      setChangingPw(false);
    }
  };

  const handleExportBackup = async () => {
    setDataError(null);
    setDataNotice(null);
    try {
      const bundle = await exportFullBackup(userId);
      const blob = new Blob([JSON.stringify(bundle, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `marco-ai-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
      setDataNotice('Backup JSON exported (API keys omitted for security).');
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'Failed to export backup.');
    }
  };

  const handleImportBackup = async (file: File | undefined) => {
    if (!file) return;
    setDataError(null);
    setDataNotice(null);
    try {
      const text = await file.text();
      const res = await importFullBackup(userId, text);
      await onWorkspaceDataChanged();
      refreshStorageStats();
      setDataNotice(
        `Imported ${res.importedConversations} chats, ${res.importedProjects} projects, and ${res.importedPrompts} prompts.`
      );
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'Invalid backup JSON file.');
    }
  };

  const handleConfirmClearAll = async () => {
    setClearingData(true);
    setDataError(null);
    try {
      await clearAllLocalData();
      setConfirmClearModal(false);
      await onDataCleared();
      refreshStorageStats();
      setDataNotice('All local chats, projects, keys, and game saves have been erased.');
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'Failed to clear local data.');
    } finally {
      setClearingData(false);
    }
  };

  const allAvailableModels = [
    ...(centralAi?.models
      .filter((m) => m.enabled)
      .map((slot) => ({
        id: slot.id,
        label: `${slot.providerTag} · ${slot.label}`,
        providerId: 'openrouter' as LlmProviderId,
        capability: slot.capability,
      })) || []),
    ...providers
      .filter((p) => p.id !== 'openrouter' && p.connected)
      .flatMap((p) =>
        p.models.map((m) => ({
          id: m.id,
          label: m.label,
          providerId: m.providerId,
          capability: m.capability,
        }))
      ),
  ];

  const renderKeyGroup = (title: string, subtitle: string, items: IntegrationKeyStatus[]) => (
    <section className="rounded-[20px] border border-slate-200/85 dark:border-white/[0.08] bg-white/85 dark:bg-[#0D0F16]/85 backdrop-blur-md p-5 space-y-4">
      <div>
        <h3 className="text-base font-bold text-slate-900 dark:text-[#F5F6FA]">{title}</h3>
        <p className="text-xs text-slate-500 dark:text-[#909BB3] mt-0.5">{subtitle}</p>
      </div>
      <div className="space-y-3">
        {items.map((item) => {
          const isLlm =
            item.id === 'groq' ||
            item.id === 'openai' ||
            item.id === 'anthropic' ||
            item.id === 'gemini';
          const canDelete = item.source === 'vault' && item.connected;

          return (
            <div
              key={item.id}
              className="rounded-2xl border border-slate-200/80 dark:border-white/[0.07] bg-slate-50/80 dark:bg-[#07080C] p-3.5 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  {isLlm ? (
                    <ProviderLogo
                      providerId={item.id as LlmProviderId}
                      className="w-4 h-4 text-[#E8805A]"
                    />
                  ) : (
                    <KeyRound className="w-4 h-4 text-[#E8805A]" />
                  )}
                  <div>
                    <div className="text-sm font-medium text-slate-900 dark:text-[#F5F6FA]">
                      {item.name}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-[#909BB3]">
                      {item.description}
                    </div>
                  </div>
                </div>

                {item.connected ? (
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 px-2.5 py-1 text-xs font-medium">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {item.last4 ? `Encrypted ••••${item.last4}` : 'Server Env Ready'}
                      {item.source === 'vault' ? ' (browser AES-GCM)' : ' (proxy env)'}
                    </span>
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => handleRemoveKey(item)}
                        title="Remove API key"
                        className="p-1.5 rounded-full text-slate-400 hover:text-red-500 hover:bg-red-500/10 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ) : (
                  <span className="text-xs text-slate-400">Not connected</span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="password"
                  value={keyInputs[item.id] || ''}
                  onChange={(e) => setKeyInputs((p) => ({ ...p, [item.id]: e.target.value }))}
                  placeholder={`Paste ${item.name} key (AES-GCM encrypted in IndexedDB)...`}
                  autoComplete="off"
                  className="flex-1 rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-[#0D0F16] px-3 py-2 text-xs text-slate-900 dark:text-[#F5F6FA] placeholder:text-slate-400 focus:outline-none focus:border-[#E8805A]"
                />
                <button
                  type="button"
                  onClick={() => handleVerifyKey(item.id)}
                  disabled={verifying[item.id] || !(keyInputs[item.id] || '').trim()}
                  className="rounded-full marco-cta-gradient disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white transition-all cursor-pointer"
                >
                  {verifying[item.id] ? 'Verifying...' : 'Verify'}
                </button>
              </div>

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

  return (
    <div className="flex-1 overflow-y-auto bg-[#F6F7FB] dark:bg-[#050507] p-4 sm:p-8 relative">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 marco-aurora-backdrop" />
      <div className="relative z-10 max-w-4xl mx-auto space-y-6 pb-12 animate-marco-fade">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 dark:border-white/10 bg-white/80 dark:bg-white/[0.04] px-3.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#E8805A] cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to chat</span>
            </button>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-[#F5F6FA]">
                MARCO AI Settings
              </h1>
              <p className="text-xs text-slate-500 dark:text-[#909BB3]">
                {currentUser ? (
                  <>
                    Signed in as <strong>{currentUser.name || currentUser.email}</strong> ({currentUser.role}). Workspace syncs securely with automatic 24/7 AI gateway connectivity.
                  </>
                ) : (
                  'Workspace settings & preferences.'
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {!currentUser ? (
              <button
                type="button"
                onClick={onOpenSignIn}
                className="marco-gradient-border rounded-full px-4 py-1.5 text-xs font-semibold text-slate-900 dark:text-[#F5F6FA] cursor-pointer"
              >
                Sign in
              </button>
            ) : (
              onLogout && (
                <button
                  type="button"
                  onClick={onLogout}
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 dark:border-white/10 bg-white/80 dark:bg-white/[0.04] px-3.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-red-400/60 hover:text-red-500 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>{strings.logout}</span>
                </button>
              )
            )}
            <button
              type="button"
              onClick={handleSyncAll}
              disabled={syncingAll}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 dark:border-white/10 bg-white/80 dark:bg-white/[0.04] px-3.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#E8805A] cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingAll ? 'animate-spin' : ''}`} />
              <span>Refresh studio models</span>
            </button>
          </div>
        </div>

        <div className="rounded-2xl border border-[#E8805A]/25 bg-[#E8805A]/8 px-4 py-3 flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300">
          <Shield className="w-4 h-4 text-[#E8805A] shrink-0" />
          <span>
            All AI requests route through MARCO AI&apos;s centralized server gateway. API credentials stay strictly on the backend and are never exposed or required from users.
          </span>
        </div>

        {/* Account Profile Card */}
        {currentUser && (
          <form
            onSubmit={handleSaveProfile}
            className="rounded-[20px] border border-slate-200/85 dark:border-white/[0.08] bg-white/85 dark:bg-[#090B11]/90 backdrop-blur-md p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <User className="w-4 h-4 text-[#E8805A]" />
                <h3 className="text-base font-bold text-slate-900 dark:text-[#F5F6FA]">
                  Account Profile
                </h3>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E8805A]/15 text-[#c85e38] dark:text-[#F4A284] px-2.5 py-1 text-[11px] font-semibold uppercase">
                {currentUser.role} · {currentUser.authProvider || 'password'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-[#909BB3] mb-1">
                  Display Name
                </label>
                <input
                  type="text"
                  value={profileName}
                  onChange={(e) => setProfileName(e.target.value)}
                  required
                  minLength={2}
                  className="w-full rounded-xl border border-slate-300 dark:border-white/10 bg-slate-50 dark:bg-[#050507] px-3 py-2 text-xs text-slate-900 dark:text-[#F5F6FA] focus:outline-none focus:border-[#E8805A]"
                />
              </div>
              <div className="space-y-1">
                <span className="block text-[11px] font-medium text-slate-600 dark:text-[#909BB3]">
                  Verified Identifiers
                </span>
                <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#050507] px-3 py-2 space-y-1 text-slate-700 dark:text-[#CBD4E6]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate">{currentUser.email}</span>
                    {currentUser.emailVerified && (
                      <span className="text-[10px] text-emerald-500 font-semibold shrink-0">Verified</span>
                    )}
                  </div>
                  {currentUser.phoneNumber && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate">{currentUser.phoneNumber}</span>
                      {currentUser.phoneVerified && (
                        <span className="text-[10px] text-emerald-500 font-semibold shrink-0">Verified</span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {profileError && <p className="text-xs text-red-600 dark:text-red-400">{profileError}</p>}
            {profileNotice && <p className="text-xs text-emerald-600 dark:text-emerald-400">{profileNotice}</p>}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingProfile}
                className="rounded-full marco-cta-gradient px-4 py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                {savingProfile ? 'Saving...' : 'Save Profile'}
              </button>
            </div>
          </form>
        )}

        {/* Data & Privacy Section */}
        <section className="rounded-[20px] border border-slate-200/85 dark:border-white/[0.08] bg-white/85 dark:bg-[#0D0F16]/85 backdrop-blur-md p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-[#E8805A]" />
              <h3 className="text-base font-bold text-slate-900 dark:text-[#F5F6FA]">
                Data &amp; Privacy
              </h3>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 dark:bg-white/[0.05] px-3 py-1 text-[11px] font-mono-code text-slate-600 dark:text-[#909BB3]">
              <HardDrive className="w-3.5 h-3.5 text-[#E8805A]" />
              <span>
                {formatBytesMb(storageStats.usageBytes)} used
                {storageStats.quotaBytes > 0 ? ` / ${formatBytesMb(storageStats.quotaBytes)} quota` : ''}
                {storageStats.persisted ? ' • Persistent' : ''}
              </span>
            </span>
          </div>

          <p className="text-xs text-slate-600 dark:text-[#909BB3] leading-relaxed">
            Your chats are saved on this device only. Messages are sent to the AI provider you choose to answer them; MARCO AI does not store them on its servers.
          </p>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleExportBackup}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 dark:border-white/15 bg-white/80 dark:bg-white/[0.04] hover:border-[#E8805A] px-4 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#E8805A]" />
              <span>Export backup</span>
            </button>

            <input
              ref={importInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                handleImportBackup(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 dark:border-white/15 bg-white/80 dark:bg-white/[0.04] hover:border-[#E8805A] px-4 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-[#E8805A]" />
              <span>Import backup</span>
            </button>

            <button
              type="button"
              onClick={() => setConfirmClearModal(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-red-500/35 bg-red-500/10 hover:bg-red-500/20 px-4 py-2 text-xs font-semibold text-red-600 dark:text-red-300 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear all local data</span>
            </button>
          </div>

          {dataNotice && (
            <p className="text-xs text-emerald-600 dark:text-emerald-400">{dataNotice}</p>
          )}
          {dataError && <p className="text-xs text-red-600 dark:text-red-400">{dataError}</p>}
        </section>

        {/* Local Workspace Plan Summary */}
        <section className="rounded-[20px] border border-slate-200/85 dark:border-white/[0.08] bg-white/85 dark:bg-[#0D0F16]/85 backdrop-blur-md p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-[#E8805A]" />
              <h3 className="text-base font-bold text-slate-900 dark:text-[#F5F6FA]">
                {strings.billingTitle}
              </h3>
            </div>
            <p className="text-xs text-slate-500 dark:text-[#909BB3]">
              {billing
                ? `Active local plan: ${billing.plan.toUpperCase()} (${billing.status})`
                : strings.billingSubtitle}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenPricing}
              className="inline-flex items-center gap-1.5 rounded-full marco-cta-gradient text-white px-4 py-2 text-xs font-semibold cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{strings.plansAndPricing}</span>
            </button>
          </div>
        </section>

        {/* Centralized MARCO AI Gateway Status */}
        <section className="rounded-[20px] border border-slate-200/85 dark:border-white/[0.08] bg-white/85 dark:bg-[#0D0F16]/85 backdrop-blur-md p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-[#F5F6FA]">
                Centralized AI Gateway (24/7 Server Connection)
              </h3>
              <p className="text-xs text-slate-500 dark:text-[#909BB3] mt-0.5">
                All studio models are permanently connected through the MARCO AI server gateway—no API key setup required.
              </p>
            </div>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                centralAi?.configured
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  centralAi?.configured ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              {centralAi?.configured ? '24/7 Gateway Active' : 'Awaiting Server Setup'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {(centralAi?.models || []).map((slot) => (
              <div
                key={slot.slot}
                className="rounded-2xl border border-slate-200/80 dark:border-white/[0.07] bg-slate-50/80 dark:bg-[#07080C] p-3.5 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <ProviderLogo providerId="openrouter" className="w-4 h-4 text-[#E8805A] shrink-0" />
                    <span className="text-xs font-semibold text-slate-900 dark:text-[#F5F6FA] truncate">
                      {slot.label}
                    </span>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase shrink-0 ${
                      slot.enabled
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                        : 'bg-slate-200 dark:bg-white/[0.08] text-slate-500'
                    }`}
                  >
                    {slot.enabled ? 'Ready' : 'Disabled'}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-[#909BB3]">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    {slot.providerTag}
                  </span>
                  <span>•</span>
                  <span className="uppercase">{slot.capability}</span>
                </div>
                {slot.description && (
                  <p className="text-[11px] text-slate-500 dark:text-[#909BB3] line-clamp-2">
                    {slot.description}
                  </p>
                )}
              </div>
            ))}
          </div>
        </section>

        {currentUser?.role === 'admin' &&
          renderKeyGroup(
            'Optional Search & Utility Keys (Admin Only)',
            'Optional browser keys for Tavily/Brave web grounding or Weather/Places utility cards.',
            keys.filter((k) => k.category === 'search' || k.category === 'optional')
          )}

        {/* Model & Workspace Preferences */}
        <form
          onSubmit={handleSaveSettings}
          className="rounded-[20px] border border-slate-200/85 dark:border-white/[0.08] bg-white/85 dark:bg-[#0D0F16]/85 backdrop-blur-md p-5 space-y-5"
        >
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-[#E8805A]" />
            <h3 className="text-base font-bold text-slate-900 dark:text-[#F5F6FA]">
              Model &amp; Workspace Preferences
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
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
                className="w-full rounded-xl border border-slate-300 dark:border-white/10 bg-slate-50 dark:bg-[#050507] px-3 py-2 text-xs text-slate-900 dark:text-[#F5F6FA]"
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
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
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
                className="w-full rounded-xl border border-slate-300 dark:border-white/10 bg-slate-50 dark:bg-[#050507] px-3 py-2 text-xs text-slate-900 dark:text-[#F5F6FA]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Temperature ({draft.temperature.toFixed(2)})
              </label>
              <input
                type="range"
                min={0}
                max={2}
                step={0.05}
                value={draft.temperature}
                onChange={(e) => setDraft({ ...draft, temperature: Number(e.target.value) })}
                className="w-full accent-[#E8805A]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Top-P ({draft.topP.toFixed(2)})
              </label>
              <input
                type="range"
                min={0.05}
                max={1}
                step={0.05}
                value={draft.topP}
                onChange={(e) => setDraft({ ...draft, topP: Number(e.target.value) })}
                className="w-full accent-[#E8805A]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              Global System Prompt
            </label>
            <textarea
              rows={3}
              value={draft.systemPrompt}
              onChange={(e) => setDraft({ ...draft, systemPrompt: e.target.value })}
              className="w-full rounded-xl border border-slate-300 dark:border-white/10 bg-slate-50 dark:bg-[#050507] px-3 py-2 text-xs text-slate-900 dark:text-[#F5F6FA] focus:outline-none focus:border-[#E8805A]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.showHiddenModels}
                onChange={(e) => setDraft({ ...draft, showHiddenModels: e.target.checked })}
                className="accent-[#E8805A]"
              />
              <span className="text-slate-700 dark:text-slate-300">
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
                className="accent-[#E8805A]"
              />
              <span className="text-slate-700 dark:text-slate-300">Enable Web Search button</span>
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
                className="accent-[#E8805A]"
              />
              <span className="text-slate-700 dark:text-slate-300">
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
                className="accent-[#E8805A]"
              />
              <span className="text-slate-700 dark:text-slate-300">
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
                className="accent-[#E8805A]"
              />
              <span className="text-slate-700 dark:text-slate-300">
                Enable Voice Input &amp; Read-Aloud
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
              className="rounded-full marco-cta-gradient px-5 py-2.5 text-xs font-semibold text-white shadow-sm cursor-pointer disabled:opacity-50"
            >
              {savingSettings ? 'Saving...' : 'Save Preferences'}
            </button>
          </div>
        </form>

        {/* Set or Change Account Password */}
        {currentUser && (
          <form
            onSubmit={handleChangePassword}
            className="rounded-[20px] border border-slate-200/85 dark:border-white/[0.08] bg-white/85 dark:bg-[#090B11]/90 backdrop-blur-md p-5 space-y-4"
          >
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-[#E8805A]" />
              <h3 className="text-base font-bold text-slate-900 dark:text-[#F5F6FA]">
                {currentUser.hasPassword ? 'Change Account Password' : 'Set Account Password'}
              </h3>
            </div>
            <p className="text-xs text-slate-500 dark:text-[#909BB3]">
              {currentUser.hasPassword
                ? `Update the password for ${currentUser.email}.`
                : `Set a password for ${currentUser.email} so you can also sign in with password alongside OTP or Google.`}
            </p>

            <div className={`grid grid-cols-1 ${currentUser.hasPassword ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-3`}>
              {currentUser.hasPassword && (
                <input
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Current password"
                  autoComplete="current-password"
                  required
                  className="rounded-xl border border-slate-300 dark:border-white/10 bg-slate-50 dark:bg-[#050507] px-3 py-2 text-xs text-slate-900 dark:text-[#F5F6FA]"
                />
              )}
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="New password (min 8 chars)"
                autoComplete="new-password"
                required
                minLength={8}
                className="rounded-xl border border-slate-300 dark:border-white/10 bg-slate-50 dark:bg-[#050507] px-3 py-2 text-xs text-slate-900 dark:text-[#F5F6FA]"
              />
              <input
                type="password"
                value={confirmNewPassword}
                onChange={(e) => setConfirmNewPassword(e.target.value)}
                placeholder="Confirm new password"
                autoComplete="new-password"
                required
                minLength={8}
                className="rounded-xl border border-slate-300 dark:border-white/10 bg-slate-50 dark:bg-[#050507] px-3 py-2 text-xs text-slate-900 dark:text-[#F5F6FA]"
              />
            </div>

            {pwError && <p className="text-xs text-red-600 dark:text-red-400">{pwError}</p>}
            {pwNotice && <p className="text-xs text-emerald-600 dark:text-emerald-400">{pwNotice}</p>}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={changingPw}
                className="rounded-full border border-slate-300 dark:border-white/15 hover:border-[#E8805A] px-4 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer disabled:opacity-50"
              >
                {changingPw
                  ? 'Updating...'
                  : currentUser.hasPassword
                  ? 'Update Password'
                  : 'Set Password'}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Clear All Local Data Confirmation Modal */}
      {confirmClearModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs"
          onClick={() => setConfirmClearModal(false)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0D0F16] p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-[#F5F6FA]">
              Clear all local data?
            </h3>
            <p className="text-xs text-slate-600 dark:text-[#909BB3] leading-relaxed">
              This will permanently erase all saved conversations, projects, prompts, encrypted API keys, local profiles, and game save slots from this browser.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmClearModal(false)}
                className="rounded-full border border-slate-300 dark:border-white/15 px-4 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={clearingData}
                onClick={handleConfirmClearAll}
                className="rounded-full bg-red-600 hover:bg-red-700 px-4 py-1.5 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                {clearingData ? 'Clearing...' : 'Erase everything'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
