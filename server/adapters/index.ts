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
import {
  discoverAndProbeGeminiModels,
  discoverGeminiModels,
  generateGeminiImage,
  streamGeminiChat,
  streamGeminiEvents,
} from './geminiAdapter';
import { discoverGroqModels, streamGroqChat, streamGroqEvents } from './groqAdapter';
import { discoverOpenAiModels, generateOpenAiImage, streamOpenAiChat, streamOpenAiEvents } from './openaiAdapter';
import { generateFalImage, generateReplicateImage, generateStabilityImage } from './imageAdapters';
import {
  getCentralProviderSummary,
  resolveCentralGateway,
  streamCentralAiChat,
} from '../centralAiService';
import {
  type UserProviderCatalogSnapshot,
  getConnectedImageCatalog,
  getDbCredentialRow,
  loadUserProviderCatalogSnapshot,
  resolveDecryptedProviderKey,
} from '../providerRegistry';
import { getMarcoDb } from '../db';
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

export function getEnvApiKeyForIntegration(userId: string, id: IntegrationKeyId): string | null {
  return resolveDecryptedProviderKey(userId, id);
}

export function getStatelessWorkspaceConfig(
  userId?: string,
  precomputedCentralConfigured?: boolean
): GuestConfig {
  const rawLimit = Number(process.env.RATE_LIMIT_PER_MINUTE || process.env.GUEST_RATE_LIMIT || '30');
  const rateLimitPerHour = Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.floor(rawLimit) : 30;
  const centralConfigured =
    precomputedCentralConfigured !== undefined
      ? precomputedCentralConfigured
      : resolveCentralGateway(userId).configured;
  return {
    mode: centralConfigured ? 'admin' : 'byok',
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
      streamCentralAiChat({ modelId: model, messages, apiKeyOverride: options.apiKey, streamOptions: options }),
    streamChat: (opts) =>
      runStreamWithCallbacks(
        streamCentralAiChat({
          modelId: opts.modelId,
          messages: opts.messages,
          apiKeyOverride: opts.apiKey,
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
 * Resolves providers strictly from the user's encrypted SQLite credential registry.
 * Never falls back to environment variables or another user's keys.
 */
export async function getEnvProvidersOverview(
  userId: string,
  preloadedSnapshot?: UserProviderCatalogSnapshot
): Promise<{
  providers: ProviderSummary[];
  envKeys: IntegrationKeyStatus[];
}> {
  const snapshot = preloadedSnapshot ?? loadUserProviderCatalogSnapshot(userId);

  const providers = LLM_PROVIDER_ORDER.map((providerId): ProviderSummary => {
    const dbSummary = snapshot.dbSummaries.get(providerId);
    if (dbSummary) {
      return dbSummary;
    }

    const dbCred = snapshot.credById.get(providerId);
    const adapter = PROVIDER_ADAPTERS[providerId];
    if (dbCred && dbCred.status !== 'connected') {
      return {
        id: providerId,
        name: adapter.name,
        shortName: adapter.shortName,
        connected: false,
        source: 'none',
        lastSyncedAt: dbCred.last_verified_at,
        statusMessage:
          dbCred.status === 'disconnected'
            ? 'Provider disconnected'
            : dbCred.last_error || 'Provider verification failed',
        models: [],
        hiddenModels: [],
      };
    }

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
  });

  return { providers, envKeys: snapshot.envKeys };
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
    const res = await fetch('https://queue.fal.run/fal-ai/flux/schnell', {
      method: 'POST',
      headers: { Authorization: `Key ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 401 || res.status === 403) {
      throw new Error('Fal.ai API key was rejected.');
    }
  }
  if (id === 'replicate') {
    const res = await fetch('https://api.replicate.com/v1/account', {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 401 || res.status === 403) {
      throw new Error('Replicate API token was rejected.');
    }
  }
  if (id === 'stability') {
    const res = await fetch('https://api.stability.ai/v1/user/account', {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 401 || res.status === 403) {
      throw new Error('Stability AI API key was rejected.');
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
    const discovered =
      providerId === 'gemini'
        ? await discoverAndProbeGeminiModels(apiKey)
        : await runStatelessModelDiscovery(providerId, apiKey);
    providerSummary = {
      id: providerId,
      name: adapter.name,
      shortName: adapter.shortName,
      connected: true,
      source: 'vault',
      last4: apiKey.slice(-4),
      lastSyncedAt: new Date().toISOString(),
      statusMessage: `Verified (${discovered.models.length} models)`,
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

export function resolveStatelessLlmKey(
  userId: string | undefined,
  providerId: LlmProviderId,
  byokKey?: string
): string {
  const candidate = byokKey?.trim() || (userId ? resolveDecryptedProviderKey(userId, providerId) : null);
  if (!candidate) {
    const dbCred = userId ? getDbCredentialRow(userId, providerId) : undefined;
    if (dbCred?.status === 'disconnected') {
      throw new ProviderFriendlyError(
        `${PROVIDER_ADAPTERS[providerId].name} is disconnected. Reconnect it in Settings.`,
        { code: 'PROVIDER_DISCONNECTED', providerId, statusCode: 400 }
      );
    }
    if (dbCred?.status === 'error') {
      throw new ProviderFriendlyError(
        dbCred.last_error ||
          `${PROVIDER_ADAPTERS[providerId].name} API key has an error. Re-verify or update it in Settings.`,
        { code: 'PROVIDER_ERROR', providerId, statusCode: 400 }
      );
    }
    throw new ProviderFriendlyError(
      `${PROVIDER_ADAPTERS[providerId].name} is not connected. Add and connect your API key in Settings.`,
      { code: 'PROVIDER_NOT_CONNECTED', providerId, statusCode: 400 }
    );
  }
  return candidate;
}

export async function* streamStatelessProviderChat(opts: {
  userId?: string;
  providerId: LlmProviderId;
  modelId: string;
  messages: ProviderChatInputMessage[];
  byokKey?: string;
  streamOptions: Omit<ProviderStreamOptions, 'apiKey'>;
}): AsyncGenerator<AdapterStreamEvent> {
  // Check explicit per-user credential connection status and disabled models first
  if (!opts.byokKey?.trim()) {
    const dbCred = opts.userId ? getDbCredentialRow(opts.userId, opts.providerId) : undefined;
    if (!dbCred) {
      throw new ProviderFriendlyError(
        `${PROVIDER_ADAPTERS[opts.providerId].name} is not connected. Add your API key in Settings.`,
        { code: 'PROVIDER_NOT_CONNECTED', providerId: opts.providerId, statusCode: 400 }
      );
    }
    if (dbCred.status === 'disconnected') {
      throw new ProviderFriendlyError(
        `${PROVIDER_ADAPTERS[opts.providerId].name} is currently disconnected. Reconnect it in Settings.`,
        { code: 'PROVIDER_DISCONNECTED', providerId: opts.providerId, statusCode: 400 }
      );
    }
    if (dbCred.status === 'error') {
      throw new ProviderFriendlyError(
        dbCred.last_error ||
          `${PROVIDER_ADAPTERS[opts.providerId].name} key verification failed. Update or re-verify it in Settings.`,
        { code: 'PROVIDER_ERROR', providerId: opts.providerId, statusCode: 400 }
      );
    }
  }

  // Reject OpenRouter-style slash model IDs (e.g. google/gemini-2.5-flash, openai/gpt-4o) on direct single-vendor providers
  if (
    (opts.providerId === 'gemini' || opts.providerId === 'openai' || opts.providerId === 'anthropic') &&
    opts.modelId.replace(/^models\//, '').trim().includes('/')
  ) {
    throw new ProviderFriendlyError(
      `Model "${opts.modelId}" belongs to a multi-provider gateway (OpenRouter) and cannot be sent directly to ${PROVIDER_ADAPTERS[opts.providerId].name}. Select a verified ${PROVIDER_ADAPTERS[opts.providerId].name} model instead.`,
      {
        code: 'INVALID_MODEL_ID',
        providerId: opts.providerId,
        statusCode: 400,
      }
    );
  }

  if (opts.userId) {
    try {
      const db = getMarcoDb();
      const cleanModelId =
        opts.providerId === 'gemini'
          ? opts.modelId.replace(/^models\//, '').trim()
          : opts.modelId.trim();
      const dbModel = db
        .prepare(
          'SELECT display_name, category, enabled FROM provider_models WHERE user_id = ? AND provider_id = ? AND raw_model_id = ?'
        )
        .get(opts.userId, opts.providerId, cleanModelId) as
        | { display_name: string; category: string; enabled: number }
        | undefined;
      if (dbModel && !dbModel.enabled) {
        throw new ProviderFriendlyError(
          `${dbModel.display_name} is currently disabled. Please select another model.`,
          { code: 'MODEL_DISABLED', providerId: opts.providerId, statusCode: 400 }
        );
      }
      if (dbModel && dbModel.category !== 'chat') {
        throw new ProviderFriendlyError(
          `${dbModel.display_name} (${cleanModelId}) is a ${dbModel.category} model and cannot be used for text chat.`,
          { code: 'MODEL_UNSUPPORTED', providerId: opts.providerId, statusCode: 400 }
        );
      }
    } catch (err) {
      if (err instanceof ProviderFriendlyError) throw err;
    }
  }

  if (opts.providerId === 'openrouter') {
    for await (const ev of streamCentralAiChat({
      userId: opts.userId,
      modelId: opts.modelId,
      messages: opts.messages,
      apiKeyOverride: opts.byokKey,
      streamOptions: opts.streamOptions,
    })) {
      yield ev;
    }
    return;
  }

  const apiKey = resolveStatelessLlmKey(opts.userId, opts.providerId, opts.byokKey);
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
  userId?: string;
  providerId?: 'openai' | 'gemini' | 'fal_ai' | 'replicate' | 'stability';
  modelId?: string;
  prompt: string;
  negativePrompt?: string;
  aspectRatio?: string;
  size: string;
  referenceImageUrl?: string;
  byokKey?: string;
}): Promise<{
  dataUrl: string;
  modelId: string;
  providerId: 'openai' | 'gemini' | 'fal_ai' | 'replicate' | 'stability';
}> {
  const userKey = opts.byokKey?.trim();
  type ImgProviderId = 'openai' | 'gemini' | 'fal_ai' | 'replicate' | 'stability';

  let chosenProvider: ImgProviderId | undefined = opts.providerId;
  let chosenModelId = opts.modelId?.trim();

  if (!chosenProvider && chosenModelId) {
    const catalogMatch = getConnectedImageCatalog(opts.userId).find(
      (m) => m.rawModelId === chosenModelId || m.id === chosenModelId
    );
    if (catalogMatch) {
      chosenProvider = catalogMatch.providerId as ImgProviderId;
      chosenModelId = catalogMatch.rawModelId;
    } else if (userKey) {
      if (chosenModelId.startsWith('fal-ai/')) chosenProvider = 'fal_ai';
      else if (chosenModelId.includes('/')) chosenProvider = 'replicate';
      else if (chosenModelId.startsWith('stable-image') || chosenModelId.startsWith('sd3'))
        chosenProvider = 'stability';
      else if (chosenModelId.includes('gemini') || chosenModelId.includes('imagen'))
        chosenProvider = 'gemini';
      else if (chosenModelId.includes('dall-e') || chosenModelId.includes('gpt-image'))
        chosenProvider = 'openai';
    }
  }

  if (!chosenProvider && !userKey) {
    const catalog = getConnectedImageCatalog(opts.userId);
    const connectedDefault = catalog.find((m) => m.isDefault) || catalog[0];
    if (connectedDefault) {
      chosenProvider = connectedDefault.providerId as ImgProviderId;
      if (!chosenModelId) chosenModelId = connectedDefault.rawModelId;
    }
  }

  if (!chosenProvider && userKey) {
    chosenProvider = userKey.startsWith('sk-') ? 'openai' : 'gemini';
  }

  const activeKey = chosenProvider
    ? opts.providerId === chosenProvider && userKey
      ? userKey
      : !opts.providerId && userKey
      ? userKey
      : opts.userId
      ? resolveDecryptedProviderKey(opts.userId, chosenProvider)
      : null
    : null;

  if (!chosenProvider || !activeKey) {
    if (chosenProvider && opts.userId) {
      const dbCred = getDbCredentialRow(opts.userId, chosenProvider);
      if (dbCred?.status === 'disconnected') {
        throw new ProviderFriendlyError(
          `Image provider ${chosenProvider} is disconnected. Reconnect it in Settings.`,
          { code: 'PROVIDER_DISCONNECTED', statusCode: 400 }
        );
      }
    }
    throw new ProviderFriendlyError(
      'No connected image generation API found. Add and connect an API key in Settings.',
      { code: 'IMAGE_KEY_REQUIRED', statusCode: 400 }
    );
  }

  if (chosenProvider === 'fal_ai') {
    const out = await generateFalImage({
      apiKey: activeKey,
      modelId: chosenModelId,
      prompt: opts.prompt,
      negativePrompt: opts.negativePrompt,
      aspectRatio: opts.aspectRatio,
      size: opts.size,
      referenceImageUrl: opts.referenceImageUrl,
    });
    return { ...out, providerId: 'fal_ai' };
  }

  if (chosenProvider === 'replicate') {
    const out = await generateReplicateImage({
      apiKey: activeKey,
      modelId: chosenModelId,
      prompt: opts.prompt,
      negativePrompt: opts.negativePrompt,
      aspectRatio: opts.aspectRatio,
      size: opts.size,
    });
    return { ...out, providerId: 'replicate' };
  }

  if (chosenProvider === 'stability') {
    const out = await generateStabilityImage({
      apiKey: activeKey,
      modelId: chosenModelId,
      prompt: opts.prompt,
      negativePrompt: opts.negativePrompt,
      aspectRatio: opts.aspectRatio,
      size: opts.size,
    });
    return { ...out, providerId: 'stability' };
  }

  if (chosenProvider === 'openai') {
    const out = await generateOpenAiImage({
      apiKey: activeKey,
      modelId: chosenModelId,
      prompt: opts.prompt,
      size: opts.size,
    });
    return { ...out, providerId: 'openai' };
  }

  const out = await generateGeminiImage({
    apiKey: activeKey,
    modelId: chosenModelId,
    prompt: opts.prompt,
  });
  return { ...out, providerId: 'gemini' };
}
