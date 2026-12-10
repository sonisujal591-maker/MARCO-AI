import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  CreditCard,
  Eye,
  EyeOff,
  FlaskConical,
  KeyRound,
  Lightbulb,
  Loader2,
  Lock,
  Plug,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Unplug,
  X,
} from 'lucide-react';
import { useConnection } from '../context/ConnectionContext';
import { ApiError, reconnectProvider, saveProviderConfig } from '../services/api';
import { ProviderConnectionError } from '../services/providerConnectionService';
import { detectApiKeyProvider, getProviderDetectionSpecs, sanitizeRawApiKey } from '../shared/keyDetection';
import { AI_PROVIDERS, getProviderMeta } from '../shared/providers';
import type {
  ConnectionStageEvent,
  ConnectionStageId,
  ConnectionState,
  KeyStorageMode,
  ProviderAccountState,
  ProviderId,
  UserProfile,
  WorkspaceSettings,
} from '../shared/types';
import type { ActiveModalState } from './ModalsContainer';
import { ProviderLogo } from './ProviderLogo';

interface ApiManagerViewProps {
  connectedProviders: ProviderAccountState[];
  settings: WorkspaceSettings;
  currentUser: UserProfile | null;
  embedded?: boolean;
  onProviderStateUpdated: (
    nextState: ProviderAccountState,
    explicitConnectedList?: ProviderAccountState[]
  ) => void;
  onChangeDefaultModel: (providerId: ProviderId, modelId: string) => void;
  onOpenModal: (modal: ActiveModalState) => void;
}

interface StructuredConnectError {
  providerName?: string;
  httpStatus?: number;
  code?: string;
  connectionState?: ConnectionState;
  message: string;
  reason?: string;
  suggestedSolution?: string;
  retryAfterSeconds?: number;
  billingDetails?: string;
  needsProviderSelection?: boolean;
  needsBillableProbeConfirmation?: boolean;
}

const PIPELINE_STEPS: Array<{ id: ConnectionStageId; label: string }> = [
  { id: 'reading', label: 'Reading API Key' },
  { id: 'detecting', label: 'Detecting Provider' },
  { id: 'validating', label: 'Validating Credentials' },
  { id: 'testing', label: 'Testing Auth & Generation' },
  { id: 'discovering', label: 'Fetching Available Models' },
  { id: 'complete', label: 'Connection Successful' },
];

export function ApiManagerView({
  connectedProviders,
  settings,
  currentUser,
  embedded = false,
  onProviderStateUpdated,
  onChangeDefaultModel,
  onOpenModal,
}: ApiManagerViewProps) {
  const {
    connectWithVerification,
    testKeyOnly,
    disconnectById,
    updateProviderModel,
    getSessionKey,
  } = useConnection();

  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [storageMode, setStorageMode] = useState<KeyStorageMode>('session_only');

  const [showAdvancedRouting, setShowAdvancedRouting] = useState(false);
  const [providerOverride, setProviderOverride] = useState<ProviderId | 'auto'>('auto');
  const [customBaseUrl, setCustomBaseUrl] = useState('');
  const [customLabel, setCustomLabel] = useState('');
  const [preferredCustomModel, setPreferredCustomModel] = useState('');
  const [baseUrlTouched, setBaseUrlTouched] = useState(false);
  const [modelTouched, setModelTouched] = useState(false);

  const [connecting, setConnecting] = useState(false);
  const [activeAction, setActiveAction] = useState<'connect' | 'test' | null>(null);
  const [stages, setStages] = useState<Record<string, ConnectionStageEvent>>({});
  const [connectionSuccess, setConnectionSuccess] = useState<{
    providerLabel: string;
    message: string;
    viaProxy?: boolean;
    isTestOnly?: boolean;
  } | null>(null);
  const [connectionError, setConnectionError] = useState<StructuredConnectError | null>(null);

  const [cardBusy, setCardBusy] = useState<Record<string, 'reconnect' | 'disconnect' | 'model' | null>>({});
  const [cardNotice, setCardNotice] = useState<Record<string, { kind: 'success' | 'error' | 'info'; text: string }>>({});

  const abortRef = useRef<AbortController | null>(null);

  const liveDetection = useMemo(() => detectApiKeyProvider(apiKeyInput), [apiKeyInput]);

  // Auto-populate detected Base URL & default model when key changes (unless manually overridden)
  useEffect(() => {
    const clean = sanitizeRawApiKey(apiKeyInput);
    if (!clean) {
      if (!baseUrlTouched) setCustomBaseUrl('');
      if (!modelTouched) setPreferredCustomModel('');
      return;
    }

    const effectiveId: ProviderId =
      providerOverride !== 'auto'
        ? providerOverride
        : liveDetection.primaryProviderId || 'custom';
    const specs = getProviderDetectionSpecs(effectiveId);

    if (!baseUrlTouched) {
      setCustomBaseUrl(specs.defaultBaseUrl);
    }
    if (!modelTouched) {
      setPreferredCustomModel(specs.defaultModelId);
    }
  }, [apiKeyInput, providerOverride, liveDetection, baseUrlTouched, modelTouched]);

  const verifiedCards = useMemo(() => {
    return connectedProviders.filter(
      (st) => st.verified && st.connectionState === 'CONNECTED' && st.status === 'connected'
    );
  }, [connectedProviders]);

  const updateStage = (evt: ConnectionStageEvent) => {
    setStages((prev) => ({
      ...prev,
      [evt.stage]: evt,
    }));
  };

  const mapConnectError = (err: unknown): StructuredConnectError | null => {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return null;
    }
    if (err instanceof ProviderConnectionError) {
      if (err.code === 'CUSTOM_BASE_URL_REQUIRED') {
        setShowAdvancedRouting(true);
      }
      return {
        providerName: err.providerName,
        httpStatus: err.httpStatus,
        code: err.code,
        connectionState: err.connectionState,
        message: err.message,
        reason: err.reason,
        suggestedSolution: err.suggestedSolution,
      };
    }
    if (err instanceof ApiError) {
      if (err.needsProviderSelection || err.code === 'CUSTOM_BASE_URL_REQUIRED') {
        setShowAdvancedRouting(true);
      }
      return {
        providerName: err.providerName || err.providerLabel,
        message: err.message,
        reason: err.reason || err.message,
        suggestedSolution: err.suggestedSolution,
        httpStatus: err.status,
        code: err.code,
        connectionState: err.connectionState,
        retryAfterSeconds: err.retryAfterSeconds,
        billingDetails: err.billingDetails,
        needsProviderSelection: err.needsProviderSelection,
        needsBillableProbeConfirmation: err.needsBillableProbeConfirmation,
      };
    }
    return {
      message: err instanceof Error ? err.message : 'Connection verification failed.',
      reason: err instanceof Error ? err.message : 'Connection verification failed.',
    };
  };

  const runUniversalVerify = async (mode: 'connect' | 'test', rawOverride?: string) => {
    if (connecting) return;
    const cleanedKey = sanitizeRawApiKey(rawOverride ?? apiKeyInput);
    if (!cleanedKey) {
      setConnectionError({
        providerName: 'API Connection',
        httpStatus: 400,
        code: 'EMPTY_KEY',
        message: 'Paste an API key before connecting.',
        reason: 'The universal API key field is empty.',
        suggestedSolution: 'Paste any valid provider API key and click Auto Detect & Connect.',
      });
      return;
    }

    if (mode === 'connect' && storageMode === 'encrypted_vault' && !currentUser) {
      setConnectionError({
        providerName: 'Encrypted Vault',
        httpStatus: 401,
        code: 'AUTH_REQUIRED_FOR_VAULT',
        connectionState: 'AUTHENTICATION_FAILED',
        message:
          'Sign in to store keys in your Encrypted Account Vault, or switch storage to Session-Only (Memory).',
        reason: 'Encrypted server vault requires an authenticated user account.',
        suggestedSolution: 'Sign in first or switch Storage to Session-Only (Memory).',
      });
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setConnecting(true);
    setActiveAction(mode);
    setStages({});
    setConnectionSuccess(null);
    setConnectionError(null);

    try {
      if (mode === 'test') {
        const res = await testKeyOnly({
          rawKey: cleanedKey,
          providerOverride,
          customBaseUrl: customBaseUrl.trim() || undefined,
          customLabel: customLabel.trim() || undefined,
          preferredModelId: preferredCustomModel.trim() || undefined,
          signal: controller.signal,
          onStage: updateStage,
        });

        setConnectionSuccess({
          providerLabel: res.providerLabel,
          message: `Test passed: ${res.message} Click "Auto Detect & Connect" to activate in workspace.`,
          viaProxy: res.viaProxy,
          isTestOnly: true,
        });
      } else {
        const result = await connectWithVerification({
          rawKey: cleanedKey,
          storageMode,
          providerOverride,
          customBaseUrl: customBaseUrl.trim() || undefined,
          customLabel: customLabel.trim() || undefined,
          preferredModelId: preferredCustomModel.trim() || undefined,
          signal: controller.signal,
          onStage: updateStage,
        });

        onProviderStateUpdated(result.state, result.connectedProviders);
        // Scrub plaintext key from UI input after successful verification
        setApiKeyInput('');
        setShowKey(false);
        setProviderOverride('auto');
        setCustomBaseUrl('');
        setCustomLabel('');
        setPreferredCustomModel('');
        setBaseUrlTouched(false);
        setModelTouched(false);
        setShowAdvancedRouting(false);

        setConnectionSuccess({
          providerLabel: result.verified.providerLabel,
          message: result.verified.message,
          viaProxy: result.verified.viaProxy,
        });
      }
    } catch (err) {
      const mapped = mapConnectError(err);
      if (mapped) {
        setConnectionError(mapped);
      }
    } finally {
      abortRef.current = null;
      setConnecting(false);
      setActiveAction(null);
    }
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runUniversalVerify('connect');
  };

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text');
    const clean = sanitizeRawApiKey(pasted);
    if (!clean) return;
    e.preventDefault();
    setApiKeyInput(clean);
    setConnectionError(null);
    setConnectionSuccess(null);

    const detected = detectApiKeyProvider(clean);
    if (!baseUrlTouched) {
      setCustomBaseUrl(detected.defaultBaseUrl);
    }
    if (!modelTouched) {
      setPreferredCustomModel(detected.defaultModelId);
    }

    if (detected.confidence === 'unknown') {
      setShowAdvancedRouting(true);
    }
  };

  const handleClear = () => {
    abortRef.current?.abort();
    setApiKeyInput('');
    setShowKey(false);
    setStages({});
    setConnectionError(null);
    setConnectionSuccess(null);
    setCustomBaseUrl('');
    setPreferredCustomModel('');
    setBaseUrlTouched(false);
    setModelTouched(false);
  };

  const handleReconnect = async (state: ProviderAccountState) => {
    if (cardBusy[state.providerId]) return;
    setCardBusy((prev) => ({ ...prev, [state.providerId]: 'reconnect' }));
    setCardNotice((prev) => {
      const next = { ...prev };
      delete next[state.providerId];
      return next;
    });
    try {
      const sessionKey = getSessionKey(state.providerId);
      if (sessionKey) {
        const result = await connectWithVerification({
          rawKey: sessionKey,
          storageMode: state.storageMode === 'encrypted_vault' ? 'encrypted_vault' : 'session_only',
          providerOverride: state.providerId,
          customBaseUrl: state.baseUrl || state.customBaseUrl,
          customLabel: state.providerLabel,
          preferredModelId: state.selectedModelId,
        });
        onProviderStateUpdated(result.state, result.connectedProviders);
        setCardNotice((prev) => ({
          ...prev,
          [state.providerId]: {
            kind: 'success',
            text: result.verified.message,
          },
        }));
      } else {
        const res = await reconnectProvider({
          providerId: state.providerId,
          selectedModelId: state.selectedModelId,
        });
        onProviderStateUpdated(res.state, res.connectedProviders);
        if (res.status === 'connected') {
          setCardNotice((prev) => ({
            ...prev,
            [state.providerId]: {
              kind: 'success',
              text: res.message,
            },
          }));
        } else {
          setConnectionError({
            providerName: state.providerLabel || getProviderMeta(state.providerId)?.name,
            httpStatus: res.httpStatus,
            code: res.errorCode || res.connectionState,
            connectionState: res.connectionState,
            message: res.message,
            reason: res.reason || res.message,
            suggestedSolution: res.suggestedSolution,
            retryAfterSeconds: res.retryAfterSeconds,
            billingDetails: res.billingDetails,
          });
        }
      }
    } catch (err) {
      const mapped = mapConnectError(err);
      setCardNotice((prev) => ({
        ...prev,
        [state.providerId]: {
          kind: 'error',
          text: mapped?.reason || mapped?.message || 'Unable to reconnect.',
        },
      }));
    } finally {
      setCardBusy((prev) => ({ ...prev, [state.providerId]: null }));
    }
  };

  const handleDisconnect = async (providerId: ProviderId) => {
    if (cardBusy[providerId]) return;
    setCardBusy((prev) => ({ ...prev, [providerId]: 'disconnect' }));
    try {
      const nextList = await disconnectById(providerId);
      const removedState: ProviderAccountState = {
        providerId,
        status: 'not_connected',
        connectionState: 'DISCONNECTED',
        verified: false,
        selectedModelId: '',
        availableModels: [],
        configured: false,
        storageMode: 'session_only',
        maskedHint: '',
        lastTestedAt: null,
        lastVerifiedAt: null,
        lastLatencyMs: null,
        lastError: null,
        totalRequests: 0,
      };
      onProviderStateUpdated(removedState, nextList);
      setCardNotice((prev) => {
        const next = { ...prev };
        delete next[providerId];
        return next;
      });
    } catch (err) {
      setCardNotice((prev) => ({
        ...prev,
        [providerId]: {
          kind: 'error',
          text: err instanceof Error ? err.message : 'Unable to disconnect provider.',
        },
      }));
    } finally {
      setCardBusy((prev) => ({ ...prev, [providerId]: null }));
    }
  };

  const handleCardModelChange = async (state: ProviderAccountState, nextModelId: string) => {
    setCardBusy((prev) => ({ ...prev, [state.providerId]: 'model' }));
    try {
      await updateProviderModel(state.providerId, nextModelId);
      const res = await saveProviderConfig({
        providerId: state.providerId,
        selectedModelId: nextModelId,
        storageMode: state.storageMode === 'encrypted_vault' ? 'encrypted_vault' : 'session_only',
        customBaseUrl: state.baseUrl || state.customBaseUrl,
        providerLabel: state.providerLabel,
      });
      onProviderStateUpdated(
        { ...res.state, viaProxy: state.viaProxy, baseUrl: state.baseUrl },
        res.connectedProviders
      );
      if (settings.defaultProvider === state.providerId) {
        onChangeDefaultModel(state.providerId, nextModelId);
      }
    } catch (err) {
      setCardNotice((prev) => ({
        ...prev,
        [state.providerId]: {
          kind: 'error',
          text: err instanceof Error ? err.message : 'Could not update default model.',
        },
      }));
    } finally {
      setCardBusy((prev) => ({ ...prev, [state.providerId]: null }));
    }
  };

  const hasStageActivity = Object.keys(stages).length > 0;
  const isBillingError =
    connectionError?.connectionState === 'BILLING_REQUIRED' ||
    connectionError?.code === 'BILLING_REQUIRED' ||
    connectionError?.httpStatus === 402;

  return (
    <div className="space-y-7">
      {!embedded && (
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-serif text-3xl font-medium tracking-tight text-[#1F1E1D] dark:text-[#F3F1EA]">
              Multi-Model API Manager
            </h1>
            <p className="mt-1 text-sm text-[#6B6862] dark:text-[#9F9A90]">
              One universal connection bar. Only providers that pass live authentication and
              generation verification appear across your workspace.
            </p>
          </div>
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#F4F2EC] dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] text-xs text-[#6B6862] dark:text-[#9F9A90]">
            <ShieldCheck className="w-4 h-4 text-[#C25B3A] dark:text-[#D97757]" />
            <span>Zero-Persistence Browser & Encrypted Session Modes</span>
          </div>
        </div>
      )}

      {/* ONE UNIVERSAL API INPUT CARD */}
      <section
        aria-labelledby="universal-api-heading"
        className="bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] rounded-2xl p-6 sm:p-7 space-y-5 shadow-xs"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2
              id="universal-api-heading"
              className="font-serif text-2xl font-medium text-[#1F1E1D] dark:text-[#F3F1EA]"
            >
              Connect Your AI API
            </h2>
            <p className="text-sm text-[#6B6862] dark:text-[#9F9A90]">
              Paste any supported AI provider API key to automatically detect, verify live
              generation, and connect your model.
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <label htmlFor="universal-storage-mode" className="text-[#6B6862] dark:text-[#9F9A90]">
              Storage:
            </label>
            <select
              id="universal-storage-mode"
              value={storageMode}
              onChange={(e) => setStorageMode(e.target.value as KeyStorageMode)}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-[#FAF9F5] dark:bg-[#141413] text-[#1F1E1D] dark:text-[#F3F1EA]"
            >
              <option value="session_only">Session-Only (Memory)</option>
              <option value="encrypted_vault">
                Encrypted Vault {!currentUser ? '(Sign-In Req.)' : ''}
              </option>
            </select>
          </div>
        </div>

        <form onSubmit={handleFormSubmit} className="space-y-4">
          <div>
            <label htmlFor="universal-api-key-input" className="sr-only">
              Universal AI Provider API Key
            </label>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <KeyRound className="w-4 h-4 text-[#6B6862] dark:text-[#9F9A90] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="universal-api-key-input"
                  type={showKey ? 'text' : 'password'}
                  value={apiKeyInput}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setApiKeyInput(nextVal);
                    setConnectionError(null);
                  }}
                  onPaste={handlePaste}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="Paste your API Key here..."
                  className="w-full pl-10 pr-20 py-3 text-sm rounded-xl border border-[#E6E2D8] dark:border-[#2D2B27] bg-[#FAF9F5] dark:bg-[#141413] text-[#1F1E1D] dark:text-[#F3F1EA] font-mono focus:outline-none focus:ring-2 focus:ring-[#C25B3A]/40"
                />
                <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
                  {apiKeyInput && (
                    <button
                      type="button"
                      onClick={handleClear}
                      aria-label="Clear API key input"
                      className="p-1.5 rounded-md text-[#6B6862] hover:text-[#1F1E1D] dark:hover:text-[#F3F1EA]"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    aria-label={showKey ? 'Hide API key' : 'Show API key'}
                    className="p-1.5 rounded-md text-[#6B6862] hover:text-[#1F1E1D] dark:hover:text-[#F3F1EA]"
                  >
                    {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void runUniversalVerify('test')}
                  disabled={connecting || !sanitizeRawApiKey(apiKeyInput)}
                  className="inline-flex items-center justify-center gap-2 px-4 py-3 text-sm font-medium border border-[#E6E2D8] dark:border-[#2D2B27] bg-[#FAF9F5] dark:bg-[#141413] hover:border-[#C25B3A]/60 text-[#1F1E1D] dark:text-[#F3F1EA] disabled:opacity-50 rounded-xl transition-colors"
                >
                  {connecting && activeAction === 'test' ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Testing...
                    </>
                  ) : (
                    <>
                      <FlaskConical className="w-4 h-4 text-[#C25B3A] dark:text-[#D97757]" />
                      Test connection
                    </>
                  )}
                </button>

                <button
                  type="submit"
                  disabled={connecting || !sanitizeRawApiKey(apiKeyInput)}
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-medium text-white bg-[#C25B3A] hover:bg-[#A94B2D] dark:bg-[#D97757] dark:hover:bg-[#C25B3A] disabled:opacity-50 rounded-xl transition-colors"
                >
                  {connecting && activeAction === 'connect' ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Connecting...
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4" />
                      Auto Detect & Connect
                    </>
                  )}
                </button>
              </div>
            </div>

            <p className="mt-2 text-xs text-[#6B6862] dark:text-[#9F9A90]">
              Free keys: Google AI Studio, Groq, OpenRouter, Cerebras, NVIDIA NIM
            </p>

            {/* Live Automatic Detection Readout */}
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2 text-[#6B6862] dark:text-[#9F9A90]">
                {sanitizeRawApiKey(apiKeyInput) ? (
                  <>
                    <span className="inline-flex items-center gap-1.5 font-medium text-[#1F1E1D] dark:text-[#F3F1EA]">
                      {liveDetection.primaryProviderId && (
                        <ProviderLogo
                          providerId={liveDetection.primaryProviderId}
                          className="w-3.5 h-3.5 text-[#C25B3A] dark:text-[#D97757]"
                        />
                      )}
                      Detected:{' '}
                      {providerOverride !== 'auto'
                        ? getProviderMeta(providerOverride)?.name
                        : liveDetection.providerLabel}
                    </span>
                    {customBaseUrl && (
                      <span className="font-mono text-[11px] opacity-85">· {customBaseUrl}</span>
                    )}
                    {preferredCustomModel && (
                      <span className="font-mono text-[11px] opacity-85">
                        · {preferredCustomModel}
                      </span>
                    )}
                  </>
                ) : (
                  <span>
                    Keys are cleaned silently on paste (whitespace, quotes, and Bearer prefixes removed).
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={() => setShowAdvancedRouting((v) => !v)}
                className="text-xs font-medium text-[#C25B3A] dark:text-[#D97757] hover:underline shrink-0"
              >
                {showAdvancedRouting
                  ? 'Hide Base URL & Model Override'
                  : 'Custom Endpoint / Edit Base URL & Model'}
              </button>
            </div>
          </div>

          {/* Pre-filled Base URL, Provider Override & Default Model Override */}
          {(showAdvancedRouting || Boolean(sanitizeRawApiKey(apiKeyInput))) && (
            <div className="p-4 rounded-xl bg-[#FAF9F5] dark:bg-[#141413] border border-[#E6E2D8] dark:border-[#2D2B27] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label htmlFor="override-provider" className="block text-xs font-medium mb-1">
                  Provider
                </label>
                <select
                  id="override-provider"
                  value={providerOverride}
                  onChange={(e) => {
                    const nextProv = e.target.value as ProviderId | 'auto';
                    setProviderOverride(nextProv);
                    setBaseUrlTouched(false);
                    setModelTouched(false);
                  }}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#1F1E1C]"
                >
                  <option value="auto">Auto-Detect</option>
                  {AI_PROVIDERS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                  <option value="custom">Custom OpenAI-Compatible</option>
                </select>
              </div>

              <div>
                <label htmlFor="custom-base-url" className="block text-xs font-medium mb-1">
                  Base URL
                </label>
                <input
                  id="custom-base-url"
                  type="url"
                  value={customBaseUrl}
                  onChange={(e) => {
                    setBaseUrlTouched(true);
                    setCustomBaseUrl(e.target.value);
                  }}
                  placeholder="https://api.example.com/v1"
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#1F1E1C]"
                />
              </div>

              <div>
                <label htmlFor="custom-model" className="block text-xs font-medium mb-1">
                  Default Model ID
                </label>
                <input
                  id="custom-model"
                  type="text"
                  value={preferredCustomModel}
                  onChange={(e) => {
                    setModelTouched(true);
                    setPreferredCustomModel(e.target.value);
                  }}
                  placeholder="Auto from /models"
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#1F1E1C]"
                />
              </div>

              <div>
                <label htmlFor="custom-label" className="block text-xs font-medium mb-1">
                  Display Label (Optional)
                </label>
                <input
                  id="custom-label"
                  type="text"
                  value={customLabel}
                  onChange={(e) => setCustomLabel(e.target.value)}
                  placeholder="e.g. Custom Gateway"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-white dark:bg-[#1F1E1C]"
                />
              </div>
            </div>
          )}
        </form>

        {/* Real-Time Verification Pipeline */}
        {hasStageActivity && (
          <div
            aria-label="API connection verification progress"
            className="p-4 rounded-xl bg-[#FAF9F5] dark:bg-[#141413] border border-[#E6E2D8] dark:border-[#2D2B27] space-y-2.5"
          >
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B6862] dark:text-[#9F9A90]">
              Live Verification Pipeline
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {PIPELINE_STEPS.map((step) => {
                const evt = stages[step.id];
                const state = evt?.status ?? 'pending';
                return (
                  <div
                    key={step.id}
                    className={`flex items-start gap-2 p-2.5 rounded-lg border text-xs ${
                      state === 'done'
                        ? 'border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/20 text-emerald-900 dark:text-emerald-200'
                        : state === 'error'
                          ? 'border-red-200 dark:border-red-900/70 bg-red-50/80 dark:bg-red-950/30 text-red-900 dark:text-red-200'
                          : state === 'active'
                            ? 'border-[#C25B3A]/40 bg-white dark:bg-[#1F1E1C] text-[#1F1E1D] dark:text-[#F3F1EA]'
                            : 'border-[#E6E2D8] dark:border-[#2D2B27] text-[#6B6862] dark:text-[#9F9A90] opacity-70'
                    }`}
                  >
                    {state === 'done' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    ) : state === 'error' ? (
                      <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                    ) : state === 'active' ? (
                      <Loader2 className="w-4 h-4 text-[#C25B3A] dark:text-[#D97757] animate-spin shrink-0 mt-0.5" />
                    ) : (
                      <span className="w-2 h-2 rounded-full bg-[#C4BEB3] dark:bg-slate-600 shrink-0 mt-1.5 ml-1 mr-1" />
                    )}
                    <div className="min-w-0">
                      <p className="font-medium">{step.label}</p>
                      {evt?.detail && (
                        <p className="text-[11px] opacity-85 line-clamp-2 mt-0.5">{evt.detail}</p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Success Feedback */}
        {connectionSuccess && (
          <div
            role="status"
            className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-900 dark:text-emerald-200 flex items-start gap-2.5"
          >
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <p className="font-semibold">
                  {connectionSuccess.providerLabel}{' '}
                  {connectionSuccess.isTestOnly ? 'Test Passed ✓' : 'Connected ✓'}
                </p>
                {connectionSuccess.viaProxy && (
                  <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-white/80 dark:bg-black/30">
                    via proxy
                  </span>
                )}
              </div>
              <p className="leading-relaxed">{connectionSuccess.message}</p>
            </div>
          </div>
        )}

        {/* Structured Honest Error Diagnostics */}
        {connectionError && (
          <div
            role="alert"
            className={`p-4 rounded-xl border text-xs space-y-2.5 ${
              isBillingError
                ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800 text-amber-950 dark:text-amber-100'
                : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900 text-red-900 dark:text-red-200'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {isBillingError ? (
                <CreditCard className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
              )}
              <div className="space-y-1.5 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold">
                    {connectionError.providerName
                      ? `${connectionError.providerName}: `
                      : ''}
                    {isBillingError
                      ? 'Billing or Paid Tier Required'
                      : connectionError.httpStatus === 401
                        ? 'Authentication Failed'
                        : connectionError.httpStatus === 403
                          ? 'Permission Denied'
                          : connectionError.httpStatus === 404
                            ? 'Endpoint or Model Not Found'
                            : connectionError.httpStatus === 429
                              ? 'Rate Limit Reached'
                              : 'Verification Failed'}
                  </p>
                  {connectionError.httpStatus !== undefined && connectionError.httpStatus > 0 && (
                    <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-white/70 dark:bg-black/30">
                      HTTP {connectionError.httpStatus}
                    </span>
                  )}
                  {(connectionError.connectionState || connectionError.code) && (
                    <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-white/70 dark:bg-black/30">
                      {connectionError.connectionState || connectionError.code}
                    </span>
                  )}
                  {connectionError.retryAfterSeconds && (
                    <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-white/70 dark:bg-black/30">
                      Retry-After: {connectionError.retryAfterSeconds}s
                    </span>
                  )}
                </div>

                <p className="leading-relaxed">
                  <span className="font-semibold">Reason: </span>
                  {connectionError.reason || connectionError.message}
                </p>

                {connectionError.suggestedSolution && (
                  <p className="leading-relaxed flex items-start gap-1.5 opacity-95">
                    <Lightbulb className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>
                      <span className="font-semibold">Suggested solution: </span>
                      {connectionError.suggestedSolution}
                    </span>
                  </p>
                )}
              </div>
            </div>

            {connectionError.code === 'AUTH_REQUIRED_FOR_VAULT' && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => onOpenModal({ type: 'login' })}
                  className="text-xs font-medium underline"
                >
                  Sign in to use Encrypted Vault
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Strictly Verified Connected Providers ONLY */}
      <section aria-labelledby="connected-providers-heading" className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2
              id="connected-providers-heading"
              className="font-serif text-xl font-medium text-[#1F1E1D] dark:text-[#F3F1EA]"
            >
              Connected Providers ({verifiedCards.length})
            </h2>
            <p className="text-xs text-[#6B6862] dark:text-[#9F9A90]">
              Only verified, generation-ready providers appear here and across workspace selectors.
            </p>
          </div>
        </div>

        {verifiedCards.length === 0 ? (
          <div className="bg-white dark:bg-[#1F1E1C] border border-dashed border-[#E6E2D8] dark:border-[#2D2B27] rounded-xl p-8 text-center space-y-2">
            <Plug className="w-7 h-7 mx-auto text-[#6B6862] dark:text-[#9F9A90]" />
            <p className="text-sm font-medium text-[#1F1E1D] dark:text-[#F3F1EA]">
              No AI providers connected yet
            </p>
            <p className="text-xs text-[#6B6862] dark:text-[#9F9A90] max-w-md mx-auto leading-relaxed">
              Paste a valid API key into the universal bar above. Cairn automatically detects the
              provider, verifies auth & live generation, discovers available models, and activates it
              across the entire platform.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {verifiedCards.map((state) => {
              const meta = getProviderMeta(state.providerId);
              const label = state.providerLabel || meta?.name || state.providerId;
              const isDefault = settings.defaultProvider === state.providerId;
              const busy = cardBusy[state.providerId];
              const notice = cardNotice[state.providerId];
              const models =
                (state.availableModels?.length ? state.availableModels : meta?.models) ?? [];
              const textModels = models.filter((m) => !m.supportsImageOutput);

              return (
                <article
                  key={state.providerId}
                  aria-label={`${label} connection`}
                  className="bg-white dark:bg-[#1F1E1C] border border-[#E6E2D8] dark:border-[#2D2B27] rounded-xl p-5 flex flex-col justify-between space-y-4"
                >
                  <div className="space-y-3.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-[#FAF9F5] dark:bg-[#141413] border border-[#E6E2D8] dark:border-[#2D2B27] flex items-center justify-center text-[#C25B3A] dark:text-[#D97757] shrink-0">
                          <ProviderLogo providerId={state.providerId} className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <h3 className="font-display text-base font-semibold text-[#1F1E1D] dark:text-[#F3F1EA] truncate">
                              {label}
                            </h3>
                            {isDefault && (
                              <span className="text-[11px] font-medium text-[#C25B3A] dark:text-[#D97757]">
                                · Default
                              </span>
                            )}
                            {state.viaProxy && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-[#FAF9F5] dark:bg-[#141413] border border-[#E6E2D8] dark:border-[#2D2B27] text-[#6B6862] dark:text-[#9F9A90]">
                                via proxy
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#6B6862] dark:text-[#9F9A90]">
                            <span className="inline-flex items-center gap-1">
                              <Lock className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                              {state.storageMode === 'server_env'
                                ? 'Server Secret'
                                : state.storageMode === 'encrypted_vault'
                                  ? 'Encrypted Vault'
                                  : 'Session Memory'}
                            </span>
                            {state.creditInfo && <span>· {state.creditInfo}</span>}
                            {(state.baseUrl || state.customBaseUrl) && (
                              <span className="font-mono truncate max-w-[200px]">
                                · {state.baseUrl || state.customBaseUrl}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                          Connected ✓
                        </p>
                        {state.lastLatencyMs !== null && state.lastLatencyMs !== undefined && (
                          <p className="text-[11px] font-mono tabular-nums text-[#6B6862] dark:text-[#9F9A90]">
                            {state.lastLatencyMs} ms
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Default Model Selector */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <label
                          htmlFor={`connected-model-${state.providerId}`}
                          className="font-medium text-[#1F1E1D] dark:text-[#F3F1EA]"
                        >
                          Default Model
                        </label>
                        <span className="text-[11px] text-[#6B6862] dark:text-[#9F9A90]">
                          {textModels.length} available model{textModels.length === 1 ? '' : 's'}
                        </span>
                      </div>
                      <select
                        id={`connected-model-${state.providerId}`}
                        value={state.selectedModelId}
                        disabled={busy === 'model'}
                        onChange={(e) => void handleCardModelChange(state, e.target.value)}
                        className="w-full px-3 py-2 text-xs rounded-lg border border-[#E6E2D8] dark:border-[#2D2B27] bg-[#FAF9F5] dark:bg-[#141413] text-[#1F1E1D] dark:text-[#F3F1EA]"
                      >
                        {textModels.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label} ({m.id})
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Discovered Models Preview */}
                    {textModels.length > 0 && (
                      <div className="text-[11px] text-[#6B6862] dark:text-[#9F9A90] leading-relaxed">
                        <span className="font-medium text-[#1F1E1D] dark:text-[#F3F1EA]">
                          Verified models:{' '}
                        </span>
                        {textModels
                          .slice(0, 6)
                          .map((m) => m.id)
                          .join(', ')}
                        {textModels.length > 6 ? ` (+${textModels.length - 6} more)` : ''}
                      </div>
                    )}

                    {notice && (
                      <div
                        role="status"
                        className={`p-2.5 rounded-lg text-xs flex items-start gap-2 border ${
                          notice.kind === 'success'
                            ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-900 dark:text-emerald-200'
                            : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900 text-red-900 dark:text-red-200'
                        }`}
                      >
                        {notice.kind === 'success' ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        ) : (
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        )}
                        <span className="leading-relaxed">{notice.text}</span>
                      </div>
                    )}
                  </div>

                  {/* Card Actions */}
                  <div className="pt-3 border-t border-[#E6E2D8] dark:border-[#2D2B27] flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleReconnect(state)}
                      disabled={Boolean(busy)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#E6E2D8] dark:border-[#2D2B27] hover:bg-[#FAF9F5] dark:hover:bg-[#272522] disabled:opacity-60 rounded-lg transition-colors"
                    >
                      {busy === 'reconnect' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" />
                      )}
                      Reconnect
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleDisconnect(state.providerId)}
                      disabled={Boolean(busy)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-600 dark:text-red-400 border border-[#E6E2D8] dark:border-[#2D2B27] hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-60 rounded-lg transition-colors"
                    >
                      {busy === 'disconnect' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Unplug className="w-3.5 h-3.5" />
                      )}
                      Disconnect
                    </button>

                    {!isDefault && (
                      <button
                        type="button"
                        onClick={() => onChangeDefaultModel(state.providerId, state.selectedModelId)}
                        className="ml-auto text-xs font-medium text-[#C25B3A] dark:text-[#D97757] hover:underline"
                      >
                        Use as Default
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
