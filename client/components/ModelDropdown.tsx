import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Eye,
  Film,
  Image as ImageIcon,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Volume2,
} from 'lucide-react';
import { isChatCapableModel } from '../../shared/modelClassifier';
import type {
  CentralAiPublicConfig,
  ClassifiedModel,
  LlmProviderId,
  MarcoCatalogModel,
  ModelCapability,
  ProviderSummary,
} from '../../shared/types';
import { ProviderLogo } from './ProviderLogo';

interface ModelDropdownProps {
  providers: ProviderSummary[];
  centralAi?: CentralAiPublicConfig | null;
  catalogModels?: MarcoCatalogModel[];
  selectedProviderId: LlmProviderId;
  selectedModelId: string;
  showHiddenModels: boolean;
  onSelect: (providerId: LlmProviderId, modelId: string) => void;
  onSync: () => Promise<void>;
  onOpenSettings?: () => void;
  compact?: boolean;
  labelPrefix?: string;
}

const CAPABILITY_BADGES: Record<ModelCapability, { label: string; className: string }> = {
  chat: {
    label: 'Chat',
    className: 'bg-slate-200/80 dark:bg-white/[0.06] text-slate-700 dark:text-slate-300',
  },
  vision: {
    label: 'Vision',
    className: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  },
  reasoning: {
    label: 'Reasoning',
    className: 'bg-[#E8805A]/15 text-[#c85e38] dark:text-[#F4A284]',
  },
  'image-gen': {
    label: 'Image',
    className: 'bg-violet-500/15 text-violet-700 dark:text-violet-300',
  },
  'video-gen': {
    label: 'Video',
    className: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  },
  audio: {
    label: 'Audio',
    className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  },
  hidden: {
    label: 'Hidden',
    className: 'bg-slate-500/15 text-slate-500 dark:text-slate-400',
  },
};

export const ModelDropdown: React.FC<ModelDropdownProps> = ({
  providers,
  centralAi,
  catalogModels,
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

  const catalogByKey = useMemo(() => {
    const map = new Map<string, MarcoCatalogModel>();
    for (const m of catalogModels || []) {
      map.set(`${m.providerId}:${m.rawModelId}`, m);
    }
    return map;
  }, [catalogModels]);

  const currentCatalogModel = catalogByKey.get(`${selectedProviderId}:${selectedModelId}`) || null;

  const currentSlot = useMemo(
    () => centralAi?.models.find((m) => m.id === selectedModelId) || null,
    [centralAi, selectedModelId]
  );

  const currentProvider = providers.find((p) => p.id === selectedProviderId);
  const currentModel = useMemo(() => {
    const list = [
      ...(currentProvider?.models || []),
      ...(currentProvider?.hiddenModels || []),
    ];
    return list.find((m) => m.id === selectedModelId) || null;
  }, [currentProvider, selectedModelId]);

  const centralReady = Boolean(centralAi?.configured && centralAi.models.some((m) => m.enabled));
  const anyConnected =
    centralReady || providers.some((p) => p.connected && p.models.length > 0);
  const isCurrentActive =
    Boolean(selectedModelId) &&
    ((selectedProviderId === 'openrouter' && centralReady) || Boolean(currentProvider?.connected));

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
    const cfg = CAPABILITY_BADGES[cap] || CAPABILITY_BADGES.chat;
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap shrink-0 ${cfg.className}`}
      >
        {cap === 'vision' && <Eye className="w-2.5 h-2.5" />}
        {cap === 'reasoning' && <Sparkles className="w-2.5 h-2.5" />}
        {cap === 'image-gen' && <ImageIcon className="w-2.5 h-2.5" />}
        {cap === 'video-gen' && <Film className="w-2.5 h-2.5" />}
        {cap === 'audio' && <Volume2 className="w-2.5 h-2.5" />}
        {cfg.label}
      </span>
    );
  };

  const enabledCentralSlots = useMemo(() => {
    const slots = centralAi?.models.filter((m) => m.enabled) || [];
    if (!q) return slots;
    return slots.filter((s) => {
      const customName = catalogByKey.get(`openrouter:${s.id}`)?.displayName || '';
      return (
        s.label.toLowerCase().includes(q) ||
        customName.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q) ||
        s.providerTag.toLowerCase().includes(q)
      );
    });
  }, [centralAi, catalogByKey, q]);

  const extraConnectedProviders = useMemo(
    () =>
      providers.filter(
        (p) => p.id !== 'openrouter' && p.connected && p.models.length > 0
      ),
    [providers]
  );

  const displayLabel =
    !anyConnected && !selectedModelId
      ? 'No API connected'
      : currentCatalogModel?.displayName ||
        currentSlot?.label ||
        currentModel?.label ||
        selectedModelId ||
        'Select model';

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={`inline-flex items-center gap-2 rounded-full border border-slate-200/90 dark:border-white/10 bg-white/80 dark:bg-white/[0.04] hover:border-[#E8805A]/55 text-left transition-all duration-200 cursor-pointer whitespace-nowrap shrink-0 ${
          compact ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-1.5 text-xs sm:text-[13px]'
        }`}
      >
        <span
          className={`w-2 h-2 rounded-full shrink-0 ${
            isCurrentActive
              ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]'
              : 'bg-slate-400'
          }`}
        />
        <ProviderLogo
          providerId={selectedProviderId}
          className="w-3.5 h-3.5 shrink-0 text-slate-700 dark:text-slate-200"
        />
        <span className="font-medium text-slate-900 dark:text-[#F5F6FA] truncate max-w-[125px] sm:max-w-[200px]">
          {labelPrefix ? `${labelPrefix}: ` : ''}
          {displayLabel}
        </span>
        {!compact && (currentCatalogModel || currentSlot || currentModel) && (
          <span className="hidden md:inline-flex">
            {renderCapabilityBadge(
              currentCatalogModel?.capability || currentSlot?.capability || currentModel!.capability
            )}
          </span>
        )}
        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
      </button>

      {open && (
        <div className="absolute left-0 mt-2.5 z-50 w-[310px] sm:w-[375px] rounded-2xl border border-slate-200 dark:border-white/10 bg-white/95 dark:bg-[#0D0F16]/95 backdrop-blur-xl shadow-2xl overflow-hidden animate-marco-fade">
          <div className="p-2.5 border-b border-slate-200/80 dark:border-white/[0.07] flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter models..."
                className="w-full rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#07080C] pl-8 pr-2.5 py-1.5 text-xs text-slate-900 dark:text-[#F5F6FA] placeholder:text-slate-400 focus:outline-none focus:border-[#E8805A]"
              />
            </div>
            <button
              type="button"
              onClick={handleSync}
              disabled={syncing}
              title="Refresh available server models"
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-white/10 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:border-[#E8805A]/60 hover:text-[#E8805A] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3 h-3 ${syncing ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>

          <div className="max-h-[370px] overflow-y-auto p-1.5 space-y-2">
            {!anyConnected && (
              <div className="p-4 text-center space-y-2.5">
                <p className="text-xs font-medium text-slate-700 dark:text-slate-200">
                  No AI providers connected yet
                </p>
                <p className="text-[11px] text-slate-500 dark:text-[#909BB3]">
                  Connect OpenRouter, Groq, OpenAI, Anthropic, or Gemini in Settings → Universal API Connection.
                </p>
                {onOpenSettings && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onOpenSettings();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full marco-cta-gradient px-3.5 py-1.5 text-[11px] font-semibold text-white cursor-pointer"
                  >
                    <Settings className="w-3 h-3" />
                    <span>Open Settings</span>
                  </button>
                )}
              </div>
            )}

            {/* Centralized MARCO Studio Models */}
            {centralAi?.configured && enabledCentralSlots.length > 0 && (
              <div className="rounded-xl border border-[#E8805A]/20 dark:border-[#E8805A]/20 bg-slate-50/70 dark:bg-white/[0.025] p-1">
                <div className="flex items-center justify-between px-2.5 py-1.5">
                  <div className="flex items-center gap-2">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        centralReady ? 'bg-emerald-400' : 'bg-amber-400'
                      }`}
                    />
                    <ProviderLogo
                      providerId="openrouter"
                      className="w-3.5 h-3.5 text-[#E8805A]"
                    />
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      MARCO Studio Models
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-400">
                    {centralReady ? `${enabledCentralSlots.length} ready` : 'Offline'}
                  </span>
                </div>

                <div className="space-y-0.5">
                  {enabledCentralSlots.map((slot) => {
                    const isSelected =
                      selectedProviderId === 'openrouter' && selectedModelId === slot.id;
                    const customLabel =
                      catalogByKey.get(`openrouter:${slot.id}`)?.displayName || slot.label;
                    return (
                      <button
                        key={slot.id}
                        type="button"
                        disabled={!centralReady}
                        onClick={() => {
                          onSelect('openrouter', slot.id);
                          setOpen(false);
                        }}
                        className={`w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs transition-colors cursor-pointer disabled:opacity-50 ${
                          isSelected
                            ? 'bg-[#E8805A]/15 text-[#c85e38] dark:text-[#F4A284] font-medium'
                            : 'text-slate-700 dark:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-white/[0.05]'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="inline-flex items-center justify-center rounded-md bg-slate-200/80 dark:bg-white/[0.07] px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 dark:text-slate-300 shrink-0">
                            {slot.providerTag}
                          </span>
                          <div className="min-w-0 text-left">
                            <div className="truncate">{customLabel}</div>
                            {customLabel !== slot.id && (
                              <div className="truncate font-mono-code text-[10px] opacity-65">
                                {slot.id}
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {renderCapabilityBadge(slot.capability)}
                          {isSelected && <Check className="w-3.5 h-3.5 text-[#E8805A]" />}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Any extra server-connected providers (shown only when connected) */}
            {extraConnectedProviders.map((provider) => {
              const chatModels = provider.models.filter(isChatCapableModel);
              const filteredModels = chatModels.filter((m) => {
                const customName = catalogByKey.get(`${provider.id}:${m.id}`)?.displayName || '';
                return (
                  !q ||
                  m.label.toLowerCase().includes(q) ||
                  customName.toLowerCase().includes(q) ||
                  m.id.toLowerCase().includes(q)
                );
              });
              const filteredHidden = provider.hiddenModels.filter(
                (m) => !q || m.label.toLowerCase().includes(q) || m.id.toLowerCase().includes(q)
              );
              if (q && filteredModels.length === 0 && filteredHidden.length === 0) return null;

              const isHiddenExpanded = Boolean(expandedHidden[provider.id]);

              return (
                <div
                  key={provider.id}
                  className="rounded-xl border border-slate-100 dark:border-white/[0.06] bg-slate-50/50 dark:bg-white/[0.02] p-1"
                >
                  <div className="flex items-center justify-between px-2.5 py-1.5">
                    <div className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-emerald-400" />
                      <ProviderLogo
                        providerId={provider.id}
                        className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300"
                      />
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        {provider.name}
                      </span>
                    </div>
                    <span className="text-[11px] text-slate-400">{chatModels.length} ready</span>
                  </div>

                  <div className="space-y-0.5">
                    {filteredModels.map((model: ClassifiedModel) => {
                      const isSelected =
                        model.providerId === selectedProviderId && model.id === selectedModelId;
                      const customName =
                        catalogByKey.get(`${provider.id}:${model.id}`)?.displayName || model.label;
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
                              ? 'bg-[#E8805A]/15 text-[#c85e38] dark:text-[#F4A284] font-medium'
                              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-white/[0.05]'
                          }`}
                        >
                          <div className="min-w-0 text-left">
                            <div className="truncate">{customName}</div>
                            {customName !== model.id && (
                              <div className="truncate font-mono-code text-[10px] opacity-65">
                                {model.id}
                              </div>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {renderCapabilityBadge(model.capability)}
                            {isSelected && <Check className="w-3.5 h-3.5 text-[#E8805A]" />}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {showHiddenModels && filteredHidden.length > 0 && (
                    <div className="mt-1 pt-1 border-t border-slate-200/70 dark:border-white/[0.06]">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedHidden((prev) => ({
                            ...prev,
                            [provider.id]: !prev[provider.id],
                          }))
                        }
                        className="w-full flex items-center gap-1 px-2.5 py-1 text-[11px] text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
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
                              className="w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-1 text-[11px] text-slate-500 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-white/[0.05] cursor-pointer"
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
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
