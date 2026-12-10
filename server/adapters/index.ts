import { INTEGRATIONS, LLM_PROVIDER_ORDER } from '../../shared/modelClassifier';
import { GUEST_MAX_FILE_SIZE_BYTES, MAX_FILE_SIZE_BYTES } from '../../shared/schemas';
import type {
  GuestConfig,
  GuestModeKeys,
  IntegrationKeyId,
  IntegrationKeyStatus,
  LlmProviderId,
  ProviderSummary,
} from '../../shared/types';
import {
  deleteUserIntegrationKey,
  getCachedModelsForKey,
  getRuntimeHiddenReason,
  isSharedApiKeysEnabled,
  markModelRuntimeHidden,
  resolveUserIntegrationKey,
  saveUserIntegrationKey,
  setCachedModelsForKey,
} from '../db';
import { logWarn } from '../logger';
import { discoverAnthropicModels, streamAnthropicChat, streamAnthropicEvents } from './anthropicAdapter';
import { discoverGeminiModels, generateGeminiImage, streamGeminiChat, streamGeminiEvents } from './geminiAdapter';
import { discoverGroqModels, streamGroqChat, streamGroqEvents } from './groqAdapter';
import { discoverOpenAiModels, generateOpenAiImage, streamOpenAiChat, streamOpenAiEvents } from './openaiAdapter';
import {
  type AdapterStreamResult,
  type ModelDiscoveryResult,
  type ProviderAdapter,
  ProviderFriendlyError,
  type StreamChatOptions,
  toFriendlyNetworkError,
} from './types';

const MODEL_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

export function getGuestModeKeys(): GuestModeKeys {
  const raw = String(process.env.GUEST_MODE_KEYS || 'byok').trim().toLowerCase();
  if (raw === 'admin' || raw === 'none' || raw === 'byok') return raw;
  return 'byok';
}

export function getGuestConfig(): GuestConfig {
  const rawLimit = Number(process.env.GUEST_RATE_LIMIT || '20');
  const rateLimitPerHour = Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.floor(rawLimit) : 20;
  return {
    mode: getGuestModeKeys(),
    rateLimitPerHour,
    allowImageGen: String(process.env.GUEST_ENABLE_IMAGE_GEN || '').toLowerCase() === 'true',
    allowWebSearch: String(process.env.GUEST_ENABLE_WEB_SEARCH || '').toLowerCase() === 'true',
    maxUploadBytes:
      String(process.env.GUEST_ALLOW_LARGE_UPLOADS || '').toLowerCase() === 'true'
        ? MAX_FILE_SIZE_BYTES
        : GUEST_MAX_FILE_SIZE_BYTES,
  };
}

function getEnvApiKeyForProvider(providerId: LlmProviderId): string | null {
  const descriptor = INTEGRATIONS.find((item) => item.id === providerId);
  if (!descriptor) return null;
  const val = (process.env[descriptor.envVarName] || '').trim();
  return val || null;
}

export const PROVIDER_ADAPTERS: Record<LlmProviderId, ProviderAdapter> = {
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

async function runModelDiscovery(
  providerId: LlmProviderId,
  apiKey: string
): Promise<ModelDiscoveryResult> {
  const adapter = PROVIDER_ADAPTERS[providerId];
  const hiddenLookup = (modelId: string) => getRuntimeHiddenReason(providerId, modelId);
  return adapter.discoverModels(apiKey, hiddenLookup);
}

export async function syncProviderModelsForUser(
  userId: string,
  providerId: LlmProviderId,
  apiKeyOverride?: string,
  sourceOverride?: 'vault' | 'shared' | 'env'
): Promise<ProviderSummary> {
  const adapter = PROVIDER_ADAPTERS[providerId];
  const resolved = apiKeyOverride
    ? {
        apiKey: apiKeyOverride,
        source: sourceOverride || ('vault' as const),
        last4: apiKeyOverride.slice(-4),
      }
    : resolveUserIntegrationKey(userId, providerId);

  if (!resolved.apiKey) {
    return {
      id: providerId,
      name: adapter.name,
      shortName: adapter.shortName,
      connected: false,
      source: 'none',
      lastSyncedAt: null,
      statusMessage: 'Not connected',
      models: [],
      hiddenModels: [],
    };
  }

  const discovered = await runModelDiscovery(providerId, resolved.apiKey);
  const now = new Date().toISOString();
  setCachedModelsForKey(providerId, resolved.apiKey, {
    models: discovered.models,
    hiddenModels: discovered.hiddenModels,
    lastSyncedAt: now,
  });

  return {
    id: providerId,
    name: adapter.name,
    shortName: adapter.shortName,
    connected: true,
    source: resolved.source,
    last4: resolved.last4,
    lastSyncedAt: now,
    statusMessage: `Connected (${discovered.models.length} models)`,
    models: discovered.models,
    hiddenModels: discovered.hiddenModels,
  };
}

export async function getProvidersOverviewForUser(
  userId: string,
  forceRefresh = false
): Promise<ProviderSummary[]> {
  return Promise.all(
    LLM_PROVIDER_ORDER.map(async (providerId): Promise<ProviderSummary> => {
      const adapter = PROVIDER_ADAPTERS[providerId];
      const resolved = resolveUserIntegrationKey(userId, providerId);

      if (!resolved.apiKey) {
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

      const cached = getCachedModelsForKey(providerId, resolved.apiKey);
      const isStale =
        !cached ||
        Date.now() - new Date(cached.lastSyncedAt).getTime() > MODEL_CACHE_TTL_MS;

      if (forceRefresh || isStale) {
        try {
          return await syncProviderModelsForUser(
            userId,
            providerId,
            resolved.apiKey,
            resolved.source === 'none' ? undefined : resolved.source
          );
        } catch (err) {
          logWarn('provider_sync_failed', {
            providerId,
            reason: err instanceof Error ? err.message : 'unknown',
          });
          if (cached) {
            return {
              id: providerId,
              name: adapter.name,
              shortName: adapter.shortName,
              connected: true,
              source: resolved.source,
              last4: resolved.last4,
              lastSyncedAt: cached.lastSyncedAt,
              statusMessage: 'Using cached model list',
              models: cached.models,
              hiddenModels: cached.hiddenModels,
            };
          }
          return {
            id: providerId,
            name: adapter.name,
            shortName: adapter.shortName,
            connected: true,
            source: resolved.source,
            last4: resolved.last4,
            lastSyncedAt: null,
            statusMessage:
              err instanceof ProviderFriendlyError ? err.message : 'Unable to fetch models',
            models: [],
            hiddenModels: [],
          };
        }
      }

      return {
        id: providerId,
        name: adapter.name,
        shortName: adapter.shortName,
        connected: true,
        source: resolved.source,
        last4: resolved.last4,
        lastSyncedAt: cached.lastSyncedAt,
        statusMessage: `Connected (${cached.models.length} models)`,
        models: cached.models,
        hiddenModels: cached.hiddenModels,
      };
    })
  );
}

export function getAllIntegrationKeyStatusesForUser(userId: string): IntegrationKeyStatus[] {
  return INTEGRATIONS.map((item) => {
    const resolved = resolveUserIntegrationKey(userId, item.id);
    return {
      id: item.id,
      name: item.name,
      category: item.category,
      envVarName: item.envVarName,
      connected: Boolean(resolved.apiKey),
      source: resolved.source,
      last4: resolved.last4,
      description: item.description,
    };
  });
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
}

export async function verifyAndStoreKeyForUser(opts: {
  userId: string;
  isAdmin: boolean;
  providerId: IntegrationKeyId;
  apiKey: string;
  shared?: boolean;
}): Promise<{ status: IntegrationKeyStatus; providerSummary?: ProviderSummary }> {
  const storeShared = Boolean(opts.shared && opts.isAdmin && isSharedApiKeysEnabled());
  let providerSummary: ProviderSummary | undefined;

  if (
    opts.providerId === 'groq' ||
    opts.providerId === 'openai' ||
    opts.providerId === 'anthropic' ||
    opts.providerId === 'gemini'
  ) {
    providerSummary = await syncProviderModelsForUser(
      opts.userId,
      opts.providerId,
      opts.apiKey,
      storeShared ? 'shared' : 'vault'
    );
  } else {
    await verifyOptionalIntegrationKey(opts.providerId, opts.apiKey);
  }

  saveUserIntegrationKey({
    userId: opts.userId,
    providerId: opts.providerId,
    rawKey: opts.apiKey,
    isShared: storeShared,
  });

  const descriptor = INTEGRATIONS.find((item) => item.id === opts.providerId)!;
  return {
    status: {
      id: descriptor.id,
      name: descriptor.name,
      category: descriptor.category,
      envVarName: descriptor.envVarName,
      connected: true,
      source: storeShared ? 'shared' : 'vault',
      last4: opts.apiKey.slice(-4),
      description: descriptor.description,
    },
    providerSummary,
  };
}

export function removeStoredKeyForUser(opts: {
  userId: string;
  isAdmin: boolean;
  providerId: IntegrationKeyId;
  shared?: boolean;
}): IntegrationKeyStatus {
  const removeShared = Boolean(opts.shared && opts.isAdmin);
  deleteUserIntegrationKey({
    userId: opts.userId,
    providerId: opts.providerId,
    isShared: removeShared,
  });
  const resolved = resolveUserIntegrationKey(opts.userId, opts.providerId);
  const descriptor = INTEGRATIONS.find((item) => item.id === opts.providerId)!;
  return {
    id: descriptor.id,
    name: descriptor.name,
    category: descriptor.category,
    envVarName: descriptor.envVarName,
    connected: Boolean(resolved.apiKey),
    source: resolved.source,
    last4: resolved.last4,
    description: descriptor.description,
  };
}

export async function executeProviderChatForUser(
  userId: string,
  providerId: LlmProviderId,
  opts: Omit<StreamChatOptions, 'apiKey'>
): Promise<AdapterStreamResult> {
  const adapter = PROVIDER_ADAPTERS[providerId];
  const resolved = resolveUserIntegrationKey(userId, providerId);
  if (!resolved.apiKey) {
    throw new ProviderFriendlyError(
      'Add your API key in Settings to chat.',
      { code: 'PROVIDER_NOT_CONNECTED', providerId, statusCode: 400 }
    );
  }

  try {
    return await adapter.streamChat({ ...opts, apiKey: resolved.apiKey });
  } catch (err) {
    if (err instanceof ProviderFriendlyError) {
      if (err.runtimeHideReason) {
        markModelRuntimeHidden(providerId, opts.modelId, err.runtimeHideReason);
      }
      throw err;
    }
    throw toFriendlyNetworkError(providerId);
  }
}

export async function runProviderDiagnosticsForUser(
  userId: string,
  providerId: LlmProviderId
): Promise<{ status: 'ok' | 'not_configured' | 'error'; provider: LlmProviderId; model?: string; message: string }> {
  const adapter = PROVIDER_ADAPTERS[providerId];
  const resolved = resolveUserIntegrationKey(userId, providerId);
  if (!resolved.apiKey) {
    return {
      status: 'not_configured',
      provider: providerId,
      message: `No ${adapter.name} API key configured for this account.`,
    };
  }

  try {
    const discovered = await runModelDiscovery(providerId, resolved.apiKey);
    const chatModels = discovered.models.filter((m) => m.capability !== 'image-gen');
    const fallbackId =
      providerId === 'openai'
        ? chatModels.find((m) => m.id === 'gpt-4o-mini')?.id || chatModels[0]?.id || 'gpt-4o-mini'
        : chatModels[0]?.id ||
          (providerId === 'groq'
            ? 'llama-3.3-70b-versatile'
            : providerId === 'anthropic'
            ? 'claude-3-5-haiku-latest'
            : 'gemini-2.5-flash');

    await adapter.streamChat({
      apiKey: resolved.apiKey,
      modelId: fallbackId,
      messages: [{ role: 'user', content: 'Reply with OK.' }],
      temperature: 0.2,
      maxTokens: 16,
      topP: 1,
      signal: AbortSignal.timeout(15_000),
      onText: () => undefined,
    });

    return {
      status: 'ok',
      provider: providerId,
      model: fallbackId,
      message: `${adapter.name} responded normally (${chatModels.length} chat models available).`,
    };
  } catch (err) {
    const msg =
      err instanceof ProviderFriendlyError
        ? err.message
        : 'Could not reach the provider. Retry in a moment.';
    return {
      status: 'error',
      provider: providerId,
      message: msg,
    };
  }
}

export async function executeImageGenerationForUser(
  userId: string,
  opts: {
    providerId?: 'openai' | 'gemini';
    modelId?: string;
    prompt: string;
    size: string;
  }
): Promise<{ dataUrl: string; modelId: string; providerId: 'openai' | 'gemini' }> {
  const openaiKey = resolveUserIntegrationKey(userId, 'openai').apiKey;
  const geminiKey = resolveUserIntegrationKey(userId, 'gemini').apiKey;

  let chosen: 'openai' | 'gemini' | null = null;
  if (opts.providerId === 'openai' && openaiKey) chosen = 'openai';
  else if (opts.providerId === 'gemini' && geminiKey) chosen = 'gemini';
  else if (openaiKey) chosen = 'openai';
  else if (geminiKey) chosen = 'gemini';

  if (!chosen) {
    throw new ProviderFriendlyError(
      'Image generation requires an OpenAI or Google Gemini API key. Connect one in Settings to create images.',
      { code: 'IMAGE_KEY_REQUIRED', providerId: 'openai', statusCode: 400 }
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

/* ----------------------------- Guest Mode Support ------------------------- */

export async function getProvidersOverviewForGuest(
  forceRefresh = false
): Promise<ProviderSummary[]> {
  const mode = getGuestModeKeys();

  return Promise.all(
    LLM_PROVIDER_ORDER.map(async (providerId): Promise<ProviderSummary> => {
      const adapter = PROVIDER_ADAPTERS[providerId];
      if (mode !== 'admin') {
        return {
          id: providerId,
          name: adapter.name,
          shortName: adapter.shortName,
          connected: false,
          source: 'none',
          lastSyncedAt: null,
          statusMessage:
            mode === 'byok'
              ? 'Add API key in Settings'
              : 'Sign in or add your own API key in Settings to chat.',
          models: [],
          hiddenModels: [],
        };
      }

      const envKey = getEnvApiKeyForProvider(providerId);
      if (!envKey) {
        return {
          id: providerId,
          name: adapter.name,
          shortName: adapter.shortName,
          connected: false,
          source: 'none',
          lastSyncedAt: null,
          statusMessage: 'Not configured by admin',
          models: [],
          hiddenModels: [],
        };
      }

      const cached = getCachedModelsForKey(providerId, envKey);
      const isStale =
        !cached || Date.now() - new Date(cached.lastSyncedAt).getTime() > MODEL_CACHE_TTL_MS;

      if (forceRefresh || isStale) {
        try {
          const discovered = await runModelDiscovery(providerId, envKey);
          const now = new Date().toISOString();
          setCachedModelsForKey(providerId, envKey, {
            models: discovered.models,
            hiddenModels: discovered.hiddenModels,
            lastSyncedAt: now,
          });
          return {
            id: providerId,
            name: adapter.name,
            shortName: adapter.shortName,
            connected: true,
            source: 'env',
            lastSyncedAt: now,
            statusMessage: `Ready (${discovered.models.length} models)`,
            models: discovered.models,
            hiddenModels: discovered.hiddenModels,
          };
        } catch (err) {
          logWarn('guest_provider_sync_failed', {
            providerId,
            reason: err instanceof Error ? err.message : 'unknown',
          });
          if (cached) {
            return {
              id: providerId,
              name: adapter.name,
              shortName: adapter.shortName,
              connected: true,
              source: 'env',
              lastSyncedAt: cached.lastSyncedAt,
              statusMessage: 'Ready (cached)',
              models: cached.models,
              hiddenModels: cached.hiddenModels,
            };
          }
          return {
            id: providerId,
            name: adapter.name,
            shortName: adapter.shortName,
            connected: false,
            source: 'none',
            lastSyncedAt: null,
            statusMessage: 'Unavailable',
            models: [],
            hiddenModels: [],
          };
        }
      }

      return {
        id: providerId,
        name: adapter.name,
        shortName: adapter.shortName,
        connected: true,
        source: 'env',
        lastSyncedAt: cached.lastSyncedAt,
        statusMessage: `Ready (${cached.models.length} models)`,
        models: cached.models,
        hiddenModels: cached.hiddenModels,
      };
    })
  );
}

/**
 * Verifies a guest's BYOK API key transiently against the provider's model-list endpoint.
 * Never persists the key or model cache to SQLite.
 */
export async function verifyGuestByokKeyTransient(
  providerId: LlmProviderId,
  apiKey: string
): Promise<ProviderSummary> {
  const adapter = PROVIDER_ADAPTERS[providerId];
  const discovered = await runModelDiscovery(providerId, apiKey);
  return {
    id: providerId,
    name: adapter.name,
    shortName: adapter.shortName,
    connected: true,
    source: 'none',
    lastSyncedAt: new Date().toISOString(),
    statusMessage: `Connected in browser (${discovered.models.length} models)`,
    models: discovered.models,
    hiddenModels: discovered.hiddenModels,
  };
}

export async function executeGuestProviderChat(
  providerId: LlmProviderId,
  opts: Omit<StreamChatOptions, 'apiKey'> & { byokKey?: string }
): Promise<AdapterStreamResult> {
  const adapter = PROVIDER_ADAPTERS[providerId];
  const mode = getGuestModeKeys();

  let apiKey: string | null = null;
  if (mode === 'admin') {
    apiKey = getEnvApiKeyForProvider(providerId);
  } else if (mode === 'byok') {
    apiKey = opts.byokKey?.trim() || null;
  }

  if (!apiKey) {
    throw new ProviderFriendlyError(
      mode === 'byok'
        ? 'Add your API key in Settings to chat'
        : 'Sign in or add your own API key in Settings to chat.',
      { code: 'GUEST_KEY_REQUIRED', providerId, statusCode: 400 }
    );
  }

  try {
    const { byokKey: _omit, ...streamOpts } = opts;
    return await adapter.streamChat({ ...streamOpts, apiKey });
  } catch (err) {
    if (err instanceof ProviderFriendlyError) {
      throw err;
    }
    throw toFriendlyNetworkError(providerId);
  }
}

export async function executeGuestImageGeneration(opts: {
  providerId?: 'openai' | 'gemini';
  modelId?: string;
  prompt: string;
  size: string;
}): Promise<{ dataUrl: string; modelId: string; providerId: 'openai' | 'gemini' }> {
  if (getGuestModeKeys() !== 'admin') {
    throw new ProviderFriendlyError('Sign in to use image generation.', {
      code: 'SIGN_IN_REQUIRED',
      providerId: 'openai',
      statusCode: 401,
    });
  }
  const openaiKey = getEnvApiKeyForProvider('openai');
  const geminiKey = getEnvApiKeyForProvider('gemini');
  let chosen: 'openai' | 'gemini' | null = null;
  if (opts.providerId === 'openai' && openaiKey) chosen = 'openai';
  else if (opts.providerId === 'gemini' && geminiKey) chosen = 'gemini';
  else if (openaiKey) chosen = 'openai';
  else if (geminiKey) chosen = 'gemini';

  if (!chosen) {
    throw new ProviderFriendlyError('Image generation is unavailable in guest mode.', {
      code: 'IMAGE_KEY_REQUIRED',
      providerId: 'openai',
      statusCode: 400,
    });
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
