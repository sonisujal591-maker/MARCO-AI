import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Plug, Zap } from 'lucide-react';
import { getModelMeta, getProviderMeta } from '../shared/providers';
import type { ProviderAccountState, ProviderId } from '../shared/types';
import { ProviderLogo } from './ProviderLogo';

interface ModelSelectorProps {
  providerId: ProviderId;
  modelId: string;
  connectedProviders: ProviderAccountState[];
  onChange: (providerId: ProviderId, modelId: string) => void;
  onOpenApiManager?: () => void;
  filterPdfOnly?: boolean;
  compact?: boolean;
  align?: 'left' | 'right';
}

export function ModelSelector({
  providerId,
  modelId,
  connectedProviders,
  onChange,
  onOpenApiManager,
  filterPdfOnly = false,
  compact = false,
  align = 'left',
}: ModelSelectorProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const verifiedProviders = connectedProviders.filter(
    (p) => p.verified && p.connectionState === 'CONNECTED' && p.status === 'connected'
  );

  // When zero providers are connected, show ONLY a clean Connect CTA (never disconnected models)
  if (verifiedProviders.length === 0) {
    return (
      <button
        type="button"
        onClick={() => onOpenApiManager?.()}
        aria-label="Connect an AI API provider"
        className={`inline-flex items-center gap-2 rounded-lg border border-dashed border-[#C25B3A]/50 dark:border-[#D97757]/50 bg-white dark:bg-[#1F1E1C] hover:bg-[#FAF9F5] dark:hover:bg-[#272522] text-[#1F1E1D] dark:text-[#F3F1EA] transition-colors ${
          compact ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-2 text-xs sm:text-sm'
        }`}
      >
        <Plug className="w-3.5 h-3.5 text-[#C25B3A] dark:text-[#D97757] shrink-0" />
        <span className="font-medium">No AI Provider Connected</span>
      </button>
    );
  }

  const activeState =
    verifiedProviders.find((s) => s.providerId === providerId) ?? verifiedProviders[0];
  const providerMeta = getProviderMeta(activeState.providerId);
  const activeModels = (activeState.availableModels ?? []).filter((m) =>
    filterPdfOnly ? m.supportsPdf : !m.supportsImageOutput
  );
  const currentModel =
    getModelMeta(modelId, activeState.providerId, activeModels) ??
    activeModels.find((m) => m.id === activeState.selectedModelId) ??
    activeModels[0];
  const providerShort =
    activeState.providerLabel || providerMeta?.shortName || activeState.providerId;
  const modelDisplay = currentModel?.label ?? activeState.selectedModelId;

  return (
    <div ref={containerRef} className="relative inline-block text-left">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Select connected AI provider and model"
        className={`inline-flex items-center gap-2 rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#1F1E1C] hover:border-[#C25B3A]/60 text-[#1F1E1D] dark:text-[#F3F1EA] transition-colors ${
          compact ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-2 text-xs sm:text-sm'
        }`}
      >
        <span className="w-2 h-2 rounded-full shrink-0 bg-emerald-500" aria-hidden="true" />
        <ProviderLogo
          providerId={activeState.providerId}
          className="w-3.5 h-3.5 text-[#C25B3A] dark:text-[#D97757] shrink-0"
        />
        <span className="font-medium truncate max-w-[230px] sm:max-w-[290px]">
          Connected: {providerShort} · {modelDisplay}
        </span>
        {activeState.viaProxy && (
          <span className="hidden sm:inline px-1.5 py-0.5 rounded text-[10px] font-mono bg-[#FAF9F5] dark:bg-[#141413] text-[#6B6862] dark:text-[#9F9A90]">
            via proxy
          </span>
        )}
        <ChevronDown className="w-3.5 h-3.5 text-[#6B6862] dark:text-[#9F9A90] shrink-0" />
      </button>

      {open && (
        <div
          role="listbox"
          className={`absolute ${
            align === 'right' ? 'right-0' : 'left-0'
          } bottom-full mb-2 sm:bottom-auto sm:top-full sm:mt-2 sm:mb-0 w-80 max-w-[90vw] max-h-[380px] overflow-y-auto rounded-xl bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] shadow-xl p-2 z-50 space-y-2`}
        >
          <div className="px-2 py-1 flex items-center justify-between border-b border-[#E6E2D8] dark:border-[#2D2B27]">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6B6862] dark:text-[#9F9A90]">
              Connected Models
            </span>
            {onOpenApiManager && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenApiManager();
                }}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#C25B3A] dark:text-[#D97757] hover:underline"
              >
                <Plug className="w-3 h-3" />
                API Manager
              </button>
            )}
          </div>

          {verifiedProviders.map((pState) => {
            const meta = getProviderMeta(pState.providerId);
            const models = (pState.availableModels ?? []).filter((m) =>
              filterPdfOnly ? m.supportsPdf : !m.supportsImageOutput
            );
            if (models.length === 0) return null;

            return (
              <div key={pState.providerId} className="space-y-1">
                <div className="px-2 pt-1 flex items-center justify-between text-[11px] text-[#6B6862] dark:text-[#9F9A90]">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[#1F1E1D] dark:text-[#F3F1EA]">
                    <ProviderLogo providerId={pState.providerId} className="w-3.5 h-3.5" />
                    {pState.providerLabel || meta?.name || pState.providerId}
                  </span>
                  <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                    Connected ✓
                  </span>
                </div>

                <div className="space-y-0.5">
                  {models.map((m) => {
                    const selected =
                      m.id === (currentModel?.id ?? modelId) &&
                      pState.providerId === activeState.providerId;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        onClick={() => {
                          onChange(pState.providerId, m.id);
                          setOpen(false);
                        }}
                        className={`w-full flex items-start justify-between gap-2 px-2.5 py-2 rounded-lg text-left transition-colors ${
                          selected
                            ? 'bg-[#C25B3A]/10 dark:bg-[#D97757]/15 text-[#1F1E1D] dark:text-[#F3F1EA]'
                            : 'hover:bg-[#FAF9F5] dark:hover:bg-[#272522]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-medium truncate">{m.label}</span>
                            {m.tier === 'fast' && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] text-[#6B6862] dark:text-[#9F9A90]">
                                <Zap className="w-2.5 h-2.5 text-amber-500" />
                                Fast
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[#6B6862] dark:text-[#9F9A90] line-clamp-1">
                            {m.tierNote}
                          </p>
                        </div>
                        {selected && (
                          <Check className="w-3.5 h-3.5 text-[#C25B3A] dark:text-[#D97757] shrink-0 mt-0.5" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
