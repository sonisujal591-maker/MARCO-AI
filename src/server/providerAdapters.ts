import { getProviderMeta, mergeDiscoveredModels } from '../shared/providers';
import type { ConnectionState, ModelMetadata, ProviderId } from '../shared/types';
import { ProviderEngineError, parseAndMapProviderError } from './providerErrorHandler';

export type FetchLike = typeof fetch;

export interface ProviderTestAndDiscoveryResult {
  ok: boolean;
  providerId: ProviderId;
  providerLabel: string;
  connectionState: ConnectionState;
  httpStatus: number;
  latencyMs: number;
  discoveredModels: ModelMetadata[];
  selectedModelId: string;
  message: string;
  reason?: string;
  suggestedSolution?: string;
  creditInfo?: string;
  errorCode?: string;
  retryAfterSeconds?: number;
  billingDetails?: string;
  needsBillableProbeConfirmation?: boolean;
}

export interface ProviderAdapter {
  id: ProviderId;
  label: string;
  authScheme: 'x-goog-api-key' | 'x-api-key' | 'bearer';
  defaultBaseUrl: string;
  getModelsEndpoint: (baseUrlOverride?: string) => string;
  getChatEndpoint: (baseUrlOverride?: string) => string;
  getAuthHeaders: (apiKey: string) => Record<string, string>;
  parseModelsResponse: (json: unknown) => string[];
}

function normalizeBase(base: string): string {
  return base.replace(/\/+$/, '');
}

function parseOpenAiModelList(json: unknown): string[] {
  const data = (json as { data?: Array<{ id?: unknown }> })?.data;
  if (!Array.isArray(data)) return [];
  return data
    .map((entry) => (typeof entry?.id === 'string' ? entry.id.trim() : ''))
    .filter(
      (id) =>
        Boolean(id) &&
        !id.includes('embedding') &&
        !id.startsWith('text-embedding') &&
        !id.includes('whisper') &&
        !id.includes('tts') &&
        !id.includes('moderation')
    );
}

function parseGeminiModelList(json: unknown): string[] {
  const models = (json as {
    models?: Array<{ name?: unknown; supportedGenerationMethods?: unknown }>;
  })?.models;
  if (!Array.isArray(models)) return [];
  return models
    .filter((m) => {
      if (!Array.isArray(m?.supportedGenerationMethods)) return true;
      return m.supportedGenerationMethods.includes('generateContent');
    })
    .map((m) => (typeof m?.name === 'string' ? m.name.replace(/^models\//, '').trim() : ''))
    .filter((id) => Boolean(id) && !id.includes('embedding') && !id.includes('aqa'));
}

export const PROVIDER_ADAPTERS: Record<ProviderId, ProviderAdapter> = {
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    authScheme: 'x-goog-api-key',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    getModelsEndpoint: (override) =>
      `${normalizeBase(override || 'https://generativelanguage.googleapis.com/v1beta')}/models`,
    getChatEndpoint: (override) =>
      normalizeBase(override || 'https://generativelanguage.googleapis.com/v1beta'),
    getAuthHeaders: (apiKey) => ({
      'x-goog-api-key': apiKey,
    }),
    parseModelsResponse: parseGeminiModelList,
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic Claude',
    authScheme: 'x-api-key',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    getModelsEndpoint: (override) =>
      `${normalizeBase(override || 'https://api.anthropic.com/v1')}/models`,
    getChatEndpoint: (override) =>
      `${normalizeBase(override || 'https://api.anthropic.com/v1')}/messages`,
    getAuthHeaders: (apiKey) => ({
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    }),
    parseModelsResponse: parseOpenAiModelList,
  },
  openai: {
    id: 'openai',
    label: 'OpenAI GPT',
    authScheme: 'bearer',
    defaultBaseUrl: 'https://api.openai.com/v1',
    getModelsEndpoint: (override) =>
      `${normalizeBase(override || 'https://api.openai.com/v1')}/models`,
    getChatEndpoint: (override) =>
      `${normalizeBase(override || 'https://api.openai.com/v1')}/chat/completions`,
    getAuthHeaders: (apiKey) => ({
      Authorization: `Bearer ${apiKey}`,
    }),
    parseModelsResponse: (json) =>
      parseOpenAiModelList(json).filter(
        (id) =>
          id.startsWith('gpt-') ||
          /^o[134]/.test(id) ||
          id.startsWith('chatgpt-') ||
          (!id.includes('whisper') && !id.includes('tts') && !id.includes('moderation'))
      ),
  },
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    authScheme: 'bearer',
    defaultBaseUrl: 'https://api.deepseek.com',
    getModelsEndpoint: (override) => `${normalizeBase(override || 'https://api.deepseek.com')}/models`,
    getChatEndpoint: (override) =>
      `${normalizeBase(override || 'https://api.deepseek.com')}/chat/completions`,
    getAuthHeaders: (apiKey) => ({
      Authorization: `Bearer ${apiKey}`,
    }),
    parseModelsResponse: parseOpenAiModelList,
  },
  groq: {
    id: 'groq',
    label: 'Groq',
    authScheme: 'bearer',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    getModelsEndpoint: (override) =>
      `${normalizeBase(override || 'https://api.groq.com/openai/v1')}/models`,
    getChatEndpoint: (override) =>
      `${normalizeBase(override || 'https://api.groq.com/openai/v1')}/chat/completions`,
    getAuthHeaders: (apiKey) => ({
      Authorization: `Bearer ${apiKey}`,
    }),
    parseModelsResponse: parseOpenAiModelList,
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    authScheme: 'bearer',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    getModelsEndpoint: (override) =>
      `${normalizeBase(override || 'https://openrouter.ai/api/v1')}/models`,
    getChatEndpoint: (override) =>
      `${normalizeBase(override || 'https://openrouter.ai/api/v1')}/chat/completions`,
    getAuthHeaders: (apiKey) => ({
      Authorization: `Bearer ${apiKey}`,
      'X-Title': 'Cairn AI Workspace',
    }),
    parseModelsResponse: parseOpenAiModelList,
  },
  nvidia: {
    id: 'nvidia',
    label: 'NVIDIA NIM',
    authScheme: 'bearer',
    defaultBaseUrl: 'https://integrate.api.nvidia.com/v1',
    getModelsEndpoint: (override) =>
      `${normalizeBase(override || 'https://integrate.api.nvidia.com/v1')}/models`,
    getChatEndpoint: (override) =>
      `${normalizeBase(override || 'https://integrate.api.nvidia.com/v1')}/chat/completions`,
    getAuthHeaders: (apiKey) => ({
      Authorization: `Bearer ${apiKey}`,
    }),
    parseModelsResponse: parseOpenAiModelList,
  },
  cerebras: {
    id: 'cerebras',
    label: 'Cerebras',
    authScheme: 'bearer',
    defaultBaseUrl: 'https://api.cerebras.ai/v1',
    getModelsEndpoint: (override) =>
      `${normalizeBase(override || 'https://api.cerebras.ai/v1')}/models`,
    getChatEndpoint: (override) =>
      `${normalizeBase(override || 'https://api.cerebras.ai/v1')}/chat/completions`,
    getAuthHeaders: (apiKey) => ({
      Authorization: `Bearer ${apiKey}`,
    }),
    parseModelsResponse: parseOpenAiModelList,
  },
  mistral: {
    id: 'mistral',
    label: 'Mistral',
    authScheme: 'bearer',
    defaultBaseUrl: 'https://api.mistral.ai/v1',
    getModelsEndpoint: (override) =>
      `${normalizeBase(override || 'https://api.mistral.ai/v1')}/models`,
    getChatEndpoint: (override) =>
      `${normalizeBase(override || 'https://api.mistral.ai/v1')}/chat/completions`,
    getAuthHeaders: (apiKey) => ({
      Authorization: `Bearer ${apiKey}`,
    }),
    parseModelsResponse: parseOpenAiModelList,
  },
  xai: {
    id: 'xai',
    label: 'xAI Grok',
    authScheme: 'bearer',
    defaultBaseUrl: 'https://api.x.ai/v1',
    getModelsEndpoint: (override) => `${normalizeBase(override || 'https://api.x.ai/v1')}/models`,
    getChatEndpoint: (override) =>
      `${normalizeBase(override || 'https://api.x.ai/v1')}/chat/completions`,
    getAuthHeaders: (apiKey) => ({
      Authorization: `Bearer ${apiKey}`,
    }),
    parseModelsResponse: parseOpenAiModelList,
  },
  custom: {
    id: 'custom',
    label: 'Custom OpenAI-Compatible',
    authScheme: 'bearer',
    defaultBaseUrl: '',
    getModelsEndpoint: (override) => `${normalizeBase(override || '')}/models`,
    getChatEndpoint: (override) => `${normalizeBase(override || '')}/chat/completions`,
    getAuthHeaders: (apiKey) => ({
      Authorization: `Bearer ${apiKey}`,
    }),
    parseModelsResponse: parseOpenAiModelList,
  },
};

export function getProviderAdapter(providerId: ProviderId): ProviderAdapter {
  return PROVIDER_ADAPTERS[providerId];
}

async function fetchOpenRouterKeyInfo(params: {
  apiKey: string;
  baseUrlOverride?: string;
  fetchImpl: FetchLike;
  signal: AbortSignal;
}): Promise<{
  ok: boolean;
  httpStatus: number;
  rawBody: string;
  headers: Headers;
  creditInfo?: string;
  zeroBalance?: boolean;
}> {
  const base = normalizeBase(params.baseUrlOverride || 'https://openrouter.ai/api/v1');
  const res = await params.fetchImpl(`${base}/auth/key`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${params.apiKey}`,
      'X-Title': 'Cairn AI Workspace',
    },
    signal: params.signal,
  });
  const rawBody = await res.text();
  if (!res.ok) {
    return { ok: false, httpStatus: res.status, rawBody, headers: res.headers };
  }

  let creditInfo: string | undefined;
  let zeroBalance = false;
  try {
    const parsed = JSON.parse(rawBody) as {
      data?: {
        limit?: number | null;
        limit_remaining?: number | null;
        usage?: number | null;
        is_free_tier?: boolean;
      };
    };
    const d = parsed?.data;
    if (d) {
      if (typeof d.limit_remaining === 'number') {
        creditInfo = `$${d.limit_remaining.toFixed(2)} remaining`;
        if (d.limit_remaining <= 0 && !d.is_free_tier) {
          zeroBalance = true;
        }
      } else if (d.is_free_tier) {
        creditInfo = 'Free tier active';
      } else if (typeof d.usage === 'number') {
        creditInfo = `Usage: $${d.usage.toFixed(2)}`;
      }
    }
  } catch {
    // Non-fatal metadata parsing
  }

  return { ok: true, httpStatus: res.status, rawBody, headers: res.headers, creditInfo, zeroBalance };
}

async function runMinimalGenerationProbe(params: {
  providerId: ProviderId;
  providerLabel: string;
  apiKey: string;
  modelId: string;
  effectiveBaseUrl?: string;
  fetchImpl: FetchLike;
  signal: AbortSignal;
}): Promise<
  | { ok: true; httpStatus: number }
  | { ok: false; mapped: ProviderEngineError }
> {
  const adapter = getProviderAdapter(params.providerId);

  if (params.providerId === 'gemini') {
    const base = adapter.getChatEndpoint(params.effectiveBaseUrl);
    const cleanModel = params.modelId.replace(/^models\//, '');
    const url = `${base}/models/${encodeURIComponent(cleanModel)}:generateContent`;
    const res = await params.fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...adapter.getAuthHeaders(params.apiKey),
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'OK' }] }],
        generationConfig: { maxOutputTokens: 4 },
      }),
      signal: params.signal,
    });
    const rawBody = await res.text();
    if (!res.ok) {
      return {
        ok: false,
        mapped: parseAndMapProviderError({
          providerId: 'gemini',
          providerLabel: params.providerLabel,
          httpStatus: res.status,
          rawBody,
          headers: res.headers,
        }),
      };
    }
    return { ok: true, httpStatus: res.status };
  }

  if (params.providerId === 'anthropic') {
    const endpoint = adapter.getChatEndpoint(params.effectiveBaseUrl);
    const res = await params.fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...adapter.getAuthHeaders(params.apiKey),
      },
      body: JSON.stringify({
        model: params.modelId,
        max_tokens: 1,
        messages: [{ role: 'user', content: 'OK' }],
      }),
      signal: params.signal,
    });
    const rawBody = await res.text();
    if (!res.ok) {
      return {
        ok: false,
        mapped: parseAndMapProviderError({
          providerId: 'anthropic',
          providerLabel: params.providerLabel,
          httpStatus: res.status,
          rawBody,
          headers: res.headers,
        }),
      };
    }
    return { ok: true, httpStatus: res.status };
  }

  const endpoint = adapter.getChatEndpoint(params.effectiveBaseUrl);
  const body: Record<string, unknown> = {
    model: params.modelId,
    messages: [{ role: 'user', content: 'OK' }],
  };
  if (/^o[134](-|$)/.test(params.modelId)) {
    body.max_completion_tokens = 1;
  } else {
    body.max_tokens = 1;
  }

  const res = await params.fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...adapter.getAuthHeaders(params.apiKey),
    },
    body: JSON.stringify(body),
    signal: params.signal,
  });
  const rawBody = await res.text();
  if (!res.ok) {
    return {
      ok: false,
      mapped: parseAndMapProviderError({
        providerId: params.providerId,
        providerLabel: params.providerLabel,
        httpStatus: res.status,
        rawBody,
        headers: res.headers,
      }),
    };
  }
  return { ok: true, httpStatus: res.status };
}

function buildFailedProbeResult(params: {
  mapped: ProviderEngineError;
  providerId: ProviderId;
  providerLabel: string;
  latencyMs: number;
  selectedModelId: string;
}): ProviderTestAndDiscoveryResult {
  return {
    ok: false,
    providerId: params.providerId,
    providerLabel: params.providerLabel,
    connectionState: params.mapped.connectionState,
    httpStatus: params.mapped.httpStatus,
    latencyMs: params.latencyMs,
    discoveredModels: [],
    selectedModelId: params.selectedModelId,
    message: params.mapped.message,
    reason: params.mapped.reason,
    suggestedSolution: params.mapped.suggestedSolution,
    errorCode: params.mapped.code,
    retryAfterSeconds: params.mapped.retryAfterSeconds,
    billingDetails: params.mapped.billingDetails,
  };
}

export async function testAndDiscoverProvider(params: {
  providerId: ProviderId;
  apiKey: string;
  preferredModelId?: string;
  customBaseUrl?: string;
  providerLabel?: string;
  allowBillableProbe?: boolean;
  verifyGeneration?: boolean;
  timeoutMs?: number;
  baseUrlOverrideForTest?: string;
  fetchImpl?: FetchLike;
  onPhase?: (phase: 'testing' | 'discovering' | 'verifying_generation') => void;
}): Promise<ProviderTestAndDiscoveryResult> {
  const adapter = getProviderAdapter(params.providerId);
  const meta = getProviderMeta(params.providerId);
  const label = params.providerLabel || meta?.name || adapter.label;
  const fetchImpl = params.fetchImpl ?? fetch;
  const effectiveBaseUrl = params.baseUrlOverrideForTest || params.customBaseUrl;
  const shouldVerifyGeneration = params.verifyGeneration !== false;

  if (params.providerId === 'custom' && !effectiveBaseUrl) {
    return {
      ok: false,
      providerId: 'custom',
      providerLabel: label,
      connectionState: 'DISCONNECTED',
      httpStatus: 400,
      latencyMs: 0,
      discoveredModels: [],
      selectedModelId: params.preferredModelId || meta?.defaultModelId || 'gpt-4o-mini',
      message: 'Enter a valid HTTPS Base URL for your custom OpenAI-compatible provider.',
      reason: 'Custom OpenAI-compatible Base URL is missing.',
      suggestedSolution: 'Enter a valid HTTPS endpoint (e.g. https://api.example.com/v1) and retry.',
      errorCode: 'CUSTOM_BASE_URL_REQUIRED',
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), params.timeoutMs ?? 14000);
  const start = Date.now();

  try {
    params.onPhase?.('testing');

    let creditInfo: string | undefined;

    if (params.providerId === 'openrouter') {
      const authRes = await fetchOpenRouterKeyInfo({
        apiKey: params.apiKey,
        baseUrlOverride: effectiveBaseUrl,
        fetchImpl,
        signal: controller.signal,
      });
      if (!authRes.ok) {
        const mapped = parseAndMapProviderError({
          providerId: 'openrouter',
          providerLabel: label,
          httpStatus: authRes.httpStatus,
          rawBody: authRes.rawBody,
          headers: authRes.headers,
        });
        return buildFailedProbeResult({
          mapped,
          providerId: 'openrouter',
          providerLabel: label,
          latencyMs: Date.now() - start,
          selectedModelId:
            params.preferredModelId || meta?.defaultModelId || 'openai/gpt-4.1-mini',
        });
      }
      creditInfo = authRes.creditInfo;
      if (authRes.zeroBalance) {
        return {
          ok: false,
          providerId: 'openrouter',
          providerLabel: label,
          connectionState: 'BILLING_REQUIRED',
          httpStatus: 402,
          latencyMs: Date.now() - start,
          discoveredModels: [],
          selectedModelId:
            params.preferredModelId || meta?.defaultModelId || 'openai/gpt-4.1-mini',
          message:
            'OpenRouter key authenticated, but remaining credit limit is $0.00 (HTTP 402).',
          reason: 'OpenRouter account/key remaining spend limit is $0.00.',
          suggestedSolution:
            'Add OpenRouter credits or raise the key spending limit in your OpenRouter dashboard.',
          creditInfo,
          errorCode: 'BILLING_REQUIRED',
          billingDetails: 'Key remaining spend limit is $0.00.',
        };
      }
    }

    // Fetch models endpoint & verify authentication
    params.onPhase?.('discovering');
    const modelsUrl = adapter.getModelsEndpoint(effectiveBaseUrl);
    const res = await fetchImpl(modelsUrl, {
      method: 'GET',
      headers: adapter.getAuthHeaders(params.apiKey),
      signal: controller.signal,
    });
    const rawBody = await res.text();
    const latencyMs = Date.now() - start;

    if (!res.ok) {
      if (
        params.providerId === 'custom' &&
        (res.status === 404 || res.status === 405) &&
        !params.allowBillableProbe
      ) {
        return {
          ok: false,
          providerId: 'custom',
          providerLabel: label,
          connectionState: 'VERIFYING',
          httpStatus: res.status,
          latencyMs,
          discoveredModels: [],
          selectedModelId: params.preferredModelId || 'gpt-4o-mini',
          message:
            'This custom endpoint does not support GET /models listing. Confirm to run a minimal 1-token verification request.',
          reason: 'Endpoint returned HTTP 404/405 for GET /models.',
          suggestedSolution: 'Confirm the 1-token test probe to verify generation directly.',
          errorCode: 'CONFIRM_BILLABLE_PROBE',
          needsBillableProbeConfirmation: true,
        };
      }

      if (
        params.providerId === 'custom' &&
        (res.status === 404 || res.status === 405) &&
        params.allowBillableProbe
      ) {
        const targetModel = params.preferredModelId || 'gpt-4o-mini';
        const probeRes = await runMinimalGenerationProbe({
          providerId: 'custom',
          providerLabel: label,
          apiKey: params.apiKey,
          modelId: targetModel,
          effectiveBaseUrl,
          fetchImpl,
          signal: controller.signal,
        });
        if (!probeRes.ok) {
          return buildFailedProbeResult({
            mapped: probeRes.mapped,
            providerId: 'custom',
            providerLabel: label,
            latencyMs: Date.now() - start,
            selectedModelId: targetModel,
          });
        }
        const models = mergeDiscoveredModels('custom', [targetModel]);
        return {
          ok: true,
          providerId: 'custom',
          providerLabel: label,
          connectionState: 'CONNECTED',
          httpStatus: probeRes.httpStatus,
          latencyMs: Date.now() - start,
          discoveredModels: models,
          selectedModelId: targetModel,
          message: `Verified ${label} generation (${Date.now() - start}ms).`,
        };
      }

      const mapped = parseAndMapProviderError({
        providerId: params.providerId,
        providerLabel: label,
        httpStatus: res.status,
        rawBody,
        headers: res.headers,
      });
      return buildFailedProbeResult({
        mapped,
        providerId: params.providerId,
        providerLabel: label,
        latencyMs,
        selectedModelId: params.preferredModelId || meta?.defaultModelId || 'gpt-4o-mini',
      });
    }

    let discoveredIds: string[] = [];
    try {
      const json = JSON.parse(rawBody);
      discoveredIds = adapter.parseModelsResponse(json);
    } catch {
      discoveredIds = [];
    }

    const mergedModels = mergeDiscoveredModels(params.providerId, discoveredIds);
    const textModels = mergedModels.filter((m) => !m.supportsImageOutput);
    const chosen =
      (params.preferredModelId && textModels.some((m) => m.id === params.preferredModelId)
        ? params.preferredModelId
        : textModels.find((m) => m.id === meta?.defaultModelId)?.id ||
          textModels[0]?.id ||
          discoveredIds[0] ||
          meta?.defaultModelId ||
          'gpt-4o-mini');

    // Run minimal generation check so billing-restricted or free-tier-blocked keys (e.g. Gemini 403)
    // are caught immediately instead of falsely marking the provider CONNECTED.
    if (shouldVerifyGeneration) {
      params.onPhase?.('verifying_generation');
      const genProbe = await runMinimalGenerationProbe({
        providerId: params.providerId,
        providerLabel: label,
        apiKey: params.apiKey,
        modelId: chosen,
        effectiveBaseUrl,
        fetchImpl,
        signal: controller.signal,
      });
      if (!genProbe.ok) {
        return buildFailedProbeResult({
          mapped: genProbe.mapped,
          providerId: params.providerId,
          providerLabel: label,
          latencyMs: Date.now() - start,
          selectedModelId: chosen,
        });
      }
    }

    const totalLatency = Date.now() - start;
    return {
      ok: true,
      providerId: params.providerId,
      providerLabel: label,
      connectionState: 'CONNECTED',
      httpStatus: 200,
      latencyMs: totalLatency,
      discoveredModels: mergedModels,
      selectedModelId: chosen,
      creditInfo,
      message: `Verified ${label} (${totalLatency}ms) · ${mergedModels.length} model${mergedModels.length === 1 ? '' : 's'} ready.${creditInfo ? ` (${creditInfo})` : ''}`,
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    if (err instanceof ProviderEngineError) {
      return buildFailedProbeResult({
        mapped: err,
        providerId: params.providerId,
        providerLabel: label,
        latencyMs,
        selectedModelId: params.preferredModelId || meta?.defaultModelId || 'gpt-4o-mini',
      });
    }
    const isAbort = err instanceof DOMException && err.name === 'AbortError';
    return {
      ok: false,
      providerId: params.providerId,
      providerLabel: label,
      connectionState: 'PROVIDER_UNAVAILABLE',
      httpStatus: isAbort ? 408 : 502,
      latencyMs,
      discoveredModels: [],
      selectedModelId: params.preferredModelId || meta?.defaultModelId || 'gpt-4o-mini',
      message: isAbort
        ? `${label} connection verification timed out.`
        : `Unable to reach ${label} endpoint.`,
      reason: isAbort
        ? 'Connection test exceeded timeout window.'
        : 'Network or TLS failure while contacting provider endpoint.',
      suggestedSolution: isAbort
        ? 'Check network connectivity and retry.'
        : 'Verify your network connection or custom endpoint URL and retry.',
      errorCode: isAbort ? 'PROVIDER_TIMEOUT' : 'PROVIDER_UNAVAILABLE',
    };
  } finally {
    clearTimeout(timeout);
  }
}
