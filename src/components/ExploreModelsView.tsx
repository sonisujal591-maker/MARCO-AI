import { useState } from 'react';
import { Check, FlaskConical, KeyRound, MessageSquare, Plug, Zap } from 'lucide-react';
import { getProviderMeta } from '../shared/providers';
import { AI_TOOLS } from '../shared/tools';
import type {
  ModelMetadata,
  ModelTier,
  ProviderAccountState,
  ProviderId,
  WorkspaceSettings,
} from '../shared/types';
import { ProviderLogo } from './ProviderLogo';

interface ExploreModelsViewProps {
  connectedProviders: ProviderAccountState[];
  settings: WorkspaceSettings;
  onSetDefaultModel: (providerId: ProviderId, modelId: string) => void;
  onSetPerToolModel: (toolId: string, providerId: ProviderId, modelId: string | null) => void;
  onOpenSandbox: () => void;
  onOpenChat: () => void;
  onOpenApiManager: () => void;
}

export function ExploreModelsView({
  connectedProviders,
  settings,
  onSetDefaultModel,
  onSetPerToolModel,
  onOpenSandbox,
  onOpenChat,
  onOpenApiManager,
}: ExploreModelsViewProps) {
  const [tierFilter, setTierFilter] = useState<'all' | ModelTier>('all');
  const [providerFilter, setProviderFilter] = useState<'all' | ProviderId>('all');

  const verifiedProviders = connectedProviders.filter(
    (p) => p.verified && p.connectionState === 'CONNECTED' && p.status === 'connected'
  );

  const combinedModels: ModelMetadata[] = (() => {
    const map = new Map<string, ModelMetadata>();
    for (const st of verifiedProviders) {
      for (const m of st.availableModels ?? []) {
        map.set(`${m.providerId}:${m.id}`, m);
      }
    }
    return Array.from(map.values());
  })();

  const filteredModels = combinedModels.filter((m) => {
    if (tierFilter !== 'all' && m.tier !== tierFilter) return false;
    if (providerFilter !== 'all' && m.providerId !== providerFilter) return false;
    return true;
  });

  const textModels = combinedModels.filter((m) => !m.supportsImageOutput);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-serif text-3xl font-medium tracking-tight text-[#1F1E1D] dark:text-[#F3F1EA]">
            Explore Models
          </h1>
          <p className="mt-1 text-sm text-[#6B6862] dark:text-[#9F9A90]">
            Browse verified models from your connected providers and assign defaults globally or per
            AI tool.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenApiManager}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#1F1E1C] hover:border-[#C25B3A]/60"
        >
          <KeyRound className="w-3.5 h-3.5 text-[#C25B3A] dark:text-[#D97757]" />
          Manage API Keys
        </button>
      </div>

      {verifiedProviders.length === 0 ? (
        <div className="bg-white dark:bg-[#1F1E1C] border border-dashed border-[#E6E2D8] dark:border-[#2D2B27] rounded-2xl p-10 text-center space-y-3">
          <Plug className="w-8 h-8 mx-auto text-[#C25B3A] dark:text-[#D97757]" />
          <h2 className="font-serif text-xl font-medium text-[#1F1E1D] dark:text-[#F3F1EA]">
            No connected models available yet
          </h2>
          <p className="text-xs text-[#6B6862] dark:text-[#9F9A90] max-w-md mx-auto leading-relaxed">
            Only models from verified, connected AI providers are shown here. Connect an API key in
            API Manager to discover and configure models.
          </p>
          <div className="pt-1">
            <button
              type="button"
              onClick={onOpenApiManager}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#C25B3A] hover:bg-[#A94B2D] dark:bg-[#D97757] rounded-lg transition-colors"
            >
              <KeyRound className="w-3.5 h-3.5" />
              Connect AI API
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Filters */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5">
              {(['all', 'quality', 'fast', 'image'] as const).map((tier) => (
                <button
                  key={tier}
                  type="button"
                  onClick={() => setTierFilter(tier)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                    tierFilter === tier
                      ? 'bg-[#C25B3A] dark:bg-[#D97757] text-white'
                      : 'bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] text-[#6B6862] dark:text-[#9F9A90]'
                  }`}
                >
                  {tier === 'all'
                    ? 'All Tiers'
                    : tier === 'quality'
                      ? 'Quality Models'
                      : tier === 'fast'
                        ? 'Fast Models'
                        : 'Image Models'}
                </button>
              ))}
            </div>

            <select
              aria-label="Filter models by connected provider"
              value={providerFilter}
              onChange={(e) => setProviderFilter(e.target.value as 'all' | ProviderId)}
              className="px-3 py-1.5 text-xs rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#1F1E1C]"
            >
              <option value="all">All Connected Providers ({verifiedProviders.length})</option>
              {verifiedProviders.map((p) => {
                const meta = getProviderMeta(p.providerId);
                return (
                  <option key={p.providerId} value={p.providerId}>
                    {p.providerLabel || meta?.name || p.providerId}
                  </option>
                );
              })}
            </select>
          </div>

          {/* Model Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filteredModels.map((model) => {
              const pState = verifiedProviders.find((s) => s.providerId === model.providerId);
              const pMeta = getProviderMeta(model.providerId);
              const providerName = pState?.providerLabel || pMeta?.name || model.providerId;
              const isDefault =
                settings.defaultProvider === model.providerId && settings.defaultModel === model.id;

              return (
                <article
                  key={`${model.providerId}:${model.id}`}
                  className="bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] rounded-xl p-5 flex flex-col justify-between space-y-4"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-[#FAF9F5] dark:bg-[#141413] border border-[#E6E2D8] dark:border-[#2D2B27] flex items-center justify-center text-[#C25B3A] dark:text-[#D97757] shrink-0">
                          <ProviderLogo providerId={model.providerId} className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <h2 className="font-display text-sm font-semibold truncate">{model.label}</h2>
                          <p className="text-xs text-[#6B6862] dark:text-[#9F9A90]">
                            {providerName} ·{' '}
                            <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                              Connected
                            </span>
                          </p>
                        </div>
                      </div>
                      {model.tier === 'fast' && (
                        <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-400 shrink-0">
                          <Zap className="w-3 h-3" />
                          Fast
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-[#6B6862] dark:text-[#9F9A90] leading-relaxed">
                      {model.tierNote}
                    </p>

                    <p className="text-[11px] font-mono tabular-nums text-[#6B6862] dark:text-[#9F9A90]">
                      Context: {(model.contextWindow / 1000).toLocaleString()}k · Max Out:{' '}
                      {model.maxOutputTokensLimit.toLocaleString()}
                      {model.supportsStreaming ? ' · Streaming' : ''}
                      {model.supportsPdf ? ' · PDF' : ''}
                      {model.supportsImageOutput ? ' · Image' : ''}
                    </p>
                  </div>

                  {!model.supportsImageOutput && (
                    <div className="pt-3 border-t border-[#E6E2D8] dark:border-[#2D2B27] flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onSetDefaultModel(model.providerId, model.id)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                          isDefault
                            ? 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900'
                            : 'bg-[#C25B3A] hover:bg-[#A94B2D] dark:bg-[#D97757] text-white'
                        }`}
                      >
                        {isDefault && <Check className="w-3 h-3" />}
                        {isDefault ? 'Default Model' : 'Set as Default'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onSetDefaultModel(model.providerId, model.id);
                          onOpenSandbox();
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-[#E6E2D8] dark:border-[#2D2B27] rounded-lg hover:bg-[#FAF9F5] dark:hover:bg-[#272522]"
                      >
                        <FlaskConical className="w-3 h-3" />
                        Sandbox
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onSetDefaultModel(model.providerId, model.id);
                          onOpenChat();
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-[#E6E2D8] dark:border-[#2D2B27] rounded-lg hover:bg-[#FAF9F5] dark:hover:bg-[#272522]"
                      >
                        <MessageSquare className="w-3 h-3" />
                        Chat
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>

          {/* Per-Tool Model Assignments (Connected Models Only) */}
          <section className="bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] rounded-xl p-5 sm:p-6 space-y-4">
            <div>
              <h2 className="font-display text-base font-semibold">Per-Tool Model Selection</h2>
              <p className="text-xs text-[#6B6862] dark:text-[#9F9A90] mt-0.5">
                Assign any connected model to an individual AI tool, or keep Workspace Default.
              </p>
            </div>

            <div className="divide-y divide-[#E6E2D8] dark:divide-[#2D2B27] max-h-[380px] overflow-y-auto pr-1">
              {AI_TOOLS.filter((t) => !t.isImageTool && !t.isPdfUpload).map((tool) => {
                const override = settings.perToolModels[tool.id];
                const overrideStillConnected =
                  override &&
                  textModels.some(
                    (m) => m.providerId === override.providerId && m.id === override.modelId
                  );
                const val = overrideStillConnected
                  ? `${override.providerId}::${override.modelId}`
                  : 'default';

                return (
                  <div
                    key={tool.id}
                    className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[#1F1E1D] dark:text-[#F3F1EA]">
                        {tool.name}
                      </p>
                      <p className="text-xs text-[#6B6862] dark:text-[#9F9A90] truncate">
                        {tool.shortDescription}
                      </p>
                    </div>
                    <select
                      aria-label={`Select model for ${tool.name}`}
                      value={val}
                      onChange={(e) => {
                        const selected = e.target.value;
                        if (selected === 'default') {
                          onSetPerToolModel(tool.id, settings.defaultProvider, null);
                        } else {
                          const [pId, mId] = selected.split('::');
                          onSetPerToolModel(tool.id, pId as ProviderId, mId);
                        }
                      }}
                      className="sm:w-64 px-3 py-1.5 text-xs rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-[#FAF9F5] dark:bg-[#141413] shrink-0"
                    >
                      <option value="default">
                        Workspace Default ({settings.defaultModel})
                      </option>
                      {textModels.map((m) => (
                        <option key={`${m.providerId}::${m.id}`} value={`${m.providerId}::${m.id}`}>
                          {m.label} ({m.providerId})
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
