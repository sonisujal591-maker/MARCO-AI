import { ArrowRight, Search, Star } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { CATEGORY_META, filterTools } from '../shared/tools';
import type { ToolCategoryId } from '../shared/types';
import { ToolIcon } from './ToolIcon';

interface ExploreToolsViewProps {
  activeCategory: 'all' | ToolCategoryId;
  searchQuery: string;
  favoriteToolIds: string[];
  onCategoryChange: (cat: 'all' | ToolCategoryId) => void;
  onSearchChange: (q: string) => void;
  onToggleFavorite: (toolId: string) => void;
  onOpenTool: (toolId: string) => void;
}

export function ExploreToolsView({
  activeCategory,
  searchQuery,
  favoriteToolIds,
  onCategoryChange,
  onSearchChange,
  onToggleFavorite,
  onOpenTool,
}: ExploreToolsViewProps) {
  const filtered = filterTools(activeCategory, searchQuery);
  const prefersReducedMotion = useReducedMotion();

  const tabs: Array<{ id: 'all' | ToolCategoryId; label: string }> = [
    { id: 'all', label: 'All Tools (31)' },
    { id: 'writing', label: 'AI Writing' },
    { id: 'social', label: 'Social Media' },
    { id: 'productivity', label: 'Productivity' },
    { id: 'utilities', label: 'AI Utilities' },
    { id: 'image', label: 'Image Generator' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-serif text-3xl font-medium tracking-tight text-[#1F1E1D] dark:text-[#F3F1EA]">
            {activeCategory === 'all' ? 'Explore AI Tools' : CATEGORY_META[activeCategory].label}
          </h1>
          <p className="mt-1 text-sm text-[#6B6862] dark:text-[#9F9A90]">
            {activeCategory === 'all'
              ? 'Select any specialized workspace below to generate, rewrite, summarize, translate, or chat.'
              : CATEGORY_META[activeCategory].description}
          </p>
        </div>

        <div className="relative w-full sm:w-72">
          <Search
            className="w-4 h-4 text-[#6B6862] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <label htmlFor="explore-search" className="sr-only">
            Filter tools
          </label>
          <input
            id="explore-search"
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Filter tools by keyword..."
            className="w-full pl-9 pr-3.5 py-2 text-sm rounded-xl border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#1F1E1C] focus:outline-none focus:ring-2 focus:ring-[#C25B3A]/40"
          />
        </div>
      </div>

      {/* Category Filter Tabs */}
      <div
        role="group"
        aria-label="Filter tools by category"
        className="flex items-center gap-1.5 overflow-x-auto pb-1"
      >
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => onCategoryChange(tab.id)}
            className={`px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
              activeCategory === tab.id
                ? 'bg-[#C25B3A] dark:bg-[#D97757] text-white'
                : 'bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] text-[#6B6862] dark:text-[#9F9A90] hover:text-[#1F1E1D] dark:hover:text-[#F3F1EA]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div className="bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] rounded-xl py-16 px-6 text-center">
          <p className="text-base font-semibold">No AI tools match "{searchQuery}"</p>
          <p className="mt-1 text-sm text-[#6B6862] dark:text-[#9F9A90]">
            Clear your search or switch to All Tools to view every workspace.
          </p>
          <button
            type="button"
            onClick={() => {
              onSearchChange('');
              onCategoryChange('all');
            }}
            className="mt-5 px-4 py-2 text-xs font-medium text-white bg-[#C25B3A] dark:bg-[#D97757] rounded-lg"
          >
            Show All 31 Tools
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((tool) => {
            const isFav = favoriteToolIds.includes(tool.id);
            return (
              <motion.article
                key={tool.id}
                whileHover={prefersReducedMotion ? undefined : { y: -2 }}
                className="bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] hover:border-[#C25B3A]/70 rounded-xl p-5 flex flex-col justify-between transition-colors"
              >
                <div>
                  <div className="flex items-start justify-between gap-2 mb-3">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-lg bg-[#FAF9F5] dark:bg-[#141413] border border-[#E6E2D8] dark:border-[#2D2B27] flex items-center justify-center text-[#C25B3A] dark:text-[#D97757] shrink-0">
                        <ToolIcon name={tool.iconName} />
                      </div>
                      <div>
                        <h2 className="font-display text-sm font-semibold text-[#1F1E1D] dark:text-[#F3F1EA]">
                          {tool.name}
                        </h2>
                        <p className="text-xs text-[#6B6862] dark:text-[#9F9A90]">
                          {CATEGORY_META[tool.category].label}
                        </p>
                      </div>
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
                  <p className="text-sm text-[#6B6862] dark:text-[#9F9A90] leading-relaxed">
                    {tool.shortDescription}
                  </p>
                </div>

                <div className="mt-5 pt-4 border-t border-[#E6E2D8] dark:border-[#2D2B27] flex items-center justify-between">
                  <span className="text-xs text-[#6B6862] dark:text-[#9F9A90]">
                    {tool.isChatWorkspace
                      ? 'Streaming Chat'
                      : tool.isPdfUpload
                        ? 'Gemini PDF'
                        : tool.isImageTool
                          ? 'Paid Image Model'
                          : 'Multi-Model'}
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenTool(tool.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#C25B3A] hover:bg-[#A94B2D] dark:bg-[#D97757] dark:hover:bg-[#C25B3A] rounded-lg transition-colors"
                  >
                    Launch
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </motion.article>
            );
          })}
        </div>
      )}
    </div>
  );
}
