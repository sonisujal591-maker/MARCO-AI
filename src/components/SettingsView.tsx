import { useState, type FormEvent } from 'react';
import { ArrowLeft, Check, KeyRound, Moon, Sun } from 'lucide-react';
import { saveServerSettings } from '../services/api';
import type { ChatSettings, ProviderId, ProviderStatus, ThemeMode } from '../shared/types';
import { ModelDropdown } from './ModelDropdown';
import { ProviderLogo } from './ProviderLogo';

interface SettingsViewProps {
  providers: ProviderStatus[];
  settings: ChatSettings;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onSettingsSaved: (next: ChatSettings) => void;
  onBackToChat: () => void;
}

export function SettingsView({
  providers,
  settings,
  theme,
  onToggleTheme,
  onSettingsSaved,
  onBackToChat,
}: SettingsViewProps) {
  const [draft, setDraft] = useState<ChatSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSavedNotice(false);

    try {
      const saved = await saveServerSettings(draft);
      onSettingsSaved(saved);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-screen bg-[#FAF8F5] dark:bg-[#11100E] text-[#1B1815] dark:text-[#F4EFE6]">
      <header className="h-14 px-4 sm:px-6 border-b border-[#E3DDD3] dark:border-[#2E2924] flex items-center justify-between bg-[#FAF8F5]/90 dark:bg-[#11100E]/90 backdrop-blur sticky top-0 z-20">
        <button
          type="button"
          onClick={onBackToChat}
          className="inline-flex items-center gap-2 text-sm font-medium text-[#685F55] dark:text-[#A69C8E] hover:text-[#1B1815] dark:hover:text-[#F4EFE6] transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to chat</span>
        </button>

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          className="p-2 rounded-lg border border-[#E3DDD3] dark:border-[#2E2924] text-[#685F55] dark:text-[#A69C8E] hover:text-[#1B1815] dark:hover:text-[#F4EFE6] transition-colors"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
      </header>

      <main className="flex-1 max-w-3xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-8 cairn-fade-in">
        <div>
          <h1 className="font-serif text-3xl font-medium tracking-tight">Settings & API Status</h1>
          <p className="mt-1.5 text-sm text-[#685F55] dark:text-[#A69C8E]">
            Configure default generation parameters and verify server-side provider connections.
          </p>
        </div>

        {/* Provider API Keys Connection Status (Never exposes key values) */}
        <section
          aria-labelledby="api-status-heading"
          className="rounded-2xl bg-[#FFFFFF] dark:bg-[#1E1B18] border border-[#E3DDD3] dark:border-[#2E2924] p-5 sm:p-6 space-y-4"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <KeyRound className="w-4 h-4 text-[#D2684B] dark:text-[#E07A5F]" />
              <h2 id="api-status-heading" className="font-serif text-lg font-medium">
                Server API Keys
              </h2>
            </div>
            <span className="text-xs text-[#685F55] dark:text-[#A69C8E]">
              Loaded strictly from server environment variables
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {providers.map((provider) => (
              <div
                key={provider.id}
                className="flex items-start justify-between gap-3 p-3.5 rounded-xl bg-[#FAF8F5] dark:bg-[#171512] border border-[#E3DDD3] dark:border-[#2E2924]"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <ProviderLogo
                    providerId={provider.id}
                    className="w-4 h-4 mt-0.5 text-[#D2684B] dark:text-[#E07A5F] shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-medium">{provider.name}</div>
                    <div className="text-[11px] font-mono text-[#685F55] dark:text-[#A69C8E] truncate">
                      {provider.envVarName}
                    </div>
                    <div className="text-xs text-[#685F55] dark:text-[#A69C8E] mt-1">
                      {provider.connected
                        ? `${provider.models.length} chat model${provider.models.length === 1 ? '' : 's'} available`
                        : 'Not configured'}
                    </div>
                  </div>
                </div>

                <span className="inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap shrink-0">
                  <span
                    aria-hidden="true"
                    className={`w-2 h-2 rounded-full ${
                      provider.connected ? 'bg-emerald-500' : 'bg-[#A69C8E]/50'
                    }`}
                  />
                  <span
                    className={
                      provider.connected
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-[#685F55] dark:text-[#A69C8E]'
                    }
                  >
                    {provider.connected ? 'Connected' : 'Missing'}
                  </span>
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* Generation Defaults Form */}
        <form
          onSubmit={(e) => void handleSave(e)}
          className="rounded-2xl bg-[#FFFFFF] dark:bg-[#1E1B18] border border-[#E3DDD3] dark:border-[#2E2924] p-5 sm:p-6 space-y-6"
        >
          <h2 className="font-serif text-lg font-medium">Model & Generation Defaults</h2>

          {error && (
            <div
              role="alert"
              className="rounded-lg bg-red-500/10 border border-red-500/30 px-3.5 py-2.5 text-xs text-red-600 dark:text-red-300"
            >
              {error}
            </div>
          )}

          {/* Default Model */}
          <div className="space-y-2">
            <label className="block text-sm font-medium">Default model</label>
            <ModelDropdown
              providers={providers}
              providerId={draft.defaultProvider}
              modelId={draft.defaultModel}
              onSelect={(pid: ProviderId, mid: string) =>
                setDraft((prev) => ({ ...prev, defaultProvider: pid, defaultModel: mid }))
              }
            />
          </div>

          {/* Temperature */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor="temperature-range" className="text-sm font-medium">
                Temperature
              </label>
              <span className="font-mono text-xs tabular-nums px-2 py-0.5 rounded bg-[#FAF8F5] dark:bg-[#171512] border border-[#E3DDD3] dark:border-[#2E2924]">
                {draft.temperature.toFixed(1)}
              </span>
            </div>
            <input
              id="temperature-range"
              type="range"
              min={0}
              max={2}
              step={0.1}
              value={draft.temperature}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, temperature: Number(e.target.value) }))
              }
              className="w-full accent-[#E07A5F]"
            />
            <div className="flex justify-between text-[11px] text-[#685F55] dark:text-[#A69C8E]">
              <span>0.0 · Focused & deterministic</span>
              <span>2.0 · Creative & varied</span>
            </div>
          </div>

          {/* Max Tokens */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor="max-tokens-input" className="text-sm font-medium">
                Max output tokens
              </label>
              <span className="font-mono text-xs tabular-nums px-2 py-0.5 rounded bg-[#FAF8F5] dark:bg-[#171512] border border-[#E3DDD3] dark:border-[#2E2924]">
                {draft.maxTokens.toLocaleString()}
              </span>
            </div>
            <input
              id="max-tokens-input"
              type="range"
              min={256}
              max={16384}
              step={256}
              value={draft.maxTokens}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, maxTokens: Number(e.target.value) }))
              }
              className="w-full accent-[#E07A5F]"
            />
            <div className="flex justify-between text-[11px] text-[#685F55] dark:text-[#A69C8E]">
              <span>256 tokens</span>
              <span>16,384 tokens</span>
            </div>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-[#E3DDD3] dark:border-[#2E2924]">
            <div className="text-xs text-emerald-600 dark:text-emerald-400">
              {savedNotice && (
                <span className="inline-flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5" />
                  Settings saved
                </span>
              )}
            </div>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 rounded-lg bg-[#D2684B] hover:bg-[#BA553A] dark:bg-[#E07A5F] dark:hover:bg-[#CE674C] text-white text-sm font-medium transition-colors disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save settings'}
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}
