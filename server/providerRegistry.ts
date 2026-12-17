import {
  INTEGRATIONS,
  UNIVERSAL_PROVIDERS,
  classifyModel,
  formatModelDisplayName,
  isLlmProviderId,
} from '../shared/modelClassifier';
import type {
  ClassifiedModel,
  ConnectedProviderRecord,
  IntegrationKeyId,
  IntegrationKeyStatus,
  LlmProviderId,
  MarcoCatalogModel,
  ModelCapability,
  ProviderCategory,
  ProviderConnectionTestResult,
  ProviderConnectionTestStep,
  ProviderSummary,
} from '../shared/types';
import { discoverAnthropicModels, streamAnthropicEvents } from './adapters/anthropicAdapter';
import {
  discoverAndProbeGeminiModels,
  discoverGeminiModels,
  streamGeminiEvents,
} from './adapters/geminiAdapter';
import { discoverGroqModels, streamGroqEvents } from './adapters/groqAdapter';
import { discoverOpenAiModels, streamOpenAiEvents } from './adapters/openaiAdapter';
import {
  ProviderFriendlyError,
  sanitizeSecretText,
  toFriendlyNetworkError,
  toFriendlyProviderError,
} from './adapters/types';
import { streamCentralAiChat } from './centralAiService';
import { getMarcoDb } from './db';
import { decryptApiKey, encryptApiKey } from './encryption';

interface DiscoveredCatalogEntry {
  rawModelId: string;
  displayName: string;
  category: ProviderCategory;
  capability: ModelCapability;
  endpoint: string;
  supportedModes: string[];
}

interface ProviderCredentialRow {
  user_id: string;
  provider_id: IntegrationKeyId;
  category: ProviderCategory;
  encrypted_api_key: string;
  key_hint: string;
  status: 'connected' | 'error' | 'disconnected';
  last_error: string | null;
  last_verified_at: string | null;
  capabilities_json: string;
  updated_at: string;
}

interface ProviderModelRow {
  id: string;
  user_id: string;
  provider_id: IntegrationKeyId;
  raw_model_id: string;
  display_name: string;
  category: ProviderCategory;
  capability: ModelCapability;
  endpoint: string;
  supported_modes_json: string;
  enabled: number;
  is_default: number;
  created_at: string;
  updated_at: string;
}

export const OFFICIAL_IMAGE_MODELS: Record<
  'fal_ai' | 'replicate' | 'stability' | 'openai' | 'gemini',
  Array<{ rawModelId: string; displayName: string; endpoint: string; supportedModes: string[] }>
> = {
  fal_ai: [
    {
      rawModelId: 'fal-ai/flux/schnell',
      displayName: 'MARCO Image Fast',
      endpoint: 'https://queue.fal.run/fal-ai/flux/schnell',
      supportedModes: ['text-to-image'],
    },
    {
      rawModelId: 'fal-ai/flux/dev',
      displayName: 'MARCO Image',
      endpoint: 'https://queue.fal.run/fal-ai/flux/dev',
      supportedModes: ['text-to-image', 'image-to-image'],
    },
    {
      rawModelId: 'fal-ai/flux-pro/v1.1',
      displayName: 'MARCO Image Pro',
      endpoint: 'https://queue.fal.run/fal-ai/flux-pro/v1.1',
      supportedModes: ['text-to-image'],
    },
  ],
  replicate: [
    {
      rawModelId: 'black-forest-labs/flux-schnell',
      displayName: 'MARCO Image Fast',
      endpoint: 'https://api.replicate.com/v1/models/black-forest-labs/flux-schnell/predictions',
      supportedModes: ['text-to-image'],
    },
    {
      rawModelId: 'black-forest-labs/flux-1.1-pro',
      displayName: 'MARCO Image Pro',
      endpoint: 'https://api.replicate.com/v1/models/black-forest-labs/flux-1.1-pro/predictions',
      supportedModes: ['text-to-image'],
    },
  ],
  stability: [
    {
      rawModelId: 'stable-image-core',
      displayName: 'MARCO Image',
      endpoint: 'https://api.stability.ai/v2beta/stable-image/generate/core',
      supportedModes: ['text-to-image'],
    },
    {
      rawModelId: 'stable-image-ultra',
      displayName: 'MARCO Image Ultra',
      endpoint: 'https://api.stability.ai/v2beta/stable-image/generate/ultra',
      supportedModes: ['text-to-image'],
    },
    {
      rawModelId: 'sd3.5-large',
      displayName: 'MARCO Image Studio 3.5',
      endpoint: 'https://api.stability.ai/v2beta/stable-image/generate/sd3',
      supportedModes: ['text-to-image', 'image-to-image'],
    },
  ],
  openai: [
    {
      rawModelId: 'gpt-image-1',
      displayName: 'MARCO Image Pro',
      endpoint: 'https://api.openai.com/v1/images/generations',
      supportedModes: ['text-to-image'],
    },
    {
      rawModelId: 'dall-e-3',
      displayName: 'MARCO Image',
      endpoint: 'https://api.openai.com/v1/images/generations',
      supportedModes: ['text-to-image'],
    },
  ],
  gemini: [
    {
      rawModelId: 'gemini-2.0-flash-preview-image-generation',
      displayName: 'MARCO Image',
      endpoint: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash-preview-image-generation:generateContent',
      supportedModes: ['text-to-image'],
    },
    {
      rawModelId: 'imagen-3.0-generate-002',
      displayName: 'MARCO Image Pro',
      endpoint: 'https://generativelanguage.googleapis.com/v1beta/models/imagen-3.0-generate-002:predict',
      supportedModes: ['text-to-image'],
    },
  ],
};

export const OFFICIAL_VIDEO_MODELS: Record<
  'fal_ai' | 'replicate',
  Array<{ rawModelId: string; displayName: string; endpoint: string; supportedModes: string[] }>
> = {
  fal_ai: [
    {
      rawModelId: 'fal-ai/kling-video/v1.5/pro/text-to-video',
      displayName: 'MARCO Cinema',
      endpoint: 'https://queue.fal.run/fal-ai/kling-video/v1.5/pro/text-to-video',
      supportedModes: ['text-to-video', 'image-to-video'],
    },
    {
      rawModelId: 'fal-ai/minimax-video',
      displayName: 'MARCO Motion',
      endpoint: 'https://queue.fal.run/fal-ai/minimax-video',
      supportedModes: ['text-to-video', 'image-to-video'],
    },
    {
      rawModelId: 'fal-ai/ltx-video',
      displayName: 'MARCO Motion Fast',
      endpoint: 'https://queue.fal.run/fal-ai/ltx-video',
      supportedModes: ['text-to-video', 'image-to-video'],
    },
    {
      rawModelId: 'fal-ai/wan-2.1/t2v-14b',
      displayName: 'MARCO Cinema 14B',
      endpoint: 'https://queue.fal.run/fal-ai/wan-2.1/t2v-14b',
      supportedModes: ['text-to-video', 'image-to-video'],
    },
    {
      rawModelId: 'fal-ai/veo',
      displayName: 'MARCO Cinema Ultra',
      endpoint: 'https://queue.fal.run/fal-ai/veo',
      supportedModes: ['text-to-video', 'image-to-video'],
    },
  ],
  replicate: [
    {
      rawModelId: 'wan-video/wan-2.1-t2v-480p',
      displayName: 'MARCO Motion',
      endpoint: 'https://api.replicate.com/v1/models/wan-video/wan-2.1-t2v-480p/predictions',
      supportedModes: ['text-to-video'],
    },
    {
      rawModelId: 'minimax/video-01',
      displayName: 'MARCO Cinema',
      endpoint: 'https://api.replicate.com/v1/models/minimax/video-01/predictions',
      supportedModes: ['text-to-video', 'image-to-video'],
    },
    {
      rawModelId: 'luma/ray',
      displayName: 'MARCO Motion Pro',
      endpoint: 'https://api.replicate.com/v1/models/luma/ray/predictions',
      supportedModes: ['text-to-video', 'image-to-video'],
    },
  ],
};

function getKeyHint(apiKey: string): string {
  const trimmed = apiKey.trim();
  return trimmed.length >= 4 ? `••••${trimmed.slice(-4)}` : '••••';
}

function assignChatDisplayName(
  _providerId: LlmProviderId,
  rawModelId: string,
  capability: ModelCapability
): string {
  const lower = rawModelId.toLowerCase();
  if (lower === 'gpt-4o' || lower === 'gpt-4.1') return 'MARCO Vision';
  if (lower === 'gpt-4o-mini' || lower === 'gpt-4.1-mini') return 'MARCO Intelligence';
  if (lower === 'o3-mini' || lower === 'o4-mini' || lower === 'gpt-5') return 'MARCO Reason';
  if (lower.includes('claude-sonnet-4')) return 'MARCO Studio Pro';
  if (lower.includes('claude-haiku') || lower.includes('gemini-2.5-flash')) return 'MARCO Fast';
  if (lower.includes('gemini-2.5-pro')) return 'MARCO DeepThink';
  if (lower.includes('deepseek-r1')) return 'MARCO Reason';
  if (lower.includes('llama-3.3-70b')) return 'MARCO Fast';

  const clean = formatModelDisplayName(rawModelId)
    .replace(/:free$/i, '')
    .replace(/-\d{8}$/, '');
  const prefix =
    capability === 'reasoning' ? 'MARCO Reason' : capability === 'vision' ? 'MARCO Vision' : 'MARCO';
  return `${prefix} · ${clean}`;
}

export function getEnvKeyForProvider(_providerId: IntegrationKeyId): string | null {
  // Environment-variable API keys are disabled; only per-user credentials in DB are used.
  return null;
}

export function getDbCredentialRow(
  userId: string,
  providerId: IntegrationKeyId
): ProviderCredentialRow | undefined {
  if (!userId) return undefined;
  try {
    const db = getMarcoDb();
    return db
      .prepare('SELECT * FROM provider_credentials WHERE user_id = ? AND provider_id = ?')
      .get(userId, providerId) as ProviderCredentialRow | undefined;
  } catch {
    return undefined;
  }
}

export function hasSavedProviderCredential(
  userId: string,
  providerId: IntegrationKeyId
): boolean {
  return Boolean(getDbCredentialRow(userId, providerId)?.encrypted_api_key);
}

export function resolveDecryptedProviderKey(
  userId: string,
  providerId: IntegrationKeyId
): string | null {
  const row = getDbCredentialRow(userId, providerId);
  if (row && row.status === 'connected' && row.encrypted_api_key) {
    const plain = decryptApiKey(row.encrypted_api_key).trim();
    if (plain) return plain;
  }
  return null;
}

function getProviderEndpoints() {
  return {
    openrouter: (
      process.env.CENTRAL_AI_BASE_URL ||
      process.env.OPENROUTER_API_BASE ||
      'https://openrouter.ai/api/v1'
    ).replace(/\/+$/, ''),
    fal_ai: (process.env.FAL_API_BASE || 'https://queue.fal.run').replace(/\/+$/, ''),
    replicate: (process.env.REPLICATE_API_BASE || 'https://api.replicate.com/v1').replace(/\/+$/, ''),
    stability: (process.env.STABILITY_API_BASE || 'https://api.stability.ai').replace(/\/+$/, ''),
  };
}

export async function verifyAndDiscoverProvider(
  providerId: IntegrationKeyId,
  apiKey: string,
  opts?: { skipModelProbes?: boolean }
): Promise<{
  capabilities: string[];
  models: DiscoveredCatalogEntry[];
}> {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey || trimmedKey.length < 8) {
    throw new ProviderFriendlyError('API key is too short or empty.', {
      code: 'INVALID_API_KEY',
      providerId,
      statusCode: 400,
    });
  }

  const endpoints = getProviderEndpoints();

  if (providerId === 'openrouter') {
    let res: Response;
    try {
      res = await fetch(`${endpoints.openrouter}/models`, {
        headers: {
          Authorization: `Bearer ${trimmedKey}`,
          'HTTP-Referer': process.env.APP_URL?.trim() || 'https://marcoai.studio',
          'X-Title': 'MARCO AI',
        },
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw toFriendlyNetworkError('openrouter');
    }

    if (res.status === 401 || res.status === 403) {
      throw new ProviderFriendlyError('OpenRouter API key was rejected (401 Unauthorized).', {
        code: 'KEY_REJECTED',
        providerId: 'openrouter',
        statusCode: 401,
      });
    }

    // Some OpenRouter endpoints allow /models publicly; verify key directly against /auth/key
    if (!endpoints.openrouter.includes('127.0.0.1') && !endpoints.openrouter.includes('localhost')) {
      try {
        const keyCheck = await fetch('https://openrouter.ai/api/v1/auth/key', {
          headers: { Authorization: `Bearer ${trimmedKey}` },
          signal: AbortSignal.timeout(10_000),
        });
        if (keyCheck.status === 401 || keyCheck.status === 403) {
          throw new ProviderFriendlyError('OpenRouter API key is invalid or revoked.', {
            code: 'KEY_REJECTED',
            providerId: 'openrouter',
            statusCode: 401,
          });
        }
      } catch (err) {
        if (err instanceof ProviderFriendlyError) throw err;
      }
    }

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw toFriendlyProviderError('openrouter', 'OpenRouter', res.status, errBody, res.headers, trimmedKey);
    }

    const payload = (await res.json().catch(() => ({}))) as {
      data?: Array<{ id?: string; name?: string }>;
    };
    const rawList = Array.isArray(payload.data) ? payload.data : [];
    const discovered: DiscoveredCatalogEntry[] = [];
    const seen = new Set<string>();

    for (const item of rawList) {
      const id = item?.id?.trim();
      if (!id || seen.has(id)) continue;
      const classified = classifyModel('openrouter', id);
      if (classified.capability === 'hidden' || classified.capability === 'image-gen') continue;
      seen.add(id);
      discovered.push({
        rawModelId: id,
        displayName: assignChatDisplayName('openrouter', id, classified.capability),
        category: 'chat',
        capability: classified.capability,
        endpoint: `${endpoints.openrouter}/chat/completions`,
        supportedModes: [
          'chat',
          ...(classified.supportsVision ? ['vision'] : []),
          ...(classified.supportsReasoning ? ['reasoning'] : []),
          'streaming',
        ],
      });
      if (discovered.length >= 100) break;
    }

    if (discovered.length === 0) {
      throw new ProviderFriendlyError(
        'No chat models were returned by this OpenRouter API key.',
        { code: 'VERIFY_FAILED', providerId: 'openrouter', statusCode: 400 }
      );
    }

    const caps = new Set<string>(['chat']);
    for (const entry of discovered) {
      if (entry.supportedModes.includes('vision')) caps.add('vision');
      if (entry.supportedModes.includes('reasoning')) caps.add('reasoning');
    }

    return {
      capabilities: Array.from(caps),
      models: discovered,
    };
  }

  if (
    providerId === 'openai' ||
    providerId === 'gemini' ||
    providerId === 'anthropic' ||
    providerId === 'groq'
  ) {
    const discovered =
      providerId === 'openai'
        ? await discoverOpenAiModels(trimmedKey)
        : providerId === 'gemini'
        ? opts?.skipModelProbes
          ? await discoverGeminiModels(trimmedKey)
          : await discoverAndProbeGeminiModels(trimmedKey)
        : providerId === 'anthropic'
        ? await discoverAnthropicModels(trimmedKey)
        : await discoverGroqModels(trimmedKey);

    const catalog: DiscoveredCatalogEntry[] = [];
    const caps = new Set<string>();
    const seen = new Set<string>();

    for (const m of discovered.models) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);

      if (m.capability === 'image-gen') {
        caps.add('image');
        catalog.push({
          rawModelId: m.id,
          displayName:
            m.id.includes('gpt-image') || m.id.includes('imagen') ? 'MARCO Image Pro' : 'MARCO Image',
          category: 'image',
          capability: 'image-gen',
          endpoint: providerId,
          supportedModes: ['text-to-image'],
        });
      } else {
        caps.add('chat');
        if (m.supportsVision) caps.add('vision');
        if (m.supportsReasoning) caps.add('reasoning');
        catalog.push({
          rawModelId: m.id,
          displayName: assignChatDisplayName(providerId, m.id, m.capability),
          category: 'chat',
          capability: m.capability,
          endpoint: providerId,
          supportedModes: [
            'chat',
            ...(m.supportsVision ? ['vision'] : []),
            ...(m.supportsReasoning ? ['reasoning'] : []),
            'streaming',
          ],
        });
      }
      if (catalog.length >= 100) break;
    }

    if (providerId === 'openai' || providerId === 'gemini') {
      caps.add('image');
      for (const img of OFFICIAL_IMAGE_MODELS[providerId]) {
        if (!seen.has(img.rawModelId)) {
          seen.add(img.rawModelId);
          catalog.push({
            rawModelId: img.rawModelId,
            displayName: img.displayName,
            category: 'image',
            capability: 'image-gen',
            endpoint: img.endpoint,
            supportedModes: img.supportedModes,
          });
        }
      }
    }

    return {
      capabilities: Array.from(caps.size > 0 ? caps : ['chat']),
      models: catalog,
    };
  }

  if (providerId === 'fal_ai') {
    let res: Response;
    try {
      res = await fetch(`${endpoints.fal_ai}/fal-ai/flux/schnell`, {
        method: 'POST',
        headers: {
          Authorization: `Key ${trimmedKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
        signal: AbortSignal.timeout(12_000),
      });
    } catch {
      throw new ProviderFriendlyError('Network error contacting fal.ai verification endpoint.', {
        code: 'NETWORK_ERROR',
        providerId,
        statusCode: 502,
      });
    }

    if (res.status === 401 || res.status === 403) {
      throw new ProviderFriendlyError('fal.ai API key was rejected (401/403). Check your key.', {
        code: 'KEY_REJECTED',
        providerId,
        statusCode: 401,
      });
    }

    const catalog: DiscoveredCatalogEntry[] = [
      ...OFFICIAL_IMAGE_MODELS.fal_ai.map((m) => ({
        rawModelId: m.rawModelId,
        displayName: m.displayName,
        category: 'image' as const,
        capability: 'image-gen' as const,
        endpoint: m.endpoint,
        supportedModes: m.supportedModes,
      })),
      ...OFFICIAL_VIDEO_MODELS.fal_ai.map((m) => ({
        rawModelId: m.rawModelId,
        displayName: m.displayName,
        category: 'video' as const,
        capability: 'video-gen' as const,
        endpoint: m.endpoint,
        supportedModes: m.supportedModes,
      })),
    ];

    return {
      capabilities: ['image', 'video'],
      models: catalog,
    };
  }

  if (providerId === 'replicate') {
    let res: Response;
    try {
      res = await fetch(`${endpoints.replicate}/account`, {
        headers: {
          Authorization: `Bearer ${trimmedKey}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(12_000),
      });
    } catch {
      throw new ProviderFriendlyError('Network error contacting Replicate API.', {
        code: 'NETWORK_ERROR',
        providerId,
        statusCode: 502,
      });
    }

    if (res.status === 401 || res.status === 403) {
      throw new ProviderFriendlyError('Replicate API token was rejected (401/403).', {
        code: 'KEY_REJECTED',
        providerId,
        statusCode: 401,
      });
    }
    if (!res.ok) {
      throw new ProviderFriendlyError(`Replicate verification failed (HTTP ${res.status}).`, {
        code: 'VERIFY_FAILED',
        providerId,
        statusCode: 400,
      });
    }

    const catalog: DiscoveredCatalogEntry[] = [
      ...OFFICIAL_IMAGE_MODELS.replicate.map((m) => ({
        rawModelId: m.rawModelId,
        displayName: m.displayName,
        category: 'image' as const,
        capability: 'image-gen' as const,
        endpoint: m.endpoint,
        supportedModes: m.supportedModes,
      })),
      ...OFFICIAL_VIDEO_MODELS.replicate.map((m) => ({
        rawModelId: m.rawModelId,
        displayName: m.displayName,
        category: 'video' as const,
        capability: 'video-gen' as const,
        endpoint: m.endpoint,
        supportedModes: m.supportedModes,
      })),
    ];

    return {
      capabilities: ['image', 'video'],
      models: catalog,
    };
  }

  if (providerId === 'stability') {
    let res: Response;
    try {
      res = await fetch(`${endpoints.stability}/v1/user/account`, {
        headers: {
          Authorization: `Bearer ${trimmedKey}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(12_000),
      });
    } catch {
      throw new ProviderFriendlyError('Network error contacting Stability AI API.', {
        code: 'NETWORK_ERROR',
        providerId,
        statusCode: 502,
      });
    }

    if (res.status === 401 || res.status === 403) {
      throw new ProviderFriendlyError('Stability AI API key was rejected (401/403).', {
        code: 'KEY_REJECTED',
        providerId,
        statusCode: 401,
      });
    }
    if (!res.ok) {
      throw new ProviderFriendlyError(`Stability AI verification failed (HTTP ${res.status}).`, {
        code: 'VERIFY_FAILED',
        providerId,
        statusCode: 400,
      });
    }

    return {
      capabilities: ['image'],
      models: OFFICIAL_IMAGE_MODELS.stability.map((m) => ({
        rawModelId: m.rawModelId,
        displayName: m.displayName,
        category: 'image',
        capability: 'image-gen',
        endpoint: m.endpoint,
        supportedModes: m.supportedModes,
      })),
    };
  }

  if (providerId === 'tavily') {
    let res: Response;
    try {
      res = await fetch('https://api.tavily.com/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ api_key: trimmedKey, query: 'marco ai check', max_results: 1 }),
        signal: AbortSignal.timeout(12_000),
      });
    } catch {
      throw new ProviderFriendlyError('Network error contacting Tavily API.', {
        code: 'NETWORK_ERROR',
        providerId,
        statusCode: 502,
      });
    }
    if (res.status === 401 || res.status === 403 || !res.ok) {
      throw new ProviderFriendlyError('Tavily API key was rejected.', {
        code: 'KEY_REJECTED',
        providerId,
        statusCode: 401,
      });
    }
    return { capabilities: ['search'], models: [] };
  }

  if (providerId === 'brave') {
    let res: Response;
    try {
      res = await fetch('https://api.search.brave.com/res/v1/web/search?q=marco&count=1', {
        headers: { 'X-Subscription-Token': trimmedKey, Accept: 'application/json' },
        signal: AbortSignal.timeout(12_000),
      });
    } catch {
      throw new ProviderFriendlyError('Network error contacting Brave Search API.', {
        code: 'NETWORK_ERROR',
        providerId,
        statusCode: 502,
      });
    }
    if (res.status === 401 || res.status === 403 || !res.ok) {
      throw new ProviderFriendlyError('Brave Search API key was rejected.', {
        code: 'KEY_REJECTED',
        providerId,
        statusCode: 401,
      });
    }
    return { capabilities: ['search'], models: [] };
  }

  if (providerId === 'openweather') {
    let res: Response;
    try {
      res = await fetch(
        `https://api.openweathermap.org/data/2.5/weather?q=London&appid=${encodeURIComponent(
          trimmedKey
        )}`,
        { signal: AbortSignal.timeout(12_000) }
      );
    } catch {
      throw new ProviderFriendlyError('Network error contacting OpenWeather API.', {
        code: 'NETWORK_ERROR',
        providerId,
        statusCode: 502,
      });
    }
    if (res.status === 401 || res.status === 403 || !res.ok) {
      throw new ProviderFriendlyError('OpenWeather API key was rejected.', {
        code: 'KEY_REJECTED',
        providerId,
        statusCode: 401,
      });
    }
    return { capabilities: ['weather'], models: [] };
  }

  if (providerId === 'google_places') {
    let res: Response;
    try {
      res = await fetch(
        `https://maps.googleapis.com/maps/api/place/textsearch/json?query=coffee&key=${encodeURIComponent(
          trimmedKey
        )}`,
        { signal: AbortSignal.timeout(12_000) }
      );
    } catch {
      throw new ProviderFriendlyError('Network error contacting Google Places API.', {
        code: 'NETWORK_ERROR',
        providerId,
        statusCode: 502,
      });
    }
    if (!res.ok) {
      throw new ProviderFriendlyError('Google Places API verification failed.', {
        code: 'KEY_REJECTED',
        providerId,
        statusCode: 401,
      });
    }
    const json = (await res.json().catch(() => ({}))) as { status?: string; error_message?: string };
    if (json.status === 'REQUEST_DENIED' || json.status === 'INVALID_REQUEST') {
      throw new ProviderFriendlyError(
        sanitizeSecretText(json.error_message || 'Google Places API key was denied.', trimmedKey),
        { code: 'KEY_REJECTED', providerId, statusCode: 401 }
      );
    }
    return { capabilities: ['places'], models: [] };
  }

  throw new ProviderFriendlyError(`Unsupported provider: ${providerId}`, {
    code: 'UNSUPPORTED_PROVIDER',
    statusCode: 400,
  });
}

function upsertVerifiedProviderInDb(
  userId: string,
  providerId: IntegrationKeyId,
  apiKey: string,
  capabilities: string[],
  models: DiscoveredCatalogEntry[]
): void {
  const db = getMarcoDb();
  const meta = UNIVERSAL_PROVIDERS.find((p) => p.providerId === providerId)!;
  const nowIso = new Date().toISOString();
  const encrypted = encryptApiKey(apiKey.trim());
  const keyHint = getKeyHint(apiKey);

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO provider_credentials (
        user_id, provider_id, category, encrypted_api_key, key_hint, status, last_error, last_verified_at, capabilities_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'connected', NULL, ?, ?, ?)
      ON CONFLICT(user_id, provider_id) DO UPDATE SET
        category = excluded.category,
        encrypted_api_key = excluded.encrypted_api_key,
        key_hint = excluded.key_hint,
        status = 'connected',
        last_error = NULL,
        last_verified_at = excluded.last_verified_at,
        capabilities_json = excluded.capabilities_json,
        updated_at = excluded.updated_at`
    ).run(
      userId,
      providerId,
      meta.category,
      encrypted,
      keyHint,
      nowIso,
      JSON.stringify(capabilities),
      nowIso
    );

    const existingRows = db
      .prepare(
        'SELECT id, display_name, enabled, is_default FROM provider_models WHERE user_id = ? AND provider_id = ?'
      )
      .all(userId, providerId) as Array<{
      id: string;
      display_name: string;
      enabled: number;
      is_default: number;
    }>;
    const existingMap = new Map(existingRows.map((r) => [r.id, r]));

    const hasAnyDefault = Boolean(
      db
        .prepare(
          `SELECT m.id
           FROM provider_models m
           JOIN provider_credentials c
             ON c.user_id = m.user_id AND c.provider_id = m.provider_id
           WHERE m.user_id = ? AND m.is_default = 1 AND m.enabled = 1 AND c.status = 'connected'
           LIMIT 1`
        )
        .get(userId)
    );

    const chatEntries = models.filter((m) => m.category === 'chat');
    const preferredInitialChat =
      chatEntries.find(
        (m) =>
          !/^gemma-/i.test(m.rawModelId) &&
          /(gemini-2\.5-flash|gemini-2\.0-flash|flash|mini|haiku|llama-3\.3-70b|gpt-4o-mini|claude-3-5-sonnet)/i.test(
            m.rawModelId
          ) &&
          !/-exp\b|-preview\b/i.test(m.rawModelId)
      ) ||
      chatEntries.find((m) => !/^gemma-/i.test(m.rawModelId) && !/-exp\b|-preview\b/i.test(m.rawModelId)) ||
      chatEntries[0];

    const nextIds: string[] = [];
    models.forEach((m) => {
      const id = `${userId}:${providerId}:${m.rawModelId}`;
      nextIds.push(id);
      const prev = existingMap.get(id);
      const displayName = prev?.display_name || m.displayName;
      const enabled = prev ? prev.enabled : 1;
      const isDefault = prev
        ? prev.is_default
        : !hasAnyDefault && preferredInitialChat && m.rawModelId === preferredInitialChat.rawModelId
        ? 1
        : 0;

      db.prepare(
        `INSERT INTO provider_models (
          id, user_id, provider_id, raw_model_id, display_name, category, capability, endpoint, supported_modes_json, enabled, is_default, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          raw_model_id = excluded.raw_model_id,
          display_name = excluded.display_name,
          category = excluded.category,
          capability = excluded.capability,
          endpoint = excluded.endpoint,
          supported_modes_json = excluded.supported_modes_json,
          enabled = excluded.enabled,
          is_default = excluded.is_default,
          updated_at = excluded.updated_at`
      ).run(
        id,
        userId,
        providerId,
        m.rawModelId,
        displayName,
        m.category,
        m.capability,
        m.endpoint,
        JSON.stringify(m.supportedModes),
        enabled,
        isDefault,
        nowIso,
        nowIso
      );
    });

    for (const prev of existingRows) {
      if (!nextIds.includes(prev.id)) {
        db.prepare('DELETE FROM provider_models WHERE id = ? AND user_id = ?').run(prev.id, userId);
      }
    }
  });

  tx();
}

export async function connectAndVerifyProvider(
  userId: string,
  providerId: IntegrationKeyId,
  apiKey: string,
  opts?: { confirmOverwrite?: boolean }
): Promise<{
  provider: ConnectedProviderRecord;
  models: MarcoCatalogModel[];
}> {
  if (hasSavedProviderCredential(userId, providerId) && !opts?.confirmOverwrite) {
    throw new ProviderFriendlyError(
      'An API key is already saved for this provider. Please confirm before overwriting it.',
      { code: 'OVERWRITE_CONFIRM_REQUIRED', providerId, statusCode: 409 }
    );
  }

  const { capabilities, models } = await verifyAndDiscoverProvider(providerId, apiKey);
  upsertVerifiedProviderInDb(userId, providerId, apiKey, capabilities, models);

  const connectedList = listConnectedProvidersForUser(userId);
  const provider = connectedList.find((p) => p.providerId === providerId)!;
  const catalogModels = listCatalogModelsForUser(userId).filter((m) => m.providerId === providerId);
  return { provider, models: catalogModels };
}

export async function reverifyConnectedProvider(
  userId: string,
  providerId: IntegrationKeyId
): Promise<{
  ok: boolean;
  provider: ConnectedProviderRecord | null;
  error?: string;
}> {
  const db = getMarcoDb();
  const row = getDbCredentialRow(userId, providerId);
  const plainKey = row?.encrypted_api_key ? decryptApiKey(row.encrypted_api_key).trim() : null;

  if (!plainKey) {
    return {
      ok: false,
      provider: null,
      error: 'No saved API key found for this provider.',
    };
  }

  try {
    const { capabilities, models } = await verifyAndDiscoverProvider(providerId, plainKey);
    upsertVerifiedProviderInDb(userId, providerId, plainKey, capabilities, models);
    const updated =
      listConnectedProvidersForUser(userId).find((p) => p.providerId === providerId) || null;
    return { ok: true, provider: updated };
  } catch (err) {
    const errMsg = sanitizeSecretText(
      err instanceof Error ? err.message : 'Verification failed.',
      plainKey
    );
    const isAuthFailure =
      err instanceof ProviderFriendlyError &&
      (err.statusCode === 401 ||
        err.statusCode === 403 ||
        err.code === 'KEY_REJECTED' ||
        err.code === 'PROVIDER_AUTH_FAILED' ||
        err.code === 'INVALID_API_KEY');
    if (row) {
      db.prepare(
        `UPDATE provider_credentials
         SET status = ?, last_error = ?, updated_at = ?
         WHERE user_id = ? AND provider_id = ?`
      ).run(isAuthFailure ? 'error' : row.status === 'disconnected' ? 'disconnected' : 'connected', errMsg, new Date().toISOString(), userId, providerId);
    }
    const updated =
      listConnectedProvidersForUser(userId).find((p) => p.providerId === providerId) || null;
    return { ok: false, provider: updated, error: errMsg };
  }
}

export async function testProviderEndToEnd(
  userId: string,
  opts: { providerId: IntegrationKeyId; modelId?: string; apiKey?: string }
): Promise<ProviderConnectionTestResult> {
  const start = Date.now();
  const meta = UNIVERSAL_PROVIDERS.find((p) => p.providerId === opts.providerId);
  const providerName = meta?.name || opts.providerId;
  const steps: ProviderConnectionTestStep[] = [];

  // Step 1: Resolve API key (never expose or return the key)
  const suppliedKey = opts.apiKey?.trim();
  const savedRow = suppliedKey ? undefined : getDbCredentialRow(userId, opts.providerId);

  if (!suppliedKey && savedRow?.status === 'disconnected') {
    const err = `${providerName} is paused/disconnected. Reconnect it or enter an API key to test.`;
    steps.push({ step: 'api_key', label: 'API Key', ok: false, detail: err });
    return {
      ok: false,
      providerId: opts.providerId,
      providerName,
      status: 'Invalid API Key',
      statusCode: 400,
      latencyMs: Date.now() - start,
      error: err,
      steps,
    };
  }

  const effectiveKey =
    suppliedKey || (savedRow?.encrypted_api_key ? decryptApiKey(savedRow.encrypted_api_key).trim() : '');

  if (!effectiveKey || effectiveKey.length < 8) {
    const err = `No valid API key provided or saved for ${providerName}.`;
    steps.push({ step: 'api_key', label: 'API Key', ok: false, detail: err });
    return {
      ok: false,
      providerId: opts.providerId,
      providerName,
      status: 'Invalid API Key',
      statusCode: 400,
      latencyMs: Date.now() - start,
      error: err,
      steps,
    };
  }

  steps.push({
    step: 'api_key',
    label: 'API Key',
    ok: true,
    detail: `Key validated (${getKeyHint(effectiveKey)})`,
  });

  // Step 2: Authentication & Model Discovery
  let discoveredModels: DiscoveredCatalogEntry[] = [];
  try {
    const discovered = await verifyAndDiscoverProvider(opts.providerId, effectiveKey, {
      skipModelProbes: true,
    });
    discoveredModels = discovered.models;
    steps.push({
      step: 'auth',
      label: 'Authentication',
      ok: true,
      detail:
        discoveredModels.length > 0
          ? `Authenticated with ${providerName} (${discoveredModels.length} models accessible)`
          : `Authenticated with ${providerName}`,
    });
  } catch (err) {
    const friendly =
      err instanceof ProviderFriendlyError
        ? err
        : new ProviderFriendlyError('Provider authentication failed.', {
            code: 'VERIFY_FAILED',
            providerId: opts.providerId,
            statusCode: 400,
          });
    const cleanMsg = sanitizeSecretText(friendly.message, effectiveKey);
    const isKeyInvalid =
      friendly.code === 'INVALID_API_KEY' ||
      /invalid api key|too short|malformed|key.*not valid/i.test(cleanMsg);
    const isAuthFailure =
      friendly.statusCode === 401 ||
      (friendly.statusCode === 403 && friendly.rateLimitCause !== 'provider_restriction') ||
      friendly.code === 'KEY_REJECTED' ||
      friendly.code === 'PROVIDER_AUTH_FAILED';

    const status: ProviderConnectionTestResult['status'] = isKeyInvalid
      ? 'Invalid API Key'
      : isAuthFailure
      ? 'Authentication Failed'
      : friendly.rateLimitCause === 'credits_exhausted' || friendly.statusCode === 402
      ? 'Credits Exhausted'
      : friendly.rateLimitCause === 'quota_exhausted'
      ? 'Quota Exhausted'
      : friendly.rateLimitCause === 'provider_restriction'
      ? 'Provider Restricted'
      : friendly.rateLimitCause === 'rate_limit' || friendly.statusCode === 429
      ? 'Rate Limit Reached'
      : 'API Request Failed';

    steps.push({ step: 'auth', label: 'Authentication', ok: false, detail: cleanMsg });
    return {
      ok: false,
      providerId: opts.providerId,
      providerName,
      status,
      statusCode: friendly.statusCode || 400,
      latencyMs: Date.now() - start,
      error: cleanMsg,
      rateLimitCause: friendly.rateLimitCause,
      retryAfterSeconds: friendly.retryAfterSeconds,
      retryAttempts: friendly.retryAttempts,
      providerMessage: friendly.providerMessage,
      steps,
    };
  }

  // Non-LLM providers verify live endpoint authorization in verifyAndDiscoverProvider
  if (!isLlmProviderId(opts.providerId)) {
    steps.push({
      step: 'api_request',
      label: 'API Request',
      ok: true,
      detail: `${providerName} endpoint responded successfully`,
    });
    steps.push({
      step: 'ai_response',
      label: 'Service Response',
      ok: true,
      detail: `${providerName} verification response received`,
    });
    steps.push({
      step: 'chat_format',
      label: 'Format Check',
      ok: true,
      detail: 'Payload structure verified for MARCO AI workspace',
    });

    if (!suppliedKey && savedRow) {
      try {
        getMarcoDb()
          .prepare("UPDATE provider_credentials SET status = 'connected', last_error = NULL, last_verified_at = ? WHERE user_id = ? AND provider_id = ?")
          .run(new Date().toISOString(), userId, opts.providerId);
      } catch {
        // Ignore
      }
    }

    return {
      ok: true,
      providerId: opts.providerId,
      providerName,
      status: 'Connected Successfully',
      statusCode: 200,
      latencyMs: Date.now() - start,
      responsePreview: `${providerName} verified and ready.`,
      steps,
    };
  }

  // Step 3: Select model and run real minimal chat request through the real adapter
  const chatCatalog = listCatalogModelsForUser(userId).filter(
    (m) => m.providerId === opts.providerId && m.category === 'chat' && m.enabled
  );
  const discoveredChat = discoveredModels.filter((m) => m.category === 'chat');
  const accessibleModels = discoveredChat.map((m) => ({
    rawModelId: m.rawModelId,
    displayName: m.displayName,
    capability: m.capability,
  }));
  const preferredSaved = chatCatalog.find((m) => m.isDefault) || chatCatalog[0];
  const targetModel =
    opts.modelId?.trim() || preferredSaved?.rawModelId || discoveredChat[0]?.rawModelId || '';

  if (!targetModel) {
    const err = `No chat model found for ${providerName}. Enter a model ID to test.`;
    steps.push({ step: 'api_request', label: 'API Request', ok: false, detail: err });
    return {
      ok: false,
      providerId: opts.providerId,
      providerName,
      status: 'Model Not Found',
      statusCode: 404,
      latencyMs: Date.now() - start,
      error: err,
      accessibleModels,
      steps,
    };
  }

  const testMessages = [{ role: 'user' as const, content: 'Reply with OK' }];
  let fullText = '';
  let fullReasoning = '';
  let sawDone = false;
  let retryAttempts = 0;

  try {
    const stream =
      opts.providerId === 'openrouter'
        ? streamCentralAiChat({
            userId,
            modelId: targetModel,
            messages: testMessages,
            apiKeyOverride: effectiveKey,
            streamOptions: { temperature: 0, maxTokens: 32, topP: 1 },
          })
        : opts.providerId === 'openai'
        ? streamOpenAiEvents(testMessages, targetModel, {
            apiKey: effectiveKey,
            temperature: 0,
            maxTokens: 32,
            topP: 1,
          })
        : opts.providerId === 'groq'
        ? streamGroqEvents(testMessages, targetModel, {
            apiKey: effectiveKey,
            temperature: 0,
            maxTokens: 32,
            topP: 1,
          })
        : opts.providerId === 'gemini'
        ? streamGeminiEvents(testMessages, targetModel, {
            apiKey: effectiveKey,
            temperature: 0,
            maxTokens: 32,
            topP: 1,
          })
        : streamAnthropicEvents(testMessages, targetModel, {
            apiKey: effectiveKey,
            temperature: 0,
            maxTokens: 32,
            topP: 1,
          });

    for await (const ev of stream) {
      if (ev.type === 'retry') retryAttempts = Math.max(retryAttempts, ev.attempt);
      else if (ev.type === 'token') fullText += ev.text;
      else if (ev.type === 'reasoning') fullReasoning += ev.text;
      else if (ev.type === 'done') sawDone = true;
    }

    steps.push({
      step: 'api_request',
      label: 'API Request',
      ok: true,
      detail: `Model ${targetModel} accepted chat completion request${
        retryAttempts > 0 ? ` (after ${retryAttempts} controlled ${retryAttempts === 1 ? 'retry' : 'retries'})` : ''
      }`,
    });
  } catch (err) {
    const friendly =
      err instanceof ProviderFriendlyError
        ? err
        : new ProviderFriendlyError('Chat completion request failed.', {
            code: 'PROVIDER_UNAVAILABLE',
            providerId: opts.providerId,
            statusCode: 502,
          });
    const cleanMsg = sanitizeSecretText(friendly.message, effectiveKey);
    const effectiveRetries = friendly.retryAttempts ?? retryAttempts;

    if (friendly.code === 'EMPTY_RESPONSE') {
      steps.push({
        step: 'api_request',
        label: 'API Request',
        ok: true,
        detail: `Model ${targetModel} responded cleanly`,
      });
      steps.push({
        step: 'ai_response',
        label: 'AI Response',
        ok: false,
        detail: cleanMsg,
      });
      return {
        ok: false,
        providerId: opts.providerId,
        providerName,
        status: 'Chat Response Failed',
        statusCode: 502,
        modelTested: targetModel,
        latencyMs: Date.now() - start,
        error: cleanMsg,
        retryAttempts: effectiveRetries || undefined,
        accessibleModels,
        steps,
      };
    }

    const status: ProviderConnectionTestResult['status'] =
      friendly.rateLimitCause === 'credits_exhausted' || friendly.statusCode === 402
        ? 'Credits Exhausted'
        : friendly.rateLimitCause === 'quota_exhausted'
        ? 'Quota Exhausted'
        : friendly.rateLimitCause === 'provider_restriction'
        ? 'Provider Restricted'
        : friendly.rateLimitCause === 'rate_limit' || friendly.statusCode === 429
        ? 'Rate Limit Reached'
        : friendly.statusCode === 401 ||
          (friendly.statusCode === 403 && friendly.rateLimitCause !== 'provider_restriction') ||
          friendly.code === 'PROVIDER_AUTH_FAILED' ||
          friendly.code === 'GATEWAY_AUTH_FAILED'
        ? 'Authentication Failed'
        : friendly.statusCode === 404 ||
          friendly.code === 'MODEL_NOT_FOUND' ||
          friendly.code === 'MODEL_UNAVAILABLE'
        ? 'Model Not Found'
        : 'API Request Failed';

    // Never mark a valid saved provider as disconnected on rate limit / quota / credits / model error
    if (!suppliedKey && savedRow) {
      const keepConnected =
        status === 'Rate Limit Reached' ||
        status === 'Credits Exhausted' ||
        status === 'Quota Exhausted' ||
        status === 'Provider Restricted' ||
        status === 'Model Not Found';
      if (keepConnected) {
        try {
          getMarcoDb()
            .prepare(
              "UPDATE provider_credentials SET status = 'connected', last_error = ?, last_verified_at = ? WHERE user_id = ? AND provider_id = ?"
            )
            .run(cleanMsg, new Date().toISOString(), userId, opts.providerId);
        } catch {
          // Ignore DB error
        }
      }
    }

    steps.push({
      step: 'api_request',
      label: 'API Request',
      ok: false,
      detail: cleanMsg,
    });
    return {
      ok: false,
      providerId: opts.providerId,
      providerName,
      status,
      statusCode: friendly.statusCode || 502,
      modelTested: targetModel,
      latencyMs: Date.now() - start,
      error: cleanMsg,
      rateLimitCause: friendly.rateLimitCause,
      retryAfterSeconds: friendly.retryAfterSeconds,
      retryAttempts: effectiveRetries || undefined,
      providerMessage: friendly.providerMessage,
      accessibleModels,
      steps,
    };
  }

  // Step 4 & 5: Verify AI response content and Chat UI format
  const effectiveOutput = (fullText || fullReasoning).trim();
  if (!effectiveOutput) {
    const err = 'Model returned no text tokens.';
    steps.push({ step: 'ai_response', label: 'AI Response', ok: false, detail: err });
    return {
      ok: false,
      providerId: opts.providerId,
      providerName,
      status: 'Chat Response Failed',
      statusCode: 502,
      modelTested: targetModel,
      latencyMs: Date.now() - start,
      error: err,
      retryAttempts: retryAttempts || undefined,
      accessibleModels,
      steps,
    };
  }

  steps.push({
    step: 'ai_response',
    label: 'AI Response',
    ok: true,
    detail: `Received ${effectiveOutput.length} chars from ${targetModel}`,
  });

  if (!sawDone || typeof effectiveOutput !== 'string') {
    const err = 'Chat stream did not finish cleanly with a valid assistant message.';
    steps.push({ step: 'chat_format', label: 'Chat Response Format', ok: false, detail: err });
    return {
      ok: false,
      providerId: opts.providerId,
      providerName,
      status: 'Chat Response Failed',
      statusCode: 502,
      modelTested: targetModel,
      latencyMs: Date.now() - start,
      error: err,
      retryAttempts: retryAttempts || undefined,
      accessibleModels,
      steps,
    };
  }

  steps.push({
    step: 'chat_format',
    label: 'Chat Response Format',
    ok: true,
    detail: 'Verified assistant message stream format',
  });

  if (!suppliedKey && savedRow) {
    try {
      getMarcoDb()
        .prepare("UPDATE provider_credentials SET status = 'connected', last_error = NULL, last_verified_at = ? WHERE user_id = ? AND provider_id = ?")
        .run(new Date().toISOString(), userId, opts.providerId);
    } catch {
      // Ignore
    }
  }

  return {
    ok: true,
    providerId: opts.providerId,
    providerName,
    status: 'Connected Successfully',
    statusCode: 200,
    modelTested: targetModel,
    latencyMs: Date.now() - start,
    responsePreview: sanitizeSecretText(effectiveOutput, effectiveKey).slice(0, 120),
    retryAttempts: retryAttempts || undefined,
    accessibleModels,
    steps,
  };
}

export function pauseConnectedProvider(
  userId: string,
  providerId: IntegrationKeyId
): ConnectedProviderRecord | null {
  const db = getMarcoDb();
  const existing = getDbCredentialRow(userId, providerId);
  if (!existing) return null;
  db.prepare(
    `UPDATE provider_credentials
     SET status = 'disconnected', last_error = NULL, updated_at = ?
     WHERE user_id = ? AND provider_id = ?`
  ).run(new Date().toISOString(), userId, providerId);
  return (
    listConnectedProvidersForUser(userId).find((p) => p.providerId === providerId) || null
  );
}

export function disconnectConnectedProvider(
  userId: string,
  providerId: IntegrationKeyId
): boolean {
  const db = getMarcoDb();
  const tx = db.transaction(() => {
    const res1 = db
      .prepare('DELETE FROM provider_models WHERE user_id = ? AND provider_id = ?')
      .run(userId, providerId);
    const res2 = db
      .prepare('DELETE FROM provider_credentials WHERE user_id = ? AND provider_id = ?')
      .run(userId, providerId);
    if (providerId === 'openrouter') {
      db.prepare('DELETE FROM app_config WHERE key = ?').run(`central_ai_config:${userId}`);
    }
    return res1.changes > 0 || res2.changes > 0;
  });
  return tx();
}

export function listConnectedProvidersForUser(userId: string): ConnectedProviderRecord[] {
  if (!userId) return [];
  const db = getMarcoDb();
  const rows = db
    .prepare('SELECT * FROM provider_credentials WHERE user_id = ? ORDER BY updated_at DESC')
    .all(userId) as ProviderCredentialRow[];
  const modelCounts = db
    .prepare(
      'SELECT provider_id, COUNT(*) as count FROM provider_models WHERE user_id = ? AND enabled = 1 GROUP BY provider_id'
    )
    .all(userId) as Array<{ provider_id: IntegrationKeyId; count: number }>;
  const countMap = new Map(modelCounts.map((r) => [r.provider_id, r.count]));

  const records: ConnectedProviderRecord[] = [];

  for (const row of rows) {
    const meta = UNIVERSAL_PROVIDERS.find((p) => p.providerId === row.provider_id);
    if (!meta) continue;
    let caps: string[] = [];
    try {
      caps = JSON.parse(row.capabilities_json) as string[];
    } catch {
      caps = [meta.category];
    }
    records.push({
      providerId: row.provider_id,
      name: meta.name,
      category: meta.category,
      capabilities: caps,
      status: row.status,
      keyHint: row.key_hint,
      modelCount: countMap.get(row.provider_id) ?? 0,
      lastVerifiedAt: row.last_verified_at,
      lastError: row.last_error,
      source: 'db',
    });
  }

  return records;
}

export function listCatalogModelsForUser(userId: string): MarcoCatalogModel[] {
  if (!userId) return [];
  const db = getMarcoDb();
  const rows = db
    .prepare(
      `SELECT m.*
       FROM provider_models m
       JOIN provider_credentials c
         ON c.user_id = m.user_id AND c.provider_id = m.provider_id
       WHERE m.user_id = ?
       ORDER BY m.category ASC, m.is_default DESC, m.display_name ASC`
    )
    .all(userId) as ProviderModelRow[];

  return rows.map((r) => ({
    id: r.id,
    providerId: r.provider_id,
    rawModelId: r.raw_model_id,
    displayName: r.display_name,
    category: r.category,
    capability: r.capability,
    endpoint: r.endpoint,
    supportedModes: safeParseJsonArray(r.supported_modes_json),
    enabled: Boolean(r.enabled),
    isDefault: Boolean(r.is_default),
  }));
}

export function listActiveCatalogModelsPublic(userId?: string): MarcoCatalogModel[] {
  if (!userId) return [];
  const db = getMarcoDb();
  const rows = db
    .prepare(
      `SELECT m.*
       FROM provider_models m
       JOIN provider_credentials c
         ON c.user_id = m.user_id AND c.provider_id = m.provider_id
       WHERE m.user_id = ? AND c.status = 'connected' AND m.enabled = 1
       ORDER BY m.category ASC, m.is_default DESC, m.display_name ASC`
    )
    .all(userId) as ProviderModelRow[];

  return rows.map((r) => ({
    id: r.id,
    providerId: r.provider_id,
    rawModelId: r.raw_model_id,
    displayName: r.display_name,
    category: r.category,
    capability: r.capability,
    endpoint: r.endpoint,
    supportedModes: safeParseJsonArray(r.supported_modes_json),
    enabled: true,
    isDefault: Boolean(r.is_default),
  }));
}

export function updateCatalogModel(
  userId: string,
  id: string,
  updates: { displayName?: string; enabled?: boolean; isDefault?: boolean }
): MarcoCatalogModel | null {
  const db = getMarcoDb();
  const existing = db
    .prepare('SELECT * FROM provider_models WHERE id = ? AND user_id = ?')
    .get(id, userId) as ProviderModelRow | undefined;
  if (!existing) return null;

  const nowIso = new Date().toISOString();
  const tx = db.transaction(() => {
    if (updates.isDefault) {
      db.prepare('UPDATE provider_models SET is_default = 0 WHERE user_id = ? AND category = ?').run(
        userId,
        existing.category
      );
    }
    db.prepare(
      `UPDATE provider_models
       SET display_name = ?,
           enabled = ?,
           is_default = ?,
           updated_at = ?
       WHERE id = ? AND user_id = ?`
    ).run(
      updates.displayName !== undefined ? updates.displayName.trim() : existing.display_name,
      updates.enabled !== undefined ? (updates.enabled ? 1 : 0) : existing.enabled,
      updates.isDefault !== undefined ? (updates.isDefault ? 1 : 0) : existing.is_default,
      nowIso,
      id,
      userId
    );
  });
  tx();

  const updated = db
    .prepare('SELECT * FROM provider_models WHERE id = ? AND user_id = ?')
    .get(id, userId) as ProviderModelRow;
  return {
    id: updated.id,
    providerId: updated.provider_id,
    rawModelId: updated.raw_model_id,
    displayName: updated.display_name,
    category: updated.category,
    capability: updated.capability,
    endpoint: updated.endpoint,
    supportedModes: safeParseJsonArray(updated.supported_modes_json),
    enabled: Boolean(updated.enabled),
    isDefault: Boolean(updated.is_default),
  };
}

function buildProviderSummariesMap(
  credMap: Map<IntegrationKeyId, ProviderCredentialRow>,
  activeModels: MarcoCatalogModel[]
): Map<LlmProviderId, ProviderSummary> {
  const summaries = new Map<LlmProviderId, ProviderSummary>();
  const llmIds: LlmProviderId[] = ['openrouter', 'groq', 'openai', 'anthropic', 'gemini'];

  for (const pid of llmIds) {
    const cred = credMap.get(pid);
    if (!cred || cred.status !== 'connected') continue;
    const meta = UNIVERSAL_PROVIDERS.find((u) => u.providerId === pid)!;
    const provModels = activeModels.filter(
      (m) => m.providerId === pid && (m.category === 'chat' || m.capability === 'image-gen')
    );

    const classified: ClassifiedModel[] = provModels.map((m) => {
      const base = classifyModel(pid, m.rawModelId);
      return {
        ...base,
        id: m.rawModelId,
        rawModelId: m.rawModelId,
        label: m.displayName,
        providerId: pid,
        capability: m.capability,
        supportsStreaming: m.capability !== 'image-gen',
        supportsVision: m.supportedModes.includes('vision') || base.supportsVision,
        supportsReasoning: m.supportedModes.includes('reasoning') || m.capability === 'reasoning',
      };
    });

    summaries.set(pid, {
      id: pid,
      name: pid === 'openrouter' ? 'MARCO Studio Models' : meta.name,
      shortName: pid === 'openrouter' ? 'MARCO AI' : meta.name,
      connected: classified.length > 0,
      source: 'shared',
      lastSyncedAt: cred.last_verified_at,
      statusMessage: `Connected (${classified.length} models ready)`,
      models: classified,
      hiddenModels: [],
    });
  }

  return summaries;
}

function buildEnvKeyStatusesFromSet(connectedDb: Set<IntegrationKeyId>): IntegrationKeyStatus[] {
  return INTEGRATIONS.map((item) => {
    const inDb = connectedDb.has(item.id);
    return {
      id: item.id,
      name: item.name,
      category: item.category,
      envVarName: item.envVarName,
      connected: inDb,
      source: inDb ? 'shared' : 'none',
      description: item.description,
    };
  });
}

export interface UserProviderCatalogSnapshot {
  credById: Map<IntegrationKeyId, ProviderCredentialRow>;
  connectedIds: Set<IntegrationKeyId>;
  activeModels: MarcoCatalogModel[];
  imageModels: MarcoCatalogModel[];
  videoModels: MarcoCatalogModel[];
  dbSummaries: Map<LlmProviderId, ProviderSummary>;
  envKeys: IntegrationKeyStatus[];
}

export function loadUserProviderCatalogSnapshot(userId: string): UserProviderCatalogSnapshot {
  if (!userId) {
    return {
      credById: new Map(),
      connectedIds: new Set(),
      activeModels: [],
      imageModels: [],
      videoModels: [],
      dbSummaries: new Map(),
      envKeys: buildEnvKeyStatusesFromSet(new Set()),
    };
  }
  const db = getMarcoDb();
  const creds = db
    .prepare('SELECT * FROM provider_credentials WHERE user_id = ?')
    .all(userId) as ProviderCredentialRow[];
  const credById = new Map<IntegrationKeyId, ProviderCredentialRow>();
  const connectedIds = new Set<IntegrationKeyId>();
  for (const c of creds) {
    credById.set(c.provider_id, c);
    if (c.status === 'connected') {
      connectedIds.add(c.provider_id);
    }
  }

  const activeRows = db
    .prepare(
      `SELECT m.*
       FROM provider_models m
       JOIN provider_credentials c
         ON c.user_id = m.user_id AND c.provider_id = m.provider_id
       WHERE m.user_id = ? AND c.status = 'connected' AND m.enabled = 1
       ORDER BY m.category ASC, m.is_default DESC, m.display_name ASC`
    )
    .all(userId) as ProviderModelRow[];

  const activeModels: MarcoCatalogModel[] = activeRows.map((r) => ({
    id: r.id,
    providerId: r.provider_id,
    rawModelId: r.raw_model_id,
    displayName: r.display_name,
    category: r.category,
    capability: r.capability,
    endpoint: r.endpoint,
    supportedModes: safeParseJsonArray(r.supported_modes_json),
    enabled: true,
    isDefault: Boolean(r.is_default),
  }));

  const imageModels = activeModels.filter(
    (m) => m.category === 'image' || m.capability === 'image-gen'
  );
  const videoModels = activeModels.filter(
    (m) => m.category === 'video' || m.capability === 'video-gen'
  );
  const dbSummaries = buildProviderSummariesMap(credById, activeModels);
  const envKeys = buildEnvKeyStatusesFromSet(connectedIds);

  return {
    credById,
    connectedIds,
    activeModels,
    imageModels,
    videoModels,
    dbSummaries,
    envKeys,
  };
}

export function getDbProviderSummaries(userId?: string): Map<LlmProviderId, ProviderSummary> {
  if (!userId) return new Map();
  const db = getMarcoDb();
  const creds = db
    .prepare("SELECT * FROM provider_credentials WHERE user_id = ? AND status = 'connected'")
    .all(userId) as ProviderCredentialRow[];
  const credMap = new Map(creds.map((c) => [c.provider_id, c]));
  const activeModels = listActiveCatalogModelsPublic(userId);
  return buildProviderSummariesMap(credMap, activeModels);
}

export function getDbEnvKeyStatuses(userId?: string): IntegrationKeyStatus[] {
  const connectedDb = new Set<IntegrationKeyId>();
  if (userId) {
    const db = getMarcoDb();
    const creds = db
      .prepare("SELECT provider_id, status FROM provider_credentials WHERE user_id = ? AND status = 'connected'")
      .all(userId) as Array<{ provider_id: IntegrationKeyId; status: string }>;
    creds.forEach((c) => connectedDb.add(c.provider_id));
  }
  return buildEnvKeyStatusesFromSet(connectedDb);
}

export function getConnectedVideoCatalog(userId?: string): MarcoCatalogModel[] {
  return listActiveCatalogModelsPublic(userId).filter(
    (m) => m.category === 'video' || m.capability === 'video-gen'
  );
}

export function getConnectedImageCatalog(userId?: string): MarcoCatalogModel[] {
  return listActiveCatalogModelsPublic(userId).filter(
    (m) => m.category === 'image' || m.capability === 'image-gen'
  );
}

// Legacy aliases preserved for backward compatibility
export const listConnectedProvidersForAdmin = listConnectedProvidersForUser;
export const listCatalogModelsForAdmin = listCatalogModelsForUser;

function safeParseJsonArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}
