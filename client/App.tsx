import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isChatCapableModel } from '../shared/modelClassifier';
import type {
  AuthProvidersStatus,
  BillingStatusResponse,
  CentralAiPublicConfig,
  Conversation,
  GuestConfig,
  IntegrationKeyId,
  IntegrationKeyStatus,
  LlmProviderId,
  MarcoCatalogModel,
  MarcoSettings,
  Project,
  PromptTemplate,
  ProviderSummary,
  UserPublic,
} from '../shared/types';
import { AuthView } from './components/AuthView';
import { ChatView } from './components/ChatView';
import { Hero } from './components/Hero';
import { Sidebar } from './components/Sidebar';
import {
  type StudioCapabilities,
  deleteServerConversation,
  fetchAuthStatus,
  fetchEnvModels,
  fetchServerBillingStatus,
  fetchServerSettings,
  listServerConversations,
  listServerProjects,
  listServerPrompts,
  logoutAccount,
  saveServerConversation,
  saveServerProject,
  saveServerPrompt,
  saveServerSettings,
  setSessionExpiredHandler,
} from './services/api';
import {
  buildMergedKeyStatuses,
  mergeProvidersWithLocalKeys,
} from './services/guestStorage';
import {
  deleteLocalConversation,
  listLocalConversations,
  listLocalProjects,
  listLocalPrompts,
  loadLocalSettings,
  migrateLegacyLocalStorage,
  requestPersistentStorage,
  saveLocalConversation,
  saveLocalProject,
  saveLocalPrompt,
  saveLocalSettings,
} from './services/localDb';

const GamesView = lazy(() =>
  import('./components/GamesView').then((m) => ({ default: m.GamesView }))
);
const VideoGenView = lazy(() =>
  import('./components/VideoGenView').then((m) => ({ default: m.VideoGenView }))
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
const BillingDashboardView = lazy(() =>
  import('./components/BillingDashboardView').then((m) => ({ default: m.BillingDashboardView }))
);
const AdminPanelView = lazy(() =>
  import('./components/AdminPanelView').then((m) => ({ default: m.AdminPanelView }))
);
const AdminPricingView = lazy(() =>
  import('./components/AdminPricingView').then((m) => ({ default: m.AdminPricingView }))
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

const DEFAULT_PROVIDERS_STATUS: AuthProvidersStatus = {
  smsConfigured: false,
  emailOtpConfigured: false,
  googleConfigured: false,
  googleClientId: null,
  missingSmsEnv: ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER'],
  missingEmailEnv: ['RESEND_API_KEY', 'EMAIL_FROM'],
  missingGoogleEnv: ['GOOGLE_CLIENT_ID', 'VITE_GOOGLE_CLIENT_ID'],
};

const FALLBACK_SETTINGS: MarcoSettings = {
  defaultProvider: 'openrouter',
  defaultModel: '',
  temperature: 0.7,
  maxTokens: 2048,
  topP: 1,
  systemPrompt:
    'You are MARCO AI, a precise, helpful AI assistant created and developed by Sujal Soni. Format replies cleanly in Markdown.',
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
  providers: ProviderSummary[],
  centralAi?: CentralAiPublicConfig | null,
  catalogModels?: MarcoCatalogModel[]
): { providerId: LlmProviderId; modelId: string } {
  const connectedModels = providers.flatMap((p) =>
    p.connected ? p.models.filter(isChatCapableModel) : []
  );

  if (catalogModels && catalogModels.length > 0) {
    const activeCatalogChat = catalogModels.filter(
      (m) => m.category === 'chat' && m.enabled
    );
    const catalogDefault =
      activeCatalogChat.find((m) => m.isDefault) || activeCatalogChat[0];
    if (catalogDefault) {
      return {
        providerId: catalogDefault.providerId as LlmProviderId,
        modelId: catalogDefault.rawModelId,
      };
    }
  }

  const preferredAvailable = settings.defaultModel
    ? connectedModels.find(
        (m) => m.providerId === settings.defaultProvider && m.id === settings.defaultModel
      )
    : undefined;
  if (preferredAvailable) {
    return { providerId: preferredAvailable.providerId, modelId: preferredAvailable.id };
  }
  if (centralAi?.configured) {
    const enabledSlots = centralAi.models.filter((m) => m.enabled);
    const defaultSlot =
      enabledSlots.find((m) => m.id === centralAi.defaultModelId) || enabledSlots[0];
    if (defaultSlot) {
      return { providerId: 'openrouter', modelId: defaultSlot.id };
    }
  }
  const picked = connectedModels[0];
  if (picked) {
    return { providerId: picked.providerId, modelId: picked.id };
  }
  return {
    providerId: 'openrouter',
    modelId: centralAi?.configured ? centralAi.defaultModelId : '',
  };
}

function createBlankConversation(
  settings: MarcoSettings,
  providers: ProviderSummary[],
  projectId: string | null,
  centralAi?: CentralAiPublicConfig | null,
  catalogModels?: MarcoCatalogModel[]
): Conversation {
  const picked = pickDefaultChatModel(settings, providers, centralAi, catalogModels);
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

type AppView =
  | 'hero'
  | 'auth'
  | 'chat'
  | 'video'
  | 'games'
  | 'settings'
  | 'admin'
  | 'admin_pricing'
  | 'pricing'
  | 'billing_dashboard'
  | 'billing_success';

const LazyFallback = () => (
  <div className="flex-1 flex items-center justify-center bg-[#F6F7FB] dark:bg-[#050507] text-xs text-slate-500 dark:text-[#909BB3]">
    Loading...
  </div>
);

export default function App() {
  const [ready, setReady] = useState(false);
  const [currentUser, setCurrentUser] = useState<UserPublic | null>(null);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [providersStatus, setProvidersStatus] = useState<AuthProvidersStatus>(
    DEFAULT_PROVIDERS_STATUS
  );
  const [authInitialMode, setAuthInitialMode] = useState<'login' | 'signup'>(() =>
    typeof window !== 'undefined' && window.location.pathname === '/signup' ? 'signup' : 'login'
  );
  const [billing, setBilling] = useState<BillingStatusResponse | null>(null);
  const [guestConfig, setGuestConfig] = useState<GuestConfig>(DEFAULT_GUEST_CONFIG);
  const [focusComposerSignal, setFocusComposerSignal] = useState(0);

  const [errorModalMessage, setErrorModalMessage] = useState<string | null>(null);

  const initialRequestedView = useMemo<AppView>(() => {
    const pathname = window.location.pathname;
    if (pathname.startsWith('/admin')) {
      return pathname === '/admin/pricing' ? 'admin_pricing' : 'admin';
    }
    if (pathname === '/login' || pathname === '/signup') return 'auth';
    if (pathname === '/billing/success') return 'billing_success';
    if (pathname === '/dashboard/billing') return 'billing_dashboard';
    if (pathname === '/pricing') return 'pricing';
    if (pathname === '/games') return 'games';
    if (pathname === '/video') return 'video';
    if (pathname === '/settings') return 'settings';
    if (pathname === '/chat') return 'chat';
    return 'hero';
  }, []);

  const [view, setView] = useState<AppView>('hero');

  const pricingReturnViewRef = useRef<'hero' | 'chat'>('chat');
  const postAuthViewRef = useRef<AppView>('chat');
  const pendingProviderRef = useRef<LlmProviderId | null>(null);

  const [centralAi, setCentralAi] = useState<CentralAiPublicConfig | null>(null);
  const [envProviders, setEnvProviders] = useState<ProviderSummary[]>([]);
  const [envKeys, setEnvKeys] = useState<IntegrationKeyStatus[]>([]);
  const [catalogModels, setCatalogModels] = useState<MarcoCatalogModel[]>([]);
  const [imageModels, setImageModels] = useState<MarcoCatalogModel[]>([]);
  const [videoModels, setVideoModels] = useState<MarcoCatalogModel[]>([]);
  const [capabilities, setCapabilities] = useState<StudioCapabilities | null>(null);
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
    () => mergeProvidersWithLocalKeys(envProviders),
    [envProviders]
  );

  const keys = useMemo(
    () => buildMergedKeyStatuses(envKeys),
    [envKeys]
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

  const navigateView = useCallback((nextView: AppView) => {
    setView(nextView);
    if (nextView === 'pricing') {
      if (window.location.pathname !== '/pricing') {
        window.history.replaceState({}, '', '/pricing');
      }
    } else if (nextView === 'billing_dashboard') {
      if (window.location.pathname !== '/dashboard/billing') {
        window.history.replaceState({}, '', '/dashboard/billing');
      }
    } else if (nextView === 'admin_pricing') {
      if (window.location.pathname !== '/admin/pricing') {
        window.history.replaceState({}, '', '/admin/pricing');
      }
    } else if (nextView === 'games') {
      if (window.location.pathname !== '/games') {
        window.history.replaceState({}, '', '/games');
      }
    } else if (nextView === 'video') {
      if (window.location.pathname !== '/video') {
        window.history.replaceState({}, '', '/video');
      }
    } else if (nextView === 'auth') {
      if (window.location.pathname !== '/login' && window.location.pathname !== '/signup') {
        window.history.replaceState({}, '', '/login');
      }
    } else if (nextView !== 'billing_success' && window.location.pathname !== '/') {
      window.history.replaceState({}, '', '/');
    }
  }, []);

  const openAuthGate = useCallback(
    (mode: 'login' | 'signup' = 'login', targetAfterAuth: AppView = 'chat') => {
      setAuthInitialMode(mode);
      postAuthViewRef.current = targetAfterAuth;
      navigateView('auth');
    },
    [navigateView]
  );

  const refreshEnvModels = useCallback(async (): Promise<{
    providers: ProviderSummary[];
    centralAi: CentralAiPublicConfig | null;
    catalogModels: MarcoCatalogModel[];
    imageModels: MarcoCatalogModel[];
    videoModels: MarcoCatalogModel[];
    capabilities: StudioCapabilities | null;
  }> => {
    try {
      const res = await fetchEnvModels();
      const nextCatalog = res.catalogModels ?? [];
      const nextImages = res.imageModels ?? [];
      const nextVideos = res.videoModels ?? [];
      const nextCaps = res.capabilities ?? null;
      setCentralAi(res.centralAi ?? null);
      setEnvProviders(res.providers);
      setEnvKeys(res.envKeys);
      setGuestConfig(res.config);
      setCatalogModels(nextCatalog);
      setImageModels(nextImages);
      setVideoModels(nextVideos);
      setCapabilities(nextCaps);
      return {
        providers: res.providers,
        centralAi: res.centralAi ?? null,
        catalogModels: nextCatalog,
        imageModels: nextImages,
        videoModels: nextVideos,
        capabilities: nextCaps,
      };
    } catch {
      return {
        providers: [] as ProviderSummary[],
        centralAi: null,
        catalogModels: [],
        imageModels: [],
        videoModels: [],
        capabilities: null,
      };
    }
  }, []);

  const hydrateAuthenticatedWorkspace = useCallback(
    async (user: UserPublic, latestEnvProviders?: ProviderSummary[]) => {
      const [
        fetchedEnvRes,
        serverConvsRes,
        serverProjectsRes,
        serverPromptsRes,
        serverSettingsRes,
        serverBillingRes,
        localUserConvs,
        localGuestConvs,
        localUserProjects,
        localGuestProjects,
        localUserPrompts,
        localGuestPrompts,
        localUserSettings,
      ] = await Promise.all([
        latestEnvProviders
          ? Promise.resolve({
              providers: latestEnvProviders,
              centralAi,
              catalogModels,
              imageModels,
              videoModels,
              capabilities,
            })
          : refreshEnvModels(),
        listServerConversations().catch(() => ({ conversations: [] as Conversation[] })),
        listServerProjects().catch(() => ({ projects: [] as Project[] })),
        listServerPrompts().catch(() => ({ prompts: [] as PromptTemplate[] })),
        fetchServerSettings().catch(() => ({ settings: null as MarcoSettings | null })),
        fetchServerBillingStatus().catch(() => null),
        listLocalConversations(user.id).catch(() => [] as Conversation[]),
        listLocalConversations('guest').catch(() => [] as Conversation[]),
        listLocalProjects(user.id).catch(() => [] as Project[]),
        listLocalProjects('guest').catch(() => [] as Project[]),
        listLocalPrompts(user.id).catch(() => [] as PromptTemplate[]),
        listLocalPrompts('guest').catch(() => [] as PromptTemplate[]),
        loadLocalSettings(user.id, FALLBACK_SETTINGS).catch(() => FALLBACK_SETTINGS),
      ]);

      // Non-destructive migration of prior local IndexedDB guest/user items into authenticated account
      const serverConvMap = new Map<string, Conversation>();
      for (const c of serverConvsRes.conversations) {
        serverConvMap.set(c.id, c);
      }
      const localConvsToMigrate = [...localUserConvs, ...localGuestConvs].filter(
        (c) => c.messages.length > 0 && !serverConvMap.has(c.id)
      );
      if (localConvsToMigrate.length > 0) {
        await Promise.all(
          localConvsToMigrate.map(async (c) => {
            await saveServerConversation(c).catch(() => undefined);
            serverConvMap.set(c.id, c);
          })
        );
      }

      const mergedConvs = Array.from(serverConvMap.values()).sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
        return b.updatedAt.localeCompare(a.updatedAt);
      });

      const serverProjMap = new Map<string, Project>();
      for (const p of serverProjectsRes.projects) {
        serverProjMap.set(p.id, p);
      }
      for (const p of [...localUserProjects, ...localGuestProjects]) {
        if (!serverProjMap.has(p.id)) {
          await saveServerProject(p).catch(() => undefined);
          serverProjMap.set(p.id, p);
        }
      }
      const mergedProjects = Array.from(serverProjMap.values());

      const serverPromptMap = new Map<string, PromptTemplate>();
      for (const pr of serverPromptsRes.prompts) {
        serverPromptMap.set(pr.id, pr);
      }
      for (const pr of [...localUserPrompts, ...localGuestPrompts]) {
        if (!serverPromptMap.has(pr.id)) {
          await saveServerPrompt(pr).catch(() => undefined);
          serverPromptMap.set(pr.id, pr);
        }
      }
      const mergedPrompts = Array.from(serverPromptMap.values());

      // Keep local IndexedDB cache in sync without deleting existing data
      await Promise.all([
        ...mergedConvs.slice(0, 40).map((c) => saveLocalConversation(user.id, c).catch(() => undefined)),
        ...mergedProjects.map((p) => saveLocalProject(user.id, p).catch(() => undefined)),
        ...mergedPrompts.map((pr) => saveLocalPrompt(user.id, pr).catch(() => undefined)),
      ]);

      const effectiveSettings = serverSettingsRes.settings || localUserSettings;
      if (!serverSettingsRes.settings) {
        await saveServerSettings(effectiveSettings).catch(() => undefined);
      } else {
        await saveLocalSettings(user.id, effectiveSettings).catch(() => undefined);
      }

      const mergedProv = mergeProvidersWithLocalKeys(fetchedEnvRes.providers);
      const effectiveCentralAi = fetchedEnvRes.centralAi;

      setSettings(effectiveSettings);
      setProjects(mergedProjects);
      setPrompts(mergedPrompts);
      if (serverBillingRes?.billing) {
        setBilling(serverBillingRes.billing);
      }

      if (mergedConvs.length === 0) {
        const fresh = createBlankConversation(
          effectiveSettings,
          mergedProv,
          null,
          effectiveCentralAi,
          fetchedEnvRes.catalogModels
        );
        setConversations([fresh]);
        setActiveConversationId(fresh.id);
      } else {
        setConversations(mergedConvs);
        setActiveConversationId(mergedConvs[0].id);
      }

      return mergedProv;
    },
    [capabilities, catalogModels, centralAi, imageModels, refreshEnvModels, videoModels]
  );

  const refreshBilling = useCallback(async (): Promise<BillingStatusResponse | null> => {
    if (!currentUser) {
      setBilling(null);
      return null;
    }
    const res = await fetchServerBillingStatus().catch(() => null);
    const next = res?.billing ?? null;
    setBilling(next);
    return next;
  }, [currentUser]);

  // Register global 401 session expiry handler
  useEffect(() => {
    setSessionExpiredHandler(() => {
      setCurrentUser(null);
      setBilling(null);
      setCentralAi(null);
      setEnvProviders([]);
      setEnvKeys([]);
      setCatalogModels([]);
      setImageModels([]);
      setVideoModels([]);
      setCapabilities(null);
      setConversations([]);
      setActiveConversationId(null);
      postAuthViewRef.current = 'chat';
      navigateView('auth');
    });
    return () => setSessionExpiredHandler(null);
  }, [navigateView]);

  // Initial Boot
  useEffect(() => {
    let active = true;
    (async () => {
      await Promise.all([requestPersistentStorage(), migrateLegacyLocalStorage()]);
      const status = await fetchAuthStatus().catch(() => null);
      if (!active) return;

      if (status) {
        setNeedsBootstrap(status.needsBootstrap);
        setProvidersStatus(status.providersStatus ?? DEFAULT_PROVIDERS_STATUS);
      }

      if (status?.authenticated && status.user) {
        setCurrentUser(status.user);
        setBilling(status.billing ?? null);
        await hydrateAuthenticatedWorkspace(status.user);
        if (!active) return;
        let nextView = initialRequestedView === 'auth' ? 'chat' : initialRequestedView;
        if ((nextView === 'admin' || nextView === 'admin_pricing') && !status.user.isOwnerAdmin) {
          setErrorModalMessage('Access Denied: Owner Admin privileges are required to access the admin panel.');
          nextView = 'chat';
          window.history.replaceState({}, '', '/chat');
        }
        navigateView(nextView);
      } else {
        setCurrentUser(null);
        setBilling(null);
        const guestSettings = await loadLocalSettings('guest', FALLBACK_SETTINGS).catch(
          () => FALLBACK_SETTINGS
        );
        if (!active) return;
        setSettings(guestSettings);

        if (initialRequestedView === 'pricing') {
          pricingReturnViewRef.current = 'hero';
          navigateView('pricing');
        } else if (initialRequestedView !== 'hero') {
          postAuthViewRef.current =
            initialRequestedView === 'auth' ? 'chat' : initialRequestedView;
          navigateView('auth');
        } else {
          navigateView('hero');
        }
      }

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
      createBlankConversation(settings, providers, activeProjectId, centralAi, catalogModels)
    );
  }, [
    conversations,
    activeConversationId,
    settings,
    providers,
    activeProjectId,
    centralAi,
    catalogModels,
  ]);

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
        if (currentUser) {
          saveServerConversation(updated).catch(() => undefined);
        }
      }
      if (increasedAssistantTurn && currentUser) {
        fetchServerBillingStatus()
          .then((res) => setBilling(res.billing))
          .catch(() => undefined);
      }
    },
    [userId, currentUser]
  );

  const applyPreferredProviderIfAvailable = useCallback(
    (preferredProviderId: LlmProviderId, mergedProvList: ProviderSummary[]) => {
      const targetProv = mergedProvList.find((p) => p.id === preferredProviderId);
      const firstChatModel = targetProv?.models.find(isChatCapableModel);
      let chosenProviderId: LlmProviderId | null = null;
      let chosenModelId: string | null = null;

      if (targetProv?.connected && firstChatModel) {
        chosenProviderId = preferredProviderId;
        chosenModelId = firstChatModel.id;
      } else if (centralAi?.configured) {
        const tagSearch =
          preferredProviderId === 'gemini'
            ? 'google'
            : preferredProviderId === 'anthropic'
            ? 'anthropic'
            : preferredProviderId === 'openai'
            ? 'openai'
            : 'meta';
        const matchedSlot =
          centralAi.models.find(
            (m) => m.enabled && m.providerTag.toLowerCase().includes(tagSearch)
          ) || centralAi.models.find((m) => m.enabled);
        if (matchedSlot) {
          chosenProviderId = 'openrouter';
          chosenModelId = matchedSlot.id;
        }
      }

      if (!chosenProviderId || !chosenModelId) return;
      setConversations((prev) =>
        prev.map((c, idx) =>
          (c.id === activeConversationId || (!activeConversationId && idx === 0)) &&
          c.messages.length === 0
            ? { ...c, providerId: chosenProviderId!, modelId: chosenModelId! }
            : c
        )
      );
    },
    [activeConversationId, centralAi]
  );

  const handleStartChatFromHero = useCallback(
    (preferredProviderId?: LlmProviderId) => {
      if (preferredProviderId) {
        pendingProviderRef.current = preferredProviderId;
      }
      if (!currentUser) {
        openAuthGate('login', 'chat');
        return;
      }
      if (preferredProviderId) {
        applyPreferredProviderIfAvailable(preferredProviderId, providers);
        pendingProviderRef.current = null;
      }
      navigateView('chat');
      setFocusComposerSignal((n) => n + 1);
    },
    [applyPreferredProviderIfAvailable, currentUser, navigateView, openAuthGate, providers]
  );

  const handleNewChat = () => {
    if (!currentUser) {
      openAuthGate('login', 'chat');
      return;
    }
    const fresh = createBlankConversation(
      settings,
      providers,
      activeProjectId,
      centralAi,
      catalogModels
    );
    setConversations((prev) => [fresh, ...prev]);
    setActiveConversationId(fresh.id);
    navigateView('chat');
  };

  const handleReturnHome = () => {
    if (!currentUser) {
      openAuthGate('login', 'chat');
      return;
    }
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
    if (currentUser) {
      deleteServerConversation(id).catch(() => undefined);
    }
    setConversations((prev) => {
      const remaining = prev.filter((c) => c.id !== id);
      if (remaining.length === 0) {
        const fresh = createBlankConversation(
          settings,
          providers,
          activeProjectId,
          centralAi,
          catalogModels
        );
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
    if (currentUser) {
      saveServerSettings(next).catch(() => undefined);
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

  const handleLogout = async () => {
    await logoutAccount().catch(() => undefined);
    setCurrentUser(null);
    setBilling(null);
    setCentralAi(null);
    setEnvProviders([]);
    setEnvKeys([]);
    setCatalogModels([]);
    setImageModels([]);
    setVideoModels([]);
    setCapabilities(null);
    setConversations([]);
    setActiveConversationId(null);
    setProjects([]);
    setPrompts([]);
    const status = await fetchAuthStatus().catch(() => null);
    if (status) {
      setNeedsBootstrap(status.needsBootstrap);
      setProvidersStatus(status.providersStatus ?? DEFAULT_PROVIDERS_STATUS);
    }
    navigateView('hero');
  };

  if (!ready) {
    return (
      <div className="h-screen w-full flex items-center justify-center bg-[#050507] text-sm text-[#909BB3]">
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

  // Mandatory Auth Gate: unauthenticated visitors can only view Hero, public Pricing, or AuthView
  const showAuthScreen =
    view === 'auth' || (!currentUser && view !== 'hero' && view !== 'pricing');

  if (showAuthScreen) {
    return (
      <div key="auth-view" className="marco-view-fade h-screen w-full overflow-y-auto bg-[#050507]">
        <AuthView
          initialMode={authInitialMode}
          needsBootstrap={needsBootstrap}
          providersStatus={providersStatus}
          onBackToHome={() => {
            pendingProviderRef.current = null;
            navigateView('hero');
          }}
          onAuthenticated={async (user) => {
            setCurrentUser(user);
            setNeedsBootstrap(false);
            const targetView = postAuthViewRef.current || 'chat';
            const preferred = pendingProviderRef.current;
            pendingProviderRef.current = null;
            postAuthViewRef.current = 'chat';

            const mergedProv = await hydrateAuthenticatedWorkspace(user).catch(() => providers);
            if (preferred) {
              applyPreferredProviderIfAvailable(preferred, mergedProv);
            }
            navigateView(targetView === 'auth' || targetView === 'hero' ? 'chat' : targetView);
            if (targetView === 'chat') {
              setFocusComposerSignal((n) => n + 1);
            }
          }}
        />
      </div>
    );
  }

  if (view === 'hero') {
    return (
      <div key="hero-view" className="marco-view-fade h-screen w-full overflow-y-auto bg-[#050507]">
        <Hero
          currentUser={currentUser}
          onStartChat={handleStartChatFromHero}
          onOpenPricing={() => {
            pricingReturnViewRef.current = 'hero';
            navigateView('pricing');
          }}
          onOpenSignIn={(mode = 'login') => {
            openAuthGate(mode, 'chat');
          }}
          onLogout={handleLogout}
        />
      </div>
    );
  }

  if (view === 'pricing' && !currentUser) {
    return (
      <div key="public-pricing-view" className="marco-view-fade h-screen w-full flex overflow-hidden bg-[#050507]">
        <Suspense fallback={<LazyFallback />}>
          <PricingView
            currentUser={null}
            billing={null}
            language={settings.language}
            onClose={() => navigateView('hero')}
            onOpenSignIn={() => openAuthGate('login', 'pricing')}
            onOpenSettings={() => openAuthGate('login', 'settings')}
          />
        </Suspense>
      </div>
    );
  }

  return (
    <div
      key="workspace-view"
      className="marco-view-fade h-screen w-full flex overflow-hidden bg-[#F6F7FB] dark:bg-[#050507] text-slate-900 dark:text-[#F5F6FA]"
    >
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
        onOpenVideo={() => navigateView('video')}
        onOpenHero={() => navigateView('hero')}
        onOpenPricing={() => {
          pricingReturnViewRef.current = 'chat';
          navigateView('pricing');
        }}
        onOpenBillingDashboard={() => navigateView('billing_dashboard')}
        onOpenSettings={() => navigateView('settings')}
        onOpenAdmin={() => navigateView('admin')}
        onOpenSignIn={() => openAuthGate('login', 'chat')}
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
      ) : view === 'video' ? (
        <Suspense fallback={<LazyFallback />}>
          <VideoGenView
            videoModels={videoModels}
            onOpenMobileMenu={() => setOpenMobileSidebar(true)}
            onOpenSettings={() => navigateView('settings')}
          />
        </Suspense>
      ) : (view === 'admin' || view === 'admin_pricing') && !currentUser?.isOwnerAdmin ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 bg-[#050507] text-white">
          <div className="max-w-md w-full bg-[#12131A] border border-red-500/30 rounded-2xl p-6 text-center space-y-4 shadow-2xl">
            <div className="w-12 h-12 rounded-full bg-red-500/10 text-red-400 flex items-center justify-center mx-auto text-xl">⚠️</div>
            <h2 className="text-lg font-semibold">Access Denied (403)</h2>
            <p className="text-sm text-slate-400">Owner Admin privileges are required to view this panel.</p>
            <button
              onClick={() => { setView('chat'); window.history.replaceState({}, '', '/chat'); }}
              className="w-full py-2.5 bg-gradient-to-r from-orange-500 to-amber-500 text-white font-medium rounded-xl hover:opacity-90 transition-all cursor-pointer"
            >
              Return to Chat
            </button>
          </div>
        </div>
      ) : view === 'admin_pricing' && currentUser?.isOwnerAdmin ? (
        <Suspense fallback={<LazyFallback />}>
          <AdminPricingView onClose={() => navigateView('chat')} />
        </Suspense>
      ) : view === 'admin' && currentUser?.isOwnerAdmin ? (
        <Suspense fallback={<LazyFallback />}>
          <AdminPanelView
            currentUser={{
              id: currentUser.id,
              name: currentUser.name || currentUser.email.split('@')[0],
              email: currentUser.email,
              role: currentUser.role,
              joinedDate: currentUser.createdAt || '2026-01-01',
            }}
            onClose={() => navigateView('chat')}
            onLogout={handleLogout}
            showToast={() => undefined}
            onCentralAiUpdated={async () => {
              await refreshEnvModels();
            }}
          />
        </Suspense>
      ) : view === 'pricing' ? (
        <Suspense fallback={<LazyFallback />}>
          <PricingView
            currentUser={currentUser}
            billing={billing}
            language={settings.language}
            onClose={() => navigateView(pricingReturnViewRef.current)}
            onOpenSignIn={() => openAuthGate('login', 'pricing')}
            onOpenBillingDashboard={() => navigateView('billing_dashboard')}
            onOpenSettings={() => navigateView('settings')}
            onPaymentCompleted={() => navigateView('billing_success')}
            onRefreshBilling={() => {
              refreshBilling().catch(() => undefined);
            }}
          />
        </Suspense>
      ) : view === 'billing_dashboard' ? (
        <Suspense fallback={<LazyFallback />}>
          <BillingDashboardView
            currentUser={currentUser}
            onClose={() => navigateView('chat')}
            onOpenPricing={() => {
              pricingReturnViewRef.current = 'chat';
              navigateView('pricing');
            }}
            onBillingChanged={() => {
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
            onOpenSignIn={() => openAuthGate('login', 'billing_success')}
            onGoChat={() => navigateView('chat')}
            onGoSettings={() => navigateView('settings')}
            onGoBillingDashboard={() => navigateView('billing_dashboard')}
          />
        </Suspense>
      ) : view === 'settings' ? (
        <Suspense fallback={<LazyFallback />}>
          <SettingsView
            userId={userId}
            currentUser={currentUser}
            billing={billing}
            language={settings.language}
            capabilities={capabilities}
            onClose={() => navigateView('chat')}
            onOpenSignIn={() => openAuthGate('login', 'settings')}
            onOpenPricing={() => {
              pricingReturnViewRef.current = 'chat';
              navigateView('pricing');
            }}
            onUserUpdated={(updatedUser) => setCurrentUser(updatedUser)}
            onLogout={handleLogout}
            onSyncModels={async (preferred) => {
              const latest = await refreshEnvModels();
              const merged = mergeProvidersWithLocalKeys(latest.providers);
              const isCentralOk = Boolean(
                latest.centralAi?.configured && latest.centralAi.models.some((m) => m.enabled)
              );

              const currentProvObj = merged.find((p) => p.id === activeConversation.providerId);
              const currentProvConnected =
                (activeConversation.providerId === 'openrouter' && isCentralOk) ||
                Boolean(currentProvObj?.connected && currentProvObj.models.some(isChatCapableModel));

              const currentModelValid =
                Boolean(activeConversation.modelId) &&
                (activeConversation.providerId === 'openrouter'
                  ? Boolean(
                      isCentralOk &&
                        latest.centralAi?.models.some(
                          (m) => m.enabled && m.id === activeConversation.modelId
                        )
                    )
                  : Boolean(
                      currentProvObj?.connected &&
                        currentProvObj.models.some(
                          (m) => isChatCapableModel(m) && m.id === activeConversation.modelId
                        )
                    ));

              if (
                preferred?.providerId &&
                (preferred.forceSwitch ||
                  !currentProvConnected ||
                  !currentModelValid ||
                  !activeConversation.modelId)
              ) {
                const targetProv = merged.find((p) => p.id === preferred.providerId);
                if (targetProv?.connected) {
                  const chatModels = targetProv.models.filter(isChatCapableModel);
                  const matched =
                    (preferred.modelId &&
                      chatModels.find((m) => m.id === preferred.modelId)) ||
                    chatModels.find((m) =>
                      latest.catalogModels.some(
                        (c) =>
                          c.providerId === targetProv.id &&
                          c.rawModelId === m.id &&
                          c.isDefault &&
                          c.enabled
                      )
                    ) ||
                    chatModels[0];
                  if (matched) {
                    handleUpdateConversation({
                      ...activeConversation,
                      providerId: targetProv.id,
                      modelId: matched.id,
                    });
                    return;
                  }
                }
              }

              // If active provider (e.g. Gemini) is connected but current model was removed/invalid, stay on that same provider
              if (currentProvConnected && !currentModelValid && currentProvObj) {
                const sameProvChat = currentProvObj.models.filter(isChatCapableModel);
                const sameProvDefault =
                  sameProvChat.find((m) =>
                    latest.catalogModels.some(
                      (c) =>
                        c.providerId === currentProvObj.id &&
                        c.rawModelId === m.id &&
                        c.isDefault &&
                        c.enabled
                    )
                  ) || sameProvChat[0];
                if (sameProvDefault) {
                  handleUpdateConversation({
                    ...activeConversation,
                    providerId: currentProvObj.id,
                    modelId: sameProvDefault.id,
                  });
                  return;
                }
              }

              if (
                activeConversation.messages.length === 0 &&
                (!currentProvConnected || !currentModelValid || !activeConversation.modelId)
              ) {
                const picked = pickDefaultChatModel(
                  settings,
                  merged,
                  latest.centralAi,
                  latest.catalogModels
                );
                handleUpdateConversation({
                  ...activeConversation,
                  providerId: picked.providerId,
                  modelId: picked.modelId,
                });
              }
            }}
            onWorkspaceDataChanged={async () => {
              if (currentUser) {
                await hydrateAuthenticatedWorkspace(currentUser);
              }
            }}
            onDataCleared={async () => {
              if (currentUser) {
                await hydrateAuthenticatedWorkspace(currentUser);
                navigateView('chat');
              } else {
                openAuthGate('login', 'chat');
              }
            }}
          />
        </Suspense>
      ) : (
        <ChatView
          currentUser={currentUser}
          billing={billing}
          guestConfig={guestConfig}
          centralAi={centralAi}
          capabilities={capabilities}
          imageModels={imageModels}
          catalogModels={catalogModels}
          conversation={activeConversation}
          providers={providers}
          keys={keys}
          settings={settings}
          activeProject={activeProject}
          draftInsertText={draftInsertText}
          focusComposerSignal={focusComposerSignal}
          onConsumeDraftInsert={() => setDraftInsertText(null)}
          onUpdateConversation={handleUpdateConversation}
          onModelChange={handleModelChange}
          onSyncModels={async () => {
            const latest = await refreshEnvModels();
            const merged = mergeProvidersWithLocalKeys(latest.providers);
            const isCentralOk = Boolean(
              latest.centralAi?.configured && latest.centralAi.models.some((m) => m.enabled)
            );
            const currentProvObj = merged.find((p) => p.id === activeConversation.providerId);
            const currentProvConnected =
              (activeConversation.providerId === 'openrouter' && isCentralOk) ||
              Boolean(currentProvObj?.connected && currentProvObj.models.some(isChatCapableModel));
            const currentModelValid =
              Boolean(activeConversation.modelId) &&
              (activeConversation.providerId === 'openrouter'
                ? Boolean(
                    isCentralOk &&
                      latest.centralAi?.models.some(
                        (m) => m.enabled && m.id === activeConversation.modelId
                      )
                  )
                : Boolean(
                    currentProvObj?.connected &&
                      currentProvObj.models.some(
                        (m) => isChatCapableModel(m) && m.id === activeConversation.modelId
                      )
                  ));

            if (currentProvConnected && !currentModelValid && currentProvObj && activeConversation.messages.length === 0) {
              const sameProvChat = currentProvObj.models.filter(isChatCapableModel);
              const sameProvDefault =
                sameProvChat.find((m) =>
                  latest.catalogModels.some(
                    (c) =>
                      c.providerId === currentProvObj.id &&
                      c.rawModelId === m.id &&
                      c.isDefault &&
                      c.enabled
                  )
                ) || sameProvChat[0];
              if (sameProvDefault) {
                handleUpdateConversation({
                  ...activeConversation,
                  providerId: currentProvObj.id,
                  modelId: sameProvDefault.id,
                });
                return;
              }
            }

            if (
              (!currentProvConnected || !currentModelValid || !activeConversation.modelId) &&
              activeConversation.messages.length === 0
            ) {
              const picked = pickDefaultChatModel(
                settings,
                merged,
                latest.centralAi,
                latest.catalogModels
              );
              handleUpdateConversation({
                ...activeConversation,
                providerId: picked.providerId,
                modelId: picked.modelId,
              });
            }
          }}
          onRefreshBilling={() => {
            refreshBilling().catch(() => undefined);
          }}
          onReturnHome={handleReturnHome}
          onOpenHero={() => navigateView('hero')}
          onOpenPricing={() => {
            pricingReturnViewRef.current = 'chat';
            navigateView('pricing');
          }}
          onOpenSettings={() => navigateView('settings')}
          onOpenSignIn={() => openAuthGate('login', 'chat')}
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

      {errorModalMessage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="bg-[#12131A] border border-slate-800 rounded-2xl max-w-md w-full p-6 text-white space-y-4 shadow-2xl animate-in fade-in zoom-in-95">
            <div className="w-10 h-10 rounded-full bg-red-500/10 text-red-400 flex items-center justify-center text-lg">⚠️</div>
            <h3 className="text-base font-semibold">Access Notice</h3>
            <p className="text-sm text-slate-300">{errorModalMessage}</p>
            <div className="flex justify-end pt-2">
              <button
                onClick={() => setErrorModalMessage(null)}
                className="px-4 py-2 bg-orange-500 hover:bg-orange-600 text-white text-sm font-medium rounded-xl transition-all cursor-pointer"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
