import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  FolderKanban,
  Languages,
  LogOut,
  MessageSquare,
  Moon,
  Pencil,
  Pin,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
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
  onOpenPricing: () => void;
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
  onOpenPricing,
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
        className={`group flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs transition-colors ${
          isActive
            ? 'bg-[#E07A5F]/15 text-[#c85d41] dark:text-[#f29f88] font-medium'
            : 'text-stone-700 dark:text-stone-300 hover:bg-stone-200/60 dark:hover:bg-stone-800/60'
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
              className="w-full rounded bg-white dark:bg-[#11100E] px-1.5 py-0.5 text-xs border border-[#E07A5F] focus:outline-none"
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
              className={`p-1 rounded hover:bg-stone-300/60 dark:hover:bg-stone-700 cursor-pointer ${
                conv.pinned ? 'text-[#E07A5F] opacity-100' : 'text-stone-400'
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
              className="p-1 rounded text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 cursor-pointer"
            >
              <Pencil className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => onDeleteConversation(conv.id)}
              title="Delete"
              className="p-1 rounded text-stone-400 hover:text-red-500 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>
    );
  };

  const sidebarContent = (
    <div className="flex flex-col h-full w-72 bg-[#F3EFE9] dark:bg-[#161411] border-r border-stone-200 dark:border-stone-800/90 select-none">
      {/* Header */}
      <div className="p-3.5 flex items-center justify-between border-b border-stone-200/80 dark:border-stone-800/80">
        <div className="flex items-center gap-2.5">
          <MarcoLogo variant="compact" className="w-[28px] h-[28px]" />
          <div>
            <div className="font-serif-display text-base font-medium tracking-tight text-stone-900 dark:text-[#F5EFE6]">
              MARCO AI
            </div>
            <div className="text-[10px] uppercase tracking-widest text-stone-500 dark:text-[#A3927D]">
              Multi-Model Studio
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          className="lg:hidden p-1.5 rounded-lg text-stone-500 hover:text-stone-900 dark:hover:text-white"
          aria-label="Close sidebar"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* New Chat + Search */}
      <div className="p-3 space-y-2.5">
        <button
          type="button"
          onClick={() => {
            onNewChat();
            onCloseMobile();
          }}
          className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#E07A5F] hover:bg-[#cf6a4f] text-white text-xs font-medium py-2.5 px-3 shadow-sm transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>{strings.newChat}</span>
        </button>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={strings.searchChats}
            className="w-full rounded-xl border border-stone-300/70 dark:border-stone-800 bg-white/80 dark:bg-[#11100E] pl-8 pr-3 py-1.5 text-xs text-stone-900 dark:text-[#F5EFE6] placeholder:text-stone-400 focus:outline-none focus:border-[#E07A5F]"
          />
        </div>

        {projects.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <button
              type="button"
              onClick={() => onSelectProject(null)}
              className={`shrink-0 rounded-lg px-2 py-1 text-[11px] font-medium cursor-pointer ${
                !activeProjectId
                  ? 'bg-stone-900 dark:bg-[#F5EFE6] text-white dark:text-stone-900'
                  : 'bg-stone-200/70 dark:bg-stone-800 text-stone-600 dark:text-stone-300'
              }`}
            >
              All
            </button>
            {projects.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelectProject(p.id)}
                className={`shrink-0 rounded-lg px-2 py-1 text-[11px] font-medium truncate max-w-[110px] cursor-pointer ${
                  activeProjectId === p.id
                    ? 'bg-[#E07A5F] text-white'
                    : 'bg-stone-200/70 dark:bg-stone-800 text-stone-600 dark:text-stone-300'
                }`}
              >
                {p.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Conversations */}
      <div className="flex-1 overflow-y-auto px-2.5 space-y-3 pb-3">
        {pinned.length > 0 && (
          <div>
            <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-stone-400">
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
              <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-stone-400">
                {label}
              </div>
              <div className="space-y-0.5">{items.map(renderConversationRow)}</div>
            </div>
          );
        })}

        {filtered.length === 0 && (
          <p className="px-3 py-6 text-center text-xs text-stone-400">
            No conversations yet. Start a new chat above.
          </p>
        )}
      </div>

      {/* Studio Navigation Footer */}
      <div className="p-2.5 border-t border-stone-200/80 dark:border-stone-800/80 space-y-1 text-xs">
        <div className="grid grid-cols-2 gap-1">
          <button
            type="button"
            onClick={() => {
              onOpenProjects();
              onCloseMobile();
            }}
            className="flex items-center gap-2 rounded-xl px-2.5 py-2 text-stone-700 dark:text-stone-300 hover:bg-stone-200/60 dark:hover:bg-stone-800/60 cursor-pointer"
          >
            <FolderKanban className="w-3.5 h-3.5 text-[#E07A5F]" />
            <span className="truncate">{strings.projects}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onOpenPrompts();
              onCloseMobile();
            }}
            className="flex items-center gap-2 rounded-xl px-2.5 py-2 text-stone-700 dark:text-stone-300 hover:bg-stone-200/60 dark:hover:bg-stone-800/60 cursor-pointer"
          >
            <BookOpen className="w-3.5 h-3.5 text-[#E07A5F]" />
            <span className="truncate">{strings.promptLibrary}</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            onOpenPricing();
            onCloseMobile();
          }}
          className="w-full flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-stone-700 dark:text-stone-300 hover:bg-stone-200/60 dark:hover:bg-stone-800/60 cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <Sparkles className="w-3.5 h-3.5 text-[#E07A5F]" />
            <span>{strings.plansAndPricing}</span>
          </span>
          {currentUser && billing && (
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                billing.plan === 'pro'
                  ? 'bg-[#E07A5F] text-white'
                  : 'bg-stone-200 dark:bg-stone-800 text-stone-600 dark:text-stone-300'
              }`}
            >
              {billing.plan}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            onOpenSettings();
            onCloseMobile();
          }}
          className="w-full flex items-center gap-2 rounded-xl px-2.5 py-2 text-stone-700 dark:text-stone-300 hover:bg-stone-200/60 dark:hover:bg-stone-800/60 cursor-pointer"
        >
          <Settings className="w-3.5 h-3.5 text-[#E07A5F]" />
          <span>{strings.settings}</span>
        </button>

        {currentUser?.role === 'admin' && (
          <button
            type="button"
            onClick={() => {
              onOpenAdmin();
              onCloseMobile();
            }}
            className="w-full flex items-center gap-2 rounded-xl px-2.5 py-2 text-stone-700 dark:text-stone-300 hover:bg-stone-200/60 dark:hover:bg-stone-800/60 cursor-pointer"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-[#E07A5F]" />
            <span>{strings.adminPanel}</span>
          </button>
        )}

        {currentUser ? (
          <div className="px-2 py-1 text-[11px] text-stone-500 dark:text-stone-400 flex items-center justify-between gap-2">
            <span className="truncate" title={currentUser.email}>
              <strong>{currentUser.email}</strong>
            </span>
            <span className="uppercase text-[10px] text-[#E07A5F] font-semibold shrink-0">
              {currentUser.role}
            </span>
          </div>
        ) : (
          <div className="px-2 py-1 text-[11px] text-stone-500 dark:text-stone-400 flex items-center justify-between gap-2">
            <span className="truncate">Guest (browser only)</span>
            <button
              type="button"
              onClick={() => {
                onOpenSignIn();
                onCloseMobile();
              }}
              className="text-[11px] font-semibold text-[#E07A5F] hover:underline cursor-pointer shrink-0"
            >
              Sign in
            </button>
          </div>
        )}

        <div className="flex items-center justify-between gap-1 pt-0.5">
          <button
            type="button"
            onClick={onToggleTheme}
            className="flex-1 flex items-center justify-center gap-1.5 rounded-xl px-2 py-1.5 border border-stone-300/70 dark:border-stone-800 text-stone-600 dark:text-stone-300 hover:border-[#E07A5F] cursor-pointer"
            title="Toggle theme"
          >
            {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            <span>{theme === 'dark' ? strings.lightTheme : strings.darkTheme}</span>
          </button>

          <button
            type="button"
            onClick={onToggleLanguage}
            className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 border border-stone-300/70 dark:border-stone-800 text-stone-600 dark:text-stone-300 hover:border-[#E07A5F] cursor-pointer font-medium"
            title="Switch EN / ગુજરાતી"
          >
            <Languages className="w-3.5 h-3.5" />
            <span>{language.toUpperCase()}</span>
          </button>

          {currentUser && (
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center justify-center rounded-xl p-1.5 border border-stone-300/70 dark:border-stone-800 text-stone-500 hover:text-red-500 hover:border-red-400/60 cursor-pointer"
              title={strings.logout}
              aria-label={strings.logout}
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <>
      <div className="hidden lg:block h-full shrink-0">{sidebarContent}</div>
      {openMobile && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/55 backdrop-blur-xs" onClick={onCloseMobile} />
          <div className="relative z-10 h-full">{sidebarContent}</div>
        </div>
      )}
    </>
  );
};
