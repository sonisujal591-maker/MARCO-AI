import { useCallback, useEffect, useState } from 'react';
import { MotionConfig, motion } from 'motion/react';
import { ApiManagerView } from './components/ApiManagerView';
import { ChatWorkspaceView } from './components/ChatWorkspaceView';
import { DashboardView } from './components/DashboardView';
import { ExploreModelsView } from './components/ExploreModelsView';
import { ExploreToolsView } from './components/ExploreToolsView';
import { FavoritesView, HistoryView } from './components/HistoryFavoritesView';
import { LandingView } from './components/LandingView';
import { ModalsContainer, type ActiveModalState } from './components/ModalsContainer';
import { ProfileView, SettingsView } from './components/ProfileSettingsView';
import { SandboxView } from './components/SandboxView';
import { Sidebar, type WorkspacePage } from './components/Sidebar';
import { ToolWorkspaceView } from './components/ToolWorkspaceView';
import { TopBar } from './components/TopBar';
import { ConnectionProvider, useConnection } from './context/ConnectionContext';
import {
  fetchAiStatus,
  fetchFavorites,
  fetchHistory,
  fetchSettings,
  saveSettings,
  toggleFavoriteTool,
  updateHistoryItem,
  type PdfPayload,
} from './services/api';
import { getToolById } from './shared/tools';
import type {
  AiStatusSnapshot,
  ChatSession,
  GenerationRecord,
  ProviderAccountState,
  ProviderId,
  ToolCategoryId,
  UserProfile,
  WorkspaceSettings,
} from './shared/types';

const DEFAULT_SETTINGS: WorkspaceSettings = {
  workspaceName: 'Cairn AI Workspace',
  theme: 'dark',
  defaultTone: 'Professional',
  defaultLanguage: 'English',
  defaultProvider: 'gemini',
  defaultModel: 'gemini-2.5-flash',
  perToolModels: {},
  requestTimeoutMs: 30000,
  persistHistoryOnServer: true,
  updatedAt: '',
};

const CHAT_SESSIONS_STORAGE_KEY = 'cairn_chat_sessions_v1';

function createBlankChatSession(): ChatSession {
  return {
    id: `chat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: 'New Conversation',
    messages: [],
    updatedAt: new Date().toISOString(),
  };
}

function loadInitialChatSessions(): ChatSession[] {
  try {
    const raw = localStorage.getItem(CHAT_SESSIONS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.slice(0, 20);
      }
    }
  } catch {
    // ignore invalid local chat history
  }
  return [createBlankChatSession()];
}

function AppContent() {
  const {
    connectedProviders,
    refreshProvidersFromServer,
    syncProviderList,
  } = useConnection();

  const searchParams =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const initialAutostart = searchParams?.get('autostart') === '1';
  const initialPlayGame = searchParams?.get('play') === '1';

  const [activePage, setActivePage] = useState<WorkspacePage>(
    initialAutostart ? 'dashboard' : initialPlayGame ? 'chat' : 'landing'
  );
  const [activeCategory, setActiveCategory] = useState<'all' | ToolCategoryId>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const [selectedToolId, setSelectedToolId] = useState<string>('ai-writer');
  const [prefillInputs, setPrefillInputs] = useState<Record<string, string | boolean> | undefined>(
    undefined
  );
  const [prefillPdf, setPrefillPdf] = useState<PdfPayload | null>(null);

  const [history, setHistory] = useState<GenerationRecord[]>([]);
  const [favoriteToolIds, setFavoriteToolIds] = useState<string[]>([]);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [settings, setSettings] = useState<WorkspaceSettings>(DEFAULT_SETTINGS);
  const [aiStatus, setAiStatus] = useState<AiStatusSnapshot | null>(null);
  const [modal, setModal] = useState<ActiveModalState>({ type: 'none' });

  const [chatSessions, setChatSessions] = useState<ChatSession[]>(loadInitialChatSessions);
  const [activeChatId, setActiveChatId] = useState<string>(() => chatSessions[0]?.id ?? '');

  useEffect(() => {
    try {
      localStorage.setItem(CHAT_SESSIONS_STORAGE_KEY, JSON.stringify(chatSessions.slice(0, 20)));
    } catch {
      // ignore storage quota errors
    }
  }, [chatSessions]);

  // Keep defaultProvider/defaultModel aligned whenever global connectedProviders updates
  useEffect(() => {
    if (connectedProviders.length === 0) return;
    setSettings((prev) => {
      const activeProv = connectedProviders.find((p) => p.providerId === prev.defaultProvider);
      if (activeProv) {
        const validModel = activeProv.availableModels.some((m) => m.id === prev.defaultModel);
        if (validModel) return prev;
        return {
          ...prev,
          defaultModel:
            activeProv.selectedModelId || activeProv.availableModels[0]?.id || prev.defaultModel,
        };
      }
      const first = connectedProviders[0];
      return {
        ...prev,
        defaultProvider: first.providerId,
        defaultModel: first.selectedModelId || first.availableModels[0]?.id || prev.defaultModel,
      };
    });
  }, [connectedProviders]);

  const loadWorkspace = useCallback(async () => {
    try {
      const [hist, favs, cfg, status] = await Promise.all([
        fetchHistory(),
        fetchFavorites(),
        fetchSettings(),
        fetchAiStatus(),
        refreshProvidersFromServer(),
      ]);
      setHistory(hist);
      setFavoriteToolIds(favs);
      setSettings(cfg);
      setAiStatus(status);
    } catch {
      // Keep defaults cleanly if backend is restarting
    }
  }, [refreshProvidersFromServer]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [settings.theme]);

  const persistWorkspaceSettings = async (next: WorkspaceSettings) => {
    setSettings(next);
    try {
      const saved = await saveSettings({
        workspaceName: next.workspaceName,
        theme: next.theme,
        defaultTone: next.defaultTone,
        defaultLanguage: next.defaultLanguage,
        defaultProvider: next.defaultProvider,
        defaultModel: next.defaultModel,
        perToolModels: next.perToolModels,
        requestTimeoutMs: next.requestTimeoutMs,
        persistHistoryOnServer: next.persistHistoryOnServer,
      });
      setSettings(saved);
    } catch {
      // keep optimistic local update
    }
  };

  const handleToggleTheme = async () => {
    const nextTheme: 'light' | 'dark' = settings.theme === 'dark' ? 'light' : 'dark';
    await persistWorkspaceSettings({ ...settings, theme: nextTheme });
  };

  const handleSetDefaultModel = async (providerId: ProviderId, modelId: string) => {
    await persistWorkspaceSettings({
      ...settings,
      defaultProvider: providerId,
      defaultModel: modelId,
    });
  };

  const handleSetPerToolModel = async (
    toolId: string,
    providerId: ProviderId,
    modelId: string | null
  ) => {
    const nextMap = { ...(settings.perToolModels || {}) };
    if (modelId === null) {
      delete nextMap[toolId];
    } else {
      nextMap[toolId] = { providerId, modelId };
    }
    await persistWorkspaceSettings({ ...settings, perToolModels: nextMap });
  };

  const handleProviderStateUpdated = (
    nextState: ProviderAccountState,
    explicitConnectedList?: ProviderAccountState[]
  ) => {
    syncProviderList(nextState, explicitConnectedList);
    if (nextState.providerId === 'gemini') {
      void fetchAiStatus().then(setAiStatus).catch(() => {});
    }
  };

  const handleNavigate = (page: WorkspacePage, category?: 'all' | ToolCategoryId) => {
    if (category !== undefined) {
      setActiveCategory(category);
      setSearchQuery('');
    }
    setActivePage(page);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleNewChat = () => {
    const existingEmpty = chatSessions.find((s) => s.messages.length === 0);
    if (existingEmpty) {
      setActiveChatId(existingEmpty.id);
    } else {
      const fresh = createBlankChatSession();
      setChatSessions((prev) => [fresh, ...prev.slice(0, 19)]);
      setActiveChatId(fresh.id);
    }
    setActivePage('chat');
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleSelectChatSession = (sessionId: string) => {
    setActiveChatId(sessionId);
    setActivePage('chat');
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleOpenTool = (
    toolId: string,
    inputs?: Record<string, string | boolean>,
    pdf?: PdfPayload | null
  ) => {
    const tool = getToolById(toolId);
    if (!tool) return;
    if (tool.isChatWorkspace) {
      setActivePage('chat');
      return;
    }
    setSelectedToolId(tool.id);
    setPrefillInputs(inputs);
    setPrefillPdf(pdf ?? null);
    setActivePage('tool');
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleToggleFavoriteTool = async (toolId: string) => {
    try {
      const next = await toggleFavoriteTool(toolId);
      setFavoriteToolIds(next);
    } catch {
      // ignore transient error
    }
  };

  const handleToggleFavoriteRecord = async (record: GenerationRecord) => {
    try {
      const updated = await updateHistoryItem(record.id, { isFavorite: !record.isFavorite });
      setHistory((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    } catch {
      // ignore transient error
    }
  };

  const activeTool = getToolById(selectedToolId);

  return (
    <MotionConfig reducedMotion="user">
      {activePage === 'landing' ? (
        <LandingView
          connectedProviders={connectedProviders}
          onEnterWorkspace={(page, category) => handleNavigate(page, category)}
          onOpenTool={(toolId) => handleOpenTool(toolId)}
          onOpenModal={setModal}
        />
      ) : (
        <div className="min-h-screen flex bg-[#FAF9F5] dark:bg-[#141413] text-[#1F1E1D] dark:text-[#F3F1EA] overflow-x-clip">
          <Sidebar
            activePage={activePage}
            activeCategory={activeCategory}
            collapsed={sidebarCollapsed}
            onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
            mobileOpen={mobileSidebarOpen}
            onCloseMobile={() => setMobileSidebarOpen(false)}
            onSelectPage={(page, category) => handleNavigate(page, category)}
            onNewChat={handleNewChat}
            recentSessions={chatSessions}
            activeChatId={activeChatId}
            onSelectChatSession={handleSelectChatSession}
          />

          <div className="flex-1 min-w-0 flex flex-col">
            <TopBar
              searchQuery={searchQuery}
              onSearchChange={(q) => {
                setSearchQuery(q);
                if (q.trim() && activePage !== 'explore') {
                  setActivePage('explore');
                }
              }}
              onOpenSidebar={() => setMobileSidebarOpen(true)}
              theme={settings.theme}
              onToggleTheme={() => void handleToggleTheme()}
              currentUser={currentUser}
              connectedProviders={connectedProviders}
              onNavigate={(page) => handleNavigate(page)}
              onOpenTool={(toolId) => handleOpenTool(toolId)}
              onOpenModal={setModal}
            />

            <main
              className={`relative flex-1 w-full mx-auto ${
                activePage === 'chat' ? 'p-4 sm:p-6' : 'p-4 sm:p-6 lg:p-8 max-w-7xl'
              }`}
            >
              <motion.div
                key={activePage === 'tool' ? `tool-${selectedToolId}` : activePage}
                initial={{ opacity: 0.94, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.14, ease: 'easeOut' }}
              >
                  {activePage === 'dashboard' && (
                    <DashboardView
                      history={history}
                      favoriteToolIds={favoriteToolIds}
                      settings={settings}
                      connectedProviders={connectedProviders}
                      onChangeDefaultModel={(providerId, modelId) =>
                        void handleSetDefaultModel(providerId, modelId)
                      }
                      onToggleFavorite={(toolId) => void handleToggleFavoriteTool(toolId)}
                      onQuickPromptSubmit={(toolId, prompt) =>
                        handleOpenTool(toolId, { prompt })
                      }
                      onOpenTool={(toolId) => handleOpenTool(toolId)}
                      onNavigate={handleNavigate}
                      onOpenModal={setModal}
                    />
                  )}

                  {activePage === 'explore' && (
                    <ExploreToolsView
                      activeCategory={activeCategory}
                      searchQuery={searchQuery}
                      favoriteToolIds={favoriteToolIds}
                      onCategoryChange={setActiveCategory}
                      onSearchChange={setSearchQuery}
                      onToggleFavorite={(toolId) => void handleToggleFavoriteTool(toolId)}
                      onOpenTool={(toolId) => handleOpenTool(toolId)}
                    />
                  )}

                  {activePage === 'sandbox' && (
                    <SandboxView
                      connectedProviders={connectedProviders}
                      defaultProvider={settings.defaultProvider}
                      defaultModel={settings.defaultModel}
                      onOpenApiManager={() => handleNavigate('api-manager')}
                    />
                  )}

                  {activePage === 'models' && (
                    <ExploreModelsView
                      connectedProviders={connectedProviders}
                      settings={settings}
                      onSetDefaultModel={(providerId, modelId) =>
                        void handleSetDefaultModel(providerId, modelId)
                      }
                      onSetPerToolModel={(toolId, providerId, modelId) =>
                        void handleSetPerToolModel(toolId, providerId, modelId)
                      }
                      onOpenSandbox={() => handleNavigate('sandbox')}
                      onOpenChat={() => handleNavigate('chat')}
                      onOpenApiManager={() => handleNavigate('api-manager')}
                    />
                  )}

                  {activePage === 'api-manager' && (
                    <ApiManagerView
                      connectedProviders={connectedProviders}
                      settings={settings}
                      currentUser={currentUser}
                      onProviderStateUpdated={handleProviderStateUpdated}
                      onChangeDefaultModel={(providerId, modelId) =>
                        void handleSetDefaultModel(providerId, modelId)
                      }
                      onOpenModal={setModal}
                    />
                  )}

                  {activePage === 'tool' && activeTool && (
                    <ToolWorkspaceView
                      tool={activeTool}
                      settings={settings}
                      aiStatus={aiStatus}
                      connectedProviders={connectedProviders}
                      initialInputs={prefillInputs}
                      initialPdf={prefillPdf}
                      isFavorite={favoriteToolIds.includes(activeTool.id)}
                      onToggleFavorite={(toolId) => void handleToggleFavoriteTool(toolId)}
                      onBackToExplore={() => handleNavigate('explore', activeTool.category)}
                      onOpenApiManager={() => handleNavigate('api-manager')}
                      onOpenModal={setModal}
                      onGenerationComplete={(record) => {
                        if (record) {
                          setHistory((prev) => [
                            record,
                            ...prev.filter((r) => r.id !== record.id),
                          ]);
                        }
                        void fetchAiStatus().then(setAiStatus).catch(() => {});
                        void refreshProvidersFromServer();
                      }}
                    />
                  )}

                  {activePage === 'chat' && (
                    <ChatWorkspaceView
                      sessions={chatSessions}
                      activeId={activeChatId}
                      onUpdateSessions={setChatSessions}
                      onSelectSession={handleSelectChatSession}
                      settings={settings}
                      connectedProviders={connectedProviders}
                      onOpenApiManager={() => handleNavigate('api-manager')}
                      onOpenModal={setModal}
                      initialGameOpen={initialPlayGame}
                      onChatHistoryUpdated={() => {
                        void fetchHistory().then(setHistory).catch(() => {});
                        void fetchAiStatus().then(setAiStatus).catch(() => {});
                        void refreshProvidersFromServer();
                      }}
                    />
                  )}

                  {activePage === 'history' && (
                    <HistoryView
                      history={history}
                      onReusePrompt={(record) => handleOpenTool(record.toolId, record.inputs)}
                      onToggleFavoriteRecord={(record) => void handleToggleFavoriteRecord(record)}
                      onOpenModal={setModal}
                    />
                  )}

                  {activePage === 'favorites' && (
                    <FavoritesView
                      favoriteToolIds={favoriteToolIds}
                      history={history}
                      onToggleFavoriteTool={(toolId) => void handleToggleFavoriteTool(toolId)}
                      onOpenTool={(toolId) => handleOpenTool(toolId)}
                      onReusePrompt={(record) => handleOpenTool(record.toolId, record.inputs)}
                    />
                  )}

                  {activePage === 'profile' && (
                    <ProfileView
                      currentUser={currentUser}
                      onLogout={() => {
                        setCurrentUser(null);
                        void refreshProvidersFromServer();
                      }}
                      onOpenModal={setModal}
                    />
                  )}

                  {activePage === 'settings' && (
                    <SettingsView
                      settings={settings}
                      connectedProviders={connectedProviders}
                      currentUser={currentUser}
                      onSettingsUpdated={setSettings}
                      onProviderStateUpdated={handleProviderStateUpdated}
                      onChangeDefaultModel={(providerId, modelId) =>
                        void handleSetDefaultModel(providerId, modelId)
                      }
                      onOpenModal={setModal}
                    />
                  )}
              </motion.div>
            </main>
          </div>
        </div>
      )}

      <ModalsContainer
        modal={modal}
        onClose={() => setModal({ type: 'none' })}
        onSwitchModal={setModal}
        onAuthSuccess={(user) => {
          setCurrentUser(user);
          void refreshProvidersFromServer();
        }}
        settings={settings}
        onUpdateSettings={(next) => {
          void persistWorkspaceSettings(next);
        }}
        aiStatus={aiStatus}
        connectedProviders={connectedProviders}
        onAiStatusUpdated={setAiStatus}
        onOpenApiManager={() => handleNavigate('api-manager')}
        onHistorySaved={(record) =>
          setHistory((prev) => [record, ...prev.filter((r) => r.id !== record.id)])
        }
        onHistoryDeleted={(id) =>
          setHistory((prev) => prev.filter((item) => item.id !== id))
        }
        onHistoryCleared={() => setHistory([])}
        onPdfUploadedFromModal={(pdf) => handleOpenTool('pdf-summarizer', undefined, pdf)}
      />
    </MotionConfig>
  );
}

export default function App() {
  return (
    <ConnectionProvider>
      <AppContent />
    </ConnectionProvider>
  );
}
