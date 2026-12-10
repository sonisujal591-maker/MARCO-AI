import {
  LogOut,
  MessageSquare,
  Moon,
  Plus,
  Settings,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import type { Conversation, ThemeMode } from '../shared/types';

export type ActiveRoute = 'chat' | 'settings';

interface SidebarProps {
  conversations: Conversation[];
  activeConversationId: string;
  activeRoute: ActiveRoute;
  theme: ThemeMode;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onNewChat: () => void;
  onSelectConversation: (id: string) => void;
  onDeleteConversation: (id: string) => void;
  onNavigate: (route: ActiveRoute) => void;
  onToggleTheme: () => void;
  onLogout: () => void;
}

export function Sidebar({
  conversations,
  activeConversationId,
  activeRoute,
  theme,
  mobileOpen,
  onCloseMobile,
  onNewChat,
  onSelectConversation,
  onDeleteConversation,
  onNavigate,
  onToggleTheme,
  onLogout,
}: SidebarProps) {
  const renderBody = (isMobile: boolean) => (
    <div className="flex flex-col h-full w-72 bg-[#F2EDE4] dark:bg-[#171512] border-r border-[#E3DDD3] dark:border-[#2E2924]">
      {/* Brand Header */}
      <div className="h-14 px-4 flex items-center justify-between border-b border-[#E3DDD3] dark:border-[#2E2924] shrink-0">
        <button
          type="button"
          onClick={() => {
            onNavigate('chat');
            onCloseMobile();
          }}
          className="font-serif text-xl font-medium tracking-tight text-[#1B1815] dark:text-[#F4EFE6]"
        >
          Cairn
        </button>
        {isMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close sidebar"
            className="p-1.5 rounded-lg text-[#685F55] dark:text-[#A69C8E] hover:bg-black/5 dark:hover:bg-white/5"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* New Chat Button */}
      <div className="p-3 shrink-0">
        <button
          type="button"
          onClick={() => {
            onNewChat();
            onCloseMobile();
          }}
          className="w-full flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg bg-[#D2684B] hover:bg-[#BA553A] dark:bg-[#E07A5F] dark:hover:bg-[#CE674C] text-white text-sm font-medium transition-colors"
        >
          <Plus className="w-4 h-4" />
          <span>New chat</span>
        </button>
      </div>

      {/* Conversation List */}
      <div className="flex-1 overflow-y-auto px-3 pb-3 space-y-1">
        <div className="px-2 py-1 text-[11px] font-medium text-[#685F55] dark:text-[#A69C8E]">
          Conversations
        </div>
        {conversations.map((conv) => {
          const isActive = activeRoute === 'chat' && conv.id === activeConversationId;
          return (
            <div
              key={conv.id}
              className={`group flex items-center gap-1 rounded-lg transition-colors ${
                isActive
                  ? 'bg-[#FFFFFF] dark:bg-[#24201C] text-[#1B1815] dark:text-[#F4EFE6] shadow-xs'
                  : 'text-[#685F55] dark:text-[#A69C8E] hover:bg-[#EAE3D7]/70 dark:hover:bg-[#1E1B18]'
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  onSelectConversation(conv.id);
                  onNavigate('chat');
                  onCloseMobile();
                }}
                className="flex-1 min-w-0 flex items-center gap-2.5 px-2.5 py-2 text-left text-xs sm:text-[13px]"
              >
                <MessageSquare className="w-3.5 h-3.5 shrink-0 opacity-75" />
                <span className="truncate">{conv.title || 'New Conversation'}</span>
              </button>
              <button
                type="button"
                aria-label={`Delete ${conv.title || 'conversation'}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteConversation(conv.id);
                }}
                className="p-1.5 mr-1 rounded-md opacity-70 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 text-[#685F55] dark:text-[#A69C8E] hover:text-red-500 transition-opacity"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </div>

      {/* Bottom Controls: Settings, Theme Toggle, Logout */}
      <div className="p-3 border-t border-[#E3DDD3] dark:border-[#2E2924] space-y-1 shrink-0">
        <button
          type="button"
          onClick={() => {
            onNavigate('settings');
            onCloseMobile();
          }}
          className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition-colors ${
            activeRoute === 'settings'
              ? 'bg-[#FFFFFF] dark:bg-[#24201C] text-[#1B1815] dark:text-[#F4EFE6] font-medium'
              : 'text-[#685F55] dark:text-[#A69C8E] hover:bg-[#EAE3D7]/70 dark:hover:bg-[#1E1B18]'
          }`}
        >
          <Settings className="w-4 h-4 shrink-0" />
          <span>Settings</span>
        </button>

        <button
          type="button"
          onClick={onToggleTheme}
          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-[#685F55] dark:text-[#A69C8E] hover:bg-[#EAE3D7]/70 dark:hover:bg-[#1E1B18] transition-colors"
        >
          {theme === 'dark' ? (
            <>
              <Sun className="w-4 h-4 shrink-0" />
              <span>Light theme</span>
            </>
          ) : (
            <>
              <Moon className="w-4 h-4 shrink-0" />
              <span>Dark theme</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onLogout}
          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-[#685F55] dark:text-[#A69C8E] hover:text-red-500 hover:bg-[#EAE3D7]/70 dark:hover:bg-[#1E1B18] transition-colors"
        >
          <LogOut className="w-4 h-4 shrink-0" />
          <span>Log out</span>
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex shrink-0 h-screen sticky top-0">
        {renderBody(false)}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 h-full">{renderBody(true)}</aside>
        </div>
      )}
    </>
  );
}
