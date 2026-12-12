import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Bot,
  Check,
  ChevronDown,
  Code2,
  Cpu,
  FileText,
  Globe,
  ImageIcon,
  KeyRound,
  Layers,
  Lock,
  LogOut,
  Menu,
  MessageSquare,
  Search,
  ShieldCheck,
  Sparkles,
  SplitSquareHorizontal,
  UserCheck,
  X,
  Zap,
} from 'lucide-react';
import { PLANS, type BillingCycle } from '../../shared/plans';
import type { LlmProviderId, UserPublic } from '../../shared/types';
import { Logo } from './Logo';
import { MarcoLogo } from './MarcoLogo';
import { ProviderLogo } from './ProviderLogo';

interface HeroProps {
  currentUser: UserPublic | null;
  onStartChat: (preferredProviderId?: LlmProviderId) => void;
  onOpenPricing: () => void;
  onOpenSignIn: (mode?: 'login' | 'signup') => void;
  onLogout: () => void;
}

const PROVIDERS: Array<{ id: LlmProviderId; label: string; tagline: string }> = [
  { id: 'groq', label: 'Groq', tagline: 'Ultra-low latency inference' },
  { id: 'openai', label: 'OpenAI', tagline: 'GPT reasoning & vision' },
  { id: 'anthropic', label: 'Anthropic', tagline: 'Claude deep synthesis' },
  { id: 'gemini', label: 'Google Gemini', tagline: 'Multimodal intelligence' },
];

const FAQ_ITEMS = [
  {
    q: 'How does MARCO AI work?',
    a: 'MARCO AI unifies leading models from Groq, OpenAI, Anthropic, and Google Gemini inside one dark glass workspace. Sign in once, connect your preferred models or server providers, and stream answers, compare outputs, analyze files, and build live code artifacts.',
  },
  {
    q: 'Do I need an account to start chatting?',
    a: 'Yes. All AI chat, image generation, web search, and workspace history routes are authenticated and protected so your conversations, projects, prompt templates, and billing state stay strictly private to your account.',
  },
  {
    q: 'What authentication methods are supported?',
    a: 'You can sign up and sign in with Email + Password, Email OTP, Mobile Number + Password, Mobile SMS OTP (with country code), or Google Sign-In when configured on the server.',
  },
  {
    q: 'How are my chats and API keys secured?',
    a: 'Passwords are hashed with bcrypt, session cookies are HttpOnly and verified server-side, workspace data is strictly scoped to your authenticated user ID, and any BYOK provider keys you add are encrypted in browser IndexedDB using AES-GCM.',
  },
  {
    q: 'Who created MARCO AI?',
    a: 'MARCO AI was created and developed by Sujal Soni, an NSDC-Certified Designer, AI Application Developer, Website Developer, UI/UX Designer, and Graphic Designer.',
  },
];

export const Hero: React.FC<HeroProps> = ({
  currentUser,
  onStartChat,
  onOpenPricing,
  onOpenSignIn,
  onLogout,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('monthly');
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);
  const [previewTab, setPreviewTab] = useState<'chat' | 'compare' | 'artifacts'>('chat');
  const [providerStatuses, setProviderStatuses] = useState<
    Array<{ provider: string; configured: boolean; ok: boolean; error: string | null }>
  >([]);

  useEffect(() => {
    fetch('/api/providers/status')
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data.providers)) {
          setProviderStatuses(data.providers);
        }
      })
      .catch(() => {});
  }, []);

  const getStatusBadge = (providerId: string) => {
    const st = providerStatuses.find((s) => s.provider === providerId);
    if (!st || !st.configured) {
      return (
        <span
          title="Not configured (add API key in server environment)"
          className="w-2.5 h-2.5 rounded-full bg-slate-500/50 shrink-0 inline-block"
        />
      );
    }
    if (st.ok) {
      return (
        <span
          title="Operational and connected"
          className="w-2.5 h-2.5 rounded-full bg-emerald-400 shrink-0 inline-block animate-pulse"
        />
      );
    }
    return (
      <span
        title={st.error || 'Configuration error'}
        className="w-2.5 h-2.5 rounded-full bg-amber-400 shrink-0 inline-block"
      />
    );
  };

  const scrollToSection = (id: string) => {
    setMobileMenuOpen(false);
    const el = document.getElementById(id);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const userDisplay = currentUser?.name?.trim() || currentUser?.email || '';
  const userInitial = userDisplay ? userDisplay[0].toUpperCase() : 'M';

  return (
    <div className="relative min-h-screen w-full overflow-x-hidden bg-[#050507] text-[#F5F6FA] flex flex-col">
      {/* Top COSMOQ ambient lighting: warm orange-amber left + electric blue-cyan right */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[820px] overflow-hidden"
      >
        <div className="marco-starfield absolute inset-0 opacity-55" />
        <div className="marco-aurora-beam marco-hero-beams absolute -inset-x-16 -top-12 h-[720px] blur-2xl opacity-90" />
        <div className="absolute inset-x-0 top-0 h-[560px] bg-[radial-gradient(ellipse_55%_45%_at_26%_14%,rgba(245,130,62,0.22),transparent_72%),radial-gradient(ellipse_55%_45%_at_76%_16%,rgba(37,99,235,0.22),transparent_72%)]" />
      </div>

      {/* SECTION 0: Floating Glass Navigation */}
      <header className="sticky top-0 z-40 w-full px-4 sm:px-8 py-3.5 backdrop-blur-xl bg-[#050507]/70 border-b border-white/[0.06]">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => scrollToSection('hero-top')}
            className="inline-flex items-center whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#FF7A4D] rounded-lg"
          >
            <Logo variant="full" height={36} className="h-[28px] sm:h-[36px] w-auto" />
          </button>

          <nav
            aria-label="Primary navigation"
            className="hidden lg:flex items-center gap-6 rounded-full border border-white/[0.09] bg-[#0B0D14]/80 backdrop-blur-xl px-6 py-2 text-xs font-medium text-[#A9B3C9] shadow-[0_12px_36px_-16px_rgba(0,0,0,0.85)]"
          >
            <button
              type="button"
              onClick={() => scrollToSection('hero-top')}
              className="hover:text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              Home
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('hero-capabilities')}
              className="hover:text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              AI Features
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('hero-tools')}
              className="hover:text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              Solutions
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('hero-about')}
              className="hover:text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              About
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('hero-pricing')}
              className="hover:text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              Pricing
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('hero-contact')}
              className="hover:text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              Contact
            </button>
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            {currentUser ? (
              <div className="hidden sm:flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onStartChat()}
                  className="marco-gradient-border inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-medium text-[#F5F6FA] hover:-translate-y-0.5 transition-transform cursor-pointer whitespace-nowrap"
                  style={{ '--marco-btn-bg': '#0A0C12' } as React.CSSProperties}
                >
                  <span className="w-5 h-5 rounded-full marco-cta-gradient text-white text-[10px] font-bold inline-flex items-center justify-center shrink-0">
                    {userInitial}
                  </span>
                  <span className="max-w-[130px] truncate">{userDisplay}</span>
                </button>
                <button
                  type="button"
                  onClick={onLogout}
                  title="Logout"
                  aria-label="Logout"
                  className="p-2 rounded-full border border-white/10 bg-[#0D0F16]/80 text-[#909BB3] hover:text-red-400 hover:border-red-400/40 transition-colors cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <div className="hidden sm:flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onOpenSignIn('login')}
                  className="rounded-full border border-white/12 bg-white/[0.03] hover:bg-white/[0.08] px-4 py-2 text-xs font-medium text-[#E4E8F2] transition-colors cursor-pointer"
                >
                  Login
                </button>
                <button
                  type="button"
                  onClick={() => onOpenSignIn('signup')}
                  className="marco-gradient-border rounded-full px-5 py-2 text-xs font-semibold text-white hover:-translate-y-0.5 transition-transform cursor-pointer"
                  style={{ '--marco-btn-bg': '#0A0C12' } as React.CSSProperties}
                >
                  Get Started
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label={mobileMenuOpen ? 'Close navigation' : 'Open navigation'}
              aria-expanded={mobileMenuOpen}
              className="lg:hidden inline-flex items-center justify-center w-10 h-10 rounded-full border border-white/12 bg-[#0D0F16]/85 text-[#F5F6FA] hover:border-[#E8805A]/60 transition-colors cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="lg:hidden mt-3 max-w-6xl mx-auto rounded-2xl border border-white/10 bg-[#0A0C12]/95 backdrop-blur-xl p-4 space-y-1.5 shadow-2xl">
            {[
              ['Home', 'hero-top'],
              ['AI Features', 'hero-capabilities'],
              ['Solutions', 'hero-tools'],
              ['About', 'hero-about'],
              ['Pricing', 'hero-pricing'],
              ['Contact', 'hero-contact'],
            ].map(([label, target]) => (
              <button
                key={target}
                type="button"
                onClick={() => scrollToSection(target)}
                className="w-full text-left px-3 py-2 rounded-xl text-xs font-medium text-[#D5DCEA] hover:bg-white/[0.05] cursor-pointer"
              >
                {label}
              </button>
            ))}
            <div className="pt-2 border-t border-white/[0.08] flex items-center gap-2">
              {currentUser ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      onStartChat();
                    }}
                    className="flex-1 rounded-full marco-cta-gradient py-2 text-xs font-semibold text-white cursor-pointer"
                  >
                    Open Studio
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      onLogout();
                    }}
                    className="rounded-full border border-white/15 px-3.5 py-2 text-xs font-medium text-red-300 cursor-pointer"
                  >
                    Logout
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      onOpenSignIn('login');
                    }}
                    className="flex-1 rounded-full border border-white/15 py-2 text-xs font-medium text-[#F5F6FA] cursor-pointer"
                  >
                    Login
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      onOpenSignIn('signup');
                    }}
                    className="flex-1 rounded-full marco-cta-gradient py-2 text-xs font-semibold text-white cursor-pointer"
                  >
                    Get Started
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </header>

      <main className="relative z-10 flex-1">
        {/* SECTION 1: HERO SECTION */}
        <section id="hero-top" className="px-4 sm:px-8 pt-12 sm:pt-18 pb-16">
          <div className="max-w-6xl mx-auto flex flex-col items-center text-center">
            <div className="marco-stagger-fade inline-flex items-center gap-2 rounded-full border border-white/[0.1] bg-white/[0.04] px-4 py-1 text-[11px] font-semibold tracking-[0.24em] uppercase text-[#F4BE88] mb-5">
              <Sparkles className="w-3.5 h-3.5 text-[#E8805A]" />
              <span>NEXT-GENERATION AI ASSISTANT</span>
            </div>

            <h1 className="marco-stagger-fade max-w-4xl text-[40px] sm:text-6xl lg:text-[72px] font-bold tracking-[-0.03em] leading-[1.03] text-[#F5F6FA] text-balance">
              Meet MARCO AI.
              <span className="block mt-1 bg-gradient-to-r from-[#FF7A4D] to-[#6CC8F5] bg-clip-text text-transparent">
                Intelligence Beyond Limits.
              </span>
            </h1>

            <p className="marco-stagger-fade mt-5 max-w-2xl text-sm sm:text-base text-[#909BB3] leading-relaxed">
              Your intelligent AI workspace for thinking, creating, researching and getting things
              done — across Groq, OpenAI, Anthropic, and Google Gemini.
            </p>

            <div className="marco-stagger-fade mt-8 w-full sm:w-auto flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3.5">
              <button
                type="button"
                onClick={() => onStartChat()}
                className="marco-cta-gradient marco-cta-glow inline-flex items-center justify-center gap-2 rounded-full px-7 py-3.5 text-sm font-semibold text-white shadow-[0_12px_32px_-8px_rgba(232,128,90,0.65)] cursor-pointer"
              >
                <span>Start Chatting</span>
                <ArrowRight className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => scrollToSection('hero-capabilities')}
                className="inline-flex items-center justify-center rounded-full border border-white/15 bg-white/[0.03] hover:bg-white/[0.08] hover:border-white/30 px-7 py-3.5 text-sm font-medium text-[#E4E8F2] transition-colors cursor-pointer"
              >
                Explore Features
              </button>
            </div>

            {/* Interactive Provider Strip */}
            <div className="mt-8 flex flex-wrap items-center justify-center gap-2.5">
              {PROVIDERS.map((prov) => (
                <button
                  key={prov.id}
                  type="button"
                  onClick={() => onStartChat(prov.id)}
                  className="inline-flex items-center gap-2 rounded-full border border-white/[0.09] bg-[#0B0D14]/85 backdrop-blur-md px-4 py-1.5 text-xs font-medium text-[#D5DCEA] hover:border-[#E8805A]/60 hover:text-white transition-colors cursor-pointer"
                >
                  <ProviderLogo providerId={prov.id} className="w-3.5 h-3.5 text-[#E8805A]" />
                  <span>{prov.label}</span>
                  {getStatusBadge(prov.id)}
                </button>
              ))}
            </div>

            {/* COSMOQ-Style Workspace Dashboard Preview */}
            <div className="mt-12 w-full max-w-5xl relative">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -inset-x-8 -top-6 -bottom-6 rounded-[36px] bg-[radial-gradient(ellipse_at_28%_0%,rgba(245,130,62,0.22),transparent_58%),radial-gradient(ellipse_at_75%_10%,rgba(37,99,235,0.24),transparent_60%)] blur-2xl"
              />
              <div className="relative rounded-[24px] border border-white/[0.11] bg-[#090B11]/95 backdrop-blur-xl shadow-[0_32px_80px_-28px_rgba(0,0,0,0.98)] overflow-hidden text-left">
                {/* Preview Window Bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-white/[0.07] bg-[#0D0F18]/80">
                  <div className="flex items-center gap-2.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#E8805A]/80" />
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-300/70" />
                    <span className="w-2.5 h-2.5 rounded-full bg-sky-400/80" />
                    <span className="ml-2 text-xs font-medium text-[#CBD4E6]">
                      MARCO AI Studio · Protected Workspace
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-black/40 p-1 text-[11px]">
                    {(
                      [
                        ['chat', 'Multi-Model Chat'],
                        ['compare', 'Side-by-Side Compare'],
                        ['artifacts', 'Live Artifacts'],
                      ] as const
                    ).map(([tabKey, label]) => (
                      <button
                        key={tabKey}
                        type="button"
                        onClick={() => setPreviewTab(tabKey)}
                        className={`rounded-full px-3 py-1 transition-colors cursor-pointer ${
                          previewTab === tabKey
                            ? 'bg-gradient-to-r from-[#E8805A] to-[#2563EB] text-white font-semibold'
                            : 'text-[#909BB3] hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Preview Body */}
                <div className="grid grid-cols-1 md:grid-cols-12 min-h-[270px]">
                  <div className="md:col-span-4 border-b md:border-b-0 md:border-r border-white/[0.07] p-4 space-y-3 bg-[#07080D]/80">
                    <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-[#6E7A94]">
                      <span>Active Providers</span>
                      <span className="text-emerald-400">Encrypted</span>
                    </div>
                    {PROVIDERS.map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-xs"
                      >
                        <div className="flex items-center gap-2">
                          <ProviderLogo providerId={p.id} className="w-3.5 h-3.5 text-[#E8805A]" />
                          <span className="font-medium text-[#E5E8F0]">{p.label}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] text-[#7E89A3]">{p.tagline}</span>
                          {getStatusBadge(p.id)}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="md:col-span-8 p-5 flex flex-col justify-between space-y-4">
                    {previewTab === 'chat' && (
                      <div className="space-y-3">
                        <div className="ml-auto max-w-md rounded-2xl bg-gradient-to-r from-[#E8805A]/20 to-[#E8805A]/10 border border-[#E8805A]/30 px-4 py-2.5 text-xs text-[#F5F6FA]">
                          Analyze our product launch architecture and outline the security model.
                        </div>
                        <div className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-4 space-y-2">
                          <div className="flex items-center justify-between text-[11px] text-[#909BB3]">
                            <span className="font-semibold text-[#38BDF8]">
                              Claude Sonnet · Streamed in 420ms
                            </span>
                            <span>Zero server payload logging</span>
                          </div>
                          <p className="text-xs text-[#D5DCEA] leading-relaxed">
                            1. Enforce HttpOnly server-verified sessions on all AI and workspace APIs.
                            2. Stream token responses directly via SSE without buffering payloads.
                            3. Encrypt user BYOK keys client-side with AES-GCM.
                          </p>
                        </div>
                      </div>
                    )}

                    {previewTab === 'compare' && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="rounded-2xl border border-[#E8805A]/30 bg-white/[0.02] p-3.5 space-y-1.5">
                          <div className="text-[11px] font-semibold text-[#F4BE88]">
                            Groq · Llama 3.3 70B
                          </div>
                          <p className="text-xs text-[#CBD4E6] leading-relaxed">
                            Ultra-fast response with concise numbered action steps and latency telemetry.
                          </p>
                        </div>
                        <div className="rounded-2xl border border-sky-500/30 bg-white/[0.02] p-3.5 space-y-1.5">
                          <div className="text-[11px] font-semibold text-[#38BDF8]">
                            Gemini 2.5 Flash
                          </div>
                          <p className="text-xs text-[#CBD4E6] leading-relaxed">
                            Structured architectural synthesis with multimodal context and citations.
                          </p>
                        </div>
                      </div>
                    )}

                    {previewTab === 'artifacts' && (
                      <div className="rounded-2xl border border-white/[0.08] bg-[#05060A] p-4 font-mono-code text-[11px] text-[#CBD4E6] space-y-1.5">
                        <div className="flex items-center justify-between text-[#38BDF8] pb-1 border-b border-white/[0.06]">
                          <span>Interactive Artifact · React / HTML / Python</span>
                          <span>Live Sandbox Ready</span>
                        </div>
                        <pre className="overflow-x-auto text-[#F4BE88]">
{`export function IntelligenceMeter({ latencyMs = 310 }) {
  return <StatusPill mode="streaming" speed={latencyMs} />;
}`}
                        </pre>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-white/[0.07] text-[11px] text-[#8E99B2]">
                      <div className="flex items-center gap-3">
                        <span>PDF / DOCX / Image Attach</span>
                        <span>·</span>
                        <span>Cited Web Search</span>
                        <span>·</span>
                        <span>Image Generation</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onStartChat()}
                        className="inline-flex items-center gap-1.5 rounded-full marco-cta-gradient px-3.5 py-1 text-white font-semibold cursor-pointer"
                      >
                        <span>Launch Workspace</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 2: ABOUT MARCO AI */}
        <section id="hero-about" className="px-4 sm:px-8 py-16 border-t border-white/[0.06]">
          <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-7 space-y-4">
              <div className="text-[11px] font-semibold tracking-[0.22em] uppercase text-[#E8805A]">
                01 · ABOUT MARCO AI
              </div>
              <h2 className="text-2xl sm:text-4xl font-bold tracking-tight text-[#F5F6FA] leading-tight">
                We unified the world&apos;s strongest AI models into one calm, enterprise-grade studio.
              </h2>
              <p className="text-sm sm:text-base text-[#909BB3] leading-relaxed">
                Designed and engineered by <strong className="text-[#F5F6FA]">Sujal Soni</strong>{' '}
                (NSDC-Certified Designer, AI Application Developer, Website Developer, UI/UX Designer &amp;
                Graphic Designer), MARCO AI removes tab switching and vendor lock-in so creators,
                engineers, and analysts work faster in one secure interface.
              </p>
            </div>
            <div className="lg:col-span-5 flex justify-center">
              <div className="relative w-56 h-56 sm:w-64 sm:h-64 rounded-full flex items-center justify-center border border-white/15 bg-[#090B12] shadow-[0_0_80px_-15px_rgba(232,128,90,0.45)]">
                <div
                  aria-hidden="true"
                  className="absolute inset-2 rounded-full bg-[conic-gradient(from_180deg_at_50%_50%,rgba(245,130,62,0.45),rgba(37,99,235,0.45),rgba(34,211,238,0.35),rgba(245,130,62,0.45))] blur-xl opacity-75"
                />
                <div className="relative flex flex-col items-center text-center p-6 rounded-full bg-[#06070B]/90 border border-white/10 w-44 h-44 justify-center">
                  <MarcoLogo variant="compact" size={44} />
                  <span className="mt-2 font-serif-display text-lg font-semibold text-white">
                    MARCO AI
                  </span>
                  <span className="text-[10px] tracking-widest uppercase text-[#909BB3]">
                    Multi-Model Core
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 3: WHAT MAKES MARCO AI DIFFERENT */}
        <section className="px-4 sm:px-8 py-16 border-t border-white/[0.06]">
          <div className="max-w-6xl mx-auto space-y-8">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <div className="text-[11px] font-semibold tracking-[0.22em] uppercase text-[#38BDF8]">
                  02 · WHY CHOOSE MARCO AI
                </div>
                <h2 className="mt-2 text-2xl sm:text-4xl font-bold tracking-tight text-[#F5F6FA]">
                  What sets MARCO AI apart
                </h2>
              </div>
              <p className="text-xs sm:text-sm text-[#909BB3] max-w-sm">
                Speed, reasoning depth, and total control without sacrificing privacy or simplicity.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-6 gap-4">
              <div className="md:col-span-3 marco-cosmoq-card rounded-[22px] p-6 relative overflow-hidden">
                <div className="relative z-10 space-y-2">
                  <Zap className="w-6 h-6 text-[#F4BE88]" />
                  <h3 className="text-lg font-semibold text-white">Speed</h3>
                  <p className="text-xs text-[#909BB3] leading-relaxed">
                    Direct Server-Sent Events passthrough streams tokens the instant upstream providers
                    emit them — zero artificial buffering.
                  </p>
                </div>
                <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#E8805A]/20 to-transparent" />
              </div>

              <div className="md:col-span-3 marco-cosmoq-card rounded-[22px] p-6 relative overflow-hidden">
                <div className="relative z-10 space-y-2">
                  <Cpu className="w-6 h-6 text-[#38BDF8]" />
                  <h3 className="text-lg font-semibold text-white">Deep Capabilities</h3>
                  <p className="text-xs text-[#909BB3] leading-relaxed">
                    Automatic capability classification across chat, vision, reasoning, and image models
                    with instant model switching inside any thread.
                  </p>
                </div>
                <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#2563EB]/25 to-transparent" />
              </div>

              <div className="md:col-span-2 marco-cosmoq-card rounded-[22px] p-6 space-y-2">
                <Lock className="w-5 h-5 text-[#F4BE88]" />
                <h3 className="text-base font-semibold text-white">Control</h3>
                <p className="text-xs text-[#909BB3] leading-relaxed">
                  Tune temperature, top-P, max tokens, and custom project instructions per conversation.
                </p>
              </div>

              <div className="md:col-span-2 marco-cosmoq-card rounded-[22px] p-6 space-y-2">
                <KeyRound className="w-5 h-5 text-[#38BDF8]" />
                <h3 className="text-base font-semibold text-white">Flexibility</h3>
                <p className="text-xs text-[#909BB3] leading-relaxed">
                  Run with server-configured providers or your own encrypted BYOK keys stored with Web
                  Crypto AES-GCM.
                </p>
              </div>

              <div className="md:col-span-2 marco-cosmoq-card rounded-[22px] p-6 flex flex-col justify-between border-[#E8805A]/30">
                <div className="space-y-1.5">
                  <h3 className="text-base font-semibold text-white">Ready to get started?</h3>
                  <p className="text-xs text-[#909BB3]">
                    Create your account and enter the studio in seconds.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onStartChat()}
                  className="mt-4 w-full rounded-full marco-gradient-border py-2.5 text-xs font-semibold text-white cursor-pointer"
                  style={{ '--marco-btn-bg': '#0B0D14' } as React.CSSProperties}
                >
                  Start Chatting
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 4: AI CAPABILITIES (COSMOQ 3-PANEL STAGGERED SHOWCASE) */}
        <section id="hero-capabilities" className="px-4 sm:px-8 py-16 border-t border-white/[0.06]">
          <div className="max-w-5xl mx-auto space-y-8">
            <div className="text-center space-y-3">
              <div className="text-[11px] font-semibold tracking-[0.22em] uppercase text-[#F4BE88]">
                03 · AI CAPABILITIES
              </div>
              <h2 className="text-2xl sm:text-4xl font-bold tracking-tight text-white">
                Built for every workflow
              </h2>
              <p className="text-xs sm:text-sm text-[#909BB3] max-w-xl mx-auto">
                From deep technical research to live code generation and multimodal file synthesis.
              </p>
            </div>

            <div className="space-y-6">
              {[
                {
                  title: 'AI for Thinking & Synthesis',
                  desc: 'Stream answers from reasoning and flagship models, inspect thinking traces, and compare multiple models side by side.',
                  bullets: [
                    'Multi-Model Compare View',
                    'Thinking & Reasoning Traces',
                    'KaTeX Math & Markdown Tables',
                    'Custom System Instructions',
                  ],
                },
                {
                  title: 'AI for Files, Research & Vision',
                  desc: 'Attach PDFs, Word docs, spreadsheets, CSVs, or images and ground responses with live cited web search.',
                  bullets: [
                    'PDF, DOCX, XLSX & CSV Parsing',
                    'Vision Image Understanding',
                    'Live Tavily & Brave Web Search',
                    'AI Image Creation Mode',
                  ],
                },
                {
                  title: 'AI for Engineering & Process',
                  desc: 'Generate interactive HTML, React, JavaScript, and Python artifacts and preview them right inside the studio.',
                  bullets: [
                    'Live Code Artifact Sandbox',
                    'Project Knowledge Contexts',
                    'Reusable Prompt Library',
                    'Full Conversation Exports',
                  ],
                },
              ].map((panel) => (
                <div
                  key={panel.title}
                  className="marco-cosmoq-card rounded-[24px] overflow-hidden"
                >
                  <div className="p-6 sm:p-8 grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
                    <div className="md:col-span-7 space-y-3">
                      <h3 className="text-xl sm:text-2xl font-semibold text-white">{panel.title}</h3>
                      <p className="text-xs sm:text-sm text-[#909BB3] leading-relaxed">
                        {panel.desc}
                      </p>
                      <button
                        type="button"
                        onClick={() => onStartChat()}
                        className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.04] hover:border-[#E8805A]/60 px-4 py-2 text-xs font-medium text-white transition-colors cursor-pointer"
                      >
                        <span>Try in Studio</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="md:col-span-5 md:border-l md:border-white/[0.08] md:pl-6 space-y-2">
                      {panel.bullets.map((b) => (
                        <div key={b} className="flex items-center gap-2 text-xs text-[#CBD4E6]">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#38BDF8]" />
                          <span>{b}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div aria-hidden="true" className="h-3 w-full marco-cosmoq-band opacity-75 blur-[1px]" />
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* SECTION 5: AI CHAT EXPERIENCE */}
        <section className="px-4 sm:px-8 py-16 border-t border-white/[0.06]">
          <div className="max-w-6xl mx-auto grid grid-cols-1 md:grid-cols-3 gap-5">
            <div className="marco-cosmoq-card rounded-[22px] p-6 space-y-3">
              <MessageSquare className="w-6 h-6 text-[#E8805A]" />
              <h3 className="text-lg font-semibold text-white">Focused Chat Flow</h3>
              <p className="text-xs text-[#909BB3] leading-relaxed">
                Clean, distraction-free composer with voice input, read-aloud synthesis, pinned threads,
                and instant search across your history.
              </p>
            </div>
            <div className="marco-cosmoq-card rounded-[22px] p-6 space-y-3">
              <SplitSquareHorizontal className="w-6 h-6 text-[#38BDF8]" />
              <h3 className="text-lg font-semibold text-white">Model Comparison</h3>
              <p className="text-xs text-[#909BB3] leading-relaxed">
                Send one prompt to two different models simultaneously to benchmark reasoning quality,
                tone, and response latency.
              </p>
            </div>
            <div className="marco-cosmoq-card rounded-[22px] p-6 space-y-3">
              <Code2 className="w-6 h-6 text-[#F4BE88]" />
              <h3 className="text-lg font-semibold text-white">Artifact Workbench</h3>
              <p className="text-xs text-[#909BB3] leading-relaxed">
                Render HTML, React, Mermaid diagrams, and formatted data tables interactively right next
                to the chat thread.
              </p>
            </div>
          </div>
        </section>

        {/* SECTION 6: AI PRODUCTIVITY TOOLS (3 STEPS TO KICKSTART) */}
        <section id="hero-tools" className="px-4 sm:px-8 py-16 border-t border-white/[0.06]">
          <div className="max-w-5xl mx-auto space-y-8">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <div className="text-[11px] font-semibold tracking-[0.22em] uppercase text-[#E8805A]">
                  04 · WORKFLOW &amp; PRODUCTIVITY
                </div>
                <h2 className="mt-2 text-2xl sm:text-4xl font-bold tracking-tight text-white">
                  3 Steps to Kickstart
                </h2>
              </div>
              <p className="text-xs sm:text-sm text-[#909BB3] max-w-sm">
                Everything you need to organize projects, prompts, and models in one secure studio.
              </p>
            </div>

            <div className="space-y-4">
              {[
                {
                  step: 'Step 01',
                  title: 'One Account, Flexible Sign-In',
                  desc: 'Sign in using Email + Password, Mobile OTP, Email OTP, or Google. Your session stays protected with server-verified HttpOnly cookies.',
                  badge: 'Protected Auth',
                },
                {
                  step: 'Step 02',
                  title: 'Choose Any Provider or Model',
                  desc: 'Switch seamlessly between Groq, OpenAI, Anthropic, and Google Gemini, or attach your own encrypted BYOK API keys.',
                  badge: 'Multi-Provider',
                },
                {
                  step: 'Step 03',
                  title: 'Organize with Projects & Prompt Library',
                  desc: 'Save reusable prompts, attach persistent project knowledge documents, and sync everything across sessions.',
                  badge: 'Workspace Sync',
                },
              ].map((item) => (
                <div
                  key={item.step}
                  className="marco-cosmoq-card rounded-[22px] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="space-y-1.5 max-w-2xl">
                    <span className="text-[11px] font-mono-code uppercase tracking-wider text-[#F4BE88]">
                      {item.step}
                    </span>
                    <h3 className="text-lg font-semibold text-white">{item.title}</h3>
                    <p className="text-xs text-[#909BB3] leading-relaxed">{item.desc}</p>
                  </div>
                  <span className="self-start sm:self-center rounded-full border border-white/12 bg-white/[0.04] px-4 py-1.5 text-xs font-medium text-[#38BDF8] whitespace-nowrap">
                    {item.badge}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* SECTION 7: SMART AI FEATURES */}
        <section className="px-4 sm:px-8 py-16 border-t border-white/[0.06]">
          <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-center marco-cosmoq-card rounded-[26px] p-6 sm:p-10">
            <div className="lg:col-span-6 space-y-4">
              <div className="text-[11px] font-semibold tracking-[0.22em] uppercase text-[#38BDF8]">
                05 · INTEGRATED TOOLING
              </div>
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
                Smart Versatile AI Integrations
              </h2>
              <p className="text-xs sm:text-sm text-[#909BB3] leading-relaxed">
                Combine frontier language models with live web search, image generation, document
                extraction, and interactive productivity tools inside one cohesive interface.
              </p>
              <button
                type="button"
                onClick={() => onStartChat()}
                className="inline-flex items-center gap-2 rounded-full marco-cta-gradient px-5 py-2.5 text-xs font-semibold text-white cursor-pointer"
              >
                <span>Open Studio</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="lg:col-span-6 grid grid-cols-2 sm:grid-cols-3 gap-3">
              {[
                { icon: Bot, label: '4 LLM Providers' },
                { icon: Search, label: 'Web Grounding' },
                { icon: ImageIcon, label: 'Image Studio' },
                { icon: FileText, label: 'File Parsing' },
                { icon: Layers, label: 'Projects' },
                { icon: Globe, label: 'EN / ગુજરાતી' },
              ].map((feat) => {
                const Icon = feat.icon;
                return (
                  <div
                    key={feat.label}
                    className="rounded-2xl border border-white/[0.08] bg-[#06070C] p-4 flex flex-col items-center text-center gap-2"
                  >
                    <Icon className="w-5 h-5 text-[#E8805A]" />
                    <span className="text-xs font-medium text-[#D5DCEA]">{feat.label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* SECTION 8: SECURITY & PRIVACY */}
        <section className="px-4 sm:px-8 py-16 border-t border-white/[0.06]">
          <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-7 space-y-4">
              <div className="text-[11px] font-semibold tracking-[0.22em] uppercase text-[#F4BE88]">
                06 · DATA AND PRIVACY
              </div>
              <h2 className="text-2xl sm:text-4xl font-bold tracking-tight text-white">
                Multi-Layer Security
              </h2>
              <p className="text-sm text-[#909BB3] leading-relaxed">
                Every protected API route requires server-verified authentication. Passwords use bcrypt
                salted hashing, sessions live in HttpOnly cookies, OTPs use expiring HMAC hashes with
                attempt lockouts, and request payloads are never written to server logs.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                {[
                  '401 Server-Enforced Auth Gate',
                  'HttpOnly SameSite=None Cookies',
                  'Bcrypt Password & Reset Protection',
                  'Client-Side AES-GCM Key Encryption',
                ].map((item) => (
                  <div key={item} className="flex items-center gap-2 text-xs text-[#CBD4E6]">
                    <ShieldCheck className="w-4 h-4 text-[#38BDF8] shrink-0" />
                    <span>{item}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="lg:col-span-5 flex justify-center">
              <div className="w-full max-w-sm rounded-[24px] border border-white/[0.1] bg-gradient-to-br from-[#E8805A]/15 via-[#0B0D14] to-[#2563EB]/20 p-6 space-y-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#E8805A]/20 border border-[#E8805A]/40 flex items-center justify-center text-[#F4BE88]">
                    <UserCheck className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-white">Authenticated Access</div>
                    <div className="text-[11px] text-[#909BB3]">Strict user-scoped workspace isolation</div>
                  </div>
                </div>
                <div className="h-px bg-white/[0.08]" />
                <div className="text-xs text-[#CBD4E6] space-y-1.5 font-mono-code">
                  <div>GET /api/conversations → 401 if logged out</div>
                  <div>POST /api/chat → Verified session + limits</div>
                  <div>PUT /api/user/settings → User scoped</div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 9: PRICING PLANS */}
        <section id="hero-pricing" className="px-4 sm:px-8 py-16 border-t border-white/[0.06]">
          <div className="max-w-5xl mx-auto space-y-8">
            <div className="text-center space-y-3">
              <div className="text-[11px] font-semibold tracking-[0.22em] uppercase text-[#38BDF8]">
                07 · PRICING
              </div>
              <h2 className="text-2xl sm:text-4xl font-bold tracking-tight text-white">
                Flexible Plans for Every Workspace
              </h2>
              <div className="pt-2 flex justify-center">
                <div className="inline-flex rounded-full border border-white/10 bg-[#0B0D14] p-1">
                  <button
                    type="button"
                    onClick={() => setBillingCycle('monthly')}
                    className={`rounded-full px-4 py-1.5 text-xs font-medium cursor-pointer ${
                      billingCycle === 'monthly'
                        ? 'marco-cta-gradient text-white'
                        : 'text-[#909BB3] hover:text-white'
                    }`}
                  >
                    Monthly
                  </button>
                  <button
                    type="button"
                    onClick={() => setBillingCycle('yearly')}
                    className={`rounded-full px-4 py-1.5 text-xs font-medium cursor-pointer ${
                      billingCycle === 'yearly'
                        ? 'marco-cta-gradient text-white'
                        : 'text-[#909BB3] hover:text-white'
                    }`}
                  >
                    Yearly · Save 20%
                  </button>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {/* Free Plan */}
              <div className="marco-cosmoq-card rounded-[24px] p-6 sm:p-7 flex flex-col justify-between space-y-6">
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xl font-bold text-white">{PLANS.free.name}</h3>
                    <span className="rounded-full border border-white/10 px-3 py-0.5 text-[11px] text-[#909BB3]">
                      Starter
                    </span>
                  </div>
                  <div className="text-3xl font-bold text-white tabular-nums">
                    {billingCycle === 'yearly' ? PLANS.free.priceYearlyLabel : PLANS.free.priceLabel}
                  </div>
                  <ul className="space-y-2.5 text-xs text-[#909BB3]">
                    {PLANS.free.featureList.map((f) => (
                      <li key={f} className="flex items-start gap-2">
                        <Check className="w-4 h-4 text-[#E8805A] shrink-0 mt-0.5" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <button
                  type="button"
                  onClick={() => onStartChat()}
                  className="w-full rounded-full border border-white/15 hover:border-[#E8805A] py-2.5 text-xs font-semibold text-white transition-colors cursor-pointer"
                >
                  Start Free
                </button>
              </div>

              {/* Pro Plan */}
              <div className="marco-cosmoq-card rounded-[24px] p-6 sm:p-7 flex flex-col justify-between space-y-6 border-[#E8805A]/45 relative overflow-hidden">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-[#E8805A]/15 via-[#2563EB]/10 to-transparent"
                />
                <div className="relative z-10 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xl font-bold text-white">{PLANS.pro.name}</h3>
                    <span className="rounded-full marco-cta-gradient px-3 py-0.5 text-[11px] font-semibold text-white">
                      Pro Studio
                    </span>
                  </div>
                  <div className="text-3xl font-bold text-white tabular-nums">
                    {billingCycle === 'yearly' ? '$180 / year ($15 / mo)' : PLANS.pro.priceLabel}
                  </div>
                  <ul className="space-y-2.5 text-xs text-[#CBD4E6]">
                    {PLANS.pro.featureList.map((f) => (
                      <li key={f} className="flex items-start gap-2">
                        <Check className="w-4 h-4 text-[#38BDF8] shrink-0 mt-0.5" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <button
                  type="button"
                  onClick={onOpenPricing}
                  className="relative z-10 w-full rounded-full marco-cta-gradient py-2.5 text-xs font-semibold text-white cursor-pointer"
                >
                  View Pro Plan
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 10: FAQ SECTION */}
        <section className="px-4 sm:px-8 py-16 border-t border-white/[0.06]">
          <div className="max-w-4xl mx-auto space-y-6">
            <div className="text-center space-y-2">
              <div className="text-[11px] font-semibold tracking-[0.22em] uppercase text-[#F4BE88]">
                08 · FAQ
              </div>
              <h2 className="text-2xl sm:text-4xl font-bold tracking-tight text-white">
                Curious About MARCO AI?
              </h2>
            </div>

            <div className="space-y-3">
              {FAQ_ITEMS.map((item, idx) => {
                const isOpen = openFaqIdx === idx;
                return (
                  <div
                    key={item.q}
                    className="marco-cosmoq-card rounded-2xl overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => setOpenFaqIdx(isOpen ? null : idx)}
                      aria-expanded={isOpen}
                      className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left text-sm font-semibold text-white hover:text-[#F4BE88] transition-colors cursor-pointer"
                    >
                      <span>{item.q}</span>
                      <ChevronDown
                        className={`w-4 h-4 shrink-0 text-[#909BB3] transition-transform ${
                          isOpen ? 'rotate-180 text-[#E8805A]' : ''
                        }`}
                      />
                    </button>
                    {isOpen && (
                      <div className="px-5 pb-4 text-xs text-[#909BB3] leading-relaxed border-t border-white/[0.06] pt-3">
                        {item.a}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* SECTION 11: FINAL GET STARTED CTA + GIANT COSMOQ HORIZON WORDMARK */}
        <section className="relative px-4 sm:px-8 pt-20 pb-8 overflow-hidden border-t border-white/[0.06]">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-[360px] marco-horizon-glow"
          />
          <div className="relative z-10 max-w-4xl mx-auto text-center space-y-5">
            <h2 className="text-3xl sm:text-5xl font-bold tracking-tight text-white">
              Step Into MARCO AI — The Future of Intelligent Work
            </h2>
            <p className="text-xs sm:text-sm text-[#A9B3C9] max-w-lg mx-auto">
              Everything your workflow needs in one secure multi-model workspace. Stay focused, create
              faster, and own your data.
            </p>
            <div className="pt-2">
              <button
                type="button"
                onClick={() => onStartChat()}
                className="marco-gradient-border inline-flex items-center gap-2 rounded-full px-7 py-3 text-sm font-semibold text-white shadow-[0_12px_32px_-12px_rgba(56,189,248,0.45)] cursor-pointer"
                style={{ '--marco-btn-bg': '#0A0D16' } as React.CSSProperties}
              >
                <span>Start Chatting</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="relative z-10 mt-14 flex justify-center overflow-hidden">
            <span
              aria-hidden="true"
              className="font-sans text-[clamp(3.2rem,14vw,10.5rem)] font-extrabold tracking-tight leading-none bg-gradient-to-r from-[#F4BE88] via-[#E8805A] to-[#38BDF8] bg-clip-text text-transparent opacity-85 select-none"
            >
              MARCO AI
            </span>
          </div>
        </section>
      </main>

      {/* SECTION 12: PREMIUM FOOTER */}
      <footer
        id="hero-contact"
        className="relative z-10 border-t border-white/[0.08] bg-[#050507]/95 px-4 sm:px-8 py-12"
      >
        <div className="max-w-6xl mx-auto space-y-10">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-8 text-xs">
            <div className="space-y-3">
              <h3 className="font-semibold text-white">Navigation</h3>
              <ul className="space-y-2 text-[#909BB3]">
                <li>
                  <button
                    type="button"
                    onClick={() => scrollToSection('hero-top')}
                    className="hover:text-[#E8805A] cursor-pointer"
                  >
                    Home
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => scrollToSection('hero-about')}
                    className="hover:text-[#E8805A] cursor-pointer"
                  >
                    About MARCO AI
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => scrollToSection('hero-pricing')}
                    className="hover:text-[#E8805A] cursor-pointer"
                  >
                    Pricing
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => onOpenSignIn('login')}
                    className="hover:text-[#E8805A] cursor-pointer"
                  >
                    Login / Sign Up
                  </button>
                </li>
              </ul>
            </div>

            <div className="space-y-3">
              <h3 className="font-semibold text-white">Capabilities</h3>
              <ul className="space-y-2 text-[#909BB3]">
                <li>
                  <button
                    type="button"
                    onClick={() => onStartChat()}
                    className="hover:text-[#E8805A] cursor-pointer"
                  >
                    Multi-Model Chat
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => onStartChat()}
                    className="hover:text-[#E8805A] cursor-pointer"
                  >
                    Model Comparison
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => onStartChat()}
                    className="hover:text-[#E8805A] cursor-pointer"
                  >
                    Live Code Artifacts
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => onStartChat()}
                    className="hover:text-[#E8805A] cursor-pointer"
                  >
                    Cited Web Search
                  </button>
                </li>
              </ul>
            </div>

            <div className="space-y-3">
              <h3 className="font-semibold text-white">Security &amp; Auth</h3>
              <ul className="space-y-2 text-[#909BB3]">
                <li>Email &amp; Mobile OTP</li>
                <li>Google Sign-In Support</li>
                <li>HttpOnly Session Cookies</li>
                <li>AES-GCM Local Key Vault</li>
              </ul>
            </div>

            <div className="space-y-3">
              <h3 className="font-semibold text-white">Creator &amp; Contact</h3>
              <ul className="space-y-2 text-[#909BB3]">
                <li className="text-white font-medium">Sujal Soni</li>
                <li>NSDC-Certified Designer</li>
                <li>AI App &amp; Website Developer</li>
                <li>UI/UX &amp; Graphic Designer</li>
              </ul>
            </div>
          </div>

          <div className="pt-6 border-t border-white/[0.07] flex flex-col sm:flex-row items-center justify-between gap-4 text-[11px] text-[#7E89A3]">
            <div className="flex items-center gap-3">
              <Logo variant="full" height={28} />
              <span className="hidden sm:inline">— Multi-Model Intelligence Studio</span>
            </div>
            <span>Created &amp; developed by Sujal Soni</span>
          </div>
        </div>
      </footer>
    </div>
  );
};
