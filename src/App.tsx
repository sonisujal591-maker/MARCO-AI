import { useCallback, useEffect, useState } from 'react';
import { ChatView } from './components/ChatView';
import { LoginView } from './components/LoginView';
import { SettingsView } from './components/SettingsView';
import { Sidebar, type ActiveRoute } from './components/Sidebar';
import {
  fetchAuthStatus,
  fetchModelsAndSettings,
  logoutSession,
  registerSessionExpiredHandler,
} from './services/api';
import { PROVIDERS } from './shared/modelFilter';
import type {
  AuthStatus,
  ChatSettings,
  Conversation,
  ProviderId,
  ProviderStatus,
  ThemeMode,
} from './shared/types';

const CONVERSATIONS_KEY = 'cairn_conversations_v1';
const THEME_KEY = 'cairn_theme_v1';

function createNewConversation(providerId: ProviderId, modelId: string): Conversation {
  const now = new Date().toISOString();
  return {
    id: `conv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: 'New Conversation',
    providerId,
    modelId,
    messages: [],
    createdAt: now,
    updatedAt: now,
  };
}

function loadStoredConversations(fallbackProvider: ProviderId, fallbackModel: string): Conversation[] {
  try {
    const raw = localStorage.getItem(CONVERSATIONS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch {
    // ignore corrupt localStorage
  }
  return [createNewConversation(fallbackProvider, fallbackModel)];
}

function loadInitialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore storage errors
  }
  return 'dark';
}

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>(loadInitialTheme);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [settings, setSettings] = useState<ChatSettings>({
    defaultProvider: 'gemini',
    defaultModel: PROVIDERS.gemini.defaultModelId,
    temperature: 0.7,
    maxTokens: 2048,
  });

  const [conversations, setConversations] = useState<Conversation[]>(() =>
    loadStoredConversations('gemini', PROVIDERS.gemini.defaultModelId)
  );
  const [activeConversationId, setActiveConversationId] = useState<string>(
    () => conversations[0]?.id ?? ''
  );

  const [activeRoute, setActiveRoute] = useState<ActiveRoute>('chat');
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  // Sync dark/light class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore storage quota
    }
  }, [theme]);

  // Persist conversation history to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(CONVERSATIONS_KEY, JSON.stringify(conversations.slice(0, 40)));
    } catch {
      // ignore storage quota
    }
  }, [conversations]);

  // Redirect to login immediately if any API call returns 401 (session expired)
  useEffect(() => {
    registerSessionExpiredHandler(() => {
      setSessionNotice('Your session expired. Please sign in again.');
      setAuthStatus((prev) => ({
        authenticated: false,
        requiresSetup: prev?.requiresSetup ?? false,
        expiresAt: null,
      }));
    });
  }, []);

  const loadWorkspaceData = useCallback(async () => {
    try {
      const { providers: loadedProviders, settings: loadedSettings } =
        await fetchModelsAndSettings();
      setProviders(loadedProviders);
      setSettings(loadedSettings);

      // Ensure empty conversations pick up a connected default model
      const activeConnected =
        loadedProviders.find((p) => p.id === loadedSettings.defaultProvider && p.connected) ||
        loadedProviders.find((p) => p.connected);

      if (activeConnected) {
        const chosenModel =
          activeConnected.id === loadedSettings.defaultProvider &&
          activeConnected.models.some((m) => m.id === loadedSettings.defaultModel)
            ? loadedSettings.defaultModel
            : activeConnected.models[0]?.id || loadedSettings.defaultModel;

        setConversations((prev) =>
          prev.map((c) => {
            const cProviderConnected = loadedProviders.some(
              (p) => p.id === c.providerId && p.connected
            );
            if (!cProviderConnected && c.messages.length === 0) {
              return { ...c, providerId: activeConnected.id, modelId: chosenModel };
            }
            return c;
          })
        );
      }
    } catch {
      // Session expiry is handled automatically by apiFetch
    }
  }, []);

  const checkSession = useCallback(async () => {
    try {
      const status = await fetchAuthStatus();
      setAuthStatus(status);
      if (status.authenticated) {
        setSessionNotice(null);
        await loadWorkspaceData();
      }
    } catch {
      setAuthStatus({ authenticated: false, requiresSetup: false, expiresAt: null });
    }
  }, [loadWorkspaceData]);

  useEffect(() => {
    void checkSession();
  }, [checkSession]);

  // Periodically check session expiry so expired cookies redirect promptly
  useEffect(() => {
    if (!authStatus?.authenticated || !authStatus.expiresAt) return;
    const msUntilExpiry = new Date(authStatus.expiresAt).getTime() - Date.now();
    if (msUntilExpiry <= 0) {
      setSessionNotice('Your session expired. Please sign in again.');
      setAuthStatus({ authenticated: false, requiresSetup: false, expiresAt: null });
      return;
    }
    const timer = setTimeout(() => {
      setSessionNotice('Your session expired. Please sign in again.');
      setAuthStatus({ authenticated: false, requiresSetup: false, expiresAt: null });
    }, Math.min(msUntilExpiry, 2147483647));
    return () => clearTimeout(timer);
  }, [authStatus]);

  const handleToggleTheme = () => {
    setTheme((t) => (t === 'dark' ? 'light' : 'dark'));
  };

  const handleNewChat = () => {
    const connectedDefault =
      providers.find((p) => p.id === settings.defaultProvider && p.connected) ||
      providers.find((p) => p.connected);

    const pid = connectedDefault?.id || settings.defaultProvider;
    const mid =
      connectedDefault?.id === settings.defaultProvider &&
      connectedDefault.models.some((m) => m.id === settings.defaultModel)
        ? settings.defaultModel
        : connectedDefault?.models[0]?.id || settings.defaultModel;

    const existingEmpty = conversations.find((c) => c.messages.length === 0);
    if (existingEmpty) {
      setConversations((prev) =>
        prev.map((c) =>
          c.id === existingEmpty.id ? { ...c, providerId: pid, modelId: mid } : c
        )
      );
      setActiveConversationId(existingEmpty.id);
    } else {
      const fresh = createNewConversation(pid, mid);
      setConversations((prev) => [fresh, ...prev]);
      setActiveConversationId(fresh.id);
    }
    setActiveRoute('chat');
  };

  const handleDeleteConversation = (id: string) => {
    setConversations((prev) => {
      const remaining = prev.filter((c) => c.id !== id);
      if (remaining.length === 0) {
        const fresh = createNewConversation(settings.defaultProvider, settings.defaultModel);
        setActiveConversationId(fresh.id);
        return [fresh];
      }
      if (activeConversationId === id) {
        setActiveConversationId(remaining[0].id);
      }
      return remaining;
    });
  };

  const handleUpdateConversation = (
    id: string,
    updater: (conv: Conversation) => Conversation
  ) => {
    setConversations((prev) => prev.map((c) => (c.id === id ? updater(c) : c)));
  };

  const handleLogout = async () => {
    try {
      await logoutSession();
    } finally {
      setSessionNotice(null);
      setProviders([]);
      setAuthStatus({ authenticated: false, requiresSetup: false, expiresAt: null });
    }
  };

  if (authStatus === null) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FAF8F5] dark:bg-[#11100E] text-[#685F55] dark:text-[#A69C8E] text-sm">
        Loading Cairn...
      </div>
    );
  }

  if (!authStatus.authenticated) {
    return (
      <LoginView
        requiresSetup={authStatus.requiresSetup}
        sessionNotice={sessionNotice}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        onAuthenticated={() => void checkSession()}
      />
    );
  }

  const activeConversation =
    conversations.find((c) => c.id === activeConversationId) ?? conversations[0];

  return (
    <div className="min-h-screen flex bg-[#FAF8F5] dark:bg-[#11100E] text-[#1B1815] dark:text-[#F4EFE6]">
      <Sidebar
        conversations={conversations}
        activeConversationId={activeConversation.id}
        activeRoute={activeRoute}
        theme={theme}
        mobileOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
        onNewChat={handleNewChat}
        onSelectConversation={setActiveConversationId}
        onDeleteConversation={handleDeleteConversation}
        onNavigate={setActiveRoute}
        onToggleTheme={handleToggleTheme}
        onLogout={() => void handleLogout()}
      />

      {activeRoute === 'settings' ? (
        <SettingsView
          providers={providers}
          settings={settings}
          theme={theme}
          onToggleTheme={handleToggleTheme}
          onSettingsSaved={(next) => setSettings(next)}
          onBackToChat={() => setActiveRoute('chat')}
        />
      ) : (
        <ChatView
          conversation={activeConversation}
          providers={providers}
          settings={settings}
          theme={theme}
          onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
          onToggleTheme={handleToggleTheme}
          onOpenSettings={() => setActiveRoute('settings')}
          onUpdateConversation={handleUpdateConversation}
        />
      )}
    </div>
  );
}
