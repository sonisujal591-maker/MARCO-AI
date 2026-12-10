import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { getModelMeta, getProviderMeta } from '../shared/providers';
import type { ConnectionState, ModelMetadata, ProviderAccountState, ProviderId } from '../shared/types';
import {
  getConnectedProviders,
  incrementProviderRequests,
  recordProviderProbeResult,
  resolveProviderCredential,
} from './credentialVault';
import {
  type FetchLike,
  getProviderAdapter,
  testAndDiscoverProvider,
} from './providerAdapters';
import {
  ProviderEngineError,
  parseAndMapProviderError,
} from './providerErrorHandler';

export { ProviderEngineError };

export interface ExecutionUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export interface ExecutionResult {
  text: string;
  providerId: ProviderId;
  actualProvider: string;
  modelId: string;
  httpStatus: number;
  requestStartTime: string;
  firstTokenLatencyMs: number | null;
  latencyMs: number;
  usage: ExecutionUsage;
}

export interface RoutedRequestTarget {
  provider: ProviderAccountState;
  providerId: ProviderId;
  modelId: string;
  modelMeta?: ModelMetadata;
}

export function routeConnectedProviderRequest(params: {
  scopeId: string;
  userId: string | null;
  requestedProviderId?: unknown;
  requestedModelId?: unknown;
  perToolOverride?: { providerId: ProviderId; modelId: string };
  defaultProvider?: ProviderId;
  defaultModel?: string;
  requirePdf?: boolean;
  requireImageOutput?: boolean;
}): RoutedRequestTarget {
  const connected = getConnectedProviders({ scopeId: params.scopeId, userId: params.userId });
  if (connected.length === 0) {
    throw new ProviderEngineError(
      'No verified AI provider is connected. Paste an API key in API Manager to connect.',
      400,
      'NO_CONNECTED_PROVIDERS',
      'gemini',
      {
        httpStatus: 400,
        connectionState: 'DISCONNECTED',
        providerName: 'AI Workspace',
        reason: 'Zero verified AI providers are currently connected.',
        suggestedSolution:
          'Open API Manager and paste any supported provider API key to verify and connect a model.',
      }
    );
  }

  let targetProvider: ProviderAccountState | undefined;

  if (typeof params.requestedProviderId === 'string' && params.requestedProviderId.trim()) {
    const reqPid = params.requestedProviderId.trim() as ProviderId;
    targetProvider = connected.find((p) => p.providerId === reqPid);
    if (!targetProvider) {
      const meta = getProviderMeta(reqPid);
      const providerName = meta?.name || reqPid;
      throw new ProviderEngineError(
        `${providerName} is not connected or verified.`,
        400,
        'PROVIDER_NOT_CONNECTED',
        reqPid,
        {
          httpStatus: 400,
          connectionState: 'DISCONNECTED',
          providerName,
          reason: `${providerName} is not in the active verified providers list.`,
          suggestedSolution: `Connect ${providerName} in API Manager or switch to one of your connected providers.`,
        }
      );
    }
  } else if (params.perToolOverride) {
    targetProvider = connected.find((p) => p.providerId === params.perToolOverride!.providerId);
  }

  if (!targetProvider && params.defaultProvider) {
    targetProvider = connected.find((p) => p.providerId === params.defaultProvider);
  }

  if (!targetProvider && params.requirePdf) {
    targetProvider = connected.find((p) => p.providerId === 'gemini');
  }

  if (!targetProvider && params.requireImageOutput) {
    targetProvider = connected.find((p) => p.providerId === 'gemini');
  }

  if (!targetProvider) {
    targetProvider = connected[0];
  }

  if (params.requirePdf && targetProvider.providerId !== 'gemini') {
    const geminiConnected = connected.find((p) => p.providerId === 'gemini');
    if (geminiConnected) {
      targetProvider = geminiConnected;
    } else {
      throw new ProviderEngineError(
        'Native PDF upload requires a connected Google Gemini provider.',
        400,
        'CAPABILITY_MISMATCH',
        targetProvider.providerId,
        {
          httpStatus: 400,
          connectionState: 'CONNECTED',
          providerName: targetProvider.providerLabel || targetProvider.providerId,
          reason: 'Direct PDF file analysis is supported only by connected Google Gemini models.',
          suggestedSolution:
            'Connect a verified Google Gemini API key in API Manager to summarize uploaded PDFs.',
        }
      );
    }
  }

  const rawRequestedModel =
    typeof params.requestedModelId === 'string' && params.requestedModelId.trim()
      ? params.requestedModelId.trim()
      : params.perToolOverride && params.perToolOverride.providerId === targetProvider.providerId
        ? params.perToolOverride.modelId
        : targetProvider.selectedModelId;

  const available = targetProvider.availableModels ?? [];
  const requestedMeta = getModelMeta(rawRequestedModel, targetProvider.providerId, available);

  if (params.requireImageOutput) {
    const imageModels = available.filter((m) => m.supportsImageOutput);
    const chosenImageModel =
      requestedMeta?.supportsImageOutput
        ? requestedMeta.id
        : /-image/i.test(rawRequestedModel)
          ? rawRequestedModel
          : imageModels[0]?.id || 'gemini-3.1-flash-lite-image';
    return {
      provider: targetProvider,
      providerId: targetProvider.providerId,
      modelId: chosenImageModel,
      modelMeta: getModelMeta(chosenImageModel, targetProvider.providerId, available),
    };
  }

  const textModels = available.filter((m) => !m.supportsImageOutput);
  if (
    requestedMeta &&
    requestedMeta.providerId === targetProvider.providerId &&
    !requestedMeta.supportsImageOutput &&
    (available.length === 0 || available.some((m) => m.id === requestedMeta.id))
  ) {
    return {
      provider: targetProvider,
      providerId: targetProvider.providerId,
      modelId: requestedMeta.id,
      modelMeta: requestedMeta,
    };
  }

  if (
    rawRequestedModel &&
    /^[a-zA-Z0-9._:/-]{2,120}$/.test(rawRequestedModel) &&
    !/-image$/i.test(rawRequestedModel) &&
    (available.some((m) => m.id === rawRequestedModel) || targetProvider.providerId === 'custom')
  ) {
    return {
      provider: targetProvider,
      providerId: targetProvider.providerId,
      modelId: rawRequestedModel,
      modelMeta: requestedMeta,
    };
  }

  const fallbackModel =
    textModels.find((m) => m.id === targetProvider!.selectedModelId) ||
    textModels[0] ||
    available[0];

  const fallbackId =
    fallbackModel?.id ||
    targetProvider.selectedModelId ||
    getProviderMeta(targetProvider.providerId)!.defaultModelId;

  return {
    provider: targetProvider,
    providerId: targetProvider.providerId,
    modelId: fallbackId,
    modelMeta: fallbackModel,
  };
}

// Reusable Gemini client pool keyed strictly by HMAC-SHA256 digest of the key (never storing raw keys as map keys)
const geminiClientPool = new Map<string, GoogleGenAI>();
const CLIENT_POOL_SALT = crypto.randomBytes(16).toString('hex');

function getGeminiClient(apiKey: string): GoogleGenAI {
  const digest = crypto.createHmac('sha256', CLIENT_POOL_SALT).update(apiKey).digest('hex');
  const existing = geminiClientPool.get(digest);
  if (existing) return existing;

  const client = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  if (geminiClientPool.size > 32) {
    const oldestKey = geminiClientPool.keys().next().value;
    if (oldestKey) geminiClientPool.delete(oldestKey);
  }
  geminiClientPool.set(digest, client);
  return client;
}

function combineSignals(timeoutMs: number, externalSignal?: AbortSignal): {
  signal: AbortSignal;
  cleanup: () => void;
  wasTimedOut: () => boolean;
} {
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    wasTimedOut: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    },
  };
}

function isRetryableTransientError(err: unknown): boolean {
  if (!(err instanceof ProviderEngineError)) return false;
  // NEVER retry 400, 401, 402, 403, 404, 408, 413, or billing/auth/permission errors
  if (
    err.httpStatus === 400 ||
    err.httpStatus === 401 ||
    err.httpStatus === 402 ||
    err.httpStatus === 403 ||
    err.httpStatus === 404 ||
    err.httpStatus === 408 ||
    err.httpStatus === 413 ||
    err.connectionState === 'BILLING_REQUIRED' ||
    err.connectionState === 'AUTHENTICATION_FAILED' ||
    err.connectionState === 'PERMISSION_DENIED'
  ) {
    return false;
  }
  if (err.httpStatus === 503) return true;
  if (err.httpStatus === 429 && err.retryAfterSeconds !== undefined && err.retryAfterSeconds <= 2) {
    return true;
  }
  return false;
}

async function withSafeRetry<T>(
  fn: () => Promise<T>,
  externalSignal?: AbortSignal,
  canRetry = true
): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (!canRetry || externalSignal?.aborted || !isRetryableTransientError(err)) {
      throw err;
    }
    const waitMs =
      err instanceof ProviderEngineError && err.retryAfterSeconds
        ? Math.min(2000, Math.max(350, err.retryAfterSeconds * 1000))
        : 350;
    await new Promise((r) => setTimeout(r, waitMs));
    if (externalSignal?.aborted) throw err;
    return await fn();
  }
}

function requireCredential(params: {
  scopeId: string;
  userId: string | null;
  providerId: ProviderId;
  overrideKey?: string;
  overrideBaseUrl?: string;
}): {
  apiKey: string;
  customBaseUrl?: string;
  providerLabel?: string;
  availableModels: ReturnType<typeof resolveProviderCredential>['availableModels'];
  selectedModelId: string;
} {
  const resolved = resolveProviderCredential({
    scopeId: params.scopeId,
    userId: params.userId,
    providerId: params.providerId,
  });
  const apiKey = params.overrideKey || resolved.apiKey;
  if (!apiKey) {
    const label = resolved.providerLabel || getProviderMeta(params.providerId)?.name || params.providerId;
    throw new ProviderEngineError(
      `${label} is not connected. Paste an API key in API Manager to connect.`,
      400,
      'PROVIDER_NOT_CONNECTED',
      params.providerId,
      {
        httpStatus: 400,
        connectionState: 'DISCONNECTED',
        providerName: label,
        reason: `${label} has no active verified API key.`,
        suggestedSolution: 'Open API Manager and paste a valid API key to connect.',
      }
    );
  }
  return {
    apiKey,
    customBaseUrl: params.overrideBaseUrl || resolved.customBaseUrl,
    providerLabel: resolved.providerLabel,
    availableModels: resolved.availableModels,
    selectedModelId: resolved.selectedModelId,
  };
}

function recordRuntimeErrorState(params: {
  scopeId: string;
  providerId: ProviderId;
  modelId: string;
  latencyMs: number;
  err: ProviderEngineError;
}): void {
  const invalidatesConnection =
    params.err.connectionState === 'AUTHENTICATION_FAILED' ||
    params.err.connectionState === 'BILLING_REQUIRED' ||
    params.err.connectionState === 'PERMISSION_DENIED' ||
    params.err.code === 'PROVIDER_NOT_CONNECTED';

  if (!invalidatesConnection) {
    // Keep connection verified for prompt-level 400/413/404 or transient 429/503,
    // while recording diagnostic metadata cleanly.
    return;
  }

  recordProviderProbeResult({
    scopeId: params.scopeId,
    providerId: params.providerId,
    status: params.err.code === 'PROVIDER_NOT_CONNECTED' ? 'not_connected' : 'connection_error',
    connectionState: params.err.connectionState,
    verified: false,
    latencyMs: params.latencyMs,
    error: params.err.reason,
    selectedModelId: params.modelId,
    httpStatus: params.err.httpStatus,
    errorCode: params.err.code,
    suggestedSolution: params.err.suggestedSolution,
    retryAfterSeconds: params.err.retryAfterSeconds ?? null,
    billingDetails: params.err.billingDetails ?? null,
  });
}

export async function testProviderConnection(params: {
  scopeId: string;
  userId: string | null;
  providerId: ProviderId;
  modelId?: string;
  overrideKey?: string;
  customBaseUrl?: string;
  providerLabel?: string;
  allowBillableProbe?: boolean;
  verifyGeneration?: boolean;
  baseUrlOverrideForTest?: string;
  fetchImpl?: FetchLike;
}): Promise<{
  status: 'connected' | 'not_connected' | 'connection_error';
  connectionState: ConnectionState;
  verified: boolean;
  httpStatus: number;
  latencyMs: number;
  modelId: string;
  message: string;
  reason?: string;
  suggestedSolution?: string;
  errorCode?: string;
  retryAfterSeconds?: number;
  billingDetails?: string;
  creditInfo?: string;
  needsBillableProbeConfirmation?: boolean;
}> {
  const providerMeta = getProviderMeta(params.providerId)!;
  const resolved = resolveProviderCredential({
    scopeId: params.scopeId,
    userId: params.userId,
    providerId: params.providerId,
  });

  const apiKey = params.overrideKey || resolved.apiKey;
  const effectiveBaseUrl = params.customBaseUrl || resolved.customBaseUrl;
  const preferredModelId = params.modelId || resolved.selectedModelId || providerMeta.defaultModelId;
  const label = params.providerLabel || resolved.providerLabel || providerMeta.name;

  if (!apiKey) {
    recordProviderProbeResult({
      scopeId: params.scopeId,
      providerId: params.providerId,
      status: 'not_connected',
      connectionState: 'DISCONNECTED',
      verified: false,
      latencyMs: null,
      error: `${label} API key is not configured.`,
      selectedModelId: preferredModelId,
      httpStatus: 400,
      errorCode: 'PROVIDER_NOT_CONNECTED',
      suggestedSolution: 'Paste your API key in API Manager to connect.',
    });
    return {
      status: 'not_connected',
      connectionState: 'DISCONNECTED',
      verified: false,
      httpStatus: 400,
      latencyMs: 0,
      modelId: preferredModelId,
      message: `${label} is not connected. Paste an API key first.`,
      reason: 'No API key configured.',
      suggestedSolution: 'Paste your API key in API Manager to connect.',
      errorCode: 'PROVIDER_NOT_CONNECTED',
    };
  }

  const probe = await testAndDiscoverProvider({
    providerId: params.providerId,
    apiKey,
    preferredModelId,
    customBaseUrl: effectiveBaseUrl,
    providerLabel: label,
    allowBillableProbe: params.allowBillableProbe,
    verifyGeneration: params.verifyGeneration,
    baseUrlOverrideForTest: params.baseUrlOverrideForTest,
    fetchImpl: params.fetchImpl,
  });

  recordProviderProbeResult({
    scopeId: params.scopeId,
    providerId: params.providerId,
    status: probe.ok ? 'connected' : 'connection_error',
    connectionState: probe.connectionState,
    verified: probe.ok,
    latencyMs: probe.latencyMs,
    error: probe.ok ? null : probe.reason || probe.message,
    selectedModelId: probe.selectedModelId,
    availableModels: probe.discoveredModels,
    httpStatus: probe.httpStatus,
    errorCode: probe.ok ? null : probe.errorCode ?? null,
    suggestedSolution: probe.ok ? null : probe.suggestedSolution ?? null,
    retryAfterSeconds: probe.retryAfterSeconds ?? null,
    billingDetails: probe.billingDetails ?? null,
    creditInfo: probe.creditInfo ?? null,
    providerLabel: probe.providerLabel,
    customBaseUrl: effectiveBaseUrl,
  });

  return {
    status: probe.ok ? 'connected' : 'connection_error',
    connectionState: probe.connectionState,
    verified: probe.ok,
    httpStatus: probe.httpStatus,
    latencyMs: probe.latencyMs,
    modelId: probe.selectedModelId,
    message: probe.message,
    reason: probe.reason,
    suggestedSolution: probe.suggestedSolution,
    errorCode: probe.errorCode,
    retryAfterSeconds: probe.retryAfterSeconds,
    billingDetails: probe.billingDetails,
    creditInfo: probe.creditInfo,
    needsBillableProbeConfirmation: probe.needsBillableProbeConfirmation,
  };
}

export async function executeTextGeneration(params: {
  scopeId: string;
  userId: string | null;
  providerId: ProviderId;
  modelId: string;
  systemPrompt?: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  temperature?: number;
  maxOutputTokens?: number;
  topP?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  overrideKey?: string;
  baseUrlOverrideForTest?: string;
  fetchImpl?: FetchLike;
}): Promise<ExecutionResult> {
  const cred = requireCredential({
    scopeId: params.scopeId,
    userId: params.userId,
    providerId: params.providerId,
    overrideKey: params.overrideKey,
    overrideBaseUrl: params.baseUrlOverrideForTest,
  });
  const providerMeta = getProviderMeta(params.providerId);
  const actualProvider = cred.providerLabel || providerMeta?.name || params.providerId;
  const modelMeta = getModelMeta(params.modelId, params.providerId, cred.availableModels);
  const modelId =
    modelMeta?.id ??
    (params.modelId?.trim() || cred.selectedModelId || providerMeta!.defaultModelId);
  const timeoutMs = params.timeoutMs ?? 28000;
  const fetchImpl = params.fetchImpl ?? fetch;
  const start = Date.now();
  const requestStartTime = new Date(start).toISOString();

  incrementProviderRequests(params.scopeId, params.providerId);

  try {
    const result = await withSafeRetry(async () => {
      if (params.providerId === 'gemini') {
        const ai = getGeminiClient(cred.apiKey);
        const { signal, cleanup, wasTimedOut } = combineSignals(timeoutMs, params.signal);
        try {
          const systemMessages = params.messages
            .filter((m) => m.role === 'system')
            .map((m) => m.content);
          const mergedSystem = [params.systemPrompt, ...systemMessages]
            .filter(Boolean)
            .join('\n\n');

          const config: Record<string, unknown> = {};
          if (mergedSystem) config.systemInstruction = mergedSystem;
          if (typeof params.temperature === 'number' && modelMeta?.supportsTemperature !== false) {
            config.temperature = params.temperature;
          }
          if (typeof params.maxOutputTokens === 'number') {
            config.maxOutputTokens = params.maxOutputTokens;
          }
          if (typeof params.topP === 'number') {
            config.topP = params.topP;
          }

          const contents = params.messages
            .filter((m) => m.role !== 'system')
            .map((m) => ({
              role: m.role === 'assistant' ? 'model' : 'user',
              parts: [{ text: m.content }],
            }));

          const response = await Promise.race([
            ai.models.generateContent({ model: modelId, contents, config }),
            new Promise<never>((_, reject) => {
              signal.addEventListener(
                'abort',
                () => {
                  reject(
                    wasTimedOut()
                      ? new ProviderEngineError(
                          'Gemini API request timed out.',
                          408,
                          'PROVIDER_TIMEOUT',
                          'gemini',
                          {
                            httpStatus: 408,
                            connectionState: 'PROVIDER_UNAVAILABLE',
                            reason: 'Gemini request exceeded timeout limit.',
                            suggestedSolution: 'Increase timeout or retry with a shorter prompt.',
                          }
                        )
                      : new ProviderEngineError(
                          'Generation aborted by user.',
                          499,
                          'REQUEST_ABORTED',
                          'gemini',
                          { httpStatus: 499 }
                        )
                  );
                },
                { once: true }
              );
            }),
          ]);

          const text = (response.text ?? '').trim();
          if (!text) {
            throw new ProviderEngineError(
              'Gemini returned an empty response.',
              502,
              'AI_EMPTY_RESPONSE',
              'gemini',
              { httpStatus: 502 }
            );
          }

          const usageMeta = response.usageMetadata;
          const totalLatency = Date.now() - start;
          return {
            text,
            providerId: 'gemini' as const,
            actualProvider,
            modelId,
            httpStatus: 200,
            requestStartTime,
            firstTokenLatencyMs: totalLatency,
            latencyMs: totalLatency,
            usage: {
              promptTokens: usageMeta?.promptTokenCount,
              completionTokens: usageMeta?.candidatesTokenCount,
              totalTokens: usageMeta?.totalTokenCount,
            },
          };
        } catch (err) {
          if (err instanceof ProviderEngineError) throw err;
          const status = (err as { status?: number })?.status ?? 502;
          const msg = (err as { message?: string })?.message ?? '';
          throw parseAndMapProviderError({
            providerId: 'gemini',
            providerLabel: actualProvider,
            httpStatus: status,
            rawBody: msg,
          });
        } finally {
          cleanup();
        }
      }

      if (params.providerId === 'anthropic') {
        const adapter = getProviderAdapter('anthropic');
        const endpoint = adapter.getChatEndpoint(cred.customBaseUrl);
        const { signal, cleanup, wasTimedOut } = combineSignals(timeoutMs, params.signal);
        try {
          const anthropicSystems = params.messages
            .filter((m) => m.role === 'system')
            .map((m) => m.content);
          const mergedSystem = [params.systemPrompt, ...anthropicSystems]
            .filter(Boolean)
            .join('\n\n');
          const body: Record<string, unknown> = {
            model: modelId,
            max_tokens: params.maxOutputTokens ?? 1024,
            messages: params.messages
              .filter((m) => m.role !== 'system')
              .map((m) => ({ role: m.role, content: m.content })),
          };
          if (mergedSystem) body.system = mergedSystem;
          if (typeof params.temperature === 'number') {
            body.temperature = Math.min(1, Math.max(0, params.temperature));
          }
          if (typeof params.topP === 'number') {
            body.top_p = params.topP;
          }

          const res = await fetchImpl(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...adapter.getAuthHeaders(cred.apiKey),
            },
            body: JSON.stringify(body),
            signal,
          });

          const rawText = await res.text();
          if (!res.ok) {
            throw parseAndMapProviderError({
              providerId: 'anthropic',
              providerLabel: actualProvider,
              httpStatus: res.status,
              rawBody: rawText,
              headers: res.headers,
            });
          }
          const json = JSON.parse(rawText) as {
            content?: Array<{ type?: string; text?: string }>;
            usage?: { input_tokens?: number; output_tokens?: number };
          };
          const text = (json.content ?? [])
            .filter((b) => b.type === 'text' && b.text)
            .map((b) => b.text)
            .join('');
          if (!text.trim()) {
            throw new ProviderEngineError(
              'Anthropic Claude returned an empty response.',
              502,
              'AI_EMPTY_RESPONSE',
              'anthropic',
              { httpStatus: 502 }
            );
          }

          const promptTokens = json.usage?.input_tokens;
          const completionTokens = json.usage?.output_tokens;
          const totalLatency = Date.now() - start;
          return {
            text,
            providerId: 'anthropic' as const,
            actualProvider,
            modelId,
            httpStatus: res.status,
            requestStartTime,
            firstTokenLatencyMs: totalLatency,
            latencyMs: totalLatency,
            usage: {
              promptTokens,
              completionTokens,
              totalTokens:
                promptTokens !== undefined && completionTokens !== undefined
                  ? promptTokens + completionTokens
                  : undefined,
            },
          };
        } catch (err) {
          if (err instanceof ProviderEngineError) throw err;
          if (err instanceof DOMException && err.name === 'AbortError') {
            throw new ProviderEngineError(
              wasTimedOut() ? 'Anthropic API request timed out.' : 'Generation aborted by user.',
              wasTimedOut() ? 408 : 499,
              wasTimedOut() ? 'PROVIDER_TIMEOUT' : 'REQUEST_ABORTED',
              'anthropic',
              { httpStatus: wasTimedOut() ? 408 : 499 }
            );
          }
          throw new ProviderEngineError(
            'Unable to reach Anthropic API.',
            502,
            'PROVIDER_UNAVAILABLE',
            'anthropic',
            { httpStatus: 502 }
          );
        } finally {
          cleanup();
        }
      }

      // OpenAI, DeepSeek, Groq, OpenRouter, Mistral, xAI, and Custom OpenAI-Compatible
      const adapter = getProviderAdapter(params.providerId);
      const endpoint = adapter.getChatEndpoint(cred.customBaseUrl);
      if (params.providerId === 'custom' && !cred.customBaseUrl) {
        throw new ProviderEngineError(
          'Custom OpenAI-compatible Base URL is missing. Reconnect in API Manager.',
          400,
          'CUSTOM_BASE_URL_REQUIRED',
          'custom',
          { httpStatus: 400 }
        );
      }

      const { signal, cleanup, wasTimedOut } = combineSignals(timeoutMs, params.signal);
      try {
        const apiMessages: Array<{ role: string; content: string }> = [];
        if (params.systemPrompt) {
          apiMessages.push({ role: 'system', content: params.systemPrompt });
        }
        for (const m of params.messages) {
          apiMessages.push({ role: m.role, content: m.content });
        }

        const body: Record<string, unknown> = {
          model: modelId,
          messages: apiMessages,
        };
        if (/^o[134](-|$)/.test(modelId)) {
          body.max_completion_tokens = params.maxOutputTokens ?? 1024;
        } else {
          body.max_tokens = params.maxOutputTokens ?? 1024;
          if (typeof params.temperature === 'number' && modelMeta?.supportsTemperature !== false) {
            body.temperature = params.temperature;
          }
          if (typeof params.topP === 'number') {
            body.top_p = params.topP;
          }
        }

        const res = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...adapter.getAuthHeaders(cred.apiKey),
          },
          body: JSON.stringify(body),
          signal,
        });

        const rawText = await res.text();
        if (!res.ok) {
          throw parseAndMapProviderError({
            providerId: params.providerId,
            providerLabel: actualProvider,
            httpStatus: res.status,
            rawBody: rawText,
            headers: res.headers,
          });
        }

        const json = JSON.parse(rawText) as {
          choices?: Array<{ message?: { content?: string } }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
        };
        const text = (json.choices?.[0]?.message?.content ?? '').trim();
        if (!text) {
          throw new ProviderEngineError(
            `${actualProvider} returned an empty response.`,
            502,
            'AI_EMPTY_RESPONSE',
            params.providerId,
            { httpStatus: 502 }
          );
        }

        const totalLatency = Date.now() - start;
        return {
          text,
          providerId: params.providerId,
          actualProvider,
          modelId,
          httpStatus: res.status,
          requestStartTime,
          firstTokenLatencyMs: totalLatency,
          latencyMs: totalLatency,
          usage: {
            promptTokens: json.usage?.prompt_tokens,
            completionTokens: json.usage?.completion_tokens,
            totalTokens: json.usage?.total_tokens,
          },
        };
      } catch (err) {
        if (err instanceof ProviderEngineError) throw err;
        if (err instanceof DOMException && err.name === 'AbortError') {
          throw new ProviderEngineError(
            wasTimedOut() ? 'Provider API request timed out.' : 'Generation aborted by user.',
            wasTimedOut() ? 408 : 499,
            wasTimedOut() ? 'PROVIDER_TIMEOUT' : 'REQUEST_ABORTED',
            params.providerId,
            { httpStatus: wasTimedOut() ? 408 : 499 }
          );
        }
        throw new ProviderEngineError(
          `Unable to reach ${actualProvider}.`,
          502,
          'PROVIDER_UNAVAILABLE',
          params.providerId,
          { httpStatus: 502 }
        );
      } finally {
        cleanup();
      }
    }, params.signal);

    recordProviderProbeResult({
      scopeId: params.scopeId,
      providerId: params.providerId,
      status: 'connected',
      connectionState: 'CONNECTED',
      verified: true,
      latencyMs: result.latencyMs,
      error: null,
      selectedModelId: modelId,
      httpStatus: result.httpStatus,
      errorCode: null,
      suggestedSolution: null,
      billingDetails: null,
      retryAfterSeconds: null,
    });
    return result;
  } catch (err) {
    if (err instanceof ProviderEngineError && err.code !== 'REQUEST_ABORTED') {
      recordRuntimeErrorState({
        scopeId: params.scopeId,
        providerId: params.providerId,
        modelId,
        latencyMs: Date.now() - start,
        err,
      });
    }
    throw err;
  }
}

export async function streamTextGeneration(params: {
  scopeId: string;
  userId: string | null;
  providerId: ProviderId;
  modelId: string;
  systemPrompt?: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  temperature?: number;
  maxOutputTokens?: number;
  topP?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  onChunk: (chunkText: string) => void;
  baseUrlOverrideForTest?: string;
  fetchImpl?: FetchLike;
}): Promise<ExecutionResult> {
  const cred = requireCredential({
    scopeId: params.scopeId,
    userId: params.userId,
    providerId: params.providerId,
    overrideBaseUrl: params.baseUrlOverrideForTest,
  });
  const providerMeta = getProviderMeta(params.providerId);
  const actualProvider = cred.providerLabel || providerMeta?.name || params.providerId;
  const modelMeta = getModelMeta(params.modelId, params.providerId, cred.availableModels);
  const modelId =
    modelMeta?.id ??
    (params.modelId?.trim() || cred.selectedModelId || providerMeta!.defaultModelId);
  const timeoutMs = params.timeoutMs ?? 28000;
  const fetchImpl = params.fetchImpl ?? fetch;
  const start = Date.now();
  const requestStartTime = new Date(start).toISOString();

  incrementProviderRequests(params.scopeId, params.providerId);

  let emittedAnyChunk = false;
  let firstTokenLatencyMs: number | null = null;
  const emit = (piece: string) => {
    if (!piece) return;
    if (!emittedAnyChunk) {
      firstTokenLatencyMs = Date.now() - start;
      emittedAnyChunk = true;
    }
    params.onChunk(piece);
  };

  try {
    const result = await withSafeRetry(
      async () => {
        if (params.providerId === 'gemini') {
          const ai = getGeminiClient(cred.apiKey);
          const { signal, cleanup, wasTimedOut } = combineSignals(timeoutMs, params.signal);
          try {
            const systemMessages = params.messages
              .filter((m) => m.role === 'system')
              .map((m) => m.content);
            const mergedSystem = [params.systemPrompt, ...systemMessages]
              .filter(Boolean)
              .join('\n\n');

            const config: Record<string, unknown> = {};
            if (mergedSystem) config.systemInstruction = mergedSystem;
            if (typeof params.temperature === 'number' && modelMeta?.supportsTemperature !== false) {
              config.temperature = params.temperature;
            }
            if (typeof params.maxOutputTokens === 'number') {
              config.maxOutputTokens = params.maxOutputTokens;
            }
            if (typeof params.topP === 'number') {
              config.topP = params.topP;
            }

            const contents = params.messages
              .filter((m) => m.role !== 'system')
              .map((m) => ({
                role: m.role === 'assistant' ? 'model' : 'user',
                parts: [{ text: m.content }],
              }));

            const stream = await ai.models.generateContentStream({ model: modelId, contents, config });
            let fullText = '';
            let usage: ExecutionUsage = {};

            for await (const chunk of stream) {
              if (signal.aborted) {
                throw new ProviderEngineError(
                  wasTimedOut() ? 'Gemini stream timed out.' : 'Generation stopped by user.',
                  wasTimedOut() ? 408 : 499,
                  wasTimedOut() ? 'PROVIDER_TIMEOUT' : 'REQUEST_ABORTED',
                  'gemini',
                  { httpStatus: wasTimedOut() ? 408 : 499 }
                );
              }
              const piece = chunk.text ?? '';
              if (piece) {
                fullText += piece;
                emit(piece);
              }
              if (chunk.usageMetadata) {
                usage = {
                  promptTokens: chunk.usageMetadata.promptTokenCount,
                  completionTokens: chunk.usageMetadata.candidatesTokenCount,
                  totalTokens: chunk.usageMetadata.totalTokenCount,
                };
              }
            }

            if (!fullText.trim()) {
              throw new ProviderEngineError(
                'Gemini returned an empty stream.',
                502,
                'AI_EMPTY_RESPONSE',
                'gemini',
                { httpStatus: 502 }
              );
            }

            return {
              text: fullText,
              providerId: 'gemini' as const,
              actualProvider,
              modelId,
              httpStatus: 200,
              requestStartTime,
              firstTokenLatencyMs,
              latencyMs: Date.now() - start,
              usage,
            };
          } catch (err) {
            if (err instanceof ProviderEngineError) throw err;
            const status = (err as { status?: number })?.status ?? 502;
            const msg = (err as { message?: string })?.message ?? '';
            throw parseAndMapProviderError({
              providerId: 'gemini',
              providerLabel: actualProvider,
              httpStatus: status,
              rawBody: msg,
            });
          } finally {
            cleanup();
          }
        }

        if (params.providerId === 'anthropic') {
          const adapter = getProviderAdapter('anthropic');
          const endpoint = adapter.getChatEndpoint(cred.customBaseUrl);
          const { signal, cleanup, wasTimedOut } = combineSignals(timeoutMs, params.signal);
          try {
            const anthropicSystems = params.messages
              .filter((m) => m.role === 'system')
              .map((m) => m.content);
            const mergedSystem = [params.systemPrompt, ...anthropicSystems]
              .filter(Boolean)
              .join('\n\n');
            const body: Record<string, unknown> = {
              model: modelId,
              max_tokens: params.maxOutputTokens ?? 1024,
              stream: true,
              messages: params.messages
                .filter((m) => m.role !== 'system')
                .map((m) => ({ role: m.role, content: m.content })),
            };
            if (mergedSystem) body.system = mergedSystem;
            if (typeof params.temperature === 'number') {
              body.temperature = Math.min(1, Math.max(0, params.temperature));
            }
            if (typeof params.topP === 'number') body.top_p = params.topP;

            const res = await fetchImpl(endpoint, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...adapter.getAuthHeaders(cred.apiKey),
              },
              body: JSON.stringify(body),
              signal,
            });

            if (!res.ok) {
              throw parseAndMapProviderError({
                providerId: 'anthropic',
                providerLabel: actualProvider,
                httpStatus: res.status,
                rawBody: await res.text(),
                headers: res.headers,
              });
            }
            if (!res.body) {
              throw new ProviderEngineError('Stream unavailable.', 502, 'STREAM_UNAVAILABLE', 'anthropic', {
                httpStatus: 502,
              });
            }

            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            let fullText = '';
            const usage: ExecutionUsage = {};

            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              const lines = buffer.split('\n');
              buffer = lines.pop() ?? '';

              for (const line of lines) {
                if (!line.startsWith('data: ')) continue;
                const payload = line.slice(6).trim();
                if (!payload || payload === '[DONE]') continue;
                try {
                  const evt = JSON.parse(payload) as {
                    type?: string;
                    delta?: { type?: string; text?: string };
                    message?: { usage?: { input_tokens?: number } };
                    usage?: { output_tokens?: number };
                  };
                  if (evt.type === 'message_start' && evt.message?.usage?.input_tokens !== undefined) {
                    usage.promptTokens = evt.message.usage.input_tokens;
                  } else if (evt.type === 'content_block_delta' && evt.delta?.text) {
                    fullText += evt.delta.text;
                    emit(evt.delta.text);
                  } else if (evt.type === 'message_delta' && evt.usage?.output_tokens !== undefined) {
                    usage.completionTokens = evt.usage.output_tokens;
                  }
                } catch {
                  // Ignore partial SSE comment/keepalive lines
                }
              }
            }

            if (usage.promptTokens !== undefined && usage.completionTokens !== undefined) {
              usage.totalTokens = usage.promptTokens + usage.completionTokens;
            }
            if (!fullText.trim()) {
              throw new ProviderEngineError(
                'Anthropic Claude returned an empty stream.',
                502,
                'AI_EMPTY_RESPONSE',
                'anthropic',
                { httpStatus: 502 }
              );
            }

            return {
              text: fullText,
              providerId: 'anthropic' as const,
              actualProvider,
              modelId,
              httpStatus: res.status,
              requestStartTime,
              firstTokenLatencyMs,
              latencyMs: Date.now() - start,
              usage,
            };
          } catch (err) {
            if (err instanceof ProviderEngineError) throw err;
            if (err instanceof DOMException && err.name === 'AbortError') {
              throw new ProviderEngineError(
                wasTimedOut() ? 'Anthropic stream timed out.' : 'Generation stopped by user.',
                wasTimedOut() ? 408 : 499,
                wasTimedOut() ? 'PROVIDER_TIMEOUT' : 'REQUEST_ABORTED',
                'anthropic',
                { httpStatus: wasTimedOut() ? 408 : 499 }
              );
            }
            throw new ProviderEngineError(
              'Unable to stream from Anthropic API.',
              502,
              'PROVIDER_UNAVAILABLE',
              'anthropic',
              { httpStatus: 502 }
            );
          } finally {
            cleanup();
          }
        }

        // OpenAI, DeepSeek, Groq, OpenRouter, Mistral, xAI, and Custom OpenAI-Compatible streaming
        const adapter = getProviderAdapter(params.providerId);
        const endpoint = adapter.getChatEndpoint(cred.customBaseUrl);
        if (params.providerId === 'custom' && !cred.customBaseUrl) {
          throw new ProviderEngineError(
            'Custom OpenAI-compatible Base URL is missing. Reconnect in API Manager.',
            400,
            'CUSTOM_BASE_URL_REQUIRED',
            'custom',
            { httpStatus: 400 }
          );
        }

        const { signal, cleanup, wasTimedOut } = combineSignals(timeoutMs, params.signal);
        try {
          const apiMessages: Array<{ role: string; content: string }> = [];
          if (params.systemPrompt) apiMessages.push({ role: 'system', content: params.systemPrompt });
          for (const m of params.messages) apiMessages.push({ role: m.role, content: m.content });

          const body: Record<string, unknown> = {
            model: modelId,
            messages: apiMessages,
            stream: true,
          };
          if (params.providerId === 'openai') {
            body.stream_options = { include_usage: true };
          }
          if (/^o[134](-|$)/.test(modelId)) {
            body.max_completion_tokens = params.maxOutputTokens ?? 1024;
          } else {
            body.max_tokens = params.maxOutputTokens ?? 1024;
            if (typeof params.temperature === 'number' && modelMeta?.supportsTemperature !== false) {
              body.temperature = params.temperature;
            }
            if (typeof params.topP === 'number') body.top_p = params.topP;
          }

          const res = await fetchImpl(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...adapter.getAuthHeaders(cred.apiKey),
            },
            body: JSON.stringify(body),
            signal,
          });

          if (!res.ok) {
            throw parseAndMapProviderError({
              providerId: params.providerId,
              providerLabel: actualProvider,
              httpStatus: res.status,
              rawBody: await res.text(),
              headers: res.headers,
            });
          }
          if (!res.body) {
            throw new ProviderEngineError('Stream unavailable.', 502, 'STREAM_UNAVAILABLE', params.providerId, {
              httpStatus: 502,
            });
          }

          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          let fullText = '';
          let usage: ExecutionUsage = {};

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() ?? '';

            for (const line of lines) {
              if (!line.startsWith('data: ')) continue;
              const payload = line.slice(6).trim();
              if (!payload || payload === '[DONE]') continue;
              try {
                const evt = JSON.parse(payload) as {
                  choices?: Array<{ delta?: { content?: string } }>;
                  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
                };
                const piece = evt.choices?.[0]?.delta?.content ?? '';
                if (piece) {
                  fullText += piece;
                  emit(piece);
                }
                if (evt.usage) {
                  usage = {
                    promptTokens: evt.usage.prompt_tokens,
                    completionTokens: evt.usage.completion_tokens,
                    totalTokens: evt.usage.total_tokens,
                  };
                }
              } catch {
                // ignore malformed keepalive chunk
              }
            }
          }

          if (!fullText.trim()) {
            throw new ProviderEngineError(
              `${actualProvider} returned an empty stream.`,
              502,
              'AI_EMPTY_RESPONSE',
              params.providerId,
              { httpStatus: 502 }
            );
          }

          return {
            text: fullText,
            providerId: params.providerId,
            actualProvider,
            modelId,
            httpStatus: res.status,
            requestStartTime,
            firstTokenLatencyMs,
            latencyMs: Date.now() - start,
            usage,
          };
        } catch (err) {
          if (err instanceof ProviderEngineError) throw err;
          if (err instanceof DOMException && err.name === 'AbortError') {
            throw new ProviderEngineError(
              wasTimedOut() ? 'Provider stream timed out.' : 'Generation stopped by user.',
              wasTimedOut() ? 408 : 499,
              wasTimedOut() ? 'PROVIDER_TIMEOUT' : 'REQUEST_ABORTED',
              params.providerId,
              { httpStatus: wasTimedOut() ? 408 : 499 }
            );
          }
          throw new ProviderEngineError(
            `Unable to stream from ${actualProvider}.`,
            502,
            'PROVIDER_UNAVAILABLE',
            params.providerId,
            { httpStatus: 502 }
          );
        } finally {
          cleanup();
        }
      },
      params.signal,
      !emittedAnyChunk
    );

    recordProviderProbeResult({
      scopeId: params.scopeId,
      providerId: params.providerId,
      status: 'connected',
      connectionState: 'CONNECTED',
      verified: true,
      latencyMs: result.latencyMs,
      error: null,
      selectedModelId: modelId,
      httpStatus: result.httpStatus,
      errorCode: null,
      suggestedSolution: null,
      billingDetails: null,
      retryAfterSeconds: null,
    });
    return result;
  } catch (err) {
    if (err instanceof ProviderEngineError && err.code !== 'REQUEST_ABORTED') {
      recordRuntimeErrorState({
        scopeId: params.scopeId,
        providerId: params.providerId,
        modelId,
        latencyMs: Date.now() - start,
        err,
      });
    }
    throw err;
  }
}
