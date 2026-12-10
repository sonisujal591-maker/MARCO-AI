import { useState } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  History,
  RotateCcw,
  Star,
  Trash2,
} from 'lucide-react';
import { getToolById } from '../shared/tools';
import type { GenerationRecord } from '../shared/types';
import { MarkdownView } from './MarkdownView';
import type { ActiveModalState } from './ModalsContainer';
import { ToolIcon } from './ToolIcon';

interface HistoryViewProps {
  history: GenerationRecord[];
  onReusePrompt: (record: GenerationRecord) => void;
  onToggleFavoriteRecord: (record: GenerationRecord) => void;
  onOpenModal: (modal: ActiveModalState) => void;
}

export function HistoryView({
  history,
  onReusePrompt,
  onToggleFavoriteRecord,
  onOpenModal,
}: HistoryViewProps) {
  const [selectedId, setSelectedId] = useState<string>(history[0]?.id ?? '');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const selected = history.find((h) => h.id === selectedId) ?? history[0] ?? null;

  const handleCopy = async (record: GenerationRecord) => {
    if (!record.outputText) return;
    try {
      await navigator.clipboard.writeText(record.outputText);
      setCopiedId(record.id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      setCopiedId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-serif text-3xl font-medium tracking-tight">Generation History</h1>
          <p className="mt-1 text-sm text-[#6B6862] dark:text-[#9F9A90]">
            Review past AI generations, reuse prompts, or remove individual entries.
          </p>
        </div>
        {history.length > 0 && (
          <button
            type="button"
            onClick={() => onOpenModal({ type: 'delete-history', clearAll: true })}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-red-600 dark:text-red-400 border border-[#E6E2D8] dark:border-[#2D2B27] hover:bg-red-50 dark:hover:bg-red-950/30 rounded-lg"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear All History
          </button>
        )}
      </div>

      {history.length === 0 ? (
        <div className="bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] rounded-xl py-16 px-6 text-center">
          <History className="w-8 h-8 text-[#6B6862] mx-auto mb-3" />
          <p className="text-base font-semibold">No generation history yet</p>
          <p className="mt-1 text-sm text-[#6B6862] dark:text-[#9F9A90]">
            Run any AI tool or chat session to view, copy, and reuse results here.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-5 bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] rounded-xl divide-y divide-[#E6E2D8] dark:divide-[#2D2B27] overflow-hidden">
            {history.map((item) => (
              <div
                key={item.id}
                className={`p-4 transition-colors ${
                  selected?.id === item.id
                    ? 'bg-[#C25B3A]/8 dark:bg-[#D97757]/12'
                    : 'hover:bg-[#FAF9F5] dark:hover:bg-[#272522]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    className="text-left min-w-0 flex-1"
                  >
                    <p className="text-sm font-semibold truncate">
                      {item.savedTitle || item.toolName}
                    </p>
                    <p className="text-xs text-[#6B6862] dark:text-[#9F9A90] truncate mt-0.5">
                      {item.promptPreview}
                    </p>
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onToggleFavoriteRecord(item)}
                      aria-label={item.isFavorite ? 'Remove favorite result' : 'Star result'}
                      className="p-1.5 text-[#6B6862] hover:text-amber-500 rounded"
                    >
                      <Star
                        className={`w-3.5 h-3.5 ${
                          item.isFavorite ? 'fill-amber-400 text-amber-500' : ''
                        }`}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenModal({ type: 'delete-history', record: item })}
                      aria-label={`Delete history item ${item.toolName}`}
                      className="p-1.5 text-[#6B6862] hover:text-red-600 rounded"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <p className="mt-2 text-[11px] font-mono tabular-nums text-[#6B6862] dark:text-[#9F9A90]">
                  {new Date(item.createdAt).toLocaleString()} · {item.modelUsed}
                </p>
              </div>
            ))}
          </div>

          <div className="lg:col-span-7 bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] rounded-xl p-5 sm:p-6">
            {selected && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#E6E2D8] dark:border-[#2D2B27]">
                  <div>
                    <h2 className="font-display text-base font-semibold">
                      {selected.savedTitle || selected.toolName}
                    </h2>
                    <p className="text-xs text-[#6B6862] dark:text-[#9F9A90] mt-0.5">
                      {selected.toolName} · {selected.modelUsed}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {selected.outputText && (
                      <button
                        type="button"
                        onClick={() => void handleCopy(selected)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#E6E2D8] dark:border-[#2D2B27] rounded-lg"
                      >
                        {copiedId === selected.id ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        {copiedId === selected.id ? 'Copied' : 'Copy'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onReusePrompt(selected)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#C25B3A] hover:bg-[#A94B2D] dark:bg-[#D97757] rounded-lg"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reuse Prompt
                    </button>
                  </div>
                </div>

                {selected.imageDataUrl && (
                  <img
                    src={selected.imageDataUrl}
                    alt={selected.promptPreview}
                    referrerPolicy="no-referrer"
                    className="w-full max-h-80 object-contain rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27]"
                  />
                )}
                {selected.outputText && <MarkdownView content={selected.outputText} />}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

interface FavoritesViewProps {
  favoriteToolIds: string[];
  history: GenerationRecord[];
  onToggleFavoriteTool: (toolId: string) => void;
  onOpenTool: (toolId: string) => void;
  onReusePrompt: (record: GenerationRecord) => void;
}

export function FavoritesView({
  favoriteToolIds,
  history,
  onToggleFavoriteTool,
  onOpenTool,
  onReusePrompt,
}: FavoritesViewProps) {
  const pinnedTools = favoriteToolIds
    .map((id) => getToolById(id))
    .filter((t): t is NonNullable<typeof t> => Boolean(t));
  const savedResults = history.filter((item) => item.isFavorite);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-serif text-3xl font-medium tracking-tight">Favorites</h1>
        <p className="mt-1 text-sm text-[#6B6862] dark:text-[#9F9A90]">
          Quick-access pinned tools and starred generation outputs.
        </p>
      </div>

      <section className="space-y-4">
        <h2 className="font-display text-lg font-semibold">Pinned Tools</h2>
        {pinnedTools.length === 0 ? (
          <div className="bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] rounded-xl p-8 text-center text-sm text-[#6B6862]">
            Star any tool in Explore AI Tools to pin it here.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {pinnedTools.map((tool) => (
              <div
                key={tool.id}
                className="bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] rounded-xl p-5 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-start justify-between gap-2 mb-3">
                    <div className="w-9 h-9 rounded-lg bg-[#FAF9F5] dark:bg-[#141413] border border-[#E6E2D8] dark:border-[#2D2B27] flex items-center justify-center text-[#C25B3A] dark:text-[#D97757]">
                      <ToolIcon name={tool.iconName} />
                    </div>
                    <button
                      type="button"
                      onClick={() => onToggleFavoriteTool(tool.id)}
                      aria-label={`Unfavorite ${tool.name}`}
                      className="p-1.5 text-amber-500"
                    >
                      <Star className="w-4 h-4 fill-amber-400" />
                    </button>
                  </div>
                  <h3 className="font-display text-sm font-semibold">{tool.name}</h3>
                  <p className="mt-1 text-xs text-[#6B6862] dark:text-[#9F9A90]">
                    {tool.shortDescription}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenTool(tool.id)}
                  className="mt-4 inline-flex items-center gap-1.5 text-xs font-medium text-[#C25B3A] dark:text-[#D97757] hover:underline self-start"
                >
                  Open Tool
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-4">
        <h2 className="font-display text-lg font-semibold">Saved Results</h2>
        {savedResults.length === 0 ? (
          <div className="bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] rounded-xl p-8 text-center text-sm text-[#6B6862]">
            Save or star generated outputs inside any tool workspace to bookmark them here.
          </div>
        ) : (
          <div className="bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] rounded-xl divide-y divide-[#E6E2D8] dark:divide-[#2D2B27]">
            {savedResults.map((item) => (
              <div
                key={item.id}
                className="p-4 flex items-center justify-between gap-4"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold truncate">
                    {item.savedTitle || item.toolName}
                  </p>
                  <p className="text-xs text-[#6B6862] dark:text-[#9F9A90] truncate mt-0.5">
                    {item.promptPreview}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onReusePrompt(item)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#C25B3A] hover:bg-[#A94B2D] dark:bg-[#D97757] rounded-lg shrink-0"
                >
                  Open in Tool
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
