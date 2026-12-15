import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  FolderKanban,
  Gamepad2,
  Home,
  Languages,
  LogOut,
  MessageSquare,
  Moon,
  Pencil,
  Pin,
  Plus,
  Receipt,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  User,
  Video,
  X,
} from 'lucide-react';
import { UI_STRINGS } from '../../shared/i18n';
import type {
  BillingStatusResponse,
  Conversation,
  Project,
  ThemeMode,
  UiLanguage,
  UserPublic,
} from '../../shared/types';
import { MarcoLogo } from './MarcoLogo';

interface SidebarProps {
  currentUser: UserPublic | null;
  billing: BillingStatusResponse | null;
  conversations: Conversation[];
  activeConversationId: string | null;
  activeView?: string;
  projects: Project[];
  activeProjectId: string | null;
  theme: ThemeMode;
  language: UiLanguage;
  openMobile: boolean;
  onCloseMobile: () => void;
  onSelectConversation: (id: string) => void;
  onNewChat: () => void;
  onRenameConversation: (id: string, title: string) => void;
  onPinConversation: (id: string) => void;
  onDeleteConversation: (id: string) => void;
  onSelectProject: (id: string | null) => void;
  onOpenProjects: () => void;
  onOpenPrompts: () => void;
  onOpenGames: () => void;
  onOpenVideo: () => void;
  onOpenHero?: () => void;
  onOpenPricing: () => void;
  onOpenBillingDashboard?: () => void;
  onOpenSettings: () => void;
  onOpenAdmin: () => void;
  onOpenSignIn: () => void;
  onToggleTheme: () => void;
  onToggleLanguage: () => void;
  onLogout: () => void;
}

function getDateBucket(iso: string): 'today' | 'yesterday' | 'last7Days' | 'older' {
  const date = new Date(iso);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 86_400_000;
  const startOfLast7 = startOfToday - 7 * 86_400_000;
  const ts = date.getTime();
  if (ts >= startOfToday) return 'today';
  if (ts >= startOfYesterday) return 'yesterday';
  if (ts >= startOfLast7) return 'last7Days';
  return 'older';
}

export const Sidebar: React.FC<SidebarProps> = ({
  currentUser,
  billing,
  conversations,
  activeConversationId,
  activeView,
  projects,
  activeProjectId,
  theme,
  language,
  openMobile,
  onCloseMobile,
  onSelectConversation,
  onNewChat,
  onRenameConversation,
  onPinConversation,
  onDeleteConversation,
  onSelectProject,
  onOpenProjects,
  onOpenPrompts,
  onOpenGames,
  onOpenVideo,
  onOpenHero,
  onOpenPricing,
  onOpenBillingDashboard,
  onOpenSettings,
  onOpenAdmin,
  onOpenSignIn,
  onToggleTheme,
  onToggleLanguage,
  onLogout,
}) => {
  const strings = UI_STRINGS[language];
  const [search, setSearch] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [privacyNoticeDismissed, setPrivacyNoticeDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('marco_privacy_notice_dismissed') === '1';
    } catch {
      return false;
    }
  });

  const dismissPrivacyNotice = () => {
    setPrivacyNoticeDismissed(true);
    try {
      localStorage.setItem('marco_privacy_notice_dismissed', '1');
    } catch {
      // Ignore storage error
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return conversations.filter((c) => {
      if (activeProjectId && c.projectId !== activeProjectId) return false;
      if (!q) return true;
      return (
        c.title.toLowerCase().includes(q) ||
        c.messages.some((m) => m.content.toLowerCase().includes(q))
      );
    });
  }, [conversations, activeProjectId, search]);

  const pinned = filtered.filter((c) => c.pinned);
  const unpinned = filtered.filter((c) => !c.pinned);

  const grouped = useMemo(() => {
    const groups: Record<'today' | 'yesterday' | 'last7Days' | 'older', Conversation[]> = {
      today: [],
      yesterday: [],
      last7Days: [],
      older: [],
    };
    for (const c of unpinned) {
      groups[getDateBucket(c.updatedAt)].push(c);
    }
    return groups;
  }, [unpinned]);

  const renderConversationRow = (conv: Conversation) => {
    const isActive = conv.id === activeConversationId;
    const isEditing = editingId === conv.id;

    return (
      <div
        key={conv.id}
        className={`group flex items-center gap-2 rounded-xl px-2.5 py-2 text-xs transition-colors duration-200 ${
          isActive
            ? 'bg-[#E8805A]/14 text-[#c85e38] dark:text-[#F4A284] font-medium'
            : 'text-slate-700 dark:text-[#9AA5BC] hover:bg-slate-200/60 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-[#F5F6FA]'
        }`}
      >
        <MessageSquare className="w-3.5 h-3.5 shrink-0 opacity-70" />
        {isEditing ? (
          <form
            className="flex-1 flex items-center gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              if (editTitle.trim()) onRenameConversation(conv.id, editTitle.trim());
              setEditingId(null);
            }}
          >
            <input
              type="text"
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              autoFocus
              className="w-full rounded-lg bg-white dark:bg-[#050507] px-2 py-0.5 text-xs border border-[#E8805A] focus:outline-none"
            />
            <button type="submit" className="p-0.5 text-emerald-500 cursor-pointer">
              <Check className="w-3.5 h-3.5" />
            </button>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => {
              onSelectConversation(conv.id);
              onCloseMobile();
            }}
            className="flex-1 text-left truncate cursor-pointer"
          >
            {conv.title || 'Untitled chat'}
          </button>
        )}

        {!isEditing && (
          <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
            <button
              type="button"
              onClick={() => onPinConversation(conv.id)}
              title={conv.pinned ? 'Unpin' : 'Pin'}
              className={`p-1 rounded hover:bg-slate-300/60 dark:hover:bg-white/10 cursor-pointer ${
                conv.pinned ? 'text-[#E8805A] opacity-100' : 'text-slate-400'
              }`}
            >
              <Pin className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingId(conv.id);
                setEditTitle(conv.title);
              }}
              title="Rename"
              className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
            >
              <Pencil className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => onDeleteConversation(conv.id)}
              title="Delete"
              className="p-1 rounded text-slate-400 hover:text-red-500 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>
    );
  };

  const userDisplay = currentUser?.name || currentUser?.email || currentUser?.phoneNumber || '';
  const userInitial = userDisplay ? userDisplay[0].toUpperCase() : null;

  const sidebarContent = (
    <div className="flex flex-col h-full w-72 bg-[#F0F2F7] dark:bg-[#07080D] border-r border-slate-200/80 dark:border-white/[0.07] select-none">
      {/* Top Brand */}
      <div className="px-4 py-3.5 flex items-center justify-between border-b border-slate-200/70 dark:border-white/[0.06]">
        <div className="flex items-center gap-2.5 min-w-0">
          <MarcoLogo variant="compact" size={28} />
          <span className="font-serif-display text-base font-semibold tracking-tight text-slate-900 dark:text-[#F5F6FA] whitespace-nowrap">
            MARCO{' '}
            <span className="bg-gradient-to-r from-[#F4BE88] to-[#E8805A] bg-clip-text text-transparent">
              AI
            </span>
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {onOpenHero && (
            <button
              type="button"
              onClick={() => {
                onOpenHero();
                onCloseMobile();
              }}
              title="Back to Home"
              aria-label="Back to Home"
              className="p-1.5 rounded-lg text-slate-500 dark:text-[#9AA5BC] hover:bg-slate-200/60 dark:hover:bg-white/[0.06] hover:text-[#E8805A] transition-colors cursor-pointer"
            >
              <Home className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onCloseMobile}
            className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            aria-label="Close sidebar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Prominent New Chat (gradient border) + Search */}
      <div className="p-3 space-y-2.5">
        <button
          type="button"
          onClick={() => {
            onNewChat();
            onCloseMobile();
          }}
          className="w-full marco-gradient-border inline-flex items-center justify-center gap-2 rounded-xl py-2.5 px-3 text-xs font-semibold text-slate-900 dark:text-[#F5F6FA] shadow-[0_6px_22px_-10px_rgba(232,128,90,0.45)] hover:-translate-y-0.5 transition-transform duration-200 cursor-pointer"
        >
          <Plus className="w-4 h-4 text-[#E8805A]" />
          <span>{strings.newChat}</span>
        </button>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={strings.searchChats}
            className="w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white/85 dark:bg-white/[0.03] pl-8 pr-3 py-2 text-xs text-slate-900 dark:text-[#F5F6FA] placeholder:text-slate-400 dark:placeholder:text-[#69748C] focus:outline-none focus:border-[#E8805A]/60 transition-colors"
          />
        </div>

        {projects.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <button
              type="button"
              onClick={() => onSelectProject(null)}
              className={`shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-medium cursor-pointer transition-colors ${
                !activeProjectId
                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                  : 'bg-slate-200/70 dark:bg-white/[0.05] text-slate-600 dark:text-slate-300'
              }`}
            >
              All
            </button>
            {projects.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelectProject(p.id)}
                className={`shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-medium truncate max-w-[110px] cursor-pointer transition-colors ${
                  activeProjectId === p.id
                    ? 'bg-[#E8805A] text-white'
                    : 'bg-slate-200/70 dark:bg-white/[0.05] text-slate-600 dark:text-slate-300'
                }`}
              >
                {p.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Conversations List */}
      <div className="flex-1 overflow-y-auto px-2.5 space-y-3 pb-3">
        {pinned.length > 0 && (
          <div>
            <div className="px-2.5 py-1 text-[11px] font-medium text-slate-400 dark:text-[#6A758E]">
              Pinned
            </div>
            <div className="space-y-0.5">{pinned.map(renderConversationRow)}</div>
          </div>
        )}

        {(
          [
            ['today', strings.today],
            ['yesterday', strings.yesterday],
            ['last7Days', strings.last7Days],
            ['older', strings.older],
          ] as const
        ).map(([bucket, label]) => {
          const items = grouped[bucket];
          if (items.length === 0) return null;
          return (
            <div key={bucket}>
              <div className="px-2.5 py-1 text-[11px] font-medium text-slate-400 dark:text-[#6A758E]">
                {label}
              </div>
              <div className="space-y-0.5">{items.map(renderConversationRow)}</div>
            </div>
          );
        })}

        {filtered.length === 0 && (
          <p className="px-3 py-6 text-center text-xs text-slate-400 dark:text-[#6A758E]">
            No conversations yet. Start a new chat above.
          </p>
        )}
      </div>

      {/* Minimal Bottom Navigation + Avatar Chip + Dismissible Privacy Notice */}
      <div className="p-2.5 border-t border-slate-200/70 dark:border-white/[0.06] space-y-1 text-xs">
        <button
          type="button"
          onClick={() => {
            onOpenProjects();
            onCloseMobile();
          }}
          className="w-full flex items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-slate-700 dark:text-[#A3AFC7] hover:bg-slate-200/60 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-[#F5F6FA] transition-colors cursor-pointer"
        >
          <FolderKanban className="w-3.5 h-3.5 text-[#E8805A] shrink-0" />
          <span className="truncate">{strings.projects}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            onOpenPrompts();
            onCloseMobile();
          }}
          className="w-full flex items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-slate-700 dark:text-[#A3AFC7] hover:bg-slate-200/60 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-[#F5F6FA] transition-colors cursor-pointer"
        >
          <BookOpen className="w-3.5 h-3.5 text-[#E8805A] shrink-0" />
          <span className="truncate">{strings.promptLibrary}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            onOpenGames();
            onCloseMobile();
          }}
          className={`w-full flex items-center gap-2.5 rounded-xl px-2.5 py-1.5 transition-colors cursor-pointer ${
            activeView === 'games'
              ? 'bg-[#E8805A]/14 text-[#c85e38] dark:text-[#F4A284] font-medium'
              : 'text-slate-700 dark:text-[#A3AFC7] hover:bg-slate-200/60 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-[#F5F6FA]'
          }`}
        >
          <Gamepad2 className="w-3.5 h-3.5 text-[#E8805A] shrink-0" />
          <span className="truncate">{strings.games}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            onOpenVideo();
            onCloseMobile();
          }}
          className={`w-full flex items-center gap-2.5 rounded-xl px-2.5 py-1.5 transition-colors cursor-pointer ${
            activeView === 'video'
              ? 'bg-[#E8805A]/14 text-[#c85e38] dark:text-[#F4A284] font-medium'
              : 'text-slate-700 dark:text-[#A3AFC7] hover:bg-slate-200/60 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-[#F5F6FA]'
          }`}
        >
          <Video className="w-3.5 h-3.5 text-[#E8805A] shrink-0" />
          <span className="truncate">AI Video Studio</span>
        </button>

        <button
          type="button"
          onClick={() => {
            onOpenPricing();
            onCloseMobile();
          }}
          className="w-full flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-slate-700 dark:text-[#A3AFC7] hover:bg-slate-200/60 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-[#F5F6FA] transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-2.5 min-w-0">
            <Sparkles className="w-3.5 h-3.5 text-[#E8805A] shrink-0" />
            <span className="truncate">{strings.plansAndPricing}</span>
          </span>
          {currentUser && billing && (
            <span
              className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase shrink-0 ${
                billing.plan === 'pro' || billing.plan === 'ultra' || billing.plan === 'basic'
                  ? 'bg-[#E8805A] text-white'
                  : 'bg-slate-200 dark:bg-white/[0.08] text-slate-600 dark:text-slate-300'
              }`}
            >
              {billing.plan}
            </span>
          )}
        </button>

        {currentUser && onOpenBillingDashboard && (
          <button
            type="button"
            onClick={() => {
              onOpenBillingDashboard();
              onCloseMobile();
            }}
            className={`w-full flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 transition-colors cursor-pointer ${
              activeView === 'billing_dashboard'
                ? 'bg-[#E8805A]/14 text-[#c85e38] dark:text-[#F4A284] font-medium'
                : 'text-slate-700 dark:text-[#A3AFC7] hover:bg-slate-200/60 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-[#F5F6FA]'
            }`}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Receipt className="w-3.5 h-3.5 text-[#E8805A] shrink-0" />
              <span className="truncate">Billing &amp; Credits</span>
            </span>
            {billing?.credits && (
              <span className="text-[10px] font-mono-code font-semibold text-[#E8805A] tabular-nums shrink-0">
                {billing.credits.availableCredits.toLocaleString('en-IN')}
              </span>
            )}
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            onOpenSettings();
            onCloseMobile();
          }}
          className="w-full flex items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-slate-700 dark:text-[#A3AFC7] hover:bg-slate-200/60 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-[#F5F6FA] transition-colors cursor-pointer"
        >
          <Settings className="w-3.5 h-3.5 text-[#E8805A] shrink-0" />
          <span className="truncate">{strings.settings}</span>
        </button>

        {currentUser?.role === 'admin' && (
          <button
            type="button"
            onClick={() => {
              onOpenAdmin();
              onCloseMobile();
            }}
            className="w-full flex items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-slate-700 dark:text-[#A3AFC7] hover:bg-slate-200/60 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-[#F5F6FA] transition-colors cursor-pointer"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-[#E8805A] shrink-0" />
            <span className="truncate">{strings.adminPanel}</span>
          </button>
        )}

        {/* Theme & Language Row */}
        <div className="flex items-center gap-1.5 pt-1">
          <button
            type="button"
            onClick={onToggleTheme}
            className="flex-1 flex items-center justify-center gap-1.5 rounded-xl px-2 py-1.5 border border-slate-200 dark:border-white/[0.08] bg-white/60 dark:bg-white/[0.02] text-slate-600 dark:text-[#9AA5BC] hover:border-[#E8805A]/50 transition-colors cursor-pointer"
            title="Toggle theme"
          >
            {theme === 'dark' ? <Sun className="w-3.5 h-3.5 text-[#E8805A]" /> : <Moon className="w-3.5 h-3.5 text-[#E8805A]" />}
            <span>{theme === 'dark' ? strings.lightTheme : strings.darkTheme}</span>
          </button>

          <button
            type="button"
            onClick={onToggleLanguage}
            className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 border border-slate-200 dark:border-white/[0.08] bg-white/60 dark:bg-white/[0.02] text-slate-600 dark:text-[#9AA5BC] hover:border-[#E8805A]/50 transition-colors cursor-pointer font-medium"
            title="Switch EN / ગુજરાતી"
          >
            <Languages className="w-3.5 h-3.5" />
            <span>{language.toUpperCase()}</span>
          </button>

          {currentUser && (
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center justify-center rounded-xl p-1.5 border border-slate-200 dark:border-white/[0.08] bg-white/60 dark:bg-white/[0.02] text-slate-500 hover:text-red-500 hover:border-red-400/60 transition-colors cursor-pointer"
              title={strings.logout}
              aria-label={strings.logout}
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Clean Avatar / Sign-in Chip */}
        {currentUser ? (
          <div className="mt-1 flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 dark:border-white/[0.07] bg-white/75 dark:bg-white/[0.03] px-2.5 py-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-6 h-6 rounded-full marco-cta-gradient text-white text-[11px] font-semibold inline-flex items-center justify-center shrink-0">
                {userInitial}
              </span>
              <span className="truncate text-[11px] font-medium text-slate-800 dark:text-[#F5F6FA]" title={currentUser.email}>
                {userDisplay}
              </span>
            </div>
            <span className="text-[10px] font-medium text-[#E8805A] uppercase shrink-0">
              {currentUser.role}
            </span>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              onOpenSignIn();
              onCloseMobile();
            }}
            className="mt-1 w-full flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-white/75 dark:bg-white/[0.03] hover:border-[#E8805A]/50 px-2.5 py-2 transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-2 min-w-0">
              <span className="w-6 h-6 rounded-full bg-slate-200 dark:bg-white/[0.08] text-slate-600 dark:text-slate-300 inline-flex items-center justify-center shrink-0">
                <User className="w-3.5 h-3.5" />
              </span>
              <span className="text-[11px] font-medium text-slate-700 dark:text-slate-200 truncate">
                Sign in required
              </span>
            </span>
            <span className="text-[11px] font-semibold text-[#E8805A] shrink-0">Sign in</span>
          </button>
        )}

        {/* Dismissible small privacy notice at bottom-left */}
        {!privacyNoticeDismissed && (
          <div className="mt-1.5 rounded-xl border border-slate-200/80 dark:border-white/[0.07] bg-white/70 dark:bg-[#090B11]/90 px-2.5 py-2 flex items-start justify-between gap-2 text-[11px] text-slate-500 dark:text-[#8E99B2]">
            <span className="leading-snug">
              Account synced securely; BYOK keys stay AES-GCM encrypted in this browser.
            </span>
            <button
              type="button"
              onClick={dismissPrivacyNotice}
              aria-label="Dismiss privacy notice"
              className="p-0.5 rounded text-slate-400 hover:text-slate-800 dark:hover:text-white shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      <div className="hidden lg:block h-full shrink-0">{sidebarContent}</div>
      {openMobile && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs" onClick={onCloseMobile} />
          <div className="relative z-10 h-full">{sidebarContent}</div>
        </div>
      )}
    </>
  );
};
