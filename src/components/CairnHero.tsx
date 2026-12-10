import React, { useState } from 'react';

/**
 * Cairn — Single-file responsive landing page hero component.
 *
 * Tailwind & Font Notes:
 * - Uses Tailwind utility classes (v3 or v4).
 * - Include Google Fonts for "Fraunces" (serif display) and "Inter" (body):
 *   https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,500;9..144,600&family=Inter:wght@400;500;600&display=swap
 * - Custom fade-up keyframes and font-family helpers are scoped in the <style> block below
 *   so this file works out of the box with zero Tailwind config edits required.
 */

type PreviewMode = 'Chat' | 'Sandbox' | 'Tools' | 'Compare';

interface CairnHeroProps {
  /** Show or hide the "Trusted by builders at:" row at the bottom of the hero */
  showLogos?: boolean;
  /** Optional callback when "Try it free" is clicked */
  onTryFree?: () => void;
  /** Optional callback when "Sign in" is clicked */
  onSignIn?: () => void;
  /** Optional callback when a preview sidebar or workspace link is clicked */
  onNavigate?: (destination: string) => void;
}

/* -------------------------------------------------------------------------- */
/*                               Inline SVG Icons                             */
/* -------------------------------------------------------------------------- */

function CairnLogoMark({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <rect x="7.5" y="4" width="9" height="4" rx="2" fill="currentColor" opacity="0.95" />
      <rect x="5.5" y="9.5" width="13" height="4.5" rx="2.25" fill="currentColor" opacity="0.8" />
      <rect x="3.5" y="15.5" width="17" height="5" rx="2.5" fill="#d97757" />
    </svg>
  );
}

function ChevronDownIcon({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className}>
      <path
        d="M4 6l4 4 4-4"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function MenuIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path
        d="M4 7h16M4 12h16M4 17h16"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}

function CloseIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path
        d="M6 6l12 12M18 6L6 18"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ArrowUpIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className}>
      <path
        d="M10 15V5m0 0l-4 4m4-4l4 4"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SidebarIcon({ name }: { name: string }) {
  const cls = 'w-4 h-4 shrink-0';
  switch (name) {
    case 'chat':
      return (
        <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={cls}>
          <path
            d="M4 5.5A2.5 2.5 0 016.5 3h7A2.5 2.5 0 0116 5.5v5a2.5 2.5 0 01-2.5 2.5H8l-4 3.5V5.5z"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'tools':
      return (
        <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={cls}>
          <rect x="3" y="3" width="6" height="6" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
          <rect x="11" y="3" width="6" height="6" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
          <rect x="3" y="11" width="6" height="6" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
          <rect x="11" y="11" width="6" height="6" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      );
    case 'sandbox':
      return (
        <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={cls}>
          <path
            d="M7.5 3.5h5M8.5 3.5v4.2L4.7 14.3A1.5 1.5 0 006 16.5h8a1.5 1.5 0 001.3-2.2l-3.8-6.6V3.5"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'models':
      return (
        <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={cls}>
          <rect x="5" y="5" width="10" height="10" rx="2" stroke="currentColor" strokeWidth="1.5" />
          <path
            d="M8 2.5v2M12 2.5v2M8 15.5v2M12 15.5v2M2.5 8h2M2.5 12h2M15.5 8h2M15.5 12h2"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'favorites':
      return (
        <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={cls}>
          <path
            d="M10 3.2l2.1 4.3 4.7.7-3.4 3.3.8 4.7L10 14l-4.2 2.2.8-4.7-3.4-3.3 4.7-.7L10 3.2z"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'api':
      return (
        <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={cls}>
          <circle cx="7" cy="10" r="3" stroke="currentColor" strokeWidth="1.5" />
          <path
            d="M10 10h7m-2.5 0v2.5M17 10v2"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={cls}>
          <circle cx="10" cy="10" r="2.5" stroke="currentColor" strokeWidth="1.5" />
          <path
            d="M10 3.5v2M10 14.5v2M3.5 10h2M14.5 10h2M5.4 5.4l1.4 1.4M13.2 13.2l1.4 1.4M14.6 5.4l-1.4 1.4M6.8 13.2l-1.4 1.4"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      );
  }
}

/* -------------------------------------------------------------------------- */
/*                                Sub-Components                              */
/* -------------------------------------------------------------------------- */

function Navbar({
  onTryFree,
  onSignIn,
}: {
  onTryFree?: () => void;
  onSignIn?: () => void;
}) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [openDropdown, setOpenDropdown] = useState<'features' | 'use-cases' | null>(null);

  const featureItems = [
    { label: 'AI Sandbox', href: '#tools', desc: 'Test prompts side-by-side' },
    { label: '31 AI Tools', href: '#tools', desc: 'Writing, social, and utility workflows' },
    { label: 'API Key Vault', href: '#tools', desc: 'Bring your own provider keys' },
  ];

  const useCaseItems = [
    { label: 'Product & Engineering', href: '#tools', desc: 'Compare models on live specs' },
    { label: 'Content & Marketing', href: '#tools', desc: 'Draft launches in your voice' },
    { label: 'Founders & Teams', href: '#tools', desc: 'One workspace for every workflow' },
  ];

  const scrollToTools = (e: React.MouseEvent<HTMLAnchorElement>) => {
    const target = document.getElementById('tools');
    if (target) {
      e.preventDefault();
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    setOpenDropdown(null);
    setMobileMenuOpen(false);
  };

  return (
    <header className="sticky top-0 z-50 w-full backdrop-blur-md bg-[#0a0905]/55 border-b border-[#f5efe6]/[0.07]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-6">
        {/* Left: Brand Wordmark */}
        <a
          href="#top"
          aria-label="Cairn home"
          className="inline-flex items-center gap-2.5 text-[#f5efe6] whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d97757] rounded-md"
        >
          <CairnLogoMark className="w-5 h-5 text-[#f5efe6]" />
          <span className="cairn-serif text-xl font-medium tracking-tight">Cairn</span>
        </a>

        {/* Center: Desktop Nav Links */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-7 text-sm font-medium text-[#d8cfc2]"
        >
          {/* Features Dropdown */}
          <div
            className="relative"
            onMouseLeave={() => setOpenDropdown((cur) => (cur === 'features' ? null : cur))}
          >
            <button
              type="button"
              aria-expanded={openDropdown === 'features'}
              onClick={() =>
                setOpenDropdown((cur) => (cur === 'features' ? null : 'features'))
              }
              className="inline-flex items-center gap-1 py-2 hover:text-[#f5efe6] transition-colors whitespace-nowrap shrink-0"
            >
              <span>Features</span>
              <ChevronDownIcon className="w-3.5 h-3.5 opacity-75" />
            </button>
            {openDropdown === 'features' && (
              <div className="absolute left-0 top-full pt-2 w-64">
                <div className="rounded-xl bg-[#16110c]/95 backdrop-blur-xl border border-[#f5efe6]/12 p-2 shadow-2xl">
                  {featureItems.map((item) => (
                    <a
                      key={item.label}
                      href={item.href}
                      onClick={scrollToTools}
                      className="block rounded-lg px-3 py-2.5 hover:bg-[#f5efe6]/[0.06] transition-colors"
                    >
                      <div className="text-sm font-medium text-[#f5efe6]">{item.label}</div>
                      <div className="text-xs text-[#a3927d] mt-0.5">{item.desc}</div>
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Use Cases Dropdown */}
          <div
            className="relative"
            onMouseLeave={() => setOpenDropdown((cur) => (cur === 'use-cases' ? null : cur))}
          >
            <button
              type="button"
              aria-expanded={openDropdown === 'use-cases'}
              onClick={() =>
                setOpenDropdown((cur) => (cur === 'use-cases' ? null : 'use-cases'))
              }
              className="inline-flex items-center gap-1 py-2 hover:text-[#f5efe6] transition-colors whitespace-nowrap shrink-0"
            >
              <span>Use cases</span>
              <ChevronDownIcon className="w-3.5 h-3.5 opacity-75" />
            </button>
            {openDropdown === 'use-cases' && (
              <div className="absolute left-0 top-full pt-2 w-64">
                <div className="rounded-xl bg-[#16110c]/95 backdrop-blur-xl border border-[#f5efe6]/12 p-2 shadow-2xl">
                  {useCaseItems.map((item) => (
                    <a
                      key={item.label}
                      href={item.href}
                      onClick={scrollToTools}
                      className="block rounded-lg px-3 py-2.5 hover:bg-[#f5efe6]/[0.06] transition-colors"
                    >
                      <div className="text-sm font-medium text-[#f5efe6]">{item.label}</div>
                      <div className="text-xs text-[#a3927d] mt-0.5">{item.desc}</div>
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>

          <a
            href="#tools"
            onClick={scrollToTools}
            className="py-2 hover:text-[#f5efe6] transition-colors whitespace-nowrap shrink-0"
          >
            Pricing
          </a>
          <a
            href="#tools"
            onClick={scrollToTools}
            className="py-2 hover:text-[#f5efe6] transition-colors whitespace-nowrap shrink-0"
          >
            For teams
          </a>
        </nav>

        {/* Right: Auth & CTA Buttons */}
        <div className="hidden md:flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onSignIn}
            className="px-4 py-2 rounded-full text-sm font-medium text-[#f5efe6] border border-[#f5efe6]/20 hover:border-[#f5efe6]/40 hover:bg-[#f5efe6]/[0.06] hover:-translate-y-0.5 transition-all duration-200 whitespace-nowrap shrink-0"
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={onTryFree}
            className="px-4 py-2 rounded-full text-sm font-medium text-[#1a130d] bg-[#f5efe6] hover:bg-white hover:brightness-105 hover:-translate-y-0.5 shadow-sm transition-all duration-200 whitespace-nowrap shrink-0"
          >
            Try it free
          </button>
        </div>

        {/* Mobile Hamburger Button */}
        <button
          type="button"
          aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={mobileMenuOpen}
          onClick={() => setMobileMenuOpen((open) => !open)}
          className="md:hidden p-2 rounded-lg text-[#f5efe6] border border-[#f5efe6]/15 hover:bg-[#f5efe6]/10 transition-colors"
        >
          {mobileMenuOpen ? <CloseIcon /> : <MenuIcon />}
        </button>
      </div>

      {/* Mobile Menu Drawer */}
      {mobileMenuOpen && (
        <div className="md:hidden border-t border-[#f5efe6]/10 bg-[#120d09]/95 backdrop-blur-xl px-4 py-4 space-y-3">
          <nav aria-label="Mobile navigation" className="flex flex-col space-y-1 text-sm">
            <a
              href="#tools"
              onClick={scrollToTools}
              className="px-3 py-2.5 rounded-lg text-[#f5efe6] hover:bg-[#f5efe6]/[0.06] flex items-center justify-between"
            >
              <span>Features</span>
              <ChevronDownIcon />
            </a>
            <a
              href="#tools"
              onClick={scrollToTools}
              className="px-3 py-2.5 rounded-lg text-[#f5efe6] hover:bg-[#f5efe6]/[0.06] flex items-center justify-between"
            >
              <span>Use cases</span>
              <ChevronDownIcon />
            </a>
            <a
              href="#tools"
              onClick={scrollToTools}
              className="px-3 py-2.5 rounded-lg text-[#d8cfc2] hover:bg-[#f5efe6]/[0.06]"
            >
              Pricing
            </a>
            <a
              href="#tools"
              onClick={scrollToTools}
              className="px-3 py-2.5 rounded-lg text-[#d8cfc2] hover:bg-[#f5efe6]/[0.06]"
            >
              For teams
            </a>
          </nav>
          <div className="pt-2 flex flex-col sm:flex-row gap-2.5 border-t border-[#f5efe6]/10">
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onSignIn?.();
              }}
              className="w-full px-4 py-2.5 rounded-full text-sm font-medium text-[#f5efe6] border border-[#f5efe6]/20 hover:bg-[#f5efe6]/[0.06] transition-colors"
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onTryFree?.();
              }}
              className="w-full px-4 py-2.5 rounded-full text-sm font-medium text-[#1a130d] bg-[#f5efe6] hover:bg-white transition-colors"
            >
              Try it free
            </button>
          </div>
        </div>
      )}
    </header>
  );
}

function Badge({
  text,
  showDot = false,
}: {
  text: string;
  showDot?: boolean;
}) {
  return (
    <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border border-[#f5efe6]/15 bg-[#1a130d]/65 backdrop-blur-sm text-xs sm:text-[13px] font-medium text-[#e7ded1] whitespace-nowrap">
      {showDot && (
        <span
          aria-hidden="true"
          className="w-2 h-2 rounded-full bg-[#d97757] shadow-[0_0_8px_rgba(217,119,87,0.8)] shrink-0"
        />
      )}
      <span>{text}</span>
    </span>
  );
}

function Headline() {
  return (
    <div className="mt-6 text-center">
      <h1
        className="cairn-serif text-[40px] sm:text-6xl lg:text-[72px] font-normal text-[#f5efe6] leading-[1.03] tracking-[-0.03em] mx-auto max-w-4xl cairn-fade-up cairn-delay-1"
        style={{ textWrap: 'balance' }}
      >
        Every AI model.
        <br />
        One workspace.
      </h1>
      <p className="mt-5 text-[17px] sm:text-[19px] leading-relaxed text-[#a3927d] max-w-[560px] mx-auto cairn-fade-up cairn-delay-2">
        Connect your own API keys, test prompts in the AI Sandbox, and run 31 specialised AI tools
        from one clean interface.
      </p>
    </div>
  );
}

function CTAButtons({ onTryFree }: { onTryFree?: () => void }) {
  const handleExploreTools = (e: React.MouseEvent<HTMLAnchorElement>) => {
    const toolsSection = document.getElementById('tools');
    if (toolsSection) {
      e.preventDefault();
      toolsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div className="mt-8 flex flex-col items-center cairn-fade-up cairn-delay-3">
      <div className="flex flex-col sm:flex-row items-center justify-center gap-3.5 w-full sm:w-auto">
        <button
          type="button"
          onClick={onTryFree}
          className="w-full sm:w-auto px-7 py-3.5 rounded-full text-sm sm:text-[15px] font-semibold text-[#1a130d] bg-[#f5efe6] hover:bg-white hover:brightness-105 hover:-translate-y-0.5 shadow-[0_10px_30px_-10px_rgba(217,119,87,0.45)] transition-all duration-200 whitespace-nowrap"
        >
          Try it free
        </button>
        <a
          href="#tools"
          onClick={handleExploreTools}
          className="w-full sm:w-auto text-center px-7 py-3.5 rounded-full text-sm sm:text-[15px] font-medium text-[#f5efe6] border border-[#f5efe6]/20 bg-[#1a130d]/40 hover:border-[#f5efe6]/40 hover:bg-[#f5efe6]/[0.07] hover:-translate-y-0.5 transition-all duration-200 whitespace-nowrap"
        >
          Explore tools
        </a>
      </div>
      <p className="mt-3.5 text-xs sm:text-[13px] text-[#a3927d]/85">
        Bring your own API keys. No credit card needed.
      </p>
    </div>
  );
}

function ModeTabs({
  activeMode,
  onChangeMode,
}: {
  activeMode: PreviewMode;
  onChangeMode: (mode: PreviewMode) => void;
}) {
  const tabs: PreviewMode[] = ['Chat', 'Sandbox', 'Tools', 'Compare'];

  return (
    <div className="mt-10 flex justify-center cairn-fade-up cairn-delay-4 relative z-20">
      <div
        role="tablist"
        aria-label="Workspace preview modes"
        className="inline-flex items-center gap-1 p-1.5 rounded-full bg-[#1a130d]/75 backdrop-blur-xl border border-[#f5efe6]/15 shadow-[0_12px_36px_rgba(0,0,0,0.45)]"
      >
        {tabs.map((tab) => {
          const isActive = activeMode === tab;
          return (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => onChangeMode(tab)}
              className={`px-4 sm:px-5 py-2 rounded-full text-xs sm:text-sm font-medium transition-all duration-200 whitespace-nowrap ${
                isActive
                  ? 'bg-[#0a0905] text-[#f5efe6] border border-[#f5efe6]/15 shadow-inner'
                  : 'text-[#a3927d] hover:text-[#f5efe6]'
              }`}
            >
              {tab}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ProductPreview({
  activeMode,
  onChangeMode,
  onNavigate,
}: {
  activeMode: PreviewMode;
  onChangeMode: (mode: PreviewMode) => void;
  onNavigate?: (destination: string) => void;
}) {
  const [selectedModelChip, setSelectedModelChip] = useState<'Model A' | 'Model B' | 'Model C'>(
    'Model A'
  );
  const [draftPrompt, setDraftPrompt] = useState('');

  const sidebarItems: Array<{
    id: string;
    label: string;
    icon: string;
    badge?: string;
    highlighted?: boolean;
    modeTarget?: PreviewMode;
    route: string;
  }> = [
    { id: 'new-chat', label: 'New Chat', icon: 'chat', highlighted: true, modeTarget: 'Chat', route: 'chat' },
    { id: 'ai-tools', label: 'AI Tools', icon: 'tools', badge: '31', modeTarget: 'Tools', route: 'explore' },
    { id: 'ai-sandbox', label: 'AI Sandbox', icon: 'sandbox', modeTarget: 'Sandbox', route: 'sandbox' },
    { id: 'explore-models', label: 'Explore Models', icon: 'models', badge: '12', modeTarget: 'Compare', route: 'models' },
    { id: 'favorites', label: 'Favorites', icon: 'favorites', route: 'favorites' },
    { id: 'api-manager', label: 'API Manager', icon: 'api', route: 'api-manager' },
    { id: 'settings', label: 'Settings', icon: 'settings', route: 'settings' },
  ];

  const previewCopy: Record<
    PreviewMode,
    {
      header: string;
      userMsg: string;
      reply: string;
      placeholder: string;
    }
  > = {
    Sandbox: {
      header: 'AI Sandbox',
      userMsg: 'Draft a concise product launch announcement.',
      reply:
        'Introducing Cairn — one calm workspace for every AI model you rely on. Connect your own API keys, benchmark prompts side-by-side in the AI Sandbox, and run 31 focused tools without switching tabs.',
      placeholder: 'Test a prompt in AI Sandbox...',
    },
    Chat: {
      header: 'Multi-Model Chat',
      userMsg: 'Draft a concise product launch announcement.',
      reply:
        'Meet Cairn: bring your preferred models into a single fast thread. Switch providers mid-conversation while keeping full context and zero vendor lock-in.',
      placeholder: 'Message your connected model...',
    },
    Tools: {
      header: '31 Specialised AI Tools',
      userMsg: 'Draft a concise product launch announcement.',
      reply:
        'Launch Announcement (Ready to Ship): "Today we are opening Cairn — a unified AI workspace built for teams who bring their own API keys and want 31 purpose-built workflows in one place."',
      placeholder: 'Search or run any of the 31 AI tools...',
    },
    Compare: {
      header: 'Side-by-Side Compare',
      userMsg: 'Draft a concise product launch announcement.',
      reply:
        'Model A (0.42s): Crisp 2-sentence release note · Model B (0.61s): Technical changelog summary · Model C (0.55s): Founder-led social thread.',
      placeholder: 'Compare responses across connected models...',
    },
  };

  const current = previewCopy[activeMode];

  return (
    <div className="relative -mt-4 sm:-mt-5 mx-auto max-w-5xl w-full cairn-fade-up cairn-delay-5">
      {/* Subtle warm backlight behind the window */}
      <div
        aria-hidden="true"
        className="absolute -inset-x-6 -top-4 h-40 rounded-full blur-3xl opacity-35 pointer-events-none"
        style={{
          background:
            'radial-gradient(ellipse at center, rgba(217, 119, 87, 0.45), transparent 70%)',
        }}
      />

      {/* Rounded App Window Frame with bottom gradient fade-out mask */}
      <div
        className="relative rounded-2xl border border-[#f5efe6]/15 bg-[#140f0b] shadow-[0_32px_90px_-16px_rgba(0,0,0,0.85)] overflow-hidden"
        style={{
          WebkitMaskImage:
            'linear-gradient(to bottom, rgba(0,0,0,1) 0%, rgba(0,0,0,1) 74%, rgba(0,0,0,0) 100%)',
          maskImage:
            'linear-gradient(to bottom, rgba(0,0,0,1) 0%, rgba(0,0,0,1) 74%, rgba(0,0,0,0) 100%)',
        }}
      >
        <div className="grid grid-cols-1 md:grid-cols-12 h-[350px] sm:h-[430px] md:h-[460px]">
          {/* Left Sidebar — Warm Cream Panel */}
          <aside
            aria-label="Preview workspace sidebar"
            className="hidden md:flex md:col-span-4 lg:col-span-3 flex-col bg-[#f5efe6] text-[#1f1915] border-r border-[#e5dccf] p-4 text-left"
          >
            {/* Sidebar Brand Header */}
            <div className="flex items-center justify-between px-2 pb-4 mb-2 border-b border-[#e5dccf]">
              <div className="flex items-center gap-2">
                <CairnLogoMark className="w-4 h-4 text-[#1f1915]" />
                <span className="cairn-serif text-base font-semibold tracking-tight text-[#1a130d]">
                  Cairn
                </span>
              </div>
              <span className="text-[11px] font-medium text-[#7b6d5e]">BYOK</span>
            </div>

            {/* Menu Items */}
            <nav className="space-y-1 flex-1">
              {sidebarItems.map((item) => {
                const isModeMatch = item.modeTarget === activeMode;
                const isHighlighted = item.highlighted || isModeMatch;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      if (item.modeTarget) {
                        onChangeMode(item.modeTarget);
                      } else {
                        onNavigate?.(item.route);
                      }
                    }}
                    className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-[13px] font-medium transition-colors ${
                      item.highlighted
                        ? 'bg-[#1a130d] text-[#f5efe6] shadow-sm'
                        : isModeMatch
                          ? 'bg-[#e8dfd2] text-[#1a130d]'
                          : 'text-[#5b4f43] hover:bg-[#ebe3d6] hover:text-[#1a130d]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 truncate">
                      <SidebarIcon name={item.icon} />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.badge && (
                      <span
                        className={`text-[11px] px-1.5 py-0.5 rounded-full tabular-nums ${
                          item.highlighted
                            ? 'bg-[#f5efe6]/15 text-[#f5efe6]'
                            : 'bg-[#e3d9ca] text-[#5b4f43]'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </aside>

          {/* Main Area — Warm Dark Sandbox Canvas */}
          <div className="md:col-span-8 lg:col-span-9 flex flex-col bg-gradient-to-b from-[#17110c] to-[#100c08] text-left">
            {/* Card Header */}
            <div className="px-4 sm:px-6 py-3.5 border-b border-[#f5efe6]/[0.08] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="text-sm font-semibold text-[#f5efe6]">{current.header}</span>
              </div>

              {/* Three Model Chips */}
              <div className="flex items-center gap-1.5" role="group" aria-label="Model chips">
                {(['Model A', 'Model B', 'Model C'] as const).map((chip) => {
                  const selected = selectedModelChip === chip;
                  return (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => setSelectedModelChip(chip)}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors whitespace-nowrap ${
                        selected
                          ? 'bg-[#d97757]/20 border-[#d97757]/55 text-[#f5efe6]'
                          : 'bg-[#1f1812] border-[#f5efe6]/10 text-[#a3927d] hover:text-[#f5efe6]'
                      }`}
                    >
                      {chip}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Conversation Preview Stream */}
            <div className="flex-1 px-4 sm:px-6 py-5 space-y-4 overflow-hidden">
              {/* User Message Bubble */}
              <div className="flex justify-end">
                <div className="max-w-md rounded-2xl rounded-tr-sm bg-[#2a2018] border border-[#f5efe6]/10 px-4 py-2.5 text-xs sm:text-sm text-[#f5efe6] shadow-sm">
                  {current.userMsg}
                </div>
              </div>

              {/* AI Reply Bubble */}
              <div className="flex items-start gap-3 max-w-xl">
                <div className="w-7 h-7 rounded-full bg-[#d97757]/20 border border-[#d97757]/40 flex items-center justify-center shrink-0 mt-0.5">
                  <CairnLogoMark className="w-3.5 h-3.5 text-[#d97757]" />
                </div>
                <div className="rounded-2xl rounded-tl-sm bg-[#1b1510] border border-[#f5efe6]/[0.08] px-4 py-3 text-xs sm:text-sm leading-relaxed text-[#e6ddd0]">
                  <div className="text-[11px] font-medium text-[#d97757] mb-1">
                    {selectedModelChip}
                  </div>
                  <p>
                    {current.reply}
                    <span
                      aria-hidden="true"
                      className="inline-block w-1.5 h-3.5 ml-1 align-middle bg-[#d97757]/80 animate-pulse"
                    />
                  </p>
                </div>
              </div>
            </div>

            {/* Input Bar at Bottom */}
            <div className="px-4 sm:px-6 pb-8 pt-2">
              <div className="flex items-center gap-2 rounded-xl bg-[#1e1712] border border-[#f5efe6]/12 px-3.5 py-2.5">
                <input
                  type="text"
                  value={draftPrompt}
                  onChange={(e) => setDraftPrompt(e.target.value)}
                  placeholder={current.placeholder}
                  aria-label="Preview prompt input"
                  className="flex-1 bg-transparent text-xs sm:text-sm text-[#f5efe6] placeholder-[#a3927d]/70 focus:outline-none min-w-0"
                />
                <button
                  type="button"
                  aria-label="Run prompt in workspace"
                  onClick={() => onNavigate?.(activeMode === 'Tools' ? 'explore' : 'sandbox')}
                  className="w-8 h-8 rounded-lg bg-[#f5efe6] text-[#1a130d] hover:bg-white flex items-center justify-center shrink-0 transition-colors"
                >
                  <ArrowUpIcon className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function TrustedBy() {
  const logos = ['ACME AI', 'NORTHPOINT', 'LUMEN', 'STACKLABS'];

  return (
    <div className="mt-10 sm:mt-12 text-center cairn-fade-up cairn-delay-5">
      <p className="text-xs sm:text-[13px] font-medium text-[#a3927d]/80">
        Trusted by builders at:
      </p>
      <div className="mt-4 flex flex-wrap items-center justify-center gap-x-8 sm:gap-x-12 gap-y-3">
        {logos.map((brand) => (
          <span
            key={brand}
            className="text-xs sm:text-sm font-semibold tracking-[0.2em] text-[#a3927d]/45 select-none"
          >
            {brand}
          </span>
        ))}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                           Default Export Component                         */
/* -------------------------------------------------------------------------- */

export default function CairnHero({
  showLogos = true,
  onTryFree,
  onSignIn,
  onNavigate,
}: CairnHeroProps = {}) {
  const [activeMode, setActiveMode] = useState<PreviewMode>('Sandbox');

  return (
    <div
      id="top"
      className="cairn-body relative min-h-screen overflow-hidden text-[#f5efe6]"
      style={{
        /* Layered CSS radial gradients recreating warm espresso-to-terracotta sunset glow */
        backgroundColor: '#0a0905',
        backgroundImage: [
          'radial-gradient(ellipse 75% 45% at 50% 102%, rgba(217, 119, 87, 0.36) 0%, rgba(217, 119, 87, 0.12) 45%, transparent 75%)',
          'radial-gradient(circle 520px at 6% 78%, rgba(217, 119, 87, 0.22) 0%, rgba(155, 74, 46, 0.08) 45%, transparent 72%)',
          'radial-gradient(circle 520px at 94% 74%, rgba(217, 119, 87, 0.2) 0%, rgba(155, 74, 46, 0.07) 45%, transparent 72%)',
          'radial-gradient(ellipse 80% 60% at 50% 0%, rgba(26, 19, 13, 0.95) 0%, rgba(10, 9, 5, 1) 78%)',
        ].join(', '),
      }}
    >
      {/* Scoped Typography & Staggered Fade-Up Keyframes */}
      <style>{`
        .cairn-body {
          font-family: 'Inter', system-ui, -apple-system, sans-serif;
        }
        .cairn-serif {
          font-family: 'Fraunces', Georgia, serif;
        }
        @keyframes cairnFadeUp {
          from {
            opacity: 0;
            transform: translateY(16px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }
        .cairn-fade-up {
          animation: cairnFadeUp 0.65s cubic-bezier(0.16, 1, 0.3, 1) both;
        }
        .cairn-delay-1 { animation-delay: 0.06s; }
        .cairn-delay-2 { animation-delay: 0.14s; }
        .cairn-delay-3 { animation-delay: 0.22s; }
        .cairn-delay-4 { animation-delay: 0.30s; }
        .cairn-delay-5 { animation-delay: 0.38s; }
        @media (prefers-reduced-motion: reduce) {
          .cairn-fade-up {
            animation: none;
          }
        }
      `}</style>

      {/* Sticky Transparent Top Navbar */}
      <Navbar onTryFree={onTryFree} onSignIn={onSignIn} />

      {/* Centered Hero Content */}
      <main>
        <section
          aria-label="Cairn workspace hero"
          className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-12 sm:pt-16 pb-16 sm:pb-20 text-center"
        >
          {/* Two Outlined Pill Badges */}
          <div className="flex flex-wrap items-center justify-center gap-2.5 cairn-fade-up">
            <Badge text="Built for multiple AI models" showDot />
            <Badge text="31 AI tools in one place" />
          </div>

          {/* Serif Display Headline & Muted Beige Subheadline */}
          <Headline />

          {/* Primary & Secondary CTA Buttons + BYOK Note */}
          <CTAButtons onTryFree={onTryFree} />

          {/* Floating Segmented Pill Mode Selector */}
          <ModeTabs activeMode={activeMode} onChangeMode={setActiveMode} />

          {/* Overlapping App Preview Window with Bottom Fade Mask */}
          <ProductPreview
            activeMode={activeMode}
            onChangeMode={setActiveMode}
            onNavigate={onNavigate}
          />

          {/* Optional Trusted-By Logo Strip */}
          {showLogos && <TrustedBy />}
        </section>
      </main>
    </div>
  );
}
