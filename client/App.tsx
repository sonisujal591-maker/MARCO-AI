import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isChatCapableModel } from '../shared/modelClassifier';
import type {
  AuthStatus,
  BillingStatusResponse,
  Conversation,
  GuestConfig,
  IntegrationKeyStatus,
  LlmProviderId,
  MarcoSettings,
  Project,
  PromptTemplate,
  ProviderSummary,
} from '../shared/types';
import { AdminPanelView } from './components/AdminPanelView';
import { BillingSuccessView } from './components/BillingSuccessView';
import { ChatView } from './components/ChatView';
import { LoginView } from './components/LoginView';
import { PricingView } from './components/PricingView';
import { ProjectsModal } from './components/ProjectsModal';
import { PromptLibraryModal } from './components/PromptLibraryModal';
import { SettingsView } from './components/SettingsView';
import { SharedView } from './components/SharedView';
import { Sidebar } from './components/Sidebar';
import {
  deleteConversation,
  fetchBillingMe,
  fetchConversations,
  fetchModelsAndSettings,
  fetchProjects,
  fetchPromptTemplates,
  fetchSettingsBundle,
  getAuthStatus,
  logoutWorkspace,
  saveConversation,
  setClientSessionActive,
  setOnSessionExpired,
  syncModels,
  updateSettings,
} from './services/api';
import {
  type GuestByokStore,
  buildGuestKeyStatuses,
  loadGuestByokStore,
  loadGuestConversations,
  loadGuestSettings,
  mergeGuestProviders,
  removeGuestByokKey,
  saveGuestByokKey,
  saveGuestConversations,
  saveGuestSettings,
} from './services/guestStorage';

const DEFAULT_GUEST_CONFIG: GuestConfig = {
  mode: 'byok',
  rateLimitPerHour: 20,
  allowImageGen: false,
  allowWebSearch: false,
  maxUploadBytes: 5 * 1024 * 1024,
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

type AppView = 'chat' | 'settings' | 'admin' | 'pricing' | 'billing_success';

export default function App() {
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [billing, setBilling] = useState<BillingStatusResponse | null>(null);
  const [showSignInModal, setShowSignInModal] = useState(false);
  const [view, setView] = useState<AppView>(() => {
    const pathname = window.location.pathname;
    if (pathname === '/billing/success') return 'billing_success';
    if (pathname === '/pricing') return 'pricing';
    return 'chat';
  });
  const [providers, setProviders] = useState<ProviderSummary[]>([]);
  const [serverGuestProviders, setServerGuestProviders] = useState<ProviderSummary[]>([]);
  const [keys, setKeys] = useState<IntegrationKeyStatus[]>([]);
  const [settings, setSettings] = useState<MarcoSettings>(FALLBACK_SETTINGS);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [prompts, setPrompts] = useState<PromptTemplate[]>([]);
  const [guestByokStore, setGuestByokStore] = useState<GuestByokStore>(() => loadGuestByokStore());
  const [showProjectsModal, setShowProjectsModal] = useState(false);
  const [showPromptsModal, setShowPromptsModal] = useState(false);
  const [openMobileSidebar, setOpenMobileSidebar] = useState(false);
  const [draftInsertText, setDraftInsertText] = useState<string | null>(null);
  const [shareIdParam, setShareIdParam] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('share');
  });

  const guestConfig = authStatus?.guestConfig ?? DEFAULT_GUEST_CONFIG;
  const isAuthenticated = Boolean(authStatus?.authenticated && authStatus.user);

  const guestConfigRef = useRef(guestConfig);
  guestConfigRef.current = guestConfig;

  useEffect(() => {
    document.documentElement.classList.toggle('dark', settings.theme === 'dark');
  }, [settings.theme]);

  const refreshBilling = useCallback(async (): Promise<BillingStatusResponse | null> => {
    if (!isAuthenticated) {
      setBilling(null);
      return null;
    }
    try {
      const next = await fetchBillingMe();
      setBilling(next);
      return next;
    } catch {
      return null;
    }
  }, [isAuthenticated]);

  const loadGuestWorkspace = useCallback(
    async (cfg: GuestConfig, currentByok: GuestByokStore = loadGuestByokStore()) => {
      setGuestByokStore(currentByok);
      setBilling(null);
      setProjects([]);
      setPrompts([]);
      setActiveProjectId(null);

      let fetchedProviders: ProviderSummary[] = [];
      let baseSettings = FALLBACK_SETTINGS;
      try {
        const res = await fetchModelsAndSettings();
        fetchedProviders = res.providers;
        baseSettings = res.settings;
      } catch {
        // Fallback offline defaults still render the workspace cleanly
      }

      setServerGuestProviders(fetchedProviders);
      const mergedProviders = mergeGuestProviders(fetchedProviders, cfg, currentByok);
      const guestKeys = buildGuestKeyStatuses(mergedProviders, cfg, currentByok);
      const mergedSettings = loadGuestSettings(baseSettings);

      setProviders(mergedProviders);
      setKeys(guestKeys);
      setSettings(mergedSettings);

      const storedChats = loadGuestConversations();
      if (storedChats.length === 0) {
        const fresh = createBlankConversation(mergedSettings, mergedProviders, null);
        setConversations([fresh]);
        setActiveConversationId(fresh.id);
      } else {
        setConversations(storedChats);
        setActiveConversationId(storedChats[0].id);
      }
    },
    []
  );

  const loadWorkspaceData = useCallback(async (userId: string) => {
    const [bundle, convRes, projRes, promptRes, billingRes] = await Promise.all([
      fetchSettingsBundle(),
      fetchConversations(),
      fetchProjects(),
      fetchPromptTemplates(),
      fetchBillingMe().catch(() => null),
    ]);

    setSettings(bundle.settings);
    setProviders(bundle.providers);
    setKeys(bundle.keys);
    setProjects(projRes.projects);
    setPrompts(promptRes.prompts);
    setBilling(billingRes);

    const list = convRes.conversations;
    if (list.length === 0) {
      const fresh = createBlankConversation(bundle.settings, bundle.providers, null);
      setConversations([fresh]);
      setActiveConversationId(fresh.id);
    } else {
      setConversations(list);
      setActiveConversationId(list[0].id);
    }

    // Scope any UI cache strictly to userId
    try {
      localStorage.setItem('marco_ai_last_user', userId);
    } catch {
      // Ignore storage error
    }
  }, []);

  useEffect(() => {
    setOnSessionExpired(() => {
      setClientSessionActive(false);
      setBilling(null);
      const fallbackCfg = guestConfigRef.current;
      setAuthStatus((prev) => ({
        authenticated: false,
        needsBootstrap: prev?.needsBootstrap ?? false,
        sharedKeysEnabled: prev?.sharedKeysEnabled ?? false,
        guestConfig: prev?.guestConfig ?? fallbackCfg,
        user: null,
        expiresAt: null,
      }));
      setView('chat');
      loadGuestWorkspace(fallbackCfg).catch(() => undefined);
    });

    getAuthStatus()
      .then((status) => {
        setAuthStatus(status);
        if (status.authenticated && status.user) {
          setClientSessionActive(true);
          loadWorkspaceData(status.user.id).catch(() => undefined);
        } else {
          setClientSessionActive(false);
          loadGuestWorkspace(status.guestConfig).catch(() => undefined);
        }
      })
      .catch(() => {
        setClientSessionActive(false);
        setAuthStatus({
          authenticated: false,
          needsBootstrap: false,
          sharedKeysEnabled: false,
          guestConfig: DEFAULT_GUEST_CONFIG,
          user: null,
          expiresAt: null,
        });
        loadGuestWorkspace(DEFAULT_GUEST_CONFIG).catch(() => undefined);
      });
  }, [loadGuestWorkspace, loadWorkspaceData]);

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
      setConversations((prev) => {
        const exists = prev.some((c) => c.id === updated.id);
        const nextList = exists
          ? prev.map((c) => (c.id === updated.id ? updated : c))
          : [updated, ...prev];
        if (!isAuthenticated) {
          saveGuestConversations(nextList);
        }
        return nextList;
      });
      if (isAuthenticated && updated.messages.length > 0) {
        saveConversation(updated).catch(() => undefined);
      }
    },
    [isAuthenticated]
  );

  const navigateView = useCallback((nextView: AppView) => {
    setView(nextView);
    if (nextView === 'pricing') {
      if (window.location.pathname !== '/pricing') {
        window.history.replaceState({}, '', '/pricing');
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
    if (isAuthenticated) {
      deleteConversation(id).catch(() => undefined);
    }
    setConversations((prev) => {
      const remaining = prev.filter((c) => c.id !== id);
      if (!isAuthenticated) {
        saveGuestConversations(remaining);
      }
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
    if (isAuthenticated) {
      updateSettings(next).catch(() => undefined);
    } else {
      saveGuestSettings(next);
    }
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

  const handleSaveGuestByok = (
    providerId: LlmProviderId,
    apiKey: string,
    summary: ProviderSummary
  ) => {
    const nextStore = saveGuestByokKey(providerId, apiKey, summary);
    setGuestByokStore(nextStore);
    const mergedProviders = mergeGuestProviders(serverGuestProviders, guestConfig, nextStore);
    setProviders(mergedProviders);
    setKeys(buildGuestKeyStatuses(mergedProviders, guestConfig, nextStore));

    // Automatically select newly verified chat-capable model when current chat has no connected provider
    const currentProvConnected = mergedProviders.some(
      (p) =>
        p.id === activeConversation.providerId &&
        p.connected &&
        p.models.some(isChatCapableModel)
    );
    const chatModels = summary.models.filter(isChatCapableModel);
    if (!currentProvConnected && chatModels.length > 0) {
      const preferred =
        providerId === 'openai'
          ? chatModels.find((m) => m.id === 'gpt-4o-mini') || chatModels[0]
          : chatModels[0];
      handleUpdateConversation({
        ...activeConversation,
        providerId,
        modelId: preferred.id,
      });
    }
  };

  const handleRemoveGuestByok = (providerId: LlmProviderId) => {
    const nextStore = removeGuestByokKey(providerId);
    setGuestByokStore(nextStore);
    const mergedProviders = mergeGuestProviders(serverGuestProviders, guestConfig, nextStore);
    setProviders(mergedProviders);
    setKeys(buildGuestKeyStatuses(mergedProviders, guestConfig, nextStore));
  };

  const handleLogout = async () => {
    await logoutWorkspace().catch(() => undefined);
    setClientSessionActive(false);
    setBilling(null);
    const cfg = authStatus?.guestConfig ?? DEFAULT_GUEST_CONFIG;
    setAuthStatus((prev) => ({
      authenticated: false,
      needsBootstrap: prev?.needsBootstrap ?? false,
      sharedKeysEnabled: prev?.sharedKeysEnabled ?? false,
      guestConfig: cfg,
      user: null,
      expiresAt: null,
    }));
    navigateView('chat');
    await loadGuestWorkspace(cfg);
  };

  if (!authStatus) {
    return (
      <div className="h-screen w-full flex items-center justify-center bg-[#F9F6F2] dark:bg-[#11100E] text-sm text-stone-400">
        Loading MARCO AI...
      </div>
    );
  }

  if (shareIdParam) {
    return (
      <SharedView
        shareId={shareIdParam}
        onExitShare={() => {
          setShareIdParam(null);
          window.history.replaceState({}, '', '/');
        }}
      />
    );
  }

  const currentUser = authStatus.authenticated ? authStatus.user : null;

  return (
    <div className="h-screen w-full flex overflow-hidden bg-[#F9F6F2] dark:bg-[#11100E] text-stone-900 dark:text-[#F5EFE6]">
      <Sidebar
        currentUser={currentUser}
        billing={billing}
        conversations={conversations}
        activeConversationId={activeConversation.id}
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
        onOpenPricing={() => navigateView('pricing')}
        onOpenSettings={() => navigateView('settings')}
        onOpenAdmin={() => navigateView('admin')}
        onOpenSignIn={() => setShowSignInModal(true)}
        onToggleTheme={handleToggleTheme}
        onToggleLanguage={handleToggleLanguage}
        onLogout={handleLogout}
      />

      {view === 'admin' && currentUser?.role === 'admin' ? (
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
          showToast={() => {}}
        />
      ) : view === 'pricing' ? (
        <PricingView
          currentUser={currentUser}
          billing={billing}
          language={settings.language}
          onClose={() => navigateView('chat')}
          onOpenSignIn={() => setShowSignInModal(true)}
        />
      ) : view === 'billing_success' ? (
        <BillingSuccessView
          currentUser={currentUser}
          billing={billing}
          language={settings.language}
          onRefreshBilling={refreshBilling}
          onOpenSignIn={() => setShowSignInModal(true)}
          onGoChat={() => navigateView('chat')}
          onGoSettings={() => navigateView('settings')}
        />
      ) : view === 'settings' ? (
        <SettingsView
          currentUser={currentUser}
          billing={billing}
          language={settings.language}
          sharedKeysEnabled={authStatus.sharedKeysEnabled}
          guestConfig={guestConfig}
          settings={settings}
          providers={providers}
          keys={keys}
          onClose={() => navigateView('chat')}
          onOpenSignIn={() => setShowSignInModal(true)}
          onOpenPricing={() => navigateView('pricing')}
          onSettingsUpdated={(next) => {
            setSettings(next);
            if (!currentUser) {
              saveGuestSettings(next);
            }
          }}
          onProvidersUpdated={(next) => {
            setProviders(next);
            const currentProvConnected = next.some(
              (p) =>
                p.id === activeConversation.providerId &&
                p.connected &&
                p.models.some(isChatCapableModel)
            );
            if (!currentProvConnected && activeConversation.messages.length === 0) {
              const picked = pickDefaultChatModel(settings, next);
              if (
                picked.providerId !== activeConversation.providerId ||
                picked.modelId !== activeConversation.modelId
              ) {
                handleUpdateConversation({
                  ...activeConversation,
                  providerId: picked.providerId,
                  modelId: picked.modelId,
                });
              }
            }
          }}
          onKeysUpdated={(next) => setKeys(next)}
          onSaveGuestByok={handleSaveGuestByok}
          onRemoveGuestByok={handleRemoveGuestByok}
        />
      ) : (
        <ChatView
          currentUser={currentUser}
          billing={billing}
          guestConfig={guestConfig}
          guestByokKeys={guestByokStore.keys}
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
            const res = await syncModels();
            if (currentUser) {
              setProviders(res.providers);
            } else {
              setServerGuestProviders(res.providers);
              setProviders(mergeGuestProviders(res.providers, guestConfig, guestByokStore));
            }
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
        <ProjectsModal
          isAuthenticated={Boolean(currentUser)}
          projects={projects}
          onClose={() => setShowProjectsModal(false)}
          onOpenSignIn={() => setShowSignInModal(true)}
          onProjectsChange={setProjects}
          onActivateProject={(projectId) => {
            setActiveProjectId(projectId);
            handleUpdateConversation({ ...activeConversation, projectId });
          }}
        />
      )}

      {showPromptsModal && (
        <PromptLibraryModal
          isAuthenticated={Boolean(currentUser)}
          prompts={prompts}
          onClose={() => setShowPromptsModal(false)}
          onOpenSignIn={() => setShowSignInModal(true)}
          onPromptsChange={setPrompts}
          onInsertPrompt={(content) => {
            setDraftInsertText(content);
            setView('chat');
          }}
        />
      )}

      {showSignInModal && (
        <LoginView
          needsBootstrap={authStatus.needsBootstrap}
          onClose={() => setShowSignInModal(false)}
          onAuthenticated={(status) => {
            setShowSignInModal(false);
            setAuthStatus(status);
            if (status.user) {
              setClientSessionActive(true);
              loadWorkspaceData(status.user.id).catch(() => undefined);
            }
          }}
        />
      )}
    </div>
  );
}
