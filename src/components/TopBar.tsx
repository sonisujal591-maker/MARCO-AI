import { useState } from 'react';
import {
  ChevronDown,
  FlaskConical,
  History,
  KeyRound,
  Menu,
  MessageSquare,
  Moon,
  Search,
  Sparkles,
  Sun,
  Upload,
  User,
} from 'lucide-react';
import type { ProviderAccountState, UserProfile } from '../shared/types';
import type { ActiveModalState } from './ModalsContainer';
import { ProviderLogo } from './ProviderLogo';
import type { WorkspacePage } from './Sidebar';

interface TopBarProps {
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onOpenSidebar: () => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  currentUser: UserProfile | null;
  connectedProviders: ProviderAccountState[];
  onNavigate: (page: WorkspacePage) => void;
  onOpenTool: (toolId: string) => void;
  onOpenModal: (modal: ActiveModalState) => void;
}

export function TopBar({
  searchQuery,
  onSearchChange,
  onOpenSidebar,
  theme,
  onToggleTheme,
  currentUser,
  connectedProviders,
  onNavigate,
  onOpenTool,
  onOpenModal,
}: TopBarProps) {
  const [quickOpen, setQuickOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  const verifiedProviders = connectedProviders.filter(
    (p) => p.verified && p.connectionState === 'CONNECTED' && p.status === 'connected'
  );
  const connectedCount = verifiedProviders.length;

  return (
    <header className="sticky top-0 z-30 h-14 bg-[#FAF9F5] dark:bg-[#141413] border-b border-[#E6E2D8] dark:border-[#2D2B27] px-4 sm:px-6 flex items-center justify-between gap-3">
      <div className="flex items-center gap-3 flex-1 min-w-0">
        <button
          type="button"
          onClick={onOpenSidebar}
          aria-label="Open navigation menu"
          className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] text-[#1F1E1D] dark:text-[#F3F1EA] shrink-0"
        >
          <Menu className="w-4 h-4" />
        </button>

        <div className="relative flex-1 max-w-md">
          <Search
            className="w-4 h-4 text-[#6B6862] dark:text-[#9F9A90] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <label htmlFor="topbar-tool-search" className="sr-only">
            Search AI Tools
          </label>
          <input
            id="topbar-tool-search"
            type="search"
            value={searchQuery}
            onChange={(e) => {
              onSearchChange(e.target.value);
              onNavigate('explore');
            }}
            placeholder="Search 31 AI tools..."
            className="w-full pl-9 pr-3.5 py-1.5 text-sm rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#1F1E1C] text-[#1F1E1D] dark:text-[#F3F1EA] placeholder-[#6B6862] dark:placeholder-[#9F9A90] focus:outline-none focus:ring-2 focus:ring-[#C25B3A]/40"
          />
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {/* Strictly Connected-Only Providers Status Pill */}
        <button
          type="button"
          onClick={() => onNavigate('api-manager')}
          className="hidden md:inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#1F1E1C] hover:border-[#C25B3A]/50 transition-colors"
        >
          {connectedCount > 0 ? (
            <>
              <span className="w-2 h-2 rounded-full bg-emerald-500" aria-hidden="true" />
              <span className="inline-flex items-center gap-1">
                {verifiedProviders.slice(0, 3).map((p) => (
                  <ProviderLogo
                    key={p.providerId}
                    providerId={p.providerId}
                    className="w-3.5 h-3.5 text-[#C25B3A] dark:text-[#D97757]"
                  />
                ))}
              </span>
              <span>
                {connectedCount} Connected
              </span>
            </>
          ) : (
            <>
              <KeyRound className="w-3.5 h-3.5 text-[#C25B3A] dark:text-[#D97757]" />
              <span>Connect AI API</span>
            </>
          )}
        </button>

        {/* Quick Access Dropdown */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setQuickOpen((v) => !v);
              setProfileOpen(false);
            }}
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#1F1E1D] dark:text-[#F3F1EA] border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#1F1E1C] hover:bg-[#F2EFE8] dark:hover:bg-[#272522] rounded-lg whitespace-nowrap"
          >
            <span>Quick Access</span>
            <ChevronDown className="w-3.5 h-3.5 text-[#6B6862]" />
          </button>

          {quickOpen && (
            <div className="absolute right-0 mt-2 w-56 rounded-xl bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] shadow-lg p-1.5 z-50">
              <button
                type="button"
                onClick={() => {
                  setQuickOpen(false);
                  onNavigate('chat');
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg hover:bg-[#FAF9F5] dark:hover:bg-[#272522] text-left"
              >
                <MessageSquare className="w-4 h-4 text-[#C25B3A]" />
                Open AI Chat
              </button>
              <button
                type="button"
                onClick={() => {
                  setQuickOpen(false);
                  onNavigate('sandbox');
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg hover:bg-[#FAF9F5] dark:hover:bg-[#272522] text-left"
              >
                <FlaskConical className="w-4 h-4 text-[#C25B3A]" />
                Open AI Sandbox
              </button>
              <button
                type="button"
                onClick={() => {
                  setQuickOpen(false);
                  onOpenTool('ai-writer');
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg hover:bg-[#FAF9F5] dark:hover:bg-[#272522] text-left"
              >
                <Sparkles className="w-4 h-4 text-[#C25B3A]" />
                New AI Generation
              </button>
              <button
                type="button"
                onClick={() => {
                  setQuickOpen(false);
                  onOpenModal({ type: 'file-upload' });
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg hover:bg-[#FAF9F5] dark:hover:bg-[#272522] text-left"
              >
                <Upload className="w-4 h-4 text-[#C25B3A]" />
                Summarize PDF Document
              </button>
              <button
                type="button"
                onClick={() => {
                  setQuickOpen(false);
                  onNavigate('history');
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg hover:bg-[#FAF9F5] dark:hover:bg-[#272522] text-left"
              >
                <History className="w-4 h-4 text-[#6B6862]" />
                Generation History
              </button>
              <button
                type="button"
                onClick={() => {
                  setQuickOpen(false);
                  onNavigate('api-manager');
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg hover:bg-[#FAF9F5] dark:hover:bg-[#272522] text-left"
              >
                <KeyRound className="w-4 h-4 text-[#6B6862]" />
                Multi-Model API Manager
              </button>
            </div>
          )}
        </div>

        {/* Theme Toggle */}
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#1F1E1C] text-[#6B6862] hover:text-[#1F1E1D] dark:text-[#9F9A90] dark:hover:text-[#F3F1EA]"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>

        {/* Profile Menu */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setProfileOpen((v) => !v);
              setQuickOpen(false);
            }}
            aria-label="Profile menu"
            className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#1F1E1C] hover:bg-[#F2EFE8] dark:hover:bg-[#272522] whitespace-nowrap"
          >
            <User className="w-3.5 h-3.5 text-[#C25B3A] dark:text-[#D97757]" />
            <span className="hidden sm:inline max-w-[110px] truncate">
              {currentUser ? currentUser.name : 'Account'}
            </span>
          </button>

          {profileOpen && (
            <div className="absolute right-0 mt-2 w-48 rounded-xl bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] shadow-lg p-1.5 z-50 text-xs">
              {currentUser ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      onNavigate('profile');
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#FAF9F5] dark:hover:bg-[#272522] font-medium"
                  >
                    User Profile
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      onNavigate('api-manager');
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#FAF9F5] dark:hover:bg-[#272522] font-medium"
                  >
                    API Manager
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      onNavigate('settings');
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#FAF9F5] dark:hover:bg-[#272522] font-medium"
                  >
                    Settings
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      onOpenModal({ type: 'login' });
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#FAF9F5] dark:hover:bg-[#272522] font-medium"
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      onOpenModal({ type: 'signup' });
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#FAF9F5] dark:hover:bg-[#272522] font-medium text-[#C25B3A] dark:text-[#D97757]"
                  >
                    Create Account
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      onNavigate('api-manager');
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#FAF9F5] dark:hover:bg-[#272522] font-medium"
                  >
                    API Manager
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      onNavigate('settings');
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#FAF9F5] dark:hover:bg-[#272522] font-medium"
                  >
                    Settings
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
