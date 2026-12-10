import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { formatModelLabel } from '../shared/modelFilter';
import type { ProviderId, ProviderStatus } from '../shared/types';
import { ProviderLogo } from './ProviderLogo';

interface ModelDropdownProps {
  providers: ProviderStatus[];
  providerId: ProviderId;
  modelId: string;
  onSelect: (providerId: ProviderId, modelId: string) => void;
  disabled?: boolean;
}

export function ModelDropdown({
  providers,
  providerId,
  modelId,
  onSelect,
  disabled = false,
}: ModelDropdownProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const activeProvider = providers.find((p) => p.id === providerId);
  const activeModel =
    activeProvider?.models.find((m) => m.id === modelId)?.label ||
    formatModelLabel(providerId, modelId);
  const anyConnected = providers.some((p) => p.connected);

  return (
    <div ref={rootRef} className="relative inline-block">
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((cur) => !cur)}
        className="inline-flex items-center gap-2.5 px-3 py-1.5 rounded-lg bg-[#FFFFFF] dark:bg-[#1E1B18] border border-[#E3DDD3] dark:border-[#2E2924] hover:border-[#E07A5F]/60 text-xs sm:text-sm font-medium text-[#1B1815] dark:text-[#F4EFE6] transition-colors disabled:opacity-50 whitespace-nowrap"
      >
        <span
          aria-hidden="true"
          className={`w-2 h-2 rounded-full shrink-0 ${
            activeProvider?.connected ? 'bg-emerald-500' : 'bg-[#A69C8E]/50'
          }`}
        />
        <ProviderLogo
          providerId={providerId}
          className="w-3.5 h-3.5 text-[#D2684B] dark:text-[#E07A5F] shrink-0"
        />
        <span className="max-w-[170px] sm:max-w-[230px] truncate">
          {anyConnected ? activeModel : 'No models connected'}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-[#685F55] dark:text-[#A69C8E] transition-transform ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Select AI model"
          className="absolute left-0 mt-2 w-80 max-w-[calc(100vw-2rem)] max-h-[420px] overflow-y-auto rounded-xl bg-[#FFFFFF] dark:bg-[#1E1B18] border border-[#E3DDD3] dark:border-[#2E2924] shadow-2xl z-50 p-2 space-y-2.5"
        >
          {providers.map((provider) => (
            <div key={provider.id} className="space-y-1">
              <div className="px-2.5 py-1 flex items-center justify-between text-xs font-medium text-[#685F55] dark:text-[#A69C8E]">
                <span className="inline-flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className={`w-2 h-2 rounded-full ${
                      provider.connected ? 'bg-emerald-500' : 'bg-[#A69C8E]/40'
                    }`}
                  />
                  <ProviderLogo providerId={provider.id} className="w-3.5 h-3.5" />
                  <span className="text-[#1B1815] dark:text-[#F4EFE6] font-semibold">
                    {provider.name}
                  </span>
                </span>
                <span className="text-[11px]">
                  {provider.connected ? 'Connected' : 'No key'}
                </span>
              </div>

              {provider.connected && provider.models.length > 0 ? (
                <div className="space-y-0.5">
                  {provider.models.map((model) => {
                    const selected = provider.id === providerId && model.id === modelId;
                    return (
                      <button
                        key={model.id}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        onClick={() => {
                          onSelect(provider.id, model.id);
                          setOpen(false);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left text-xs sm:text-[13px] transition-colors ${
                          selected
                            ? 'bg-[#E07A5F]/15 text-[#BA553A] dark:text-[#E07A5F] font-medium'
                            : 'text-[#1B1815] dark:text-[#EAE3D9] hover:bg-[#FAF8F5] dark:hover:bg-[#282420]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="truncate">{model.label}</div>
                          {model.label !== model.id && (
                            <div className="text-[11px] font-mono text-[#685F55] dark:text-[#A69C8E] truncate">
                              {model.id}
                            </div>
                          )}
                        </div>
                        {selected && <Check className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="px-2.5 py-1.5 text-[11px] text-[#685F55] dark:text-[#A69C8E] rounded-lg bg-[#FAF8F5] dark:bg-[#171512]">
                  Add <code className="font-mono">{provider.envVarName}</code> on the server to
                  enable {provider.name}.
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
