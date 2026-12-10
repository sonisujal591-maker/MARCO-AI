import { motion, useReducedMotion } from 'motion/react';
import { ArrowRight, KeyRound, ShieldCheck } from 'lucide-react';
import { AI_TOOLS, CATEGORY_META } from '../shared/tools';
import type { ProviderAccountState, ToolCategoryId } from '../shared/types';
import CairnHero from './CairnHero';
import type { ActiveModalState } from './ModalsContainer';
import { ProviderLogo } from './ProviderLogo';
import type { WorkspacePage } from './Sidebar';
import { ToolIcon } from './ToolIcon';

interface LandingViewProps {
  connectedProviders?: ProviderAccountState[];
  onEnterWorkspace: (page: WorkspacePage, category?: 'all' | ToolCategoryId) => void;
  onOpenTool: (toolId: string) => void;
  onOpenModal: (modal: ActiveModalState) => void;
}

export function LandingView({
  connectedProviders = [],
  onEnterWorkspace,
  onOpenTool,
  onOpenModal,
}: LandingViewProps) {
  const prefersReducedMotion = useReducedMotion();

  const featuredTools = AI_TOOLS.filter((t) => t.featured).slice(0, 6);
  const categories = Object.values(CATEGORY_META);

  return (
    <div className="min-h-screen bg-[#0a0905] text-[#f5efe6] relative overflow-x-clip">
      <CairnHero
        showLogos={true}
        onTryFree={() => onEnterWorkspace('dashboard')}
        onSignIn={() => onOpenModal({ type: 'login' })}
        onNavigate={(destination) => onEnterWorkspace(destination as WorkspacePage)}
      />

      {/* Connected Provider Ecosystem Bar — STRICTLY connected providers only */}
      <section className="border-t border-[#f5efe6]/[0.08] bg-[#0e0b07] py-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          {connectedProviders.length > 0 ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
                <p className="text-xs font-medium uppercase tracking-wider text-[#a3927d]">
                  Connected AI Providers ({connectedProviders.length})
                </p>
                <button
                  type="button"
                  onClick={() => onEnterWorkspace('api-manager')}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#d97757] hover:underline"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  Manage Keys in API Manager
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
                {connectedProviders.map((provider) => (
                  <button
                    key={provider.providerId}
                    type="button"
                    onClick={() => onEnterWorkspace('api-manager')}
                    className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-[#16110c] border border-[#f5efe6]/10 hover:border-[#d97757]/60 transition-colors text-left"
                  >
                    <ProviderLogo
                      providerId={provider.providerId}
                      className="w-4 h-4 text-[#d97757] shrink-0"
                    />
                    <span className="text-xs font-medium text-[#f5efe6] truncate">
                      {provider.providerLabel || provider.providerId}
                    </span>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-[#16110c] border border-[#f5efe6]/10 px-5 py-4">
              <div>
                <p className="text-sm font-medium text-[#f5efe6]">
                  Connect an AI provider API key to activate models
                </p>
                <p className="text-xs text-[#a3927d] mt-0.5">
                  Paste a single API key in API Manager to verify and unlock live AI tools, chat,
                  and sandbox testing.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onEnterWorkspace('api-manager')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#1a130d] bg-[#f5efe6] hover:bg-white rounded-full transition-colors whitespace-nowrap shrink-0"
              >
                <KeyRound className="w-3.5 h-3.5" />
                Connect AI API
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Tool Suites Anchor Section (#tools) */}
      <section
        id="tools"
        className="py-16 border-t border-[#f5efe6]/[0.08] bg-[#0a0905] scroll-mt-16"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-end justify-between gap-4 mb-10">
            <div>
              <h2 className="font-serif text-3xl font-medium tracking-tight text-[#f5efe6]">
                Five focused tool suites
              </h2>
              <p className="mt-2 text-sm text-[#a3927d]">
                Run any writing, social, productivity, or utility tool with your chosen provider and
                model.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onEnterWorkspace('explore', 'all')}
              className="text-sm font-medium text-[#d97757] hover:underline"
            >
              Browse full directory
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {categories.map((cat, idx) => {
              const count = AI_TOOLS.filter((t) => t.category === cat.id).length;
              return (
                <motion.button
                  key={cat.id}
                  type="button"
                  whileHover={prefersReducedMotion ? undefined : { y: -2 }}
                  onClick={() => onEnterWorkspace('explore', cat.id)}
                  className="text-left bg-[#140f0b] border border-[#f5efe6]/10 hover:border-[#d97757]/60 rounded-xl p-6 transition-colors flex flex-col justify-between"
                >
                  <div>
                    <p className="text-xs text-[#a3927d] mb-2 tabular-nums">
                      {String(idx + 1).padStart(2, '0')}. {count} {count === 1 ? 'tool' : 'tools'}
                    </p>
                    <h3 className="font-display text-lg font-semibold text-[#f5efe6]">
                      {cat.label}
                    </h3>
                    <p className="mt-2 text-sm text-[#a3927d] leading-relaxed">
                      {cat.description}
                    </p>
                  </div>
                  <span className="mt-5 inline-flex items-center gap-1.5 text-xs font-medium text-[#d97757]">
                    Open {cat.label}
                    <ArrowRight className="w-3.5 h-3.5" />
                  </span>
                </motion.button>
              );
            })}

            <div className="bg-[#140f0b] border border-[#f5efe6]/10 rounded-xl p-6 flex flex-col justify-between">
              <div>
                <div className="flex items-center gap-2 text-xs text-[#a3927d] mb-2">
                  <ShieldCheck className="w-4 h-4 text-[#d97757]" />
                  <span>Encrypted Key Vault</span>
                </div>
                <h3 className="font-display text-lg font-semibold text-[#f5efe6]">
                  Server-Isolated Credentials
                </h3>
                <p className="mt-2 text-sm text-[#a3927d] leading-relaxed">
                  All provider keys stay encrypted on the server or in memory-only sessions—never
                  stored in browser storage or returned to the UI.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onEnterWorkspace('api-manager')}
                className="mt-5 self-start text-xs font-medium text-[#d97757] hover:underline"
              >
                Open API Manager
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Featured Tools Preview */}
      <section className="py-16 border-t border-[#f5efe6]/[0.08] bg-[#0e0b07]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <h2 className="font-serif text-3xl font-medium tracking-tight text-[#f5efe6] mb-8">
            Popular workspaces
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {featuredTools.map((tool) => (
              <motion.button
                key={tool.id}
                type="button"
                whileHover={prefersReducedMotion ? undefined : { y: -2 }}
                onClick={() => onOpenTool(tool.id)}
                className="text-left bg-[#140f0b] border border-[#f5efe6]/10 hover:border-[#d97757]/60 rounded-xl p-5 transition-colors"
              >
                <div className="flex items-center gap-3 mb-3">
                  <div className="w-9 h-9 rounded-lg bg-[#1d1610] border border-[#f5efe6]/10 flex items-center justify-center text-[#d97757]">
                    <ToolIcon name={tool.iconName} />
                  </div>
                  <div>
                    <h3 className="font-display text-sm font-semibold text-[#f5efe6]">
                      {tool.name}
                    </h3>
                    <p className="text-xs text-[#a3927d]">{CATEGORY_META[tool.category].label}</p>
                  </div>
                </div>
                <p className="text-sm text-[#a3927d] leading-relaxed">{tool.shortDescription}</p>
              </motion.button>
            ))}
          </div>
        </div>
      </section>

      <footer className="border-t border-[#f5efe6]/[0.08] py-8 bg-[#0a0905]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#a3927d]">
          <span>Cairn · Multi-Model AI Workspace</span>
          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => onOpenModal({ type: 'login' })}
              className="hover:text-[#f5efe6] transition-colors"
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => onEnterWorkspace('sandbox')}
              className="hover:text-[#f5efe6] transition-colors"
            >
              AI Sandbox
            </button>
            <button
              type="button"
              onClick={() => onEnterWorkspace('api-manager')}
              className="hover:text-[#f5efe6] transition-colors"
            >
              API Manager
            </button>
            <button
              type="button"
              onClick={() => onEnterWorkspace('settings')}
              className="hover:text-[#f5efe6] transition-colors"
            >
              Settings
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
