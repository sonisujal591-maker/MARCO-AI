import {
  detectApiKeyProvider,
  getProviderDetectionSpecs,
  sanitizeRawApiKey,
} from '../shared/keyDetection';
import { getProviderMeta, mergeDiscoveredModels } from '../shared/providers';
import type {
  ApiKeyDetectionResult,
  ConnectionStageEvent,
  ConnectionState,
  ModelMetadata,
  ProviderId,
} from '../shared/types';
import { validateCustomBaseUrl } from '../shared/validation';

export class ProviderConnectionError extends Error {
  httpStatus: number;
  code: string;
  connectionState: ConnectionState;
  providerId?: ProviderId;
  providerName?: string;
  reason: string;
  suggestedSolution: string;
  viaProxy?: boolean;

  constructor(
    message: string,
    options: {
      httpStatus: number;
      code: string;
      connectionState: ConnectionState;
      providerId?: ProviderId;
      providerName?: string;
      reason?: string;
      suggestedSolution?: string;
      viaProxy?: boolean;
    }
  ) {
    super(message);
    this.httpStatus = options.httpStatus;
    this.code = options.code;
    this.connectionState = options.connectionState;
    this.providerId = options.providerId;
    this.providerName = options.providerName;
    this.reason = options.reason || message;
    this.suggestedSolution =
      options.suggestedSolution || 'Verify your API key and Base URL, then retry.';
    this.viaProxy = options.viaProxy;
  }
}

export interface SmartFetchResult {
  response: Response;
  viaProxy: boolean;
}

function normalizeBaseUrl(rawUrl: string): string {
  return rawUrl
    .trim()
    .replace(/\/+(chat\/completions|models)\/?$/i, '')
    .replace(/\/+$/, '');
}

function sanitizeErrorText(text: string): string {
  return text
    .replace(/sk-[a-zA-Z0-9_-]{8,}/g, 'sk-***')
    .replace(/xai-[a-zA-Z0-9_-]{8,}/g, 'xai-***')
    .replace(/AIza[a-zA-Z0-9_-]{8,}/g, 'AIza***')
    .replace(/gsk_[a-zA-Z0-9_-]{8,}/g, 'gsk_***')
    .replace(/nvapi-[a-zA-Z0-9_-]{8,}/g, 'nvapi-***')
    .replace(/csk-[a-zA-Z0-9_-]{8,}/g, 'csk-***')
    .slice(0, 320);
}

function extractErrorMessage(rawBody: string): string {
  const trimmed = (rawBody || '').trim();
  if (!trimmed) return '';
  try {
    const json = JSON.parse(trimmed) as {
      error?: { message?: unknown } | string;
      message?: unknown;
      detail?: unknown;
    };
    if (typeof json?.error === 'object' && json.error !== null && typeof json.error.message === 'string') {
      return json.error.message.trim();
    }
    if (typeof json?.error === 'string') {
      return json.error.trim();
    }
    if (typeof json?.message === 'string') return json.message.trim();
    if (typeof json?.detail === 'string') return json.detail.trim();
  } catch {
    // Plain text upstream error
  }
  return trimmed.slice(0, 280);
}

export function classifyHttpFailure(params: {
  providerId: ProviderId;
  providerName: string;
  httpStatus: number;
  rawBody: string;
  viaProxy?: boolean;
}): ProviderConnectionError {
  const detail = sanitizeErrorText(extractErrorMessage(params.rawBody));
  const lower = `${detail} ${params.rawBody}`.toLowerCase();
  const status = params.httpStatus || 502;

  if (status === 401) {
    return new ProviderConnectionError(
      `${params.providerName}: Invalid or expired API key (HTTP 401).`,
      {
        httpStatus: 401,
        code: 'AUTHENTICATION_FAILED',
        connectionState: 'AUTHENTICATION_FAILED',
        providerId: params.providerId,
        providerName: params.providerName,
        reason: detail || 'The provider rejected this API key (HTTP 401 Unauthorized).',
        suggestedSolution:
          'Check that you copied the full API key without truncation and that it has not been revoked.',
        viaProxy: params.viaProxy,
      }
    );
  }

  if (status === 402 || (status === 403 && (lower.includes('billing') || lower.includes('credit') || lower.includes('free tier')))) {
    return new ProviderConnectionError(
      `${params.providerName}: Billing or credits required (HTTP ${status}).`,
      {
        httpStatus: status,
        code: 'BILLING_REQUIRED',
        connectionState: 'BILLING_REQUIRED',
        providerId: params.providerId,
        providerName: params.providerName,
        reason: detail || 'Billing or active account credits are required for this endpoint.',
        suggestedSolution: 'Check your account credits or billing settings with this provider.',
        viaProxy: params.viaProxy,
      }
    );
  }

  if (status === 403) {
    return new ProviderConnectionError(
      `${params.providerName}: Permission denied or invalid key scope (HTTP 403).`,
      {
        httpStatus: 403,
        code: 'PERMISSION_DENIED',
        connectionState: 'PERMISSION_DENIED',
        providerId: params.providerId,
        providerName: params.providerName,
        reason: detail || 'API key lacks permission or access is restricted (HTTP 403 Forbidden).',
        suggestedSolution: 'Verify API key scopes, project permissions, and regional access.',
        viaProxy: params.viaProxy,
      }
    );
  }

  if (status === 404) {
    return new ProviderConnectionError(
      `${params.providerName}: Endpoint or model not found — check Base URL (HTTP 404).`,
      {
        httpStatus: 404,
        code: 'ENDPOINT_OR_MODEL_NOT_FOUND',
        connectionState: 'PROVIDER_UNAVAILABLE',
        providerId: params.providerId,
        providerName: params.providerName,
        reason: detail || 'HTTP 404 Not Found returned by the API endpoint.',
        suggestedSolution:
          'Verify the Base URL (e.g. ending in /v1) and ensure the selected model ID exists on this provider.',
        viaProxy: params.viaProxy,
      }
    );
  }

  if (status === 429) {
    return new ProviderConnectionError(
      `${params.providerName}: Rate limit exceeded (HTTP 429).`,
      {
        httpStatus: 429,
        code: 'RATE_LIMITED',
        connectionState: 'RATE_LIMITED',
        providerId: params.providerId,
        providerName: params.providerName,
        reason: detail || 'Too many requests or quota exhausted (HTTP 429).',
        suggestedSolution: 'Wait a few seconds before retrying or switch to another connected model.',
        viaProxy: params.viaProxy,
      }
    );
  }

  return new ProviderConnectionError(
    `${params.providerName}: Request failed (HTTP ${status}).`,
    {
      httpStatus: status,
      code: 'PROVIDER_ERROR',
      connectionState: 'PROVIDER_UNAVAILABLE',
      providerId: params.providerId,
      providerName: params.providerName,
      reason: detail || `Upstream API responded with HTTP ${status}.`,
      suggestedSolution: 'Check your Base URL, model ID, and network status, then retry.',
      viaProxy: params.viaProxy,
    }
  );
}

/**
 * Attempt browser-direct fetch first; on CORS / TypeError failure automatically route via /api/proxy.
 * Keys are only attached in-flight and never persisted by /api/proxy.
 */
export async function smartProviderFetch(
  url: string,
  options: {
    method?: 'GET' | 'POST';
    headers?: Record<string, string>;
    body?: unknown;
    signal?: AbortSignal;
  } = {}
): Promise<SmartFetchResult> {
  const method = options.method || 'GET';
  const headers = options.headers || {};
  const bodyStr =
    options.body !== undefined
      ? typeof options.body === 'string'
        ? options.body
        : JSON.stringify(options.body)
      : undefined;

  try {
    const response = await fetch(url, {
      method,
      headers,
      body: bodyStr,
      signal: options.signal,
    });
    return { response, viaProxy: false };
  } catch (directErr) {
    if (options.signal?.aborted || (directErr instanceof DOMException && directErr.name === 'AbortError')) {
      throw directErr;
    }

    // Direct fetch threw TypeError ("Failed to fetch" / CORS blocked). Fall back to /api/proxy.
    const proxyRes = await fetch('/api/proxy', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        url,
        method,
        headers,
        body: options.body,
      }),
      signal: options.signal,
    });
    return { response: proxyRes, viaProxy: true };
  }
}

export function buildProviderHeaders(providerId: ProviderId, apiKey: string): Record<string, string> {
  if (providerId === 'anthropic') {
    return {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    };
  }
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
  };
  if (providerId === 'openrouter') {
    headers['X-Title'] = 'Cairn AI Workspace';
  }
  return headers;
}

function parseModelsPayload(json: unknown): string[] {
  const obj = json as {
    data?: Array<{ id?: unknown }>;
    models?: Array<{ name?: unknown; id?: unknown; supportedGenerationMethods?: unknown }>;
  };

  if (Array.isArray(obj?.data)) {
    return obj.data
      .map((item) => (typeof item?.id === 'string' ? item.id.replace(/^models\//, '').trim() : ''))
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

  if (Array.isArray(obj?.models)) {
    return obj.models
      .filter((m) => {
        if (!Array.isArray(m?.supportedGenerationMethods)) return true;
        return m.supportedGenerationMethods.includes('generateContent');
      })
      .map((m) => {
        const raw = typeof m?.id === 'string' ? m.id : typeof m?.name === 'string' ? m.name : '';
        return raw.replace(/^models\//, '').trim();
      })
      .filter((id) => Boolean(id) && !id.includes('embedding') && !id.includes('aqa'));
  }

  return [];
}

export interface VerifyProviderConnectionResult {
  providerId: ProviderId;
  providerLabel: string;
  baseUrl: string;
  apiKey: string;
  selectedModelId: string;
  availableModels: ModelMetadata[];
  latencyMs: number;
  viaProxy: boolean;
  message: string;
  detection: ApiKeyDetectionResult;
}

export async function verifyProviderConnection(params: {
  rawKey: string;
  providerOverride?: ProviderId | 'auto';
  customBaseUrl?: string;
  customLabel?: string;
  preferredModelId?: string;
  onStage?: (evt: ConnectionStageEvent) => void;
  signal?: AbortSignal;
}): Promise<VerifyProviderConnectionResult> {
  const start = performance.now();
  const emit = (evt: ConnectionStageEvent) => params.onStage?.(evt);

  // Stage 1: Reading API Key (sanitize silently first, then validate 8-512 chars)
  emit({ stage: 'reading', label: 'Reading API Key', status: 'active' });
  const apiKey = sanitizeRawApiKey(params.rawKey);
  if (!apiKey || apiKey.length < 8 || apiKey.length > 512) {
    emit({
      stage: 'reading',
      label: 'Reading API Key',
      status: 'error',
      detail: 'API key must be between 8 and 512 characters.',
    });
    throw new ProviderConnectionError(
      'Enter a valid API key (minimum 8 characters, maximum 512 characters).',
      {
        httpStatus: 400,
        code: 'INVALID_KEY_FORMAT',
        connectionState: 'AUTHENTICATION_FAILED',
        reason: 'API key length must be between 8 and 512 characters after cleaning.',
        suggestedSolution: 'Paste your full API key and try again.',
      }
    );
  }
  emit({
    stage: 'reading',
    label: 'Reading API Key',
    status: 'done',
    detail: `${apiKey.length} characters cleaned and ready`,
  });

  // Stage 2: Detecting Provider
  emit({ stage: 'detecting', label: 'Detecting Provider', status: 'active' });
  let detection = detectApiKeyProvider(apiKey);
  const effectiveProviderId: ProviderId =
    params.providerOverride && params.providerOverride !== 'auto'
      ? params.providerOverride
      : detection.primaryProviderId || 'custom';

  const specs = getProviderDetectionSpecs(effectiveProviderId);
  const providerLabel =
    (effectiveProviderId === 'custom' && params.customLabel?.trim()) || specs.providerLabel;

  const candidateBaseUrl = params.customBaseUrl?.trim()
    ? normalizeBaseUrl(params.customBaseUrl)
    : normalizeBaseUrl(specs.defaultBaseUrl);

  if (!candidateBaseUrl) {
    emit({
      stage: 'detecting',
      label: 'Detecting Provider',
      status: 'error',
      providerId: effectiveProviderId,
      detail: 'Base URL is required for custom OpenAI-compatible providers.',
    });
    throw new ProviderConnectionError(
      'Enter an HTTPS Base URL for your custom OpenAI-compatible provider.',
      {
        httpStatus: 400,
        code: 'CUSTOM_BASE_URL_REQUIRED',
        connectionState: 'DISCONNECTED',
        providerId: effectiveProviderId,
        providerName: providerLabel,
        reason: 'Base URL is missing.',
        suggestedSolution: 'Enter a valid HTTPS endpoint (e.g. https://api.example.com/v1).',
      }
    );
  }

  const baseCheck = validateCustomBaseUrl(candidateBaseUrl);
  if (!baseCheck.valid || !baseCheck.url) {
    emit({
      stage: 'detecting',
      label: 'Detecting Provider',
      status: 'error',
      providerId: effectiveProviderId,
      detail: baseCheck.error,
    });
    throw new ProviderConnectionError(baseCheck.error || 'Invalid Base URL.', {
      httpStatus: 400,
      code: 'INVALID_CUSTOM_BASE_URL',
      connectionState: 'DISCONNECTED',
      providerId: effectiveProviderId,
      providerName: providerLabel,
      reason: baseCheck.error,
      suggestedSolution: 'Use a public HTTPS Base URL (e.g. https://api.openai.com/v1).',
    });
  }

  const baseUrl = normalizeBaseUrl(baseCheck.url);
  detection = {
    ...detection,
    primaryProviderId: effectiveProviderId,
    providerLabel,
    authMethodLabel: specs.authMethodLabel,
    defaultBaseUrl: baseUrl,
    defaultModelId: params.preferredModelId?.trim() || specs.defaultModelId,
    endpointPreview: `${baseUrl}/models`,
  };

  emit({
    stage: 'detecting',
    label: 'Detecting Provider',
    status: 'done',
    providerId: effectiveProviderId,
    detail: `${providerLabel} · ${baseUrl}`,
  });

  // Stage 3: Validating Credentials
  emit({
    stage: 'validating',
    label: 'Validating Credentials',
    status: 'active',
    providerId: effectiveProviderId,
    detail: `Using ${specs.authMethodLabel}`,
  });
  const headers = buildProviderHeaders(effectiveProviderId, apiKey);
  emit({
    stage: 'validating',
    label: 'Validating Credentials',
    status: 'done',
    providerId: effectiveProviderId,
    detail: 'Request headers prepared',
  });

  // Stage 4 & 5: Verify GET /models + minimal chat completion
  emit({
    stage: 'testing',
    label: 'Testing Auth & Generation',
    status: 'active',
    providerId: effectiveProviderId,
    detail: `GET ${baseUrl}/models`,
  });

  let viaProxy = false;
  let modelsRes: Response;
  try {
    const resWrap = await smartProviderFetch(`${baseUrl}/models`, {
      method: 'GET',
      headers,
      signal: params.signal,
    });
    modelsRes = resWrap.response;
    viaProxy = viaProxy || resWrap.viaProxy;
  } catch (err) {
    if (params.signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
      throw err;
    }
    emit({
      stage: 'testing',
      label: 'Testing Auth & Generation',
      status: 'error',
      providerId: effectiveProviderId,
      detail: 'Network error contacting provider.',
    });
    throw new ProviderConnectionError(
      `Network error reaching ${providerLabel} (${baseUrl}).`,
      {
        httpStatus: 0,
        code: 'NETWORK_ERROR',
        connectionState: 'PROVIDER_UNAVAILABLE',
        providerId: effectiveProviderId,
        providerName: providerLabel,
        reason: err instanceof Error ? err.message : 'Failed to fetch from endpoint or CORS proxy.',
        suggestedSolution: 'Verify your internet connection and Base URL, then retry.',
      }
    );
  }

  const modelsBodyText = await modelsRes.text();
  if (!modelsRes.ok) {
    const classified = classifyHttpFailure({
      providerId: effectiveProviderId,
      providerName: providerLabel,
      httpStatus: modelsRes.status,
      rawBody: modelsBodyText,
      viaProxy,
    });
    emit({
      stage: 'testing',
      label: 'Testing Auth & Generation',
      status: 'error',
      providerId: effectiveProviderId,
      detail: classified.reason,
    });
    throw classified;
  }

  emit({
    stage: 'discovering',
    label: 'Fetching Available Models',
    status: 'active',
    providerId: effectiveProviderId,
  });

  let discoveredIds: string[] = [];
  try {
    discoveredIds = parseModelsPayload(JSON.parse(modelsBodyText));
  } catch {
    discoveredIds = [];
  }
  const availableModels = mergeDiscoveredModels(effectiveProviderId, discoveredIds);
  const textModels = availableModels.filter((m) => !m.supportsImageOutput);
  const metaDefault = getProviderMeta(effectiveProviderId)?.defaultModelId || 'gpt-4o-mini';
  const requestedModel = params.preferredModelId?.trim();

  const selectedModelId =
    (requestedModel && textModels.some((m) => m.id === requestedModel)
      ? requestedModel
      : requestedModel && effectiveProviderId === 'custom'
        ? requestedModel
        : textModels.find((m) => m.id === metaDefault)?.id ||
          textModels[0]?.id ||
          requestedModel ||
          metaDefault);

  emit({
    stage: 'discovering',
    label: 'Fetching Available Models',
    status: 'done',
    providerId: effectiveProviderId,
    detail: `${availableModels.length} model${availableModels.length === 1 ? '' : 's'} ready`,
  });

  // Minimal test chat completion (max_tokens: 8)
  emit({
    stage: 'testing',
    label: 'Testing Auth & Generation',
    status: 'active',
    providerId: effectiveProviderId,
    detail: `Verifying completion with ${selectedModelId}`,
  });

  const testEndpoint =
    effectiveProviderId === 'anthropic' ? `${baseUrl}/messages` : `${baseUrl}/chat/completions`;
  const testBody =
    effectiveProviderId === 'anthropic'
      ? {
          model: selectedModelId,
          max_tokens: 8,
          messages: [{ role: 'user', content: 'Say OK' }],
        }
      : {
          model: selectedModelId,
          messages: [{ role: 'user', content: 'Say OK' }],
          ...(/^o[134](-|$)/.test(selectedModelId)
            ? { max_completion_tokens: 8 }
            : { max_tokens: 8 }),
        };

  let testRes: Response;
  try {
    const resWrap = await smartProviderFetch(testEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: testBody,
      signal: params.signal,
    });
    testRes = resWrap.response;
    viaProxy = viaProxy || resWrap.viaProxy;
  } catch (err) {
    if (params.signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
      throw err;
    }
    emit({
      stage: 'testing',
      label: 'Testing Auth & Generation',
      status: 'error',
      providerId: effectiveProviderId,
      detail: 'Network error during completion test.',
    });
    throw new ProviderConnectionError(
      `Network error verifying generation on ${providerLabel}.`,
      {
        httpStatus: 0,
        code: 'NETWORK_ERROR',
        connectionState: 'PROVIDER_UNAVAILABLE',
        providerId: effectiveProviderId,
        providerName: providerLabel,
        reason: err instanceof Error ? err.message : 'Failed to fetch chat completion endpoint.',
        suggestedSolution: 'Verify your Base URL and selected model ID, then retry.',
        viaProxy,
      }
    );
  }

  if (!testRes.ok) {
    const errText = await testRes.text();
    const classified = classifyHttpFailure({
      providerId: effectiveProviderId,
      providerName: providerLabel,
      httpStatus: testRes.status,
      rawBody: errText,
      viaProxy,
    });
    emit({
      stage: 'testing',
      label: 'Testing Auth & Generation',
      status: 'error',
      providerId: effectiveProviderId,
      detail: classified.reason,
    });
    throw classified;
  }

  const latencyMs = Math.max(1, Math.round(performance.now() - start));
  const message = `Verified ${providerLabel} (${latencyMs} ms · ${availableModels.length} model${availableModels.length === 1 ? '' : 's'})${viaProxy ? ' via proxy' : ''}.`;

  emit({
    stage: 'testing',
    label: 'Testing Auth & Generation',
    status: 'done',
    providerId: effectiveProviderId,
    detail: `${selectedModelId} responded (${latencyMs} ms)`,
  });

  emit({
    stage: 'complete',
    label: 'Connection Successful',
    status: 'done',
    providerId: effectiveProviderId,
    detail: message,
  });

  return {
    providerId: effectiveProviderId,
    providerLabel,
    baseUrl,
    apiKey,
    selectedModelId,
    availableModels,
    latencyMs,
    viaProxy,
    message,
    detection,
  };
}

export async function streamChatCompletion(params: {
  providerId: ProviderId;
  providerLabel: string;
  baseUrl: string;
  apiKey: string;
  modelId: string;
  systemPrompt?: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  onChunk: (text: string) => void;
  signal?: AbortSignal;
}): Promise<{ text: string; viaProxy: boolean }> {
  const base = normalizeBaseUrl(params.baseUrl);
  const headers = {
    'Content-Type': 'application/json',
    ...buildProviderHeaders(params.providerId, params.apiKey),
  };

  const endpoint =
    params.providerId === 'anthropic' ? `${base}/messages` : `${base}/chat/completions`;

  const body =
    params.providerId === 'anthropic'
      ? {
          model: params.modelId,
          max_tokens: 4096,
          stream: true,
          ...(params.systemPrompt ? { system: params.systemPrompt } : {}),
          messages: params.messages.map((m) => ({ role: m.role, content: m.content })),
        }
      : {
          model: params.modelId,
          stream: true,
          messages: [
            ...(params.systemPrompt
              ? [{ role: 'system', content: params.systemPrompt }]
              : []),
            ...params.messages.map((m) => ({ role: m.role, content: m.content })),
          ],
        };

  let fetchWrap: SmartFetchResult;
  try {
    fetchWrap = await smartProviderFetch(endpoint, {
      method: 'POST',
      headers,
      body,
      signal: params.signal,
    });
  } catch (err) {
    if (params.signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
      throw err;
    }
    throw new ProviderConnectionError(
      `Network error contacting ${params.providerLabel}.`,
      {
        httpStatus: 0,
        code: 'NETWORK_ERROR',
        connectionState: 'PROVIDER_UNAVAILABLE',
        providerId: params.providerId,
        providerName: params.providerLabel,
        reason: err instanceof Error ? err.message : 'Failed to fetch from chat endpoint.',
        suggestedSolution: 'Check your network connection and click Retry.',
      }
    );
  }

  const { response, viaProxy } = fetchWrap;
  if (!response.ok) {
    const rawBody = await response.text().catch(() => '');
    throw classifyHttpFailure({
      providerId: params.providerId,
      providerName: params.providerLabel,
      httpStatus: response.status,
      rawBody,
      viaProxy,
    });
  }

  const contentType = response.headers.get('content-type') || '';
  if (!response.body || contentType.includes('application/json')) {
    const json = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      content?: Array<{ type?: string; text?: string }>;
    };
    const text =
      json.choices?.[0]?.message?.content ??
      json.content?.map((c) => c.text || '').join('') ??
      '';
    if (text) params.onChunk(text);
    return { text, viaProxy };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;

      try {
        const parsed = JSON.parse(payload) as {
          type?: string;
          delta?: { text?: string };
          choices?: Array<{
            delta?: { content?: string };
            message?: { content?: string };
          }>;
        };
        const piece =
          parsed.choices?.[0]?.delta?.content ??
          parsed.choices?.[0]?.message?.content ??
          (parsed.type === 'content_block_delta' ? parsed.delta?.text : undefined) ??
          '';
        if (piece) {
          fullText += piece;
          params.onChunk(piece);
        }
      } catch {
        // Ignore partial keepalive/comment lines
      }
    }
  }

  if (!fullText.trim()) {
    throw new ProviderConnectionError(
      `${params.providerLabel} returned an empty response.`,
      {
        httpStatus: 502,
        code: 'AI_EMPTY_RESPONSE',
        connectionState: 'PROVIDER_UNAVAILABLE',
        providerId: params.providerId,
        providerName: params.providerLabel,
        reason: 'The stream finished with zero output tokens.',
        suggestedSolution: 'Click Retry or try a different model.',
        viaProxy,
      }
    );
  }

  return { text: fullText, viaProxy };
}
