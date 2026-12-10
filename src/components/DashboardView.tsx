import { useState, type FormEvent } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  ArrowRight,
  Compass,
  FileUp,
  FlaskConical,
  History,
  KeyRound,
  MessageSquare,
  Sparkles,
  Star,
} from 'lucide-react';
import { AI_TOOLS, CATEGORY_META } from '../shared/tools';
import type {
  GenerationRecord,
  ProviderAccountState,
  ProviderId,
  ToolCategoryId,
  WorkspaceSettings,
} from '../shared/types';
import { ModelSelector } from './ModelSelector';
import type { ActiveModalState } from './ModalsContainer';
import type { WorkspacePage } from './Sidebar';
import { ToolIcon } from './ToolIcon';

interface DashboardViewProps {
  history: GenerationRecord[];
  favoriteToolIds: string[];
  settings: WorkspaceSettings;
  connectedProviders: ProviderAccountState[];
  onChangeDefaultModel: (providerId: ProviderId, modelId: string) => void;
  onToggleFavorite: (toolId: string) => void;
  onQuickPromptSubmit: (toolId: string, prompt: string) => void;
  onOpenTool: (toolId: string) => void;
  onNavigate: (page: WorkspacePage, category?: 'all' | ToolCategoryId) => void;
  onOpenModal: (modal: ActiveModalState) => void;
}

export function DashboardView({
  history,
  favoriteToolIds,
  settings,
  connectedProviders,
  onChangeDefaultModel,
  onToggleFavorite,
  onQuickPromptSubmit,
  onOpenTool,
  onNavigate,
  onOpenModal,
}: DashboardViewProps) {
  const [quickPrompt, setQuickPrompt] = useState('');
  const [quickToolId, setQuickToolId] = useState('ai-writer');
  const prefersReducedMotion = useReducedMotion();

  const featuredTools = AI_TOOLS.filter((t) => t.featured);
  const categories = Object.values(CATEGORY_META);
  const recentItems = history.slice(0, 4);

  const handleQuickSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!quickPrompt.trim()) {
      onOpenTool(quickToolId);
      return;
    }
    onQuickPromptSubmit(quickToolId, quickPrompt.trim());
  };

  return (
    <div className="space-y-10">
      {/* Hero Section */}
      <section className="bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] rounded-2xl p-6 sm:p-8 shadow-2xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-3xl">
            <h1 className="font-serif text-3xl sm:text-4xl font-medium tracking-tight text-[#1F1E1D] dark:text-[#F3F1EA]">
              Your AI Workspace
            </h1>
            <p className="mt-2 text-sm sm:text-base text-[#6B6862] dark:text-[#9F9A90]">
              Everything you need to create, test models, and work smarter across connected AI
              providers.
            </p>
          </div>

          <ModelSelector
            providerId={settings.defaultProvider}
            modelId={settings.defaultModel}
            connectedProviders={connectedProviders}
            onChange={onChangeDefaultModel}
            onOpenApiManager={() => onNavigate('api-manager')}
            align="right"
          />
        </div>

        <form onSubmit={handleQuickSubmit} className="mt-6 space-y-3">
          <label htmlFor="dashboard-quick-prompt" className="sr-only">
            Start a generation prompt
          </label>
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              id="dashboard-quick-prompt"
              type="text"
              value={quickPrompt}
              onChange={(e) => setQuickPrompt(e.target.value)}
              placeholder="Describe what you want to write, summarize, translate, or code..."
              className="flex-1 px-4 py-3 text-sm rounded-xl border border-[#E6E2D8] dark:border-[#2D2B27] bg-[#FAF9F5] dark:bg-[#141413] text-[#1F1E1D] dark:text-[#F3F1EA] focus:outline-none focus:ring-2 focus:ring-[#C25B3A]/40"
            />
            <select
              aria-label="Select tool for quick prompt"
              value={quickToolId}
              onChange={(e) => setQuickToolId(e.target.value)}
              className="px-3.5 py-3 text-sm rounded-xl border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#141413] text-[#1F1E1D] dark:text-[#F3F1EA]"
            >
              {AI_TOOLS.filter((t) => !t.isPdfUpload && !t.isImageTool).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-medium text-white bg-[#C25B3A] hover:bg-[#A94B2D] dark:bg-[#D97757] dark:hover:bg-[#C25B3A] rounded-xl transition-colors whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-4 h-4" />
              {quickPrompt.trim() ? 'Continue in Tool' : 'Open Selected Tool'}
            </button>
          </div>
        </form>

        {/* Quick Actions */}
        <div className="mt-6 pt-5 border-t border-[#E6E2D8] dark:border-[#2D2B27] flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('chat')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] hover:bg-[#FAF9F5] dark:hover:bg-[#272522]"
          >
            <MessageSquare className="w-3.5 h-3.5 text-[#C25B3A] dark:text-[#D97757]" />
            Open AI Chat
          </button>
          <button
            type="button"
            onClick={() => onNavigate('sandbox')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] hover:bg-[#FAF9F5] dark:hover:bg-[#272522]"
          >
            <FlaskConical className="w-3.5 h-3.5 text-[#C25B3A] dark:text-[#D97757]" />
            Open AI Sandbox
          </button>
          <button
            type="button"
            onClick={() => onNavigate('api-manager')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] hover:bg-[#FAF9F5] dark:hover:bg-[#272522]"
          >
            <KeyRound className="w-3.5 h-3.5 text-[#C25B3A] dark:text-[#D97757]" />
            API Manager
          </button>
          <button
            type="button"
            onClick={() => onOpenModal({ type: 'file-upload' })}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] hover:bg-[#FAF9F5] dark:hover:bg-[#272522]"
          >
            <FileUp className="w-3.5 h-3.5 text-[#C25B3A] dark:text-[#D97757]" />
            Summarize PDF
          </button>
          <button
            type="button"
            onClick={() => onNavigate('explore', 'all')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] hover:bg-[#FAF9F5] dark:hover:bg-[#272522]"
          >
            <Compass className="w-3.5 h-3.5 text-[#6B6862]" />
            Explore All 31 Tools
          </button>
        </div>
      </section>

      {/* Featured Tools */}
      <section>
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-display text-lg font-semibold text-[#1F1E1D] dark:text-[#F3F1EA]">
            Featured Tools
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('explore', 'all')}
            className="text-xs font-medium text-[#C25B3A] dark:text-[#D97757] hover:underline"
          >
            View all 31
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {featuredTools.map((tool) => {
            const isFav = favoriteToolIds.includes(tool.id);
            return (
              <motion.div
                key={tool.id}
                whileHover={prefersReducedMotion ? undefined : { y: -2 }}
                className="bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] hover:border-[#C25B3A]/60 rounded-xl p-5 flex flex-col justify-between transition-colors"
              >
                <div>
                  <div className="flex items-start justify-between gap-2 mb-3">
                    <div className="w-9 h-9 rounded-lg bg-[#FAF9F5] dark:bg-[#141413] border border-[#E6E2D8] dark:border-[#2D2B27] flex items-center justify-center text-[#C25B3A] dark:text-[#D97757]">
                      <ToolIcon name={tool.iconName} />
                    </div>
                    <button
                      type="button"
                      onClick={() => onToggleFavorite(tool.id)}
                      aria-label={isFav ? `Unfavorite ${tool.name}` : `Favorite ${tool.name}`}
                      className="p-1.5 rounded-md text-[#6B6862] hover:text-amber-500"
                    >
                      <Star className={`w-4 h-4 ${isFav ? 'fill-amber-400 text-amber-500' : ''}`} />
                    </button>
                  </div>
                  <h3 className="font-display text-sm font-semibold text-[#1F1E1D] dark:text-[#F3F1EA]">
                    {tool.name}
                  </h3>
                  <p className="mt-1.5 text-xs text-[#6B6862] dark:text-[#9F9A90] leading-relaxed">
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
              </motion.div>
            );
          })}
        </div>
      </section>

      {/* Tool Categories */}
      <section>
        <h2 className="font-display text-lg font-semibold text-[#1F1E1D] dark:text-[#F3F1EA] mb-4">
          Browse by Category
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          {categories.map((cat) => {
            const toolsInCat = AI_TOOLS.filter((t) => t.category === cat.id);
            return (
              <motion.button
                key={cat.id}
                type="button"
                whileHover={prefersReducedMotion ? undefined : { y: -2 }}
                onClick={() => onNavigate('explore', cat.id)}
                className="text-left bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] hover:border-[#C25B3A]/70 rounded-xl p-4 transition-colors"
              >
                <p className="font-display text-sm font-semibold text-[#1F1E1D] dark:text-[#F3F1EA]">
                  {cat.label}
                </p>
                <p className="mt-1 font-mono text-xs tabular-nums text-[#6B6862] dark:text-[#9F9A90]">
                  {toolsInCat.length} {toolsInCat.length === 1 ? 'tool' : 'tools'}
                </p>
              </motion.button>
            );
          })}
        </div>
      </section>

      {/* Recent Activity */}
      <section>
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-display text-lg font-semibold text-[#1F1E1D] dark:text-[#F3F1EA]">
            Recent Activity
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('history')}
            className="text-xs font-medium text-[#C25B3A] dark:text-[#D97757] hover:underline"
          >
            View full history
          </button>
        </div>

        <div className="bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] rounded-xl overflow-hidden">
          {recentItems.length === 0 ? (
            <div className="py-10 px-6 text-center">
              <History className="w-7 h-7 text-[#6B6862] mx-auto mb-2.5" />
              <p className="text-sm font-medium text-[#1F1E1D] dark:text-[#F3F1EA]">
                No recent generations yet
              </p>
              <p className="mt-1 text-xs text-[#6B6862] dark:text-[#9F9A90]">
                Run any AI tool or start a chat to record outputs here.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#E6E2D8] dark:divide-[#2D2B27]">
              {recentItems.map((item) => (
                <div
                  key={item.id}
                  className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-[#FAF9F5] dark:hover:bg-[#272522]"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#1F1E1D] dark:text-[#F3F1EA] truncate">
                      {item.savedTitle || item.toolName}
                    </p>
                    <p className="text-xs text-[#6B6862] dark:text-[#9F9A90] truncate mt-0.5">
                      {item.promptPreview}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-mono text-xs tabular-nums text-[#6B6862] hidden sm:inline">
                      {item.modelUsed}
                    </span>
                    <button
                      type="button"
                      onClick={() => onOpenTool(item.toolId)}
                      className="text-xs font-medium text-[#C25B3A] dark:text-[#D97757] hover:underline whitespace-nowrap"
                    >
                      Open Tool
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
