import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Eye, Image as ImageIcon, RefreshCw, Search, Sparkles } from 'lucide-react';
import { isChatCapableModel } from '../../shared/modelClassifier';
import type { ClassifiedModel, LlmProviderId, ModelCapability, ProviderSummary } from '../../shared/types';
import { ProviderLogo } from './ProviderLogo';

interface ModelDropdownProps {
  providers: ProviderSummary[];
  selectedProviderId: LlmProviderId;
  selectedModelId: string;
  showHiddenModels: boolean;
  onSelect: (providerId: LlmProviderId, modelId: string) => void;
  onSync: () => Promise<void>;
  onOpenSettings: () => void;
  compact?: boolean;
  labelPrefix?: string;
}

const CAPABILITY_BADGES: Record<ModelCapability, { label: string; className: string }> = {
  chat: {
    label: 'Chat',
    className: 'bg-stone-200/70 dark:bg-stone-800 text-stone-700 dark:text-stone-300',
  },
  vision: {
    label: 'Vision',
    className: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  },
  reasoning: {
    label: 'Reasoning',
    className: 'bg-[#E07A5F]/15 text-[#b5553b] dark:text-[#f09b82]',
  },
  'image-gen': {
    label: 'Image',
    className: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  },
  hidden: {
    label: 'Hidden',
    className: 'bg-stone-500/15 text-stone-500 dark:text-stone-400',
  },
};

export const ModelDropdown: React.FC<ModelDropdownProps> = ({
  providers,
  selectedProviderId,
  selectedModelId,
  showHiddenModels,
  onSelect,
  onSync,
  onOpenSettings,
  compact = false,
  labelPrefix,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [expandedHidden, setExpandedHidden] = useState<Record<string, boolean>>({});
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const currentProvider = providers.find((p) => p.id === selectedProviderId);
  const currentModel = useMemo(() => {
    const list = [
      ...(currentProvider?.models || []),
      ...(currentProvider?.hiddenModels || []),
    ];
    return list.find((m) => m.id === selectedModelId) || null;
  }, [currentProvider, selectedModelId]);

  const anyConnected = providers.some((p) => p.connected && p.models.length > 0);
  const q = query.trim().toLowerCase();

  const handleSync = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setSyncing(true);
    try {
      await onSync();
    } finally {
      setSyncing(false);
    }
  };

  const renderCapabilityBadge = (cap: ModelCapability) => {
    const cfg = CAPABILITY_BADGES[cap];
    return (
      <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${cfg.className}`}>
        {cap === 'vision' && <Eye className="w-2.5 h-2.5" />}
        {cap === 'reasoning' && <Sparkles className="w-2.5 h-2.5" />}
        {cap === 'image-gen' && <ImageIcon className="w-2.5 h-2.5" />}
        {cfg.label}
      </span>
    );
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={`inline-flex items-center gap-2 rounded-xl border border-stone-300/80 dark:border-stone-700/80 bg-white/90 dark:bg-[#1B1815] hover:border-[#E07A5F]/60 text-left transition-colors cursor-pointer ${
          compact ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-2 text-xs sm:text-sm'
        }`}
      >
        <span
          className={`w-2 h-2 rounded-full shrink-0 ${
            currentProvider?.connected ? 'bg-emerald-500' : 'bg-stone-400'
          }`}
        />
        <ProviderLogo providerId={selectedProviderId} className="w-3.5 h-3.5 shrink-0 text-stone-700 dark:text-stone-300" />
        <span className="font-medium text-stone-900 dark:text-[#F5EFE6] truncate max-w-[150px] sm:max-w-[230px]">
          {labelPrefix ? `${labelPrefix}: ` : ''}
          {currentModel?.label || selectedModelId || 'Select model'}
        </span>
        {currentModel && !compact && renderCapabilityBadge(currentModel.capability)}
        <ChevronDown className="w-3.5 h-3.5 text-stone-400 shrink-0" />
      </button>

      {open && (
        <div className="absolute left-0 mt-2 z-50 w-[320px] sm:w-[370px] rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#181512] shadow-2xl overflow-hidden">
          <div className="p-2.5 border-b border-stone-200 dark:border-stone-800 flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter models..."
                className="w-full rounded-lg border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-[#11100E] pl-8 pr-2.5 py-1.5 text-xs text-stone-900 dark:text-[#F5EFE6] focus:outline-none focus:border-[#E07A5F]"
              />
            </div>
            <button
              type="button"
              onClick={handleSync}
              disabled={syncing}
              title="Re-sync models from connected providers"
              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 dark:border-stone-700 px-2 py-1.5 text-[11px] font-medium text-stone-600 dark:text-stone-300 hover:border-[#E07A5F] hover:text-[#E07A5F] cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${syncing ? 'animate-spin' : ''}`} />
              <span>Re-sync</span>
            </button>
          </div>

          <div className="max-h-[360px] overflow-y-auto p-1.5 space-y-2">
            {!anyConnected && (
              <div className="p-4 text-center space-y-2">
                <p className="text-xs text-stone-600 dark:text-stone-400">
                  No API keys verified yet. Connect Groq, OpenAI, Anthropic, or Gemini to auto-populate models.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onOpenSettings();
                  }}
                  className="inline-flex items-center justify-center rounded-lg bg-[#E07A5F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#cf6a4f] cursor-pointer"
                >
                  Connect API Keys
                </button>
              </div>
            )}

            {providers.map((provider) => {
              const chatModels = provider.models.filter(isChatCapableModel);
              const filteredModels = chatModels.filter(
                (m) => !q || m.label.toLowerCase().includes(q) || m.id.toLowerCase().includes(q)
              );
              const filteredHidden = provider.hiddenModels.filter(
                (m) => !q || m.label.toLowerCase().includes(q) || m.id.toLowerCase().includes(q)
              );
              if (q && filteredModels.length === 0 && filteredHidden.length === 0) return null;

              const isHiddenExpanded = Boolean(expandedHidden[provider.id]);

              return (
                <div key={provider.id} className="rounded-xl border border-stone-100 dark:border-stone-800/70 p-1">
                  <div className="flex items-center justify-between px-2.5 py-1.5">
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-2 h-2 rounded-full ${
                          provider.connected ? 'bg-emerald-500' : 'bg-stone-400/70'
                        }`}
                      />
                      <ProviderLogo providerId={provider.id} className="w-3.5 h-3.5 text-stone-600 dark:text-stone-300" />
                      <span className="text-xs font-semibold text-stone-800 dark:text-stone-200">
                        {provider.name}
                      </span>
                    </div>
                    <span className="text-[11px] text-stone-400">
                      {provider.connected ? `${chatModels.length} ready` : 'Not connected'}
                    </span>
                  </div>

                  {!provider.connected ? (
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onOpenSettings();
                      }}
                      className="w-full text-left px-2.5 py-1.5 text-[11px] text-[#E07A5F] hover:underline cursor-pointer"
                    >
                      Add {provider.name} key in Settings →
                    </button>
                  ) : (
                    <>
                      <div className="space-y-0.5">
                        {filteredModels.map((model: ClassifiedModel) => {
                          const isSelected =
                            model.providerId === selectedProviderId && model.id === selectedModelId;
                          return (
                            <button
                              key={model.id}
                              type="button"
                              onClick={() => {
                                onSelect(provider.id, model.id);
                                setOpen(false);
                              }}
                              className={`w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs transition-colors cursor-pointer ${
                                isSelected
                                  ? 'bg-[#E07A5F]/15 text-[#c85d41] dark:text-[#f29f88] font-medium'
                                  : 'text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800/70'
                              }`}
                            >
                              <span className="truncate">{model.label}</span>
                              {renderCapabilityBadge(model.capability)}
                            </button>
                          );
                        })}
                      </div>

                      {showHiddenModels && filteredHidden.length > 0 && (
                        <div className="mt-1 pt-1 border-t border-stone-100 dark:border-stone-800">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedHidden((prev) => ({
                                ...prev,
                                [provider.id]: !prev[provider.id],
                              }))
                            }
                            className="w-full flex items-center gap-1 px-2.5 py-1 text-[11px] text-stone-400 hover:text-stone-600 dark:hover:text-stone-300 cursor-pointer"
                          >
                            {isHiddenExpanded ? (
                              <ChevronDown className="w-3 h-3" />
                            ) : (
                              <ChevronRight className="w-3 h-3" />
                            )}
                            <span>Other models (hidden) ({filteredHidden.length})</span>
                          </button>
                          {isHiddenExpanded && (
                            <div className="space-y-0.5 pl-2">
                              {filteredHidden.map((model) => (
                                <button
                                  key={model.id}
                                  type="button"
                                  onClick={() => {
                                    onSelect(provider.id, model.id);
                                    setOpen(false);
                                  }}
                                  className="w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-1 text-[11px] text-stone-500 dark:text-stone-400 hover:bg-stone-100 dark:hover:bg-stone-800/60 cursor-pointer"
                                >
                                  <span className="truncate">{model.label}</span>
                                  <span className="truncate max-w-[110px] text-[10px] opacity-80">
                                    {model.hiddenReason || 'Non-chat'}
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
