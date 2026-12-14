import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  Database,
  Download,
  Eye,
  EyeOff,
  HardDrive,
  Link2,
  Lock,
  LogOut,
  Pencil,
  PlugZap,
  RefreshCw,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Unplug,
  Upload,
  User,
  XCircle,
} from 'lucide-react';
import { UI_STRINGS } from '../../shared/i18n';
import { PROVIDER_CATEGORY_LABELS, UNIVERSAL_PROVIDERS } from '../../shared/modelClassifier';
import type {
  BillingStatusResponse,
  ConnectedProviderRecord,
  IntegrationKeyId,
  MarcoCatalogModel,
  ProviderCategory,
  ProviderConnectionTestResult,
  UiLanguage,
  UniversalProviderOption,
  UserPublic,
} from '../../shared/types';
import {
  ApiClientError,
  type StudioCapabilities,
  changeAccountPassword,
  connectProvider,
  deleteProvider,
  fetchProviders,
  pauseProvider,
  reverifyProvider,
  testProviderConnection,
  updateAccountProfile,
  updateCatalogModel,
} from '../services/api';
import {
  clearAllLocalData,
  exportFullBackup,
  getStorageUsageEstimate,
  importFullBackup,
} from '../services/localDb';

interface SettingsViewProps {
  userId: string;
  currentUser: UserPublic | null;
  billing: BillingStatusResponse | null;
  language: UiLanguage;
  capabilities?: StudioCapabilities | null;
  onClose: () => void;
  onOpenSignIn: () => void;
  onOpenPricing: () => void;
  onUserUpdated?: (next: UserPublic) => void;
  onLogout?: () => void;
  onSyncModels: (preferred?: {
    providerId?: IntegrationKeyId;
    modelId?: string;
    forceSwitch?: boolean;
  }) => Promise<void>;
  onWorkspaceDataChanged: () => Promise<void>;
  onDataCleared: () => Promise<void>;
}

const CATEGORY_ORDER: ProviderCategory[] = ['chat', 'image', 'video', 'search', 'utilities'];

const SUGGESTED_MODELS_BY_PROVIDER: Partial<Record<IntegrationKeyId, string[]>> = {
  openai: ['gpt-4o-mini', 'gpt-4o', 'o3-mini'],
  anthropic: ['claude-sonnet-4-20250514', 'claude-3-5-haiku-20241022'],
  gemini: ['gemini-2.5-flash', 'gemini-2.5-pro'],
  groq: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
  openrouter: ['openai/gpt-4o-mini', 'anthropic/claude-sonnet-4', 'google/gemini-2.5-flash'],
};

function formatBytesMb(bytes: number): string {
  if (!bytes || bytes <= 0) return '0.00 MB';
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDateShort(iso: string | null): string {
  if (!iso) return 'Not verified';
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return iso;
  }
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  userId,
  currentUser,
  billing,
  language,
  capabilities,
  onClose,
  onOpenSignIn,
  onOpenPricing,
  onUserUpdated,
  onLogout,
  onSyncModels,
  onWorkspaceDataChanged,
  onDataCleared,
}) => {
  const strings = UI_STRINGS[language];

  const [syncingAll, setSyncingAll] = useState(false);

  // User-Scoped Universal API Connection state
  const [supportedProviders, setSupportedProviders] =
    useState<UniversalProviderOption[]>(UNIVERSAL_PROVIDERS);
  const [connectedProviders, setConnectedProviders] = useState<ConnectedProviderRecord[]>([]);
  const [catalogModels, setCatalogModels] = useState<MarcoCatalogModel[]>([]);
  const [loadingProviders, setLoadingProviders] = useState(false);

  const [selectedOptionValue, setSelectedOptionValue] = useState<string>('chat::openrouter');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [testModelInput, setTestModelInput] = useState('');
  const [showApiKey, setShowApiKey] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [testingConnection, setTestingConnection] = useState(false);
  const [connectStatusMsg, setConnectStatusMsg] = useState<string | null>(null);
  const [connectErrorMsg, setConnectErrorMsg] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<ProviderConnectionTestResult | null>(null);
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);

  // Explicit Confirmation Modals (Overwrite Key / Delete Key)
  const [confirmOverwriteModal, setConfirmOverwriteModal] = useState<{
    providerId: IntegrationKeyId;
    providerName: string;
    apiKey: string;
  } | null>(null);
  const [confirmDeleteModal, setConfirmDeleteModal] = useState<ConnectedProviderRecord | null>(null);

  // Model catalog editing state
  const [catalogFilter, setCatalogFilter] = useState<'all' | ProviderCategory>('all');
  const [editingModelId, setEditingModelId] = useState<string | null>(null);
  const [editingDisplayName, setEditingDisplayName] = useState('');
  const [modelBusyId, setModelBusyId] = useState<string | null>(null);

  // Modal error/notice dialog (no alert())
  const [modalAlert, setModalAlert] = useState<{ title: string; message: string } | null>(null);

  // Account Profile state
  const [profileName, setProfileName] = useState(currentUser?.name || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  // Password Change state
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
  const apiKeyInputRef = useRef<HTMLInputElement>(null);

  const selectedProviderId = (selectedOptionValue.split('::')[1] ||
    'openrouter') as IntegrationKeyId;
  const selectedProviderMeta = useMemo(
    () =>
      supportedProviders.find((p) => p.providerId === selectedProviderId) || supportedProviders[0],
    [supportedProviders, selectedProviderId]
  );

  const existingSavedForSelected = useMemo(
    () => connectedProviders.find((p) => p.providerId === selectedProviderId) || null,
    [connectedProviders, selectedProviderId]
  );

  const accessibleChatModelsForSelected = useMemo(() => {
    const map = new Map<string, { rawModelId: string; displayName: string }>();
    for (const m of catalogModels) {
      if (m.providerId === selectedProviderId && m.category === 'chat') {
        map.set(m.rawModelId, { rawModelId: m.rawModelId, displayName: m.displayName });
      }
    }
    if (testResult?.providerId === selectedProviderId && testResult.accessibleModels) {
      for (const m of testResult.accessibleModels) {
        if (!map.has(m.rawModelId)) {
          map.set(m.rawModelId, { rawModelId: m.rawModelId, displayName: m.displayName });
        }
      }
    }
    if (map.size === 0) {
      for (const id of SUGGESTED_MODELS_BY_PROVIDER[selectedProviderId] || []) {
        map.set(id, { rawModelId: id, displayName: id });
      }
    }
    return Array.from(map.values());
  }, [catalogModels, selectedProviderId, testResult]);

  const modelSuggestionsForSelected = useMemo(
    () => accessibleChatModelsForSelected.map((m) => m.rawModelId),
    [accessibleChatModelsForSelected]
  );

  const loadProviderRegistry = useCallback(async () => {
    if (!currentUser) return;
    setLoadingProviders(true);
    try {
      const res = await fetchProviders();
      setSupportedProviders(res.supportedProviders);
      setConnectedProviders(res.connectedProviders);
      setCatalogModels(res.models);
    } catch (err) {
      setConnectErrorMsg(
        err instanceof Error ? err.message : 'Unable to load provider connections.'
      );
    } finally {
      setLoadingProviders(false);
    }
  }, [currentUser]);

  useEffect(() => {
    loadProviderRegistry();
  }, [loadProviderRegistry]);

  useEffect(() => {
    setProfileName(currentUser?.name || '');
  }, [currentUser?.name]);

  useEffect(() => {
    getStorageUsageEstimate().then(setStorageStats).catch(() => undefined);
  }, []);

  const refreshStorageStats = () => {
    getStorageUsageEstimate().then(setStorageStats).catch(() => undefined);
  };

  const handleSyncAll = async () => {
    setSyncingAll(true);
    try {
      await Promise.all([onSyncModels(), loadProviderRegistry()]);
    } finally {
      setSyncingAll(false);
    }
  };

  const performConnect = async (
    providerId: IntegrationKeyId,
    rawKey: string,
    confirmOverwrite: boolean
  ) => {
    setConnecting(true);
    setConnectErrorMsg(null);
    setConnectStatusMsg(null);
    try {
      const res = await connectProvider(providerId, rawKey, confirmOverwrite);
      setApiKeyInput('');
      setShowApiKey(false);
      setConfirmOverwriteModal(null);
      setConnectStatusMsg(
        `${res.provider.name} connected & verified (${res.models.length} models registered).`
      );
      const preferredModelId =
        testModelInput.trim() ||
        res.models.find((m) => m.category === 'chat' && m.enabled && m.isDefault)?.rawModelId ||
        res.models.find((m) => m.category === 'chat' && m.enabled)?.rawModelId;
      await Promise.all([
        loadProviderRegistry(),
        onSyncModels({ providerId, modelId: preferredModelId }),
      ]);
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'OVERWRITE_CONFIRM_REQUIRED') {
        const meta = supportedProviders.find((p) => p.providerId === providerId);
        setConfirmOverwriteModal({
          providerId,
          providerName: meta?.name || providerId,
          apiKey: rawKey,
        });
        return;
      }
      const msg =
        err instanceof Error ? err.message : 'Connection verification failed. Key was not saved.';
      setConnectErrorMsg(msg);
      setModalAlert({
        title: 'API Connection Failed',
        message: msg,
      });
    } finally {
      setConnecting(false);
    }
  };

  const handleConnectAndVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = apiKeyInput.trim();
    if (!trimmed) {
      setConnectErrorMsg('Please paste an API key before connecting.');
      return;
    }

    if (existingSavedForSelected) {
      setConfirmOverwriteModal({
        providerId: selectedProviderId,
        providerName: selectedProviderMeta?.name || selectedProviderId,
        apiKey: trimmed,
      });
      return;
    }

    await performConnect(selectedProviderId, trimmed, false);
  };

  const handleTestConnection = async (
    providerOverride?: IntegrationKeyId,
    modelOverride?: string
  ) => {
    const targetProviderId = providerOverride || selectedProviderId;
    const isSameAsForm = !providerOverride || providerOverride === selectedProviderId;
    const trimmedKey = isSameAsForm ? apiKeyInput.trim() : '';
    const savedRow = connectedProviders.find((p) => p.providerId === targetProviderId);

    if (!trimmedKey && !savedRow) {
      setConnectErrorMsg('Enter an API key or save a provider connection first to run a test.');
      return;
    }

    setTestingConnection(true);
    if (providerOverride) setRowBusyId(providerOverride);
    setConnectErrorMsg(null);
    setConnectStatusMsg(null);
    setTestResult(null);

    try {
      const modelToTest = (modelOverride ?? (isSameAsForm ? testModelInput : '')).trim();
      const result = await testProviderConnection({
        providerId: targetProviderId,
        ...(modelToTest ? { modelId: modelToTest } : {}),
        ...(trimmedKey ? { apiKey: trimmedKey } : {}),
      });
      setTestResult(result);
      if (result.ok) {
        setConnectStatusMsg(
          `${result.providerName}: ${result.status}${
            result.modelTested ? ` (${result.modelTested})` : ''
          } in ${result.latencyMs}ms.`
        );
        if (!trimmedKey) {
          await Promise.all([
            loadProviderRegistry(),
            onSyncModels({ providerId: targetProviderId, modelId: result.modelTested }),
          ]);
        }
      } else {
        setConnectErrorMsg(result.error || result.status);
        if (!trimmedKey) {
          await loadProviderRegistry();
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to test provider connection.';
      setConnectErrorMsg(msg);
      setModalAlert({
        title: 'Connection Test Error',
        message: msg,
      });
    } finally {
      setTestingConnection(false);
      if (providerOverride) setRowBusyId(null);
    }
  };

  const handleReverifyProvider = async (providerId: IntegrationKeyId) => {
    setRowBusyId(providerId);
    setConnectErrorMsg(null);
    setConnectStatusMsg(null);
    try {
      const res = await reverifyProvider(providerId);
      await Promise.all([loadProviderRegistry(), onSyncModels({ providerId })]);
      if (res.ok) {
        setConnectStatusMsg(`${res.provider?.name || providerId} connected & verified.`);
      } else {
        setModalAlert({
          title: 'Provider Verification Failed',
          message: res.error || 'Could not verify stored credentials.',
        });
      }
    } catch (err) {
      setModalAlert({
        title: 'Verification Error',
        message: err instanceof Error ? err.message : 'Unable to verify provider.',
      });
    } finally {
      setRowBusyId(null);
    }
  };

  const handlePauseProvider = async (provider: ConnectedProviderRecord) => {
    setRowBusyId(provider.providerId);
    setConnectErrorMsg(null);
    setConnectStatusMsg(null);
    try {
      await pauseProvider(provider.providerId);
      await Promise.all([loadProviderRegistry(), onSyncModels()]);
      setConnectStatusMsg(
        `${provider.name} disconnected. Your saved key is kept so you can reconnect anytime.`
      );
    } catch (err) {
      setModalAlert({
        title: 'Disconnect Failed',
        message: err instanceof Error ? err.message : 'Could not disconnect provider.',
      });
    } finally {
      setRowBusyId(null);
    }
  };

  const handleConfirmDeleteProvider = async () => {
    if (!confirmDeleteModal) return;
    const provider = confirmDeleteModal;
    setRowBusyId(provider.providerId);
    setConnectErrorMsg(null);
    setConnectStatusMsg(null);
    try {
      await deleteProvider(provider.providerId);
      setConfirmDeleteModal(null);
      await Promise.all([loadProviderRegistry(), onSyncModels()]);
      setConnectStatusMsg(`${provider.name} API key and models were permanently deleted.`);
    } catch (err) {
      setModalAlert({
        title: 'Delete Failed',
        message: err instanceof Error ? err.message : 'Could not delete provider.',
      });
    } finally {
      setRowBusyId(null);
    }
  };

  const handleEditProviderKey = (provider: ConnectedProviderRecord) => {
    setSelectedOptionValue(`${provider.category}::${provider.providerId}`);
    setApiKeyInput('');
    setConnectErrorMsg(null);
    setConnectStatusMsg(null);
    setTestResult(null);
    apiKeyInputRef.current?.focus();
    apiKeyInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleToggleModelEnabled = async (model: MarcoCatalogModel) => {
    setModelBusyId(model.id);
    try {
      await updateCatalogModel(model.id, { enabled: !model.enabled });
      await Promise.all([loadProviderRegistry(), onSyncModels()]);
    } catch (err) {
      setModalAlert({
        title: 'Model Update Failed',
        message: err instanceof Error ? err.message : 'Could not update model state.',
      });
    } finally {
      setModelBusyId(null);
    }
  };

  const handleSetDefaultModel = async (model: MarcoCatalogModel) => {
    setModelBusyId(model.id);
    try {
      await updateCatalogModel(model.id, { isDefault: true, enabled: true });
      await Promise.all([
        loadProviderRegistry(),
        onSyncModels({ providerId: model.providerId, modelId: model.rawModelId, forceSwitch: true }),
      ]);
    } catch (err) {
      setModalAlert({
        title: 'Default Update Failed',
        message: err instanceof Error ? err.message : 'Could not set default model.',
      });
    } finally {
      setModelBusyId(null);
    }
  };

  const handleSaveModelDisplayName = async (model: MarcoCatalogModel) => {
    const trimmed = editingDisplayName.trim();
    if (trimmed.length < 2) {
      setModalAlert({
        title: 'Invalid Name',
        message: 'Display name must be at least 2 characters.',
      });
      return;
    }
    setModelBusyId(model.id);
    try {
      await updateCatalogModel(model.id, { displayName: trimmed });
      setEditingModelId(null);
      await Promise.all([loadProviderRegistry(), onSyncModels()]);
    } catch (err) {
      setModalAlert({
        title: 'Rename Failed',
        message: err instanceof Error ? err.message : 'Could not rename model.',
      });
    } finally {
      setModelBusyId(null);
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
      setDataNotice('All local chats, projects, and game saves have been erased.');
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'Failed to clear local data.');
    } finally {
      setClearingData(false);
    }
  };

  const filteredCatalogModels = useMemo(() => {
    if (catalogFilter === 'all') return catalogModels;
    return catalogModels.filter((m) => m.category === catalogFilter);
  }, [catalogModels, catalogFilter]);

  return (
    <div className="flex-1 overflow-y-auto bg-[#F6F7FB] dark:bg-[#050507] p-4 sm:p-8 relative">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 marco-aurora-backdrop" />
      <div className="relative z-10 max-w-4xl mx-auto space-y-6 pb-12 animate-marco-fade">
        {/* Top Bar */}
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
                    Signed in as <strong>{currentUser.name || currentUser.email}</strong> ({currentUser.role}).
                  </>
                ) : (
                  'Workspace & account settings.'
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

        {/* Security Notice */}
        <div className="rounded-2xl border border-[#E8805A]/25 bg-[#E8805A]/8 px-4 py-3 flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300">
          <Shield className="w-4 h-4 text-[#E8805A] shrink-0" />
          <span>
            API keys are private to your account, encrypted with AES-256-GCM in backend storage, never stored in browser storage, and never shared across users.
          </span>
        </div>

        {/* UNIVERSAL API CONNECTION INTERFACE (Authenticated Users) */}
        {currentUser ? (
          <>
            <form
              onSubmit={handleConnectAndVerify}
              className="rounded-[20px] border border-slate-200/85 dark:border-white/[0.08] bg-white/90 dark:bg-[#0D0F16]/90 backdrop-blur-md p-5 sm:p-6 space-y-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <PlugZap className="w-4 h-4 text-[#E8805A]" />
                  <div>
                    <h2 className="text-base font-bold text-slate-900 dark:text-[#F5F6FA]">
                      Universal API Connection
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-[#909BB3]">
                      Connect, verify, and run an end-to-end live test for your own chat, image, video, search, or utility API keys.
                    </p>
                  </div>
                </div>
                <span className="text-xs font-medium text-slate-500 dark:text-[#909BB3] tabular-nums">
                  {connectedProviders.filter((p) => p.status === 'connected').length} connected
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5 items-end">
                <div className="md:col-span-4 space-y-1.5">
                  <label
                    htmlFor="marco-universal-provider"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Provider Selection
                  </label>
                  <select
                    id="marco-universal-provider"
                    value={selectedOptionValue}
                    onChange={(e) => {
                      setSelectedOptionValue(e.target.value);
                      setTestModelInput('');
                      setConnectErrorMsg(null);
                      setConnectStatusMsg(null);
                      setTestResult(null);
                    }}
                    className="w-full rounded-xl border border-slate-300 dark:border-white/10 bg-slate-50 dark:bg-[#050507] px-3 py-2.5 text-xs text-slate-900 dark:text-[#F5F6FA] focus:outline-none focus:border-[#E8805A]"
                  >
                    {CATEGORY_ORDER.map((cat) => {
                      const items = supportedProviders.filter((p) => p.categories.includes(cat));
                      if (items.length === 0) return null;
                      return (
                        <optgroup key={cat} label={PROVIDER_CATEGORY_LABELS[cat]}>
                          {items.map((item) => (
                            <option key={`${cat}::${item.providerId}`} value={`${cat}::${item.providerId}`}>
                              {item.name}
                            </option>
                          ))}
                        </optgroup>
                      );
                    })}
                  </select>
                </div>

                <div className="md:col-span-5 space-y-1.5">
                  <label
                    htmlFor="marco-universal-apikey"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    API Key {existingSavedForSelected?.keyHint ? `(${existingSavedForSelected.keyHint} saved)` : ''}
                  </label>
                  <div className="relative flex items-center">
                    <input
                      id="marco-universal-apikey"
                      ref={apiKeyInputRef}
                      type={showApiKey ? 'text' : 'password'}
                      value={apiKeyInput}
                      onChange={(e) => setApiKeyInput(e.target.value)}
                      placeholder={
                        existingSavedForSelected?.keyHint
                          ? `Saved (${existingSavedForSelected.keyHint}) — paste new key to replace`
                          : selectedProviderMeta?.keyPlaceholder || 'Paste provider API key...'
                      }
                      autoComplete="off"
                      spellCheck={false}
                      className="w-full rounded-xl border border-slate-300 dark:border-white/10 bg-slate-50 dark:bg-[#050507] pl-3 pr-10 py-2.5 text-xs font-mono-code text-slate-900 dark:text-[#F5F6FA] placeholder:text-slate-400 focus:outline-none focus:border-[#E8805A]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowApiKey((v) => !v)}
                      aria-label={showApiKey ? 'Hide API key' : 'Show API key'}
                      className="absolute right-2.5 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                    >
                      {showApiKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="md:col-span-3 space-y-1.5">
                  <label
                    htmlFor="marco-universal-modelselect"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Model ({accessibleChatModelsForSelected.length} accessible)
                  </label>
                  {accessibleChatModelsForSelected.length > 0 ? (
                    <select
                      id="marco-universal-modelselect"
                      value={
                        accessibleChatModelsForSelected.some((m) => m.rawModelId === testModelInput)
                          ? testModelInput
                          : '__custom__'
                      }
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val !== '__custom__') {
                          setTestModelInput(val);
                        }
                      }}
                      className="w-full rounded-xl border border-slate-300 dark:border-white/10 bg-slate-50 dark:bg-[#050507] px-3 py-2 text-xs font-mono-code text-slate-900 dark:text-[#F5F6FA] focus:outline-none focus:border-[#E8805A]"
                    >
                      <option value="__custom__">
                        {testModelInput ? `Custom: ${testModelInput}` : 'Auto / default or type below'}
                      </option>
                      {accessibleChatModelsForSelected.map((m) => (
                        <option key={m.rawModelId} value={m.rawModelId}>
                          {m.displayName !== m.rawModelId
                            ? `${m.displayName} (${m.rawModelId})`
                            : m.rawModelId}
                        </option>
                      ))}
                    </select>
                  ) : null}
                  <input
                    id="marco-universal-modelid"
                    type="text"
                    list="marco-provider-model-suggestions"
                    value={testModelInput}
                    onChange={(e) => setTestModelInput(e.target.value)}
                    placeholder={modelSuggestionsForSelected[0] || 'Auto / custom model ID'}
                    autoComplete="off"
                    spellCheck={false}
                    className="w-full rounded-xl border border-slate-300 dark:border-white/10 bg-slate-50 dark:bg-[#050507] px-3 py-2 text-xs font-mono-code text-slate-900 dark:text-[#F5F6FA] placeholder:text-slate-400 focus:outline-none focus:border-[#E8805A]"
                  />
                  <datalist id="marco-provider-model-suggestions">
                    {modelSuggestionsForSelected.map((id) => (
                      <option key={id} value={id} />
                    ))}
                  </datalist>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                {selectedProviderMeta && (
                  <p className="text-[11px] text-slate-500 dark:text-[#909BB3]">
                    {selectedProviderMeta.description}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2 ml-auto">
                  <button
                    type="button"
                    disabled={
                      testingConnection ||
                      connecting ||
                      (!apiKeyInput.trim() && !existingSavedForSelected)
                    }
                    onClick={() => handleTestConnection()}
                    className="rounded-xl border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] hover:border-[#E8805A] disabled:opacity-50 px-4 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 transition-all cursor-pointer inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    {testingConnection ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#E8805A]" />
                        <span>Testing...</span>
                      </>
                    ) : (
                      <>
                        <Activity className="w-3.5 h-3.5 text-[#E8805A]" />
                        <span>Test Connection</span>
                      </>
                    )}
                  </button>

                  <button
                    type="submit"
                    disabled={connecting || testingConnection || !apiKeyInput.trim()}
                    className="rounded-xl marco-cta-gradient disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white transition-all cursor-pointer inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    {connecting ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        <span>Verifying...</span>
                      </>
                    ) : (
                      <span>Connect &amp; Verify</span>
                    )}
                  </button>
                </div>
              </div>

              {connectStatusMsg && (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{connectStatusMsg}</span>
                </div>
              )}

              {connectErrorMsg && (
                <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 flex items-center gap-2 text-xs text-red-700 dark:text-red-300">
                  <XCircle className="w-4 h-4 shrink-0" />
                  <span>{connectErrorMsg}</span>
                </div>
              )}

              {testResult && (
                <div
                  className={`rounded-2xl border p-4 space-y-3 ${
                    testResult.ok
                      ? 'border-emerald-500/35 bg-emerald-500/[0.06]'
                      : testResult.statusCode === 429 || testResult.statusCode === 402
                      ? 'border-amber-500/40 bg-amber-500/[0.07]'
                      : 'border-red-500/35 bg-red-500/[0.06]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {testResult.ok ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                      ) : testResult.statusCode === 429 || testResult.statusCode === 402 ? (
                        <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                      ) : (
                        <XCircle className="w-4 h-4 text-red-500 shrink-0" />
                      )}
                      <span className="text-xs font-bold text-slate-900 dark:text-[#F5F6FA]">
                        {testResult.providerName} — {testResult.status}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 font-mono-code text-[11px] text-slate-500 dark:text-[#909BB3]">
                      {testResult.modelTested && <span>{testResult.modelTested}</span>}
                      <span>HTTP {testResult.statusCode}</span>
                      <span>{testResult.latencyMs}ms</span>
                      {typeof testResult.retryAttempts === 'number' && testResult.retryAttempts > 0 && (
                        <span>Retries: {testResult.retryAttempts}</span>
                      )}
                      {typeof testResult.retryAfterSeconds === 'number' && (
                        <span>Retry-After: {testResult.retryAfterSeconds}s</span>
                      )}
                    </div>
                  </div>

                  {!testResult.ok && (testResult.rateLimitCause || testResult.providerMessage) && (
                    <div className="rounded-xl border border-amber-500/30 bg-white/75 dark:bg-[#07080C]/85 px-3 py-2 space-y-1 text-[11px]">
                      {testResult.rateLimitCause && (
                        <div className="font-semibold text-amber-700 dark:text-amber-300">
                          Cause: {testResult.rateLimitCause.replace(/_/g, ' ')}
                          {(testResult.statusCode === 429 || testResult.statusCode === 402) &&
                            ' — Your API key remains saved and connected.'}
                        </div>
                      )}
                      {testResult.providerMessage && (
                        <div className="text-slate-600 dark:text-slate-300 break-words">
                          Provider message: <span className="font-mono-code">{testResult.providerMessage}</span>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                    {testResult.steps.map((s) => (
                      <div
                        key={s.step}
                        className={`rounded-xl border px-3 py-2 space-y-0.5 text-[11px] ${
                          s.ok
                            ? 'border-emerald-500/25 bg-white/70 dark:bg-[#07080C]/80'
                            : 'border-red-500/35 bg-white/70 dark:bg-[#07080C]/80'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
                          {s.ok ? (
                            <CheckCircle2 className="w-3 h-3 text-emerald-500 shrink-0" />
                          ) : (
                            <XCircle className="w-3 h-3 text-red-500 shrink-0" />
                          )}
                          <span>{s.label}</span>
                        </div>
                        <p className="text-[10px] text-slate-500 dark:text-[#909BB3] leading-snug break-words">
                          {s.detail}
                        </p>
                      </div>
                    ))}
                  </div>

                  {testResult.responsePreview && (
                    <div className="rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-white/80 dark:bg-[#07080C] px-3 py-2 text-[11px] text-slate-700 dark:text-slate-300">
                      <span className="font-semibold text-slate-900 dark:text-white">Preview: </span>
                      <span className="font-mono-code">{testResult.responsePreview}</span>
                    </div>
                  )}

                  {testResult.accessibleModels && testResult.accessibleModels.length > 0 && (
                    <div className="rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-white/80 dark:bg-[#07080C] px-3 py-2.5 flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="font-semibold text-slate-800 dark:text-slate-200 shrink-0">
                        Account models ({testResult.accessibleModels.length}):
                      </span>
                      <select
                        value={
                          testModelInput ||
                          testResult.modelTested ||
                          testResult.accessibleModels[0].rawModelId
                        }
                        onChange={(e) => {
                          setSelectedOptionValue(
                            `${selectedOptionValue.split('::')[0] || 'chat'}::${testResult.providerId}`
                          );
                          setTestModelInput(e.target.value);
                        }}
                        className="flex-1 min-w-[200px] rounded-lg border border-slate-300 dark:border-white/10 bg-slate-50 dark:bg-[#050507] px-2.5 py-1 text-[11px] font-mono-code text-slate-900 dark:text-[#F5F6FA] focus:outline-none focus:border-[#E8805A]"
                      >
                        {testResult.accessibleModels.map((m) => (
                          <option key={m.rawModelId} value={m.rawModelId}>
                            {m.displayName !== m.rawModelId
                              ? `${m.displayName} (${m.rawModelId})`
                              : m.rawModelId}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={testingConnection}
                        onClick={() =>
                          handleTestConnection(
                            testResult.providerId,
                            testModelInput ||
                              testResult.modelTested ||
                              testResult.accessibleModels![0].rawModelId
                          )
                        }
                        className="rounded-lg border border-slate-300 dark:border-white/15 px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:border-[#E8805A] cursor-pointer disabled:opacity-50"
                      >
                        Test Selected
                      </button>
                      {connectedProviders.some(
                        (p) => p.providerId === testResult.providerId && p.status === 'connected'
                      ) && (
                        <button
                          type="button"
                          onClick={async () => {
                            const chosen =
                              testModelInput ||
                              testResult.modelTested ||
                              testResult.accessibleModels![0].rawModelId;
                            await onSyncModels({
                              providerId: testResult.providerId,
                              modelId: chosen,
                              forceSwitch: true,
                            });
                            setConnectStatusMsg(
                              `Selected ${chosen} (${testResult.providerName}) for chat.`
                            );
                          }}
                          className="rounded-lg marco-cta-gradient px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer"
                        >
                          Use in Chat
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </form>

            {/* CONNECTED PROVIDERS MANAGEMENT */}
            <section className="rounded-[20px] border border-slate-200/85 dark:border-white/[0.08] bg-white/90 dark:bg-[#0D0F16]/90 backdrop-blur-md p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Link2 className="w-4 h-4 text-[#E8805A]" />
                  <div>
                    <h3 className="text-base font-bold text-slate-900 dark:text-[#F5F6FA]">
                      Connected Providers
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-[#909BB3]">
                      Manage your private backend API connections, test live replies, reverify credentials, or delete saved keys.
                    </p>
                  </div>
                </div>
                {loadingProviders && (
                  <RefreshCw className="w-4 h-4 text-slate-400 animate-spin" />
                )}
              </div>

              {capabilities && (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-[11px]">
                  {[
                    { label: 'Chat', active: Boolean(capabilities.chat) },
                    { label: 'Image', active: Boolean(capabilities.image) },
                    { label: 'Video', active: Boolean(capabilities.video) },
                    { label: 'Search', active: Boolean(capabilities.search) },
                    { label: 'Weather', active: Boolean(capabilities.weather) },
                    { label: 'Places', active: Boolean(capabilities.places) },
                  ].map((cap) => (
                    <div
                      key={cap.label}
                      className="rounded-xl border border-slate-200/80 dark:border-white/[0.07] bg-slate-50/70 dark:bg-[#07080C] px-2.5 py-1.5 flex items-center justify-between gap-1.5"
                    >
                      <span className="text-slate-600 dark:text-slate-300 truncate">{cap.label}</span>
                      <span
                        className={`font-semibold shrink-0 ${
                          cap.active ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                        }`}
                      >
                        {cap.active ? 'Ready' : 'Off'}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {connectedProviders.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 dark:border-white/10 p-6 text-center text-xs text-slate-500 dark:text-[#909BB3]">
                  No providers connected yet. Choose a provider above and paste your API key to activate models and chat.
                </div>
              ) : (
                <div className="divide-y divide-slate-200/80 dark:divide-white/[0.07] rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#07080C] overflow-hidden">
                  {connectedProviders.map((prov) => {
                    const isBusy = rowBusyId === prov.providerId;
                    const isHealthy = prov.status === 'connected';
                    const isPaused = prov.status === 'disconnected';
                    return (
                      <div
                        key={prov.providerId}
                        className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-slate-900 dark:text-[#F5F6FA]">
                              {prov.name}
                            </span>
                            <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-[#909BB3]">
                              {PROVIDER_CATEGORY_LABELS[prov.category]}
                            </span>
                            <span
                              className={`text-[11px] font-semibold ${
                                isHealthy
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : isPaused
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-red-600 dark:text-red-400'
                              }`}
                            >
                              • {isHealthy ? 'Connected' : isPaused ? 'Disconnected' : 'Error'}
                            </span>
                            {prov.keyHint && (
                              <span className="font-mono-code text-[11px] text-slate-400">
                                {prov.keyHint}
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-[#909BB3]">
                            <span className="tabular-nums">
                              {prov.modelCount} {prov.modelCount === 1 ? 'model' : 'models'}
                            </span>
                            <span>•</span>
                            <span className="capitalize">
                              {prov.capabilities.join(' · ') || prov.category}
                            </span>
                            <span>•</span>
                            <span>
                              Verified: {formatDateShort(prov.lastVerifiedAt)}
                            </span>
                          </div>

                          {prov.lastError && (
                            <p
                              className={`text-[11px] ${
                                isHealthy
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-red-600 dark:text-red-400'
                              }`}
                            >
                              {prov.lastError}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy || testingConnection || isPaused}
                            onClick={() => handleTestConnection(prov.providerId)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-white/[0.04] hover:border-[#E8805A] px-2.5 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
                          >
                            <Activity className="w-3 h-3 text-[#E8805A]" />
                            <span>Test</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleEditProviderKey(prov)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-white/[0.04] hover:border-[#E8805A] px-2.5 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
                          >
                            <Pencil className="w-3 h-3" />
                            <span>Edit Key</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleReverifyProvider(prov.providerId)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-white/[0.04] hover:border-[#E8805A] px-2.5 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
                          >
                            <RefreshCw className={`w-3 h-3 ${isBusy ? 'animate-spin' : ''}`} />
                            <span>{isHealthy ? 'Reverify' : 'Reconnect'}</span>
                          </button>
                          {isHealthy && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handlePauseProvider(prov)}
                              className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 px-2.5 py-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-300 cursor-pointer disabled:opacity-50"
                            >
                              <Unplug className="w-3 h-3" />
                              <span>Disconnect</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmDeleteModal(prov)}
                            className="inline-flex items-center gap-1 rounded-lg border border-red-500/30 bg-red-500/10 hover:bg-red-500/20 px-2.5 py-1.5 text-[11px] font-medium text-red-600 dark:text-red-300 cursor-pointer disabled:opacity-50"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Delete</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* MARCO AI MODEL CATALOG MANAGEMENT */}
            {catalogModels.length > 0 && (
              <section className="rounded-[20px] border border-slate-200/85 dark:border-white/[0.08] bg-white/90 dark:bg-[#0D0F16]/90 backdrop-blur-md p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <SlidersHorizontal className="w-4 h-4 text-[#E8805A]" />
                    <div>
                      <h3 className="text-base font-bold text-slate-900 dark:text-[#F5F6FA]">
                        MARCO AI Model Catalog
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-[#909BB3]">
                        Customize MARCO display names, toggle model availability, or set category defaults.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 text-xs">
                    {(['all', 'chat', 'image', 'video'] as const).map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setCatalogFilter(cat)}
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-medium uppercase cursor-pointer transition-colors ${
                          catalogFilter === cat
                            ? 'bg-[#E8805A] text-white'
                            : 'bg-slate-100 dark:bg-white/[0.05] text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="max-h-[340px] overflow-y-auto divide-y divide-slate-200/80 dark:divide-white/[0.07] rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#07080C]">
                  {filteredCatalogModels.map((model) => {
                    const isEditing = editingModelId === model.id;
                    const busy = modelBusyId === model.id;
                    return (
                      <div
                        key={model.id}
                        className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                      >
                        <div className="min-w-0 space-y-0.5 flex-1">
                          {isEditing ? (
                            <div className="flex items-center gap-2">
                              <input
                                type="text"
                                value={editingDisplayName}
                                onChange={(e) => setEditingDisplayName(e.target.value)}
                                className="flex-1 max-w-xs rounded-lg border border-[#E8805A] bg-white dark:bg-[#0D0F16] px-2.5 py-1 text-xs text-slate-900 dark:text-[#F5F6FA] focus:outline-none"
                              />
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleSaveModelDisplayName(model)}
                                className="rounded-lg bg-[#E8805A] text-white px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingModelId(null)}
                                className="rounded-lg border border-slate-300 dark:border-white/10 px-2.5 py-1 text-[11px] text-slate-500 cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-semibold text-slate-900 dark:text-[#F5F6FA]">
                                {model.displayName}
                              </span>
                              <span className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-[#909BB3]">
                                {model.category} · {model.providerId}
                              </span>
                              {model.isDefault && (
                                <span className="text-[10px] font-semibold text-[#E8805A] uppercase">
                                  Default
                                </span>
                              )}
                            </div>
                          )}
                          <div className="font-mono-code text-[11px] text-slate-400 truncate">
                            {model.rawModelId}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {!isEditing && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setEditingModelId(model.id);
                                setEditingDisplayName(model.displayName);
                              }}
                              className="rounded-lg border border-slate-300 dark:border-white/10 px-2.5 py-1 text-[11px] text-slate-600 dark:text-slate-300 hover:border-[#E8805A] cursor-pointer"
                            >
                              Rename
                            </button>
                          )}
                          {!model.isDefault && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleSetDefaultModel(model)}
                              className="rounded-lg border border-slate-300 dark:border-white/10 px-2.5 py-1 text-[11px] text-slate-600 dark:text-slate-300 hover:border-[#E8805A] cursor-pointer"
                            >
                              Set Default
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleToggleModelEnabled(model)}
                            className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                              model.enabled
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'bg-slate-200 dark:bg-white/[0.08] text-slate-500'
                            }`}
                          >
                            {model.enabled ? 'Enabled' : 'Disabled'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </>
        ) : (
          <section className="rounded-[20px] border border-slate-200/85 dark:border-white/[0.08] bg-white/85 dark:bg-[#0D0F16]/85 backdrop-blur-md p-5 space-y-3">
            <div className="flex items-center gap-2">
              <PlugZap className="w-4 h-4 text-[#E8805A]" />
              <h3 className="text-base font-bold text-slate-900 dark:text-[#F5F6FA]">
                Sign in to Connect API Keys
              </h3>
            </div>
            <p className="text-xs text-slate-500 dark:text-[#909BB3]">
              Sign in to securely connect and store your own encrypted API keys in MARCO AI.
            </p>
            <button
              type="button"
              onClick={onOpenSignIn}
              className="rounded-full marco-cta-gradient px-4 py-1.5 text-xs font-semibold text-white cursor-pointer"
            >
              Sign in
            </button>
          </section>
        )}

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
              <span className="text-[11px] font-semibold uppercase text-[#c85e38] dark:text-[#F4A284]">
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
            <span className="inline-flex items-center gap-1.5 text-[11px] font-mono-code text-slate-600 dark:text-[#909BB3]">
              <HardDrive className="w-3.5 h-3.5 text-[#E8805A]" />
              <span>
                {formatBytesMb(storageStats.usageBytes)} used
                {storageStats.quotaBytes > 0 ? ` / ${formatBytesMb(storageStats.quotaBytes)} quota` : ''}
                {storageStats.persisted ? ' • Persistent' : ''}
              </span>
            </span>
          </div>

          <p className="text-xs text-slate-600 dark:text-[#909BB3] leading-relaxed">
            Your workspace syncs safely with your account. You can export or restore local workspace backups anytime.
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

        {/* Plan Summary */}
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
                ? `Active plan: ${billing.plan.toUpperCase()} (${billing.status})`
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

      {/* Overwrite Existing API Key Confirmation Modal */}
      {confirmOverwriteModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs"
          onClick={() => !connecting && setConfirmOverwriteModal(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0D0F16] p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0" />
              <h3 className="text-base font-bold text-slate-900 dark:text-[#F5F6FA]">
                Replace saved {confirmOverwriteModal.providerName} key?
              </h3>
            </div>
            <p className="text-xs text-slate-600 dark:text-[#909BB3] leading-relaxed">
              You already have an encrypted API key saved for {confirmOverwriteModal.providerName}. Replacing it will overwrite the previous key in your account.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={connecting}
                onClick={() => setConfirmOverwriteModal(null)}
                className="rounded-full border border-slate-300 dark:border-white/15 px-4 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={connecting}
                onClick={() =>
                  performConnect(
                    confirmOverwriteModal.providerId,
                    confirmOverwriteModal.apiKey,
                    true
                  )
                }
                className="rounded-full marco-cta-gradient px-4 py-1.5 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                {connecting ? 'Replacing...' : 'Replace Key'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete API Key Confirmation Modal */}
      {confirmDeleteModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs"
          onClick={() => !rowBusyId && setConfirmDeleteModal(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0D0F16] p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5">
              <Trash2 className="w-5 h-5 text-red-500 shrink-0" />
              <h3 className="text-base font-bold text-slate-900 dark:text-[#F5F6FA]">
                Delete {confirmDeleteModal.name} API key?
              </h3>
            </div>
            <p className="text-xs text-slate-600 dark:text-[#909BB3] leading-relaxed">
              This will permanently remove your encrypted {confirmDeleteModal.name} key ({confirmDeleteModal.keyHint || 'saved key'}) and its catalog models from your account.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={Boolean(rowBusyId)}
                onClick={() => setConfirmDeleteModal(null)}
                className="rounded-full border border-slate-300 dark:border-white/15 px-4 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(rowBusyId)}
                onClick={handleConfirmDeleteProvider}
                className="rounded-full bg-red-600 hover:bg-red-700 px-4 py-1.5 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                {rowBusyId === confirmDeleteModal.providerId ? 'Deleting...' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}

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
              This will permanently erase all saved conversations, projects, prompts, local profiles, and game save slots from this browser.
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

      {/* Error / Notice Modal Dialog with OK button */}
      {modalAlert && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs"
          onClick={() => setModalAlert(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0D0F16] p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-[#F5F6FA]">
              {modalAlert.title}
            </h3>
            <p className="text-xs text-slate-600 dark:text-[#909BB3] leading-relaxed">
              {modalAlert.message}
            </p>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setModalAlert(null)}
                className="rounded-full marco-cta-gradient px-5 py-1.5 text-xs font-semibold text-white cursor-pointer"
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
