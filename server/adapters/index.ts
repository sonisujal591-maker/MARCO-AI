import { INTEGRATIONS, LLM_PROVIDER_ORDER, isLlmProviderId } from '../../shared/modelClassifier';
import { MAX_FILE_SIZE_BYTES } from '../../shared/schemas';
import type {
  GuestConfig,
  IntegrationKeyId,
  IntegrationKeyStatus,
  LlmProviderId,
  ProviderSummary,
} from '../../shared/types';
import { discoverAnthropicModels, streamAnthropicChat, streamAnthropicEvents } from './anthropicAdapter';
import { discoverGeminiModels, generateGeminiImage, streamGeminiChat, streamGeminiEvents } from './geminiAdapter';
import { discoverGroqModels, streamGroqChat, streamGroqEvents } from './groqAdapter';
import { discoverOpenAiModels, generateOpenAiImage, streamOpenAiChat, streamOpenAiEvents } from './openaiAdapter';
import {
  getCentralAiPublicConfig,
  getCentralProviderSummary,
  resolveCentralGateway,
  streamCentralAiChat,
} from '../centralAiService';
import {
  type AdapterStreamEvent,
  type ModelDiscoveryResult,
  type ProviderAdapter,
  type ProviderChatInputMessage,
  ProviderFriendlyError,
  type ProviderStreamOptions,
  runStreamWithCallbacks,
  toFriendlyNetworkError,
} from './types';

export function getEnvApiKeyForIntegration(id: IntegrationKeyId): string | null {
  const descriptor = INTEGRATIONS.find((item) => item.id === id);
  if (!descriptor) return null;
  const val = (process.env[descriptor.envVarName] || '').trim();
  return val || null;
}

export function getStatelessWorkspaceConfig(): GuestConfig {
  const rawLimit = Number(process.env.RATE_LIMIT_PER_MINUTE || process.env.GUEST_RATE_LIMIT || '30');
  const rateLimitPerHour = Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.floor(rawLimit) : 30;
  const central = resolveCentralGateway();
  return {
    mode: central.configured ? 'admin' : 'byok',
    rateLimitPerHour,
    allowImageGen: true,
    allowWebSearch: true,
    maxUploadBytes: MAX_FILE_SIZE_BYTES,
  };
}

export const PROVIDER_ADAPTERS: Record<LlmProviderId, ProviderAdapter> = {
  openrouter: {
    id: 'openrouter',
    name: 'MARCO Studio Models',
    shortName: 'MARCO AI',
    discoverModels: async () => {
      const summary = getCentralProviderSummary();
      return { models: summary.models, hiddenModels: summary.hiddenModels };
    },
    stream: (messages, model, options) =>
      streamCentralAiChat({ modelId: model, messages, streamOptions: options }),
    streamChat: (opts) =>
      runStreamWithCallbacks(
        streamCentralAiChat({
          modelId: opts.modelId,
          messages: opts.messages,
          streamOptions: opts,
        }),
        opts
      ),
  },
  groq: {
    id: 'groq',
    name: 'Groq',
    shortName: 'Groq',
    discoverModels: discoverGroqModels,
    stream: streamGroqEvents,
    streamChat: streamGroqChat,
  },
  openai: {
    id: 'openai',
    name: 'OpenAI',
    shortName: 'OpenAI',
    discoverModels: discoverOpenAiModels,
    stream: streamOpenAiEvents,
    streamChat: streamOpenAiChat,
  },
  anthropic: {
    id: 'anthropic',
    name: 'Anthropic',
    shortName: 'Claude',
    discoverModels: discoverAnthropicModels,
    stream: streamAnthropicEvents,
    streamChat: streamAnthropicChat,
  },
  gemini: {
    id: 'gemini',
    name: 'Google Gemini',
    shortName: 'Gemini',
    discoverModels: discoverGeminiModels,
    stream: streamGeminiEvents,
    streamChat: streamGeminiChat,
  },
};

export async function runStatelessModelDiscovery(
  providerId: LlmProviderId,
  apiKey: string
): Promise<ModelDiscoveryResult> {
  return PROVIDER_ADAPTERS[providerId].discoverModels(apiKey);
}

/**
 * Queries providers that have server environment variables configured.
 * Does NOT persist user keys, chats, or session state.
 */
export async function getEnvProvidersOverview(): Promise<{
  providers: ProviderSummary[];
  envKeys: IntegrationKeyStatus[];
}> {
  const providers = await Promise.all(
    LLM_PROVIDER_ORDER.map(async (providerId): Promise<ProviderSummary> => {
      const adapter = PROVIDER_ADAPTERS[providerId];
      const envKey = getEnvApiKeyForIntegration(providerId);
      if (!envKey) {
        return {
          id: providerId,
          name: adapter.name,
          shortName: adapter.shortName,
          connected: false,
          source: 'none',
          lastSyncedAt: null,
          statusMessage: 'Add API key in Settings',
          models: [],
          hiddenModels: [],
        };
      }

      try {
        const discovered = await runStatelessModelDiscovery(providerId, envKey);
        return {
          id: providerId,
          name: adapter.name,
          shortName: adapter.shortName,
          connected: true,
          source: 'env',
          lastSyncedAt: new Date().toISOString(),
          statusMessage: `Server proxy ready (${discovered.models.length} models)`,
          models: discovered.models,
          hiddenModels: discovered.hiddenModels,
        };
      } catch (err) {
        return {
          id: providerId,
          name: adapter.name,
          shortName: adapter.shortName,
          connected: false,
          source: 'none',
          lastSyncedAt: null,
          statusMessage:
            err instanceof ProviderFriendlyError ? err.message : 'Server key unavailable',
          models: [],
          hiddenModels: [],
        };
      }
    })
  );

  const envKeys: IntegrationKeyStatus[] = INTEGRATIONS.map((item) => {
    const hasEnv = Boolean(getEnvApiKeyForIntegration(item.id));
    return {
      id: item.id,
      name: item.name,
      category: item.category,
      envVarName: item.envVarName,
      connected: hasEnv,
      source: hasEnv ? 'env' : 'none',
      description: item.description,
    };
  });

  return { providers, envKeys };
}

async function verifyOptionalIntegrationKey(id: IntegrationKeyId, apiKey: string): Promise<void> {
  if (id === 'tavily') {
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ api_key: apiKey, query: 'test', max_results: 1 }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 401 || res.status === 403) {
      throw new Error('Tavily API key was rejected.');
    }
    return;
  }
  if (id === 'brave') {
    const res = await fetch('https://api.search.brave.com/res/v1/web/search?q=marco&count=1', {
      headers: { 'X-Subscription-Token': apiKey, Accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 401 || res.status === 403) {
      throw new Error('Brave Search API key was rejected.');
    }
    return;
  }
  if (id === 'openweather') {
    const res = await fetch(
      `https://api.openweathermap.org/data/2.5/weather?q=London&appid=${encodeURIComponent(apiKey)}`,
      { signal: AbortSignal.timeout(10_000) }
    );
    if (res.status === 401 || res.status === 403) {
      throw new Error('OpenWeather API key was rejected.');
    }
    return;
  }
  if (id === 'google_places') {
    const res = await fetch(
      `https://maps.googleapis.com/maps/api/place/textsearch/json?query=coffee&key=${encodeURIComponent(
        apiKey
      )}`,
      { signal: AbortSignal.timeout(10_000) }
    );
    if (res.ok) {
      const json = (await res.json()) as { status?: string };
      if (json.status === 'REQUEST_DENIED') {
        throw new Error('Google Places API key was denied.');
      }
    }
  }
  if (id === 'fal_ai') {
    const res = await fetch('https://fal.run/fal-ai/kling-video/v1.5/pro/text-to-video', {
      method: 'POST',
      headers: { Authorization: `Key ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'test' }),
      signal: AbortSignal.timeout(10_000),
    });
    // 401/403 means bad key, 422 or 200/400 means key is authenticated
    if (res.status === 401 || res.status === 403) {
      throw new Error('Fal.ai API key was rejected.');
    }
  }
}

/**
 * Transiently verifies a user-supplied key against the upstream provider.
 * Never persists the key in memory, disk, or logs.
 */
export async function discoverIntegrationTransient(
  providerId: IntegrationKeyId,
  apiKey: string
): Promise<{ status: IntegrationKeyStatus; providerSummary?: ProviderSummary }> {
  const descriptor = INTEGRATIONS.find((item) => item.id === providerId)!;
  let providerSummary: ProviderSummary | undefined;

  if (isLlmProviderId(providerId)) {
    const adapter = PROVIDER_ADAPTERS[providerId];
    const discovered = await runStatelessModelDiscovery(providerId, apiKey);
    providerSummary = {
      id: providerId,
      name: adapter.name,
      shortName: adapter.shortName,
      connected: true,
      source: 'vault',
      last4: apiKey.slice(-4),
      lastSyncedAt: new Date().toISOString(),
      statusMessage: `Encrypted in browser (${discovered.models.length} models)`,
      models: discovered.models,
      hiddenModels: discovered.hiddenModels,
    };
  } else {
    await verifyOptionalIntegrationKey(providerId, apiKey);
  }

  return {
    status: {
      id: descriptor.id,
      name: descriptor.name,
      category: descriptor.category,
      envVarName: descriptor.envVarName,
      connected: true,
      source: 'vault',
      last4: apiKey.slice(-4),
      description: descriptor.description,
    },
    providerSummary,
  };
}

export function resolveStatelessLlmKey(providerId: LlmProviderId, byokKey?: string): string {
  const candidate =
    byokKey?.trim() ||
    (providerId === 'openrouter'
      ? resolveCentralGateway().apiKey
      : getEnvApiKeyForIntegration(providerId));
  if (!candidate) {
    throw new ProviderFriendlyError(
      'Server AI gateway is not configured yet. Ask the administrator to set OPENROUTER_API_KEY.',
      { code: 'PROVIDER_NOT_CONNECTED', providerId, statusCode: 400 }
    );
  }
  return candidate;
}

export async function* streamStatelessProviderChat(opts: {
  providerId: LlmProviderId;
  modelId: string;
  messages: ProviderChatInputMessage[];
  byokKey?: string;
  streamOptions: Omit<ProviderStreamOptions, 'apiKey'>;
}): AsyncGenerator<AdapterStreamEvent> {
  const centralGateway = resolveCentralGateway();
  const centralCfg = getCentralAiPublicConfig();
  const isCentralModel = centralCfg.models.some((m) => m.id === opts.modelId);
  const hasDirectProviderKey = Boolean(
    opts.byokKey?.trim() ||
      (opts.providerId !== 'openrouter' && getEnvApiKeyForIntegration(opts.providerId))
  );

  // Route through the centralized single-API gateway whenever 'openrouter' is chosen,
  // or when the centralized gateway is configured and the request targets a central slot (or has no direct per-provider key).
  if (
    opts.providerId === 'openrouter' ||
    (centralGateway.configured && (isCentralModel || !hasDirectProviderKey))
  ) {
    for await (const ev of streamCentralAiChat({
      modelId: opts.modelId,
      messages: opts.messages,
      streamOptions: opts.streamOptions,
    })) {
      yield ev;
    }
    return;
  }

  const apiKey = resolveStatelessLlmKey(opts.providerId, opts.byokKey);
  const adapter = PROVIDER_ADAPTERS[opts.providerId];
  try {
    for await (const ev of adapter.stream(opts.messages, opts.modelId, {
      ...opts.streamOptions,
      apiKey,
    })) {
      yield ev;
    }
  } catch (err) {
    if (err instanceof ProviderFriendlyError) throw err;
    throw toFriendlyNetworkError(opts.providerId);
  }
}

export async function generateStatelessImage(opts: {
  providerId?: 'openai' | 'gemini';
  modelId?: string;
  prompt: string;
  size: string;
  byokKey?: string;
}): Promise<{ dataUrl: string; modelId: string; providerId: 'openai' | 'gemini' }> {
  const userKey = opts.byokKey?.trim();
  const openaiKey =
    (opts.providerId === 'openai' && userKey ? userKey : null) ||
    (!opts.providerId && userKey?.startsWith('sk-') ? userKey : null) ||
    getEnvApiKeyForIntegration('openai');
  const geminiKey =
    (opts.providerId === 'gemini' && userKey ? userKey : null) ||
    (!opts.providerId && userKey && !userKey.startsWith('sk-') ? userKey : null) ||
    getEnvApiKeyForIntegration('gemini');

  let chosen: 'openai' | 'gemini' | null = null;
  if (opts.providerId === 'openai' && openaiKey) chosen = 'openai';
  else if (opts.providerId === 'gemini' && geminiKey) chosen = 'gemini';
  else if (openaiKey) chosen = 'openai';
  else if (geminiKey) chosen = 'gemini';

  if (!chosen) {
    throw new ProviderFriendlyError(
      'Image generation requires an OpenAI or Google Gemini API key. Add one in Settings.',
      { code: 'IMAGE_KEY_REQUIRED', providerId: opts.providerId || 'openai', statusCode: 400 }
    );
  }

  if (chosen === 'openai' && openaiKey) {
    const out = await generateOpenAiImage({
      apiKey: openaiKey,
      modelId: opts.modelId,
      prompt: opts.prompt,
      size: opts.size,
    });
    return { ...out, providerId: 'openai' };
  }

  const out = await generateGeminiImage({
    apiKey: geminiKey!,
    modelId: opts.modelId,
    prompt: opts.prompt,
  });
  return { ...out, providerId: 'gemini' };
}
