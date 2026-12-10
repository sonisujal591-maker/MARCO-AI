import { useEffect, useState, type FormEvent } from 'react';
import { Loader2, LogOut, User } from 'lucide-react';
import { getProviderMeta } from '../shared/providers';
import type {
  ProviderAccountState,
  ProviderId,
  UserProfile,
  WorkspaceSettings,
} from '../shared/types';
import { validateSettingsInput, type FieldErrors } from '../shared/validation';
import { logoutAccount, saveSettings } from '../services/api';
import { ApiManagerView } from './ApiManagerView';
import type { ActiveModalState } from './ModalsContainer';

const AVATAR_IMAGE = '/src/assets/images/avatar_lead_architect_1796622025979.jpg';

export function ProfileView({
  currentUser,
  onLogout,
  onOpenModal,
}: {
  currentUser: UserProfile | null;
  onLogout: () => void;
  onOpenModal: (modal: ActiveModalState) => void;
}) {
  const [avatarFailed, setAvatarFailed] = useState(false);

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="font-serif text-3xl font-medium tracking-tight text-[#1F1E1D] dark:text-[#F3F1EA]">
          User Profile
        </h1>
        <p className="mt-1 text-sm text-[#6B6862] dark:text-[#9F9A90]">
          Manage your account credentials and workspace identity.
        </p>
      </div>

      {!currentUser ? (
        <div className="bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] rounded-xl p-6 sm:p-8 space-y-5">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 rounded-full overflow-hidden border border-[#E6E2D8] dark:border-[#2D2B27] bg-[#FAF9F5] dark:bg-[#141413] shrink-0">
              {!avatarFailed ? (
                <img
                  src={AVATAR_IMAGE}
                  alt="Workspace avatar"
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center">
                  <User className="w-6 h-6 text-[#6B6862]" />
                </div>
              )}
            </div>
            <div>
              <h2 className="font-display text-base font-semibold text-[#1F1E1D] dark:text-[#F3F1EA]">
                Guest Session
              </h2>
              <p className="text-sm text-[#6B6862] dark:text-[#9F9A90]">
                Sign in or create an account to bind encrypted provider API keys to your identity.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => onOpenModal({ type: 'login' })}
              className="px-4 py-2 text-sm font-medium text-white bg-[#C25B3A] hover:bg-[#A94B2D] dark:bg-[#D97757] dark:hover:bg-[#C25B3A] rounded-lg"
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => onOpenModal({ type: 'signup' })}
              className="px-4 py-2 text-sm font-medium border border-[#E6E2D8] dark:border-[#2D2B27] hover:bg-[#FAF9F5] dark:hover:bg-[#272522] rounded-lg"
            >
              Create Account
            </button>
          </div>
        </div>
      ) : (
        <div className="bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] rounded-xl p-6 sm:p-8 space-y-6">
          <div className="flex items-center gap-4">
            <div className="w-16 h-16 rounded-full overflow-hidden border border-[#E6E2D8] dark:border-[#2D2B27] shrink-0">
              {!avatarFailed ? (
                <img
                  src={AVATAR_IMAGE}
                  alt={currentUser.name}
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center">
                  <User className="w-6 h-6 text-[#6B6862]" />
                </div>
              )}
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-lg font-semibold truncate">{currentUser.name}</h2>
              <p className="text-sm text-[#6B6862] dark:text-[#9F9A90] truncate">
                {currentUser.role} · {currentUser.email}
              </p>
            </div>
          </div>

          <div className="pt-4 border-t border-[#E6E2D8] dark:border-[#2D2B27] flex justify-end">
            <button
              type="button"
              onClick={async () => {
                await logoutAccount();
                onLogout();
              }}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-red-600 border border-red-200 dark:border-red-900 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-lg"
            >
              <LogOut className="w-4 h-4" />
              Sign Out
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function SettingsView({
  settings,
  connectedProviders,
  currentUser,
  onSettingsUpdated,
  onProviderStateUpdated,
  onChangeDefaultModel,
  onOpenModal,
}: {
  settings: WorkspaceSettings;
  connectedProviders: ProviderAccountState[];
  currentUser: UserProfile | null;
  onSettingsUpdated: (next: WorkspaceSettings) => void;
  onProviderStateUpdated: (
    nextState: ProviderAccountState,
    explicitConnectedList?: ProviderAccountState[]
  ) => void;
  onChangeDefaultModel: (providerId: ProviderId, modelId: string) => void;
  onOpenModal: (modal: ActiveModalState) => void;
}) {
  const [workspaceName, setWorkspaceName] = useState(settings.workspaceName);
  const [theme, setTheme] = useState<'light' | 'dark'>(settings.theme);
  const [defaultTone, setDefaultTone] = useState(settings.defaultTone);
  const [defaultLanguage, setDefaultLanguage] = useState(settings.defaultLanguage);
  const [defaultProvider, setDefaultProvider] = useState<ProviderId>(settings.defaultProvider);
  const [defaultModel, setDefaultModel] = useState(settings.defaultModel);
  const [requestTimeoutMs, setRequestTimeoutMs] = useState(settings.requestTimeoutMs);
  const [persistHistoryOnServer, setPersistHistoryOnServer] = useState(
    settings.persistHistoryOnServer
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setWorkspaceName(settings.workspaceName);
    setTheme(settings.theme);
    setDefaultTone(settings.defaultTone);
    setDefaultLanguage(settings.defaultLanguage);
    setDefaultProvider(settings.defaultProvider);
    setDefaultModel(settings.defaultModel);
    setRequestTimeoutMs(settings.requestTimeoutMs);
    setPersistHistoryOnServer(settings.persistHistoryOnServer);
  }, [settings]);

  useEffect(() => {
    if (connectedProviders.length === 0) return;
    const matched = connectedProviders.find((p) => p.providerId === defaultProvider);
    if (!matched) {
      const first = connectedProviders[0];
      const firstTextModel =
        first.availableModels.find((m) => !m.supportsImageOutput)?.id || first.selectedModelId;
      setDefaultProvider(first.providerId);
      setDefaultModel(firstTextModel);
      return;
    }
    const textPool = matched.availableModels.filter((m) => !m.supportsImageOutput);
    if (textPool.length > 0 && !textPool.some((m) => m.id === defaultModel)) {
      setDefaultModel(
        textPool.find((m) => m.id === matched.selectedModelId)?.id || textPool[0].id
      );
    }
  }, [connectedProviders, defaultProvider, defaultModel]);

  const activeState = connectedProviders.find((s) => s.providerId === defaultProvider);
  const providerModels = (activeState?.availableModels ?? []).filter((m) => !m.supportsImageOutput);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;

    const validation = validateSettingsInput({
      workspaceName,
      theme,
      defaultTone,
      defaultLanguage,
      defaultProvider,
      defaultModel,
      perToolModels: settings.perToolModels,
      requestTimeoutMs,
      persistHistoryOnServer,
    });
    if (!validation.valid || !validation.sanitized) {
      setErrors(validation.errors);
      return;
    }

    setErrors({});
    setSaving(true);
    try {
      const updated = await saveSettings(validation.sanitized);
      onSettingsUpdated(updated);
      onOpenModal({
        type: 'success',
        title: 'Workspace Settings Saved',
        message: 'Your provider defaults, timeout limits, appearance, and history settings are updated.',
      });
    } catch (err) {
      onOpenModal({
        type: 'error',
        title: 'Save Failed',
        message: err instanceof Error ? err.message : 'Unable to save settings.',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-5xl space-y-10">
      <div>
        <h1 className="font-serif text-3xl font-medium tracking-tight text-[#1F1E1D] dark:text-[#F3F1EA]">
          Settings & API Management
        </h1>
        <p className="mt-1 text-sm text-[#6B6862] dark:text-[#9F9A90]">
          Connect multi-model AI providers securely and configure workspace execution defaults.
        </p>
      </div>

      {/* Dedicated Multi-Model API Manager inside Settings */}
      <section aria-labelledby="settings-api-heading" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2
              id="settings-api-heading"
              className="font-serif text-2xl font-medium text-[#1F1E1D] dark:text-[#F3F1EA]"
            >
              Multi-Model API Management
            </h2>
            <p className="text-xs text-[#6B6862] dark:text-[#9F9A90] mt-0.5">
              Keys are encrypted server-side or held in memory-only session storage—never stored in
              browser localStorage or returned in API payloads.
            </p>
          </div>
        </div>

        <ApiManagerView
          embedded
          connectedProviders={connectedProviders}
          settings={settings}
          currentUser={currentUser}
          onProviderStateUpdated={onProviderStateUpdated}
          onChangeDefaultModel={onChangeDefaultModel}
          onOpenModal={onOpenModal}
        />
      </section>

      {/* Workspace Defaults Form */}
      <form
        onSubmit={handleSave}
        noValidate
        className="bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] rounded-xl p-6 space-y-5"
      >
        <h2 className="font-display text-base font-semibold text-[#1F1E1D] dark:text-[#F3F1EA]">
          Workspace Preferences
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="ws-name" className="block text-sm font-medium mb-1.5">
              Workspace Name
            </label>
            <input
              id="ws-name"
              type="text"
              value={workspaceName}
              onChange={(e) => setWorkspaceName(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-[#FAF9F5] dark:bg-[#141413]"
            />
            {errors.workspaceName && (
              <p className="mt-1 text-xs text-red-600">{errors.workspaceName}</p>
            )}
          </div>

          <div>
            <label htmlFor="ws-theme" className="block text-sm font-medium mb-1.5">
              Theme
            </label>
            <select
              id="ws-theme"
              value={theme}
              onChange={(e) => setTheme(e.target.value as 'light' | 'dark')}
              className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#141413]"
            >
              <option value="light">Warm Light (#FAF9F5)</option>
              <option value="dark">Charcoal Dark (#141413)</option>
            </select>
          </div>

          <div>
            <label htmlFor="ws-provider" className="block text-sm font-medium mb-1.5">
              Default Provider
            </label>
            <select
              id="ws-provider"
              value={connectedProviders.length > 0 ? defaultProvider : ''}
              disabled={connectedProviders.length === 0}
              onChange={(e) => {
                const nextP = e.target.value as ProviderId;
                setDefaultProvider(nextP);
                const st = connectedProviders.find((p) => p.providerId === nextP);
                const firstModel =
                  st?.availableModels.find((m) => !m.supportsImageOutput)?.id ||
                  st?.selectedModelId ||
                  getProviderMeta(nextP)?.defaultModelId ||
                  '';
                if (firstModel) setDefaultModel(firstModel);
              }}
              className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#141413] disabled:opacity-60"
            >
              {connectedProviders.length === 0 ? (
                <option value="">No connected AI providers yet</option>
              ) : (
                connectedProviders.map((p) => (
                  <option key={p.providerId} value={p.providerId}>
                    {p.providerLabel || getProviderMeta(p.providerId)?.name || p.providerId}
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <label htmlFor="ws-model" className="block text-sm font-medium mb-1.5">
              Default Text Model
            </label>
            <select
              id="ws-model"
              value={connectedProviders.length > 0 ? defaultModel : ''}
              disabled={connectedProviders.length === 0 || providerModels.length === 0}
              onChange={(e) => setDefaultModel(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#141413] disabled:opacity-60"
            >
              {connectedProviders.length === 0 || providerModels.length === 0 ? (
                <option value="">Connect an AI provider above to pick a model</option>
              ) : (
                providerModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label} ({m.id})
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <label htmlFor="ws-tone" className="block text-sm font-medium mb-1.5">
              Default Tone
            </label>
            <select
              id="ws-tone"
              value={defaultTone}
              onChange={(e) => setDefaultTone(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#141413]"
            >
              <option value="Professional">Professional</option>
              <option value="Friendly">Friendly</option>
              <option value="Conversational">Conversational</option>
              <option value="Formal">Formal</option>
              <option value="Persuasive">Persuasive</option>
            </select>
          </div>

          <div>
            <label htmlFor="ws-timeout" className="block text-sm font-medium mb-1.5">
              API Request Timeout (ms)
            </label>
            <input
              id="ws-timeout"
              type="number"
              min={5000}
              max={90000}
              step={1000}
              value={requestTimeoutMs}
              onChange={(e) => setRequestTimeoutMs(Number(e.target.value))}
              className="w-full px-3.5 py-2.5 text-sm font-mono rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-[#FAF9F5] dark:bg-[#141413]"
            />
          </div>
        </div>

        <label className="flex items-center gap-2.5 text-sm cursor-pointer">
          <input
            type="checkbox"
            checked={persistHistoryOnServer}
            onChange={(e) => setPersistHistoryOnServer(e.target.checked)}
            className="w-4 h-4 rounded border-[#E6E2D8] text-[#C25B3A] focus:ring-[#C25B3A]"
          />
          <span>Record generation history in local server workspace store</span>
        </label>

        <div className="flex justify-end pt-2 border-t border-[#E6E2D8] dark:border-[#2D2B27]">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#C25B3A] hover:bg-[#A94B2D] dark:bg-[#D97757] dark:hover:bg-[#C25B3A] disabled:opacity-60 rounded-lg"
          >
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            Save Settings
          </button>
        </div>
      </form>
    </div>
  );
}
