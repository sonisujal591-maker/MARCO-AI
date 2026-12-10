import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  disconnectProvider,
  fetchProviders,
  saveProviderConfig,
  saveVerifiedProvider,
} from '../services/api';
import {
  verifyProviderConnection,
  type VerifyProviderConnectionResult,
} from '../services/providerConnectionService';
import { getDefaultBaseUrl } from '../shared/providers';
import type {
  ConnectionStageEvent,
  KeyStorageMode,
  ProviderAccountState,
  ProviderId,
} from '../shared/types';

export interface ConnectionContextValue {
  connectedProviders: ProviderAccountState[];
  activeProviderId: ProviderId | null;
  activeModelId: string;
  getSessionKey: (providerId: ProviderId) => string | undefined;
  getProviderBaseUrl: (providerId: ProviderId) => string;
  refreshProvidersFromServer: () => Promise<ProviderAccountState[]>;
  connectWithVerification: (params: {
    rawKey: string;
    storageMode: KeyStorageMode;
    providerOverride?: ProviderId | 'auto';
    customBaseUrl?: string;
    customLabel?: string;
    preferredModelId?: string;
    onStage?: (evt: ConnectionStageEvent) => void;
    signal?: AbortSignal;
  }) => Promise<{
    verified: VerifyProviderConnectionResult;
    state: ProviderAccountState;
    connectedProviders: ProviderAccountState[];
  }>;
  testKeyOnly: (params: {
    rawKey: string;
    providerOverride?: ProviderId | 'auto';
    customBaseUrl?: string;
    customLabel?: string;
    preferredModelId?: string;
    onStage?: (evt: ConnectionStageEvent) => void;
    signal?: AbortSignal;
  }) => Promise<VerifyProviderConnectionResult>;
  disconnectById: (providerId: ProviderId) => Promise<ProviderAccountState[]>;
  updateProviderModel: (providerId: ProviderId, modelId: string) => Promise<void>;
  syncProviderList: (
    nextState: ProviderAccountState,
    explicitConnectedList?: ProviderAccountState[]
  ) => void;
}

const ConnectionContext = createContext<ConnectionContextValue | null>(null);

function filterVerifiedConnected(list: ProviderAccountState[]): ProviderAccountState[] {
  return list.filter(
    (item) =>
      item.verified &&
      item.connectionState === 'CONNECTED' &&
      item.status === 'connected' &&
      item.configured
  );
}

export function ConnectionProvider({ children }: { children: ReactNode }) {
  const [connectedProviders, setConnectedProviders] = useState<ProviderAccountState[]>([]);
  // Ephemeral in-memory map of verified session API keys (never written to localStorage/sessionStorage)
  const [sessionKeys, setSessionKeys] = useState<Partial<Record<ProviderId, string>>>({});
  const [proxyFlags, setProxyFlags] = useState<Partial<Record<ProviderId, boolean>>>({});
  const [baseUrls, setBaseUrls] = useState<Partial<Record<ProviderId, string>>>({});
  const [activeProviderId, setActiveProviderId] = useState<ProviderId | null>(null);
  const [activeModelId, setActiveModelId] = useState<string>('');

  const mergeMetaFlags = useCallback(
    (list: ProviderAccountState[]): ProviderAccountState[] =>
      filterVerifiedConnected(list).map((item) => ({
        ...item,
        viaProxy: item.viaProxy ?? proxyFlags[item.providerId] ?? false,
        baseUrl:
          item.baseUrl ||
          baseUrls[item.providerId] ||
          item.customBaseUrl ||
          getDefaultBaseUrl(item.providerId),
      })),
    [proxyFlags, baseUrls]
  );

  const syncProviderList = useCallback(
    (nextState: ProviderAccountState, explicitConnectedList?: ProviderAccountState[]) => {
      if (explicitConnectedList) {
        const merged = mergeMetaFlags(explicitConnectedList);
        setConnectedProviders(merged);
        if (merged.length > 0) {
          setActiveProviderId((prev) =>
            prev && merged.some((p) => p.providerId === prev) ? prev : merged[0].providerId
          );
          setActiveModelId((prev) => prev || merged[0].selectedModelId);
        } else {
          setActiveProviderId(null);
          setActiveModelId('');
        }
        return;
      }

      setConnectedProviders((prev) => {
        const isStillConnected =
          nextState.verified &&
          nextState.connectionState === 'CONNECTED' &&
          nextState.status === 'connected' &&
          nextState.configured;

        const next = isStillConnected
          ? prev.some((item) => item.providerId === nextState.providerId)
            ? prev.map((item) => (item.providerId === nextState.providerId ? nextState : item))
            : [...prev, nextState]
          : prev.filter((item) => item.providerId !== nextState.providerId);

        const merged = mergeMetaFlags(next);
        if (merged.length > 0) {
          setActiveProviderId((p) =>
            p && merged.some((item) => item.providerId === p) ? p : merged[0].providerId
          );
        } else {
          setActiveProviderId(null);
          setActiveModelId('');
        }
        return merged;
      });
    },
    [mergeMetaFlags]
  );

  const refreshProvidersFromServer = useCallback(async () => {
    try {
      const res = await fetchProviders();
      const merged = mergeMetaFlags(res.connectedProviders ?? []);
      setConnectedProviders(merged);
      if (merged.length > 0) {
        setActiveProviderId((prev) =>
          prev && merged.some((p) => p.providerId === prev) ? prev : merged[0].providerId
        );
        setActiveModelId((prev) => prev || merged[0].selectedModelId);
      }
      return merged;
    } catch {
      return [];
    }
  }, [mergeMetaFlags]);

  useEffect(() => {
    void refreshProvidersFromServer();
  }, [refreshProvidersFromServer]);

  const testKeyOnly = useCallback(
    async (params: {
      rawKey: string;
      providerOverride?: ProviderId | 'auto';
      customBaseUrl?: string;
      customLabel?: string;
      preferredModelId?: string;
      onStage?: (evt: ConnectionStageEvent) => void;
      signal?: AbortSignal;
    }) => {
      return verifyProviderConnection(params);
    },
    []
  );

  const connectWithVerification = useCallback(
    async (params: {
      rawKey: string;
      storageMode: KeyStorageMode;
      providerOverride?: ProviderId | 'auto';
      customBaseUrl?: string;
      customLabel?: string;
      preferredModelId?: string;
      onStage?: (evt: ConnectionStageEvent) => void;
      signal?: AbortSignal;
    }) => {
      const verified = await verifyProviderConnection(params);

      // Store session key in memory so browser-direct / /api/proxy streaming works immediately
      setSessionKeys((prev) => ({ ...prev, [verified.providerId]: verified.apiKey }));
      setProxyFlags((prev) => ({ ...prev, [verified.providerId]: verified.viaProxy }));
      setBaseUrls((prev) => ({ ...prev, [verified.providerId]: verified.baseUrl }));

      // Also sync verified state into server memory/vault so all 31 AI Tools & Sandbox work seamlessly
      let stateFromServer: ProviderAccountState | null = null;
      let listFromServer: ProviderAccountState[] | null = null;
      try {
        const saved = await saveVerifiedProvider({
          providerId: verified.providerId,
          apiKey: verified.apiKey,
          selectedModelId: verified.selectedModelId,
          storageMode: params.storageMode,
          customBaseUrl: verified.baseUrl,
          providerLabel: verified.providerLabel,
          availableModels: verified.availableModels,
          latencyMs: verified.latencyMs,
        });
        stateFromServer = saved.state;
        listFromServer = saved.connectedProviders ?? null;
      } catch {
        // Fallback cleanly to client-verified state if server session sync isn't required
      }

      const clientState: ProviderAccountState = {
        ...(stateFromServer ?? {
          providerId: verified.providerId,
          providerLabel: verified.providerLabel,
          status: 'connected',
          connectionState: 'CONNECTED',
          verified: true,
          selectedModelId: verified.selectedModelId,
          availableModels: verified.availableModels,
          configured: true,
          storageMode: params.storageMode,
          maskedHint: '••••••••••••',
          lastTestedAt: new Date().toISOString(),
          lastVerifiedAt: new Date().toISOString(),
          lastLatencyMs: verified.latencyMs,
          lastError: null,
          totalRequests: 0,
        }),
        baseUrl: verified.baseUrl,
        customBaseUrl: verified.baseUrl,
        viaProxy: verified.viaProxy,
      };

      const nextList = listFromServer
        ? filterVerifiedConnected(listFromServer).map((item) =>
            item.providerId === verified.providerId
              ? { ...item, baseUrl: verified.baseUrl, viaProxy: verified.viaProxy }
              : {
                  ...item,
                  viaProxy: item.viaProxy ?? proxyFlags[item.providerId] ?? false,
                  baseUrl:
                    item.baseUrl ||
                    baseUrls[item.providerId] ||
                    item.customBaseUrl ||
                    getDefaultBaseUrl(item.providerId),
                }
          )
        : [
            ...connectedProviders.filter((p) => p.providerId !== verified.providerId),
            clientState,
          ];

      setConnectedProviders(nextList);
      setActiveProviderId(verified.providerId);
      setActiveModelId(verified.selectedModelId);

      return {
        verified,
        state: clientState,
        connectedProviders: nextList,
      };
    },
    [baseUrls, connectedProviders, proxyFlags]
  );

  const disconnectById = useCallback(async (providerId: ProviderId) => {
    setSessionKeys((prev) => {
      const next = { ...prev };
      delete next[providerId];
      return next;
    });
    setProxyFlags((prev) => {
      const next = { ...prev };
      delete next[providerId];
      return next;
    });

    try {
      const res = await disconnectProvider(providerId);
      const nextList = filterVerifiedConnected(res.connectedProviders ?? []);
      setConnectedProviders(nextList);
      return nextList;
    } catch {
      let nextList: ProviderAccountState[] = [];
      setConnectedProviders((prev) => {
        nextList = prev.filter((p) => p.providerId !== providerId);
        return nextList;
      });
      return nextList;
    }
  }, []);

  const updateProviderModel = useCallback(
    async (providerId: ProviderId, modelId: string) => {
      const target = connectedProviders.find((p) => p.providerId === providerId);
      setConnectedProviders((prev) =>
        prev.map((p) =>
          p.providerId === providerId ? { ...p, selectedModelId: modelId } : p
        )
      );
      setActiveProviderId(providerId);
      setActiveModelId(modelId);
      try {
        await saveProviderConfig({
          providerId,
          selectedModelId: modelId,
          storageMode:
            target?.storageMode === 'encrypted_vault' ? 'encrypted_vault' : 'session_only',
          customBaseUrl: target?.baseUrl || target?.customBaseUrl,
          providerLabel: target?.providerLabel,
        });
      } catch {
        // Keep optimistic model update
      }
    },
    [connectedProviders]
  );

  const getSessionKey = useCallback(
    (providerId: ProviderId) => sessionKeys[providerId],
    [sessionKeys]
  );

  const getProviderBaseUrl = useCallback(
    (providerId: ProviderId) => {
      const found = connectedProviders.find((p) => p.providerId === providerId);
      return (
        found?.baseUrl ||
        found?.customBaseUrl ||
        baseUrls[providerId] ||
        getDefaultBaseUrl(providerId)
      );
    },
    [baseUrls, connectedProviders]
  );

  return (
    <ConnectionContext.Provider
      value={{
        connectedProviders,
        activeProviderId,
        activeModelId,
        getSessionKey,
        getProviderBaseUrl,
        refreshProvidersFromServer,
        connectWithVerification,
        testKeyOnly,
        disconnectById,
        updateProviderModel,
        syncProviderList,
      }}
    >
      {children}
    </ConnectionContext.Provider>
  );
}

export function useConnection() {
  const ctx = useContext(ConnectionContext);
  if (!ctx) {
    throw new Error('useConnection must be used within a ConnectionProvider');
  }
  return ctx;
}
