import {
  Cpu,
  FlaskConical,
  KeyRound,
  LayoutGrid,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Settings,
  Star,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import type { ChatSession, ToolCategoryId } from '../shared/types';

export type WorkspacePage =
  | 'landing'
  | 'dashboard'
  | 'explore'
  | 'tool'
  | 'chat'
  | 'sandbox'
  | 'models'
  | 'api-manager'
  | 'history'
  | 'favorites'
  | 'profile'
  | 'settings';

interface SidebarProps {
  activePage: WorkspacePage;
  activeCategory: 'all' | ToolCategoryId;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onSelectPage: (page: WorkspacePage, category?: 'all' | ToolCategoryId) => void;
  onNewChat: () => void;
  recentSessions: ChatSession[];
  activeChatId: string;
  onSelectChatSession: (sessionId: string) => void;
}

export function Sidebar({
  activePage,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  onSelectPage,
  onNewChat,
  recentSessions,
  activeChatId,
  onSelectChatSession,
}: SidebarProps) {
  const navItems: Array<{
    id: string;
    label: string;
    icon: typeof LayoutGrid;
    isActive: boolean;
    onClick: () => void;
  }> = [
    {
      id: 'tools',
      label: 'AI Tools',
      icon: LayoutGrid,
      isActive: activePage === 'dashboard' || activePage === 'explore' || activePage === 'tool',
      onClick: () => onSelectPage('dashboard'),
    },
    {
      id: 'sandbox',
      label: 'AI Sandbox',
      icon: FlaskConical,
      isActive: activePage === 'sandbox',
      onClick: () => onSelectPage('sandbox'),
    },
    {
      id: 'models',
      label: 'Explore Models',
      icon: Cpu,
      isActive: activePage === 'models',
      onClick: () => onSelectPage('models'),
    },
    {
      id: 'favorites',
      label: 'Favorites',
      icon: Star,
      isActive: activePage === 'favorites',
      onClick: () => onSelectPage('favorites'),
    },
    {
      id: 'api-manager',
      label: 'API Manager',
      icon: KeyRound,
      isActive: activePage === 'api-manager',
      onClick: () => onSelectPage('api-manager'),
    },
    {
      id: 'settings',
      label: 'Settings',
      icon: Settings,
      isActive: activePage === 'settings' || activePage === 'history' || activePage === 'profile',
      onClick: () => onSelectPage('settings'),
    },
  ];

  const renderNavContent = (isMobileDrawer: boolean) => {
    const isCollapsed = collapsed && !isMobileDrawer;

    return (
      <div className="flex flex-col h-full">
        {/* Top Brand + Collapse Control */}
        <div
          className={`h-14 px-3.5 flex items-center border-b border-[#E6E2D8] dark:border-[#2D2B27] shrink-0 ${
            isCollapsed ? 'justify-center' : 'justify-between'
          }`}
        >
          {!isCollapsed && (
            <button
              type="button"
              onClick={() => {
                onSelectPage('landing');
                onCloseMobile();
              }}
              className="font-serif text-xl font-semibold tracking-tight text-[#1F1E1D] dark:text-[#F3F1EA] whitespace-nowrap"
            >
              Cairn
            </button>
          )}

          {isMobileDrawer ? (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close sidebar"
              className="p-1.5 rounded-lg text-[#6B6862] hover:bg-[#E6E2D8]/50 dark:hover:bg-[#272522]"
            >
              <X className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="p-1.5 rounded-lg text-[#6B6862] hover:text-[#1F1E1D] dark:text-[#9F9A90] dark:hover:text-[#F3F1EA] hover:bg-[#E6E2D8]/50 dark:hover:bg-[#272522] transition-colors"
            >
              {isCollapsed ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>
          )}
        </div>

        {/* New Chat Primary Action */}
        <div className="p-3">
          <button
            type="button"
            onClick={() => {
              onNewChat();
              onCloseMobile();
            }}
            title="New Chat"
            aria-label="New Chat"
            className={`w-full flex items-center ${
              isCollapsed ? 'justify-center px-0' : 'gap-2.5 px-3'
            } py-2.5 text-sm font-medium rounded-lg bg-[#C25B3A] hover:bg-[#A94B2D] dark:bg-[#D97757] dark:hover:bg-[#C25B3A] text-white transition-colors shadow-xs`}
          >
            <Plus className="w-4 h-4 shrink-0" />
            {!isCollapsed && <span>New Chat</span>}
          </button>
        </div>

        {/* Main Navigation */}
        <nav aria-label="Workspace sidebar" className="px-2.5 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                title={item.label}
                aria-label={item.label}
                onClick={() => {
                  item.onClick();
                  onCloseMobile();
                }}
                className={`w-full flex items-center ${
                  isCollapsed ? 'justify-center px-0' : 'gap-3 px-3'
                } py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  item.isActive
                    ? 'bg-[#E8E2D6]/80 dark:bg-[#2B2926] text-[#1F1E1D] dark:text-[#F3F1EA]'
                    : 'text-[#524F4A] dark:text-[#B5B0A6] hover:bg-[#EBE7DD]/60 dark:hover:bg-[#252320]'
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    item.isActive ? 'text-[#C25B3A] dark:text-[#D97757]' : ''
                  }`}
                  aria-hidden="true"
                />
                {!isCollapsed && <span className="truncate">{item.label}</span>}
              </button>
            );
          })}
        </nav>

        {/* Recent Conversations */}
        {!isCollapsed && (
          <div className="mt-5 flex-1 min-h-0 flex flex-col border-t border-[#E6E2D8] dark:border-[#2D2B27] pt-3 px-2.5 pb-3">
            <div className="px-2 mb-2 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6B6862] dark:text-[#9F9A90]">
                Recent Chats
              </span>
              <button
                type="button"
                onClick={() => {
                  onSelectPage('history');
                  onCloseMobile();
                }}
                className="text-[11px] text-[#6B6862] hover:text-[#C25B3A] dark:text-[#9F9A90] dark:hover:text-[#D97757]"
              >
                All History
              </button>
            </div>
            <div className="flex-1 overflow-y-auto space-y-0.5">
              {recentSessions.slice(0, 6).map((session) => {
                const isSelected = activePage === 'chat' && session.id === activeChatId;
                return (
                  <button
                    key={session.id}
                    type="button"
                    onClick={() => {
                      onSelectChatSession(session.id);
                      onCloseMobile();
                    }}
                    className={`w-full flex items-center gap-2 px-2.5 py-2 text-xs rounded-lg text-left transition-colors ${
                      isSelected
                        ? 'bg-[#E8E2D6]/80 dark:bg-[#2B2926] text-[#1F1E1D] dark:text-[#F3F1EA] font-medium'
                        : 'text-[#6B6862] dark:text-[#9F9A90] hover:bg-[#EBE7DD]/60 dark:hover:bg-[#252320]'
                    }`}
                  >
                    <MessageSquare className="w-3.5 h-3.5 shrink-0 opacity-70" />
                    <span className="truncate">{session.title || 'New Conversation'}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      <motion.aside
        initial={false}
        animate={{ width: collapsed ? 68 : 256 }}
        transition={{ duration: 0.2, ease: 'easeOut' }}
        className="relative z-20 hidden lg:block bg-[#F4F2EC] dark:bg-[#1A1917] border-r border-[#E6E2D8] dark:border-[#2D2B27] shrink-0 overflow-hidden"
      >
        <div className="sticky top-0 h-screen">{renderNavContent(false)}</div>
      </motion.aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/55"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <motion.aside
            initial={{ x: -280 }}
            animate={{ x: 0 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            className="relative z-10 w-68 max-w-[82vw] bg-[#F4F2EC] dark:bg-[#1A1917] border-r border-[#E6E2D8] dark:border-[#2D2B27] h-full"
          >
            {renderNavContent(true)}
          </motion.aside>
        </div>
      )}
    </>
  );
}
