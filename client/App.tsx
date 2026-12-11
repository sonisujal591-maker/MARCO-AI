import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { isChatCapableModel } from '../shared/modelClassifier';
import type {
  BillingStatusResponse,
  Conversation,
  GuestConfig,
  IntegrationKeyId,
  IntegrationKeyStatus,
  LlmProviderId,
  MarcoSettings,
  Project,
  PromptTemplate,
  ProviderSummary,
  UserPublic,
} from '../shared/types';
import { ChatView } from './components/ChatView';
import { Sidebar } from './components/Sidebar';
import { fetchEnvModels } from './services/api';
import {
  buildMergedKeyStatuses,
  mergeProvidersWithLocalKeys,
} from './services/guestStorage';
import {
  type DecryptedIntegrationEntry,
  deleteLocalConversation,
  getActiveLocalAccount,
  getLocalBillingStatus,
  incrementLocalDailyUsage,
  listLocalConversations,
  listLocalProjects,
  listLocalPrompts,
  loadDecryptedIntegrationKeys,
  loadLocalSettings,
  migrateLegacyLocalStorage,
  requestPersistentStorage,
  saveLocalConversation,
  saveLocalSettings,
  signOutLocalAccount,
} from './services/localDb';

const GamesView = lazy(() =>
  import('./components/GamesView').then((m) => ({ default: m.GamesView }))
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const PricingView = lazy(() =>
  import('./components/PricingView').then((m) => ({ default: m.PricingView }))
);
const BillingSuccessView = lazy(() =>
  import('./components/BillingSuccessView').then((m) => ({ default: m.BillingSuccessView }))
);
const AdminPanelView = lazy(() =>
  import('./components/AdminPanelView').then((m) => ({ default: m.AdminPanelView }))
);
const LoginView = lazy(() =>
  import('./components/LoginView').then((m) => ({ default: m.LoginView }))
);
const SharedView = lazy(() =>
  import('./components/SharedView').then((m) => ({ default: m.SharedView }))
);
const ProjectsModal = lazy(() =>
  import('./components/ProjectsModal').then((m) => ({ default: m.ProjectsModal }))
);
const PromptLibraryModal = lazy(() =>
  import('./components/PromptLibraryModal').then((m) => ({ default: m.PromptLibraryModal }))
);

const DEFAULT_GUEST_CONFIG: GuestConfig = {
  mode: 'byok',
  rateLimitPerHour: 60,
  allowImageGen: true,
  allowWebSearch: true,
  maxUploadBytes: 20 * 1024 * 1024,
};

const FALLBACK_SETTINGS: MarcoSettings = {
  defaultProvider: 'gemini',
  defaultModel: 'gemini-2.5-flash',
  temperature: 0.7,
  maxTokens: 2048,
  topP: 1,
  systemPrompt:
    'You are MARCO AI, a precise, helpful AI assistant. Format replies cleanly in Markdown.',
  showHiddenModels: false,
  theme:
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-color-scheme: light)').matches
      ? 'light'
      : 'dark',
  language: 'en',
  features: {
    webSearch: true,
    imageGen: true,
    codePreview: true,
    voice: true,
  },
};

function pickDefaultChatModel(
  settings: MarcoSettings,
  providers: ProviderSummary[]
): { providerId: LlmProviderId; modelId: string } {
  const connectedModels = providers.flatMap((p) =>
    p.connected ? p.models.filter(isChatCapableModel) : []
  );
  const preferredAvailable = connectedModels.find(
    (m) => m.providerId === settings.defaultProvider && m.id === settings.defaultModel
  );
  if (preferredAvailable) {
    return { providerId: preferredAvailable.providerId, modelId: preferredAvailable.id };
  }
  const openAiMini = connectedModels.find(
    (m) => m.providerId === 'openai' && m.id === 'gpt-4o-mini'
  );
  if (openAiMini) {
    return { providerId: openAiMini.providerId, modelId: openAiMini.id };
  }
  const picked = connectedModels[0];
  if (picked) {
    return { providerId: picked.providerId, modelId: picked.id };
  }
  return {
    providerId: settings.defaultProvider,
    modelId: settings.defaultProvider === 'openai' ? 'gpt-4o-mini' : settings.defaultModel,
  };
}

function createBlankConversation(
  settings: MarcoSettings,
  providers: ProviderSummary[],
  projectId: string | null
): Conversation {
  const picked = pickDefaultChatModel(settings, providers);
  const now = new Date().toISOString();
  return {
    id: `chat-${crypto.randomUUID()}`,
    title: 'New chat',
    projectId,
    providerId: picked.providerId,
    modelId: picked.modelId,
    messages: [],
    createdAt: now,
    updatedAt: now,
  };
}

function readSharePayloadFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  if (window.location.hash.startsWith('#share=')) {
    return window.location.hash.slice('#share='.length) || null;
  }
  const params = new URLSearchParams(window.location.search);
  return params.get('share');
}

type AppView = 'chat' | 'games' | 'settings' | 'admin' | 'pricing' | 'billing_success';

const LazyFallback = () => (
  <div className="flex-1 flex items-center justify-center bg-[#F6F7FB] dark:bg-[#050507] text-xs text-slate-500 dark:text-[#909BB3]">
    Loading...
  </div>
);

export default function App() {
  const [ready, setReady] = useState(false);
  const [currentUser, setCurrentUser] = useState<UserPublic | null>(null);
  const [billing, setBilling] = useState<BillingStatusResponse | null>(null);
  const [guestConfig, setGuestConfig] = useState<GuestConfig>(DEFAULT_GUEST_CONFIG);
  const [showSignInModal, setShowSignInModal] = useState(false);
  const [view, setView] = useState<AppView>(() => {
    const pathname = window.location.pathname;
    if (pathname === '/billing/success') return 'billing_success';
    if (pathname === '/pricing') return 'pricing';
    if (pathname === '/games') return 'games';
    return 'chat';
  });

  const [envProviders, setEnvProviders] = useState<ProviderSummary[]>([]);
  const [envKeys, setEnvKeys] = useState<IntegrationKeyStatus[]>([]);
  const [localKeys, setLocalKeys] = useState<
    Partial<Record<IntegrationKeyId, DecryptedIntegrationEntry>>
  >({});
  const [settings, setSettings] = useState<MarcoSettings>(FALLBACK_SETTINGS);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [prompts, setPrompts] = useState<PromptTemplate[]>([]);
  const [showProjectsModal, setShowProjectsModal] = useState(false);
  const [showPromptsModal, setShowPromptsModal] = useState(false);
  const [openMobileSidebar, setOpenMobileSidebar] = useState(false);
  const [draftInsertText, setDraftInsertText] = useState<string | null>(null);
  const [sharePayload, setSharePayload] = useState<string | null>(() => readSharePayloadFromUrl());

  const userId = currentUser?.id || 'guest';

  const providers = useMemo(
    () => mergeProvidersWithLocalKeys(envProviders, localKeys),
    [envProviders, localKeys]
  );

  const keys = useMemo(
    () => buildMergedKeyStatuses(envKeys, localKeys),
    [envKeys, localKeys]
  );

  useEffect(() => {
    document.documentElement.classList.toggle('dark', settings.theme === 'dark');
  }, [settings.theme]);

  useEffect(() => {
    const onHashChange = () => {
      setSharePayload(readSharePayloadFromUrl());
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const refreshEnvModels = useCallback(async () => {
    try {
      const res = await fetchEnvModels();
      setEnvProviders(res.providers);
      setEnvKeys(res.envKeys);
      setGuestConfig(res.config);
      return res.providers;
    } catch {
      return [] as ProviderSummary[];
    }
  }, []);

  const refreshLocalWorkspace = useCallback(
    async (targetUserId: string, latestEnvProviders?: ProviderSummary[]) => {
      const [storedConvs, storedProjects, storedPrompts, storedSettings, decryptedKeys, localBill] =
        await Promise.all([
          listLocalConversations(targetUserId),
          listLocalProjects(targetUserId),
          listLocalPrompts(targetUserId),
          loadLocalSettings(targetUserId, FALLBACK_SETTINGS),
          loadDecryptedIntegrationKeys(targetUserId),
          targetUserId !== 'guest' ? getLocalBillingStatus(targetUserId) : Promise.resolve(null),
        ]);

      const mergedProv = mergeProvidersWithLocalKeys(
        latestEnvProviders ?? envProviders,
        decryptedKeys
      );

      setSettings(storedSettings);
      setLocalKeys(decryptedKeys);
      setProjects(storedProjects);
      setPrompts(storedPrompts);
      setBilling(localBill);

      if (storedConvs.length === 0) {
        const fresh = createBlankConversation(storedSettings, mergedProv, null);
        setConversations([fresh]);
        setActiveConversationId(fresh.id);
      } else {
        setConversations(storedConvs);
        setActiveConversationId(storedConvs[0].id);
      }
    },
    [envProviders]
  );

  const refreshBilling = useCallback(async (): Promise<BillingStatusResponse | null> => {
    if (!currentUser) {
      setBilling(null);
      return null;
    }
    const next = await getLocalBillingStatus(currentUser.id).catch(() => null);
    setBilling(next);
    return next;
  }, [currentUser]);

  useEffect(() => {
    let active = true;
    (async () => {
      await Promise.all([requestPersistentStorage(), migrateLegacyLocalStorage()]);
      const [activeAcc, fetchedEnv] = await Promise.all([
        getActiveLocalAccount().catch(() => null),
        refreshEnvModels(),
      ]);
      if (!active) return;
      setCurrentUser(activeAcc);
      await refreshLocalWorkspace(activeAcc?.id || 'guest', fetchedEnv);
      if (active) setReady(true);
    })();
    return () => {
      active = false;
    };
    // Initial boot only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeConversation = useMemo(() => {
    return (
      conversations.find((c) => c.id === activeConversationId) ||
      conversations[0] ||
      createBlankConversation(settings, providers, activeProjectId)
    );
  }, [conversations, activeConversationId, settings, providers, activeProjectId]);

  const activeProject = useMemo(() => {
    const pid = activeConversation.projectId || activeProjectId;
    return projects.find((p) => p.id === pid) || null;
  }, [projects, activeConversation.projectId, activeProjectId]);

  const handleUpdateConversation = useCallback(
    (updated: Conversation) => {
      let increasedAssistantTurn = false;
      setConversations((prev) => {
        const prevTarget = prev.find((c) => c.id === updated.id);
        const prevAssistantCount =
          prevTarget?.messages.filter((m) => m.role === 'assistant' && m.content.trim()).length ?? 0;
        const nextAssistantCount = updated.messages.filter(
          (m) => m.role === 'assistant' && m.content.trim()
        ).length;
        if (nextAssistantCount > prevAssistantCount) {
          increasedAssistantTurn = true;
        }
        const exists = Boolean(prevTarget);
        return exists
          ? prev.map((c) => (c.id === updated.id ? updated : c))
          : [updated, ...prev];
      });
      if (updated.messages.length > 0) {
        saveLocalConversation(userId, updated).catch(() => undefined);
      }
      if (increasedAssistantTurn && currentUser) {
        incrementLocalDailyUsage(currentUser.id)
          .then(() => getLocalBillingStatus(currentUser.id))
          .then((next) => setBilling(next))
          .catch(() => undefined);
      }
    },
    [userId, currentUser]
  );

  const navigateView = useCallback((nextView: AppView) => {
    setView(nextView);
    if (nextView === 'pricing') {
      if (window.location.pathname !== '/pricing') {
        window.history.replaceState({}, '', '/pricing');
      }
    } else if (nextView === 'games') {
      if (window.location.pathname !== '/games') {
        window.history.replaceState({}, '', '/games');
      }
    } else if (nextView !== 'billing_success' && window.location.pathname !== '/') {
      window.history.replaceState({}, '', '/');
    }
  }, []);

  const handleNewChat = () => {
    const fresh = createBlankConversation(settings, providers, activeProjectId);
    setConversations((prev) => [fresh, ...prev]);
    setActiveConversationId(fresh.id);
    navigateView('chat');
  };

  const handleReturnHome = () => {
    const existingEmpty = conversations.find((c) => c.messages.length === 0);
    if (existingEmpty) {
      setActiveConversationId(existingEmpty.id);
      navigateView('chat');
    } else {
      handleNewChat();
    }
  };

  const handleRenameConversation = (id: string, title: string) => {
    const target = conversations.find((c) => c.id === id);
    if (!target) return;
    handleUpdateConversation({ ...target, title, updatedAt: new Date().toISOString() });
  };

  const handlePinConversation = (id: string) => {
    const target = conversations.find((c) => c.id === id);
    if (!target) return;
    handleUpdateConversation({ ...target, pinned: !target.pinned });
  };

  const handleDeleteConversation = (id: string) => {
    deleteLocalConversation(id).catch(() => undefined);
    setConversations((prev) => {
      const remaining = prev.filter((c) => c.id !== id);
      if (remaining.length === 0) {
        const fresh = createBlankConversation(settings, providers, activeProjectId);
        setActiveConversationId(fresh.id);
        return [fresh];
      }
      if (activeConversationId === id) {
        setActiveConversationId(remaining[0].id);
      }
      return remaining;
    });
  };

  const handleModelChange = (providerId: LlmProviderId, modelId: string) => {
    handleUpdateConversation({
      ...activeConversation,
      providerId,
      modelId,
    });
  };

  const persistSettingsPreference = (next: MarcoSettings) => {
    setSettings(next);
    saveLocalSettings(userId, next).catch(() => undefined);
  };

  const handleToggleTheme = () => {
    persistSettingsPreference({
      ...settings,
      theme: settings.theme === 'dark' ? 'light' : 'dark',
    });
  };

  const handleToggleLanguage = () => {
    persistSettingsPreference({
      ...settings,
      language: settings.language === 'en' ? 'gu' : 'en',
    });
  };

  const handleLogout = async () => {
    await signOutLocalAccount().catch(() => undefined);
    setCurrentUser(null);
    setBilling(null);
    navigateView('chat');
    await refreshLocalWorkspace('guest');
  };

  if (!ready) {
    return (
      <div className="h-screen w-full flex items-center justify-center bg-[#F6F7FB] dark:bg-[#050507] text-sm text-slate-500 dark:text-[#909BB3]">
        Loading MARCO AI...
      </div>
    );
  }

  if (sharePayload) {
    return (
      <Suspense fallback={<LazyFallback />}>
        <SharedView
          sharePayload={sharePayload}
          onExitShare={() => {
            setSharePayload(null);
            window.history.replaceState({}, '', '/');
          }}
        />
      </Suspense>
    );
  }

  return (
    <div className="h-screen w-full flex overflow-hidden bg-[#F6F7FB] dark:bg-[#050507] text-slate-900 dark:text-[#F5F6FA]">
      <Sidebar
        currentUser={currentUser}
        billing={billing}
        conversations={conversations}
        activeConversationId={activeConversation.id}
        activeView={view}
        projects={projects}
        activeProjectId={activeProjectId}
        theme={settings.theme}
        language={settings.language}
        openMobile={openMobileSidebar}
        onCloseMobile={() => setOpenMobileSidebar(false)}
        onSelectConversation={(id) => {
          setActiveConversationId(id);
          navigateView('chat');
        }}
        onNewChat={handleNewChat}
        onRenameConversation={handleRenameConversation}
        onPinConversation={handlePinConversation}
        onDeleteConversation={handleDeleteConversation}
        onSelectProject={(id) => setActiveProjectId(id)}
        onOpenProjects={() => setShowProjectsModal(true)}
        onOpenPrompts={() => setShowPromptsModal(true)}
        onOpenGames={() => navigateView('games')}
        onOpenPricing={() => navigateView('pricing')}
        onOpenSettings={() => navigateView('settings')}
        onOpenAdmin={() => navigateView('admin')}
        onOpenSignIn={() => setShowSignInModal(true)}
        onToggleTheme={handleToggleTheme}
        onToggleLanguage={handleToggleLanguage}
        onLogout={handleLogout}
      />

      {view === 'games' ? (
        <Suspense fallback={<LazyFallback />}>
          <GamesView
            onOpenMobileMenu={() => setOpenMobileSidebar(true)}
            onBackToChat={() => navigateView('chat')}
          />
        </Suspense>
      ) : view === 'admin' && currentUser?.role === 'admin' ? (
        <Suspense fallback={<LazyFallback />}>
          <AdminPanelView
            currentUser={{
              id: currentUser.id,
              name: currentUser.email.split('@')[0],
              email: currentUser.email,
              role: currentUser.role,
              joinedDate: currentUser.createdAt || '2026-01-01',
            }}
            onClose={() => navigateView('chat')}
            onLogout={handleLogout}
            showToast={() => undefined}
          />
        </Suspense>
      ) : view === 'pricing' ? (
        <Suspense fallback={<LazyFallback />}>
          <PricingView
            currentUser={currentUser}
            billing={billing}
            language={settings.language}
            onClose={() => navigateView('chat')}
            onOpenSignIn={() => setShowSignInModal(true)}
            onOpenSettings={() => navigateView('settings')}
            onRefreshBilling={() => {
              refreshBilling().catch(() => undefined);
            }}
          />
        </Suspense>
      ) : view === 'billing_success' ? (
        <Suspense fallback={<LazyFallback />}>
          <BillingSuccessView
            currentUser={currentUser}
            billing={billing}
            language={settings.language}
            onRefreshBilling={refreshBilling}
            onOpenSignIn={() => setShowSignInModal(true)}
            onGoChat={() => navigateView('chat')}
            onGoSettings={() => navigateView('settings')}
          />
        </Suspense>
      ) : view === 'settings' ? (
        <Suspense fallback={<LazyFallback />}>
          <SettingsView
            userId={userId}
            currentUser={currentUser}
            billing={billing}
            language={settings.language}
            settings={settings}
            providers={providers}
            keys={keys}
            onClose={() => navigateView('chat')}
            onOpenSignIn={() => setShowSignInModal(true)}
            onOpenPricing={() => navigateView('pricing')}
            onSettingsUpdated={persistSettingsPreference}
            onSyncModels={async () => {
              const latestEnv = await refreshEnvModels();
              const latestKeys = await loadDecryptedIntegrationKeys(userId);
              setLocalKeys(latestKeys);
              const merged = mergeProvidersWithLocalKeys(latestEnv, latestKeys);
              const currentProvConnected = merged.some(
                (p) =>
                  p.id === activeConversation.providerId &&
                  p.connected &&
                  p.models.some(isChatCapableModel)
              );
              if (!currentProvConnected && activeConversation.messages.length === 0) {
                const picked = pickDefaultChatModel(settings, merged);
                handleUpdateConversation({
                  ...activeConversation,
                  providerId: picked.providerId,
                  modelId: picked.modelId,
                });
              }
            }}
            onWorkspaceDataChanged={async () => {
              await refreshLocalWorkspace(userId);
            }}
            onDataCleared={async () => {
              setCurrentUser(null);
              setBilling(null);
              await refreshLocalWorkspace('guest');
              navigateView('chat');
            }}
          />
        </Suspense>
      ) : (
        <ChatView
          currentUser={currentUser}
          billing={billing}
          guestConfig={guestConfig}
          localKeys={localKeys}
          conversation={activeConversation}
          providers={providers}
          keys={keys}
          settings={settings}
          activeProject={activeProject}
          draftInsertText={draftInsertText}
          onConsumeDraftInsert={() => setDraftInsertText(null)}
          onUpdateConversation={handleUpdateConversation}
          onModelChange={handleModelChange}
          onSyncModels={async () => {
            const latestEnv = await refreshEnvModels();
            const latestKeys = await loadDecryptedIntegrationKeys(userId);
            setLocalKeys(latestKeys);
            mergeProvidersWithLocalKeys(latestEnv, latestKeys);
          }}
          onRefreshBilling={() => {
            refreshBilling().catch(() => undefined);
          }}
          onReturnHome={handleReturnHome}
          onOpenPricing={() => navigateView('pricing')}
          onOpenSettings={() => navigateView('settings')}
          onOpenSignIn={() => setShowSignInModal(true)}
          onOpenMobileMenu={() => setOpenMobileSidebar(true)}
        />
      )}

      {showProjectsModal && (
        <Suspense fallback={null}>
          <ProjectsModal
            userId={userId}
            projects={projects}
            onClose={() => setShowProjectsModal(false)}
            onProjectsChange={setProjects}
            onActivateProject={(projectId) => {
              setActiveProjectId(projectId);
              handleUpdateConversation({ ...activeConversation, projectId });
            }}
          />
        </Suspense>
      )}

      {showPromptsModal && (
        <Suspense fallback={null}>
          <PromptLibraryModal
            userId={userId}
            prompts={prompts}
            onClose={() => setShowPromptsModal(false)}
            onPromptsChange={setPrompts}
            onInsertPrompt={(content) => {
              setDraftInsertText(content);
              navigateView('chat');
            }}
          />
        </Suspense>
      )}

      {showSignInModal && (
        <Suspense fallback={null}>
          <LoginView
            onClose={() => setShowSignInModal(false)}
            onAuthenticated={(user) => {
              setShowSignInModal(false);
              setCurrentUser(user);
              refreshLocalWorkspace(user.id).catch(() => undefined);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
