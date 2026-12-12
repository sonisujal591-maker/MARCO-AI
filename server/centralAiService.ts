import { classifyModel } from '../shared/modelClassifier';
import type {
  CentralAiAdminConfig,
  CentralAiPublicConfig,
  CentralModelSlot,
  ClassifiedModel,
  ProviderSummary,
} from '../shared/types';
import {
  type AdapterStreamEvent,
  type ProviderChatInputMessage,
  ProviderFriendlyError,
  type ProviderStreamOptions,
  buildAttachmentTextContext,
  createUpstreamTimeoutSignal,
  isNonStreamingErrorMessage,
  iterateSseStream,
  sanitizeSecretText,
  toFriendlyNetworkError,
} from './adapters/types';
import { getMarcoDb } from './db';
import { decryptApiKey } from './encryption';

function centralConfigDbKey(userId: string): string {
  return `central_ai_config:${userId}`;
}

export interface ResolvedCentralGateway {
  configured: boolean;
  apiKey: string | null;
  gateway: 'openrouter' | 'groq' | 'custom';
  baseUrl: string;
  keyHint: string | null;
}

function inferProviderTag(modelId: string): string {
  const lower = modelId.toLowerCase();
  if (lower.startsWith('openai/') || lower.includes('gpt')) return 'OpenAI';
  if (lower.startsWith('anthropic/') || lower.includes('claude')) return 'Anthropic';
  if (lower.startsWith('google/') || lower.includes('gemini')) return 'Google';
  if (lower.startsWith('meta') || lower.includes('llama')) return 'Meta';
  if (lower.includes('qwen')) return 'Qwen';
  if (lower.includes('deepseek')) return 'DeepSeek';
  if (lower.includes('mistral')) return 'Mistral';
  return 'OpenRouter';
}

function readOpenRouterDbKey(userId: string): string | null {
  try {
    const db = getMarcoDb();
    const row = db
      .prepare(
        "SELECT encrypted_api_key FROM provider_credentials WHERE user_id = ? AND provider_id = 'openrouter' AND status = 'connected'"
      )
      .get(userId) as { encrypted_api_key?: string } | undefined;
    if (row?.encrypted_api_key) {
      const plain = decryptApiKey(row.encrypted_api_key).trim();
      if (plain) return plain;
    }
  } catch {
    // Ignore DB errors
  }
  return null;
}

export function resolveCentralGateway(userId?: string): ResolvedCentralGateway {
  const apiKey = userId ? readOpenRouterDbKey(userId) : null;

  const explicitBaseUrl = (
    process.env.CENTRAL_AI_BASE_URL ||
    process.env.OPENROUTER_API_BASE ||
    ''
  ).trim();

  let gateway: 'openrouter' | 'groq' | 'custom' = 'openrouter';
  let baseUrl = 'https://openrouter.ai/api/v1';

  if (explicitBaseUrl) {
    baseUrl = explicitBaseUrl.replace(/\/+$/, '');
    gateway = baseUrl.includes('openrouter.ai') ? 'openrouter' : 'custom';
  }

  return {
    configured: Boolean(apiKey),
    apiKey,
    gateway,
    baseUrl,
    keyHint: apiKey && apiKey.length >= 4 ? `••••${apiKey.slice(-4)}` : null,
  };
}

function readDbOpenRouterSlots(userId: string): { defaultModelId: string; models: CentralModelSlot[] } {
  try {
    const db = getMarcoDb();
    const rows = db
      .prepare(
        `SELECT m.raw_model_id, m.display_name, m.capability, m.enabled, m.is_default
         FROM provider_models m
         JOIN provider_credentials c
           ON c.user_id = m.user_id AND c.provider_id = m.provider_id
         WHERE m.user_id = ? AND m.provider_id = 'openrouter' AND c.status = 'connected'
         ORDER BY m.is_default DESC, m.display_name ASC`
      )
      .all(userId) as Array<{
      raw_model_id: string;
      display_name: string;
      capability: 'chat' | 'vision' | 'reasoning' | 'image-gen' | 'hidden';
      enabled: number;
      is_default: number;
    }>;

    const models: CentralModelSlot[] = rows.map((r, idx) => ({
      slot: ((idx % 4) + 1) as 1 | 2 | 3 | 4,
      id: r.raw_model_id,
      label: r.display_name,
      providerTag: inferProviderTag(r.raw_model_id),
      enabled: Boolean(r.enabled),
      capability: r.capability,
    }));

    const enabled = models.filter((m) => m.enabled);
    const defaultRow = rows.find((r) => Boolean(r.is_default) && Boolean(r.enabled));
    const defaultModelId = defaultRow?.raw_model_id || enabled[0]?.id || models[0]?.id || '';
    return { defaultModelId, models };
  } catch {
    return { defaultModelId: '', models: [] };
  }
}

function readAdminOverridesFromDb(userId: string): { defaultModelId: string; models: CentralModelSlot[] } | null {
  try {
    const db = getMarcoDb();
    const row = db
      .prepare('SELECT value_json FROM app_config WHERE key = ?')
      .get(centralConfigDbKey(userId)) as { value_json: string } | undefined;
    if (!row?.value_json) return null;
    const parsed = JSON.parse(row.value_json) as {
      defaultModelId?: string;
      models?: CentralModelSlot[];
    };
    if (!Array.isArray(parsed.models) || parsed.models.length === 0) return null;
    const defaultModelId =
      typeof parsed.defaultModelId === 'string' && parsed.defaultModelId.trim()
        ? parsed.defaultModelId.trim()
        : parsed.models.find((m) => m.enabled)?.id || parsed.models[0].id;
    return {
      defaultModelId,
      models: parsed.models,
    };
  } catch {
    return null;
  }
}

export function getCentralAiPublicConfig(userId?: string): CentralAiPublicConfig {
  const gw = resolveCentralGateway(userId);
  if (!userId || !gw.configured) {
    return {
      gateway: gw.gateway,
      configured: false,
      defaultModelId: '',
      models: [],
    };
  }

  const dbSlots = readDbOpenRouterSlots(userId);
  const dbOverrides = readAdminOverridesFromDb(userId);
  const models =
    dbOverrides && dbOverrides.models.length > 0 && dbSlots.models.length > 0
      ? dbOverrides.models
      : dbSlots.models;
  const enabledModels = models.filter((m) => m.enabled);
  const requestedDefault = dbOverrides?.defaultModelId || dbSlots.defaultModelId;
  const defaultModel =
    enabledModels.find((m) => m.id === requestedDefault) || enabledModels[0] || models[0];

  return {
    gateway: gw.gateway,
    configured: Boolean(gw.configured && models.length > 0),
    defaultModelId: defaultModel?.id || '',
    models,
  };
}

export function getCentralAiAdminConfig(userId: string): CentralAiAdminConfig {
  const gw = resolveCentralGateway(userId);
  const pub = getCentralAiPublicConfig(userId);
  return {
    ...pub,
    keyHint: gw.keyHint,
    gatewayUrl: gw.baseUrl,
  };
}

export function saveCentralAiAdminConfig(
  userId: string,
  input: {
    defaultModelId: string;
    models: CentralModelSlot[];
  }
): CentralAiAdminConfig {
  const db = getMarcoDb();
  const enabledModels = input.models.filter((m) => m.enabled);
  const validDefault =
    enabledModels.find((m) => m.id === input.defaultModelId)?.id || enabledModels[0].id;

  const normalizedModels: CentralModelSlot[] = input.models
    .slice()
    .sort((a, b) => a.slot - b.slot)
    .map((m, idx) => ({
      slot: (idx + 1) as 1 | 2 | 3 | 4,
      id: m.id.trim(),
      label: m.label.trim(),
      providerTag: m.providerTag.trim(),
      enabled: Boolean(m.enabled),
      capability: m.capability,
      description: m.description?.trim() || undefined,
    }));

  const payload = {
    defaultModelId: validDefault,
    models: normalizedModels,
  };

  db.prepare(
    `INSERT INTO app_config (key, value_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       value_json = excluded.value_json,
       updated_at = excluded.updated_at`
  ).run(centralConfigDbKey(userId), JSON.stringify(payload), new Date().toISOString());

  return getCentralAiAdminConfig(userId);
}

export function getCentralProviderSummary(userId?: string): ProviderSummary {
  const cfg = getCentralAiPublicConfig(userId);
  const enabledSlots = cfg.models.filter((m) => m.enabled);
  const models: ClassifiedModel[] = enabledSlots.map((slot) => {
    const base = classifyModel('openrouter', slot.id);
    return {
      ...base,
      id: slot.id,
      label: slot.label,
      providerId: 'openrouter',
      capability: slot.capability === 'hidden' ? 'chat' : slot.capability,
      supportsReasoning: slot.capability === 'reasoning' || base.supportsReasoning,
      supportsVision: slot.capability === 'vision' || base.supportsVision,
      supportsStreaming: true,
    };
  });

  const hiddenModels: ClassifiedModel[] = cfg.models
    .filter((m) => !m.enabled)
    .map((slot) => ({
      ...classifyModel('openrouter', slot.id, { runtimeHiddenReason: 'Disabled by user' }),
      id: slot.id,
      label: slot.label,
      providerId: 'openrouter',
    }));

  const gatewayLabel =
    cfg.gateway === 'groq' ? 'Groq Gateway' : cfg.gateway === 'custom' ? 'AI Gateway' : 'OpenRouter';

  return {
    id: 'openrouter',
    name: 'MARCO Studio Models',
    shortName: 'MARCO AI',
    connected: cfg.configured && enabledSlots.length > 0,
    source: cfg.configured ? 'shared' : 'none',
    lastSyncedAt: cfg.configured ? new Date().toISOString() : null,
    statusMessage: cfg.configured
      ? `${gatewayLabel} active (${enabledSlots.length} models ready)`
      : 'Add API key in Settings',
    models,
    hiddenModels,
  };
}

function buildGatewayHeaders(apiKey: string, gateway: 'openrouter' | 'groq' | 'custom') {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  };
  if (gateway === 'openrouter') {
    headers['HTTP-Referer'] = process.env.APP_URL?.trim() || 'https://marcoai.studio';
    headers['X-Title'] = 'MARCO AI';
  }
  return headers;
}

function buildOpenAiCompatibleMessages(
  messagesInput: ProviderChatInputMessage[],
  systemPrompt?: string
) {
  const formatted: Array<{
    role: 'system' | 'user' | 'assistant';
    content: string | Array<Record<string, unknown>>;
  }> = [];

  if (systemPrompt?.trim()) {
    formatted.push({ role: 'system', content: systemPrompt.trim() });
  }

  for (const m of messagesInput) {
    const extraText = buildAttachmentTextContext(m.attachments);
    const images = (m.attachments || []).filter((a) => a.kind === 'image' && a.imageDataUrl);
    if (m.role === 'user' && images.length > 0) {
      const parts: Array<Record<string, unknown>> = [
        { type: 'text', text: `${m.content}${extraText}` },
      ];
      for (const img of images) {
        parts.push({ type: 'image_url', image_url: { url: img.imageDataUrl! } });
      }
      formatted.push({ role: 'user', content: parts });
    } else {
      formatted.push({ role: m.role, content: `${m.content}${extraText}` });
    }
  }

  return formatted;
}

function mapGatewayHttpError(status: number, rawBody: string, apiKeyToRedact?: string): ProviderFriendlyError {
  const sanitized = sanitizeSecretText(rawBody, apiKeyToRedact);
  const lower = sanitized.toLowerCase();
  if (status === 401) {
    return new ProviderFriendlyError(
      'OpenRouter API key is invalid or rejected. Check your API key in Settings.',
      { code: 'GATEWAY_AUTH_FAILED', providerId: 'openrouter', statusCode: 401 }
    );
  }
  if (status === 402 || lower.includes('insufficient') || lower.includes('credits') || lower.includes('quota')) {
    return new ProviderFriendlyError(
      'AI gateway credits are exhausted. Try another model or add credit to your OpenRouter account.',
      { code: 'INSUFFICIENT_CREDITS', providerId: 'openrouter', statusCode: 402 }
    );
  }
  if (status === 403) {
    return new ProviderFriendlyError(
      'This model or API key does not have access permission. Check your key or select another model.',
      { code: 'MODEL_RESTRICTED', providerId: 'openrouter', statusCode: 403 }
    );
  }
  if (status === 404 || lower.includes('no endpoints found') || lower.includes('does not exist')) {
    return new ProviderFriendlyError(
      'This model is currently unavailable on the AI gateway. Please select another model.',
      { code: 'MODEL_UNAVAILABLE', providerId: 'openrouter', statusCode: 404 }
    );
  }
  if (status === 429) {
    return new ProviderFriendlyError(
      'AI gateway rate limit reached. Please wait a moment or switch to another model.',
      { code: 'PROVIDER_RATE_LIMITED', providerId: 'openrouter', statusCode: 429 }
    );
  }
  if (status === 400) {
    return new ProviderFriendlyError(
      'This model could not process that request. Try shortening your prompt or switching models.',
      { code: 'PROVIDER_BAD_REQUEST', providerId: 'openrouter', statusCode: 400 }
    );
  }
  return new ProviderFriendlyError(
    'The AI gateway is temporarily unavailable. Please retry in a moment.',
    { code: 'PROVIDER_UNAVAILABLE', providerId: 'openrouter', statusCode: 502 }
  );
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

async function waitWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw new Error('ABORTED');
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('ABORTED'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function* streamCentralAiChat(opts: {
  userId?: string;
  modelId: string;
  messages: ProviderChatInputMessage[];
  apiKeyOverride?: string;
  streamOptions: Omit<ProviderStreamOptions, 'apiKey'>;
}): AsyncGenerator<AdapterStreamEvent> {
  const gw = resolveCentralGateway(opts.userId);
  const effectiveApiKey = opts.apiKeyOverride?.trim() || gw.apiKey;
  if (!effectiveApiKey) {
    throw new ProviderFriendlyError(
      'OpenRouter API key is not connected. Add and connect your API key in Settings.',
      { code: 'GATEWAY_NOT_CONFIGURED', providerId: 'openrouter', statusCode: 400 }
    );
  }

  const cfg = opts.userId ? getCentralAiPublicConfig(opts.userId) : null;
  const matchedSlot = cfg?.models.find((m) => m.id === opts.modelId);
  if (matchedSlot && !matchedSlot.enabled) {
    throw new ProviderFriendlyError(
      `${matchedSlot.label} is currently disabled. Please select another model.`,
      { code: 'MODEL_DISABLED', providerId: 'openrouter', statusCode: 400 }
    );
  }

  if (opts.userId) {
    try {
      const db = getMarcoDb();
      const dbModel = db
        .prepare(
          "SELECT display_name, enabled FROM provider_models WHERE user_id = ? AND provider_id = 'openrouter' AND raw_model_id = ?"
        )
        .get(opts.userId, opts.modelId) as { display_name: string; enabled: number } | undefined;
      if (dbModel && !dbModel.enabled) {
        throw new ProviderFriendlyError(
          `${dbModel.display_name} is currently disabled. Please select another model.`,
          { code: 'MODEL_DISABLED', providerId: 'openrouter', statusCode: 400 }
        );
      }
    } catch (err) {
      if (err instanceof ProviderFriendlyError) throw err;
    }
  }

  const effectiveModelId = matchedSlot ? matchedSlot.id : opts.modelId;
  const endpoint = `${gw.baseUrl}/chat/completions`;
  const headers = buildGatewayHeaders(effectiveApiKey, gw.gateway);
  const messages = buildOpenAiCompatibleMessages(opts.messages, opts.streamOptions.systemPrompt);
  const upstream = createUpstreamTimeoutSignal(opts.streamOptions.signal, 55_000);

  const attemptFetch = async (stream: boolean): Promise<Response> => {
    return fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: effectiveModelId,
        messages,
        temperature: opts.streamOptions.temperature,
        max_tokens: opts.streamOptions.maxTokens,
        top_p: opts.streamOptions.topP,
        stream,
      }),
      signal: upstream.signal,
    });
  };

  try {
    let res: Response | null = null;
    let lastNetworkErr: unknown = null;
    const maxAttempts = 3;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        res = await attemptFetch(true);
        if (res.ok) break;
        if (isRetryableStatus(res.status) && attempt < maxAttempts) {
          await res.text().catch(() => '');
          await waitWithAbort(350 * attempt, upstream.signal);
          continue;
        }
        break;
      } catch (err) {
        lastNetworkErr = err;
        if (opts.streamOptions.signal?.aborted && !upstream.didTimeout()) {
          throw err;
        }
        if (attempt < maxAttempts && !upstream.didTimeout()) {
          await waitWithAbort(350 * attempt, upstream.signal).catch(() => undefined);
          continue;
        }
        throw toFriendlyNetworkError('openrouter');
      }
    }

    if (!res) {
      throw lastNetworkErr instanceof ProviderFriendlyError
        ? lastNetworkErr
        : toFriendlyNetworkError('openrouter');
    }

    let usedNonStreamingFallback = false;

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      if (isNonStreamingErrorMessage(errText)) {
        usedNonStreamingFallback = true;
        res = await attemptFetch(false);
        if (!res.ok) {
          const retryErrText = await res.text().catch(() => '');
          throw mapGatewayHttpError(res.status, retryErrText, effectiveApiKey);
        }
      } else {
        throw mapGatewayHttpError(res.status, errText, effectiveApiKey);
      }
    }

    const contentType = res.headers.get('content-type') || '';
    if (usedNonStreamingFallback || !res.body || contentType.includes('application/json')) {
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string; reasoning?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const raw = json.choices?.[0]?.message?.content || '';
      const reasoning = json.choices?.[0]?.message?.reasoning || '';
      if (reasoning) yield { type: 'reasoning', text: reasoning };
      if (raw) yield { type: 'token', text: raw };
      if (!raw && !reasoning) {
        throw new ProviderFriendlyError(
          'The selected model returned an empty response. Check your model ID or try again.',
          { code: 'EMPTY_RESPONSE', providerId: 'openrouter', statusCode: 502 }
        );
      }
      yield {
        type: 'done',
        promptTokens: json.usage?.prompt_tokens,
        completionTokens: json.usage?.completion_tokens,
        usedNonStreamingFallback: true,
      };
      return;
    }

    let promptTokens: number | undefined;
    let completionTokens: number | undefined;
    let insideThinkTag = false;
    let tagBuffer = '';
    let emittedOutput = false;

    const extractThinkEvents = (delta: string): AdapterStreamEvent[] => {
      const emitted: AdapterStreamEvent[] = [];
      tagBuffer += delta;
      while (tagBuffer.length > 0) {
        if (!insideThinkTag) {
          const openIdx = tagBuffer.indexOf('<think>');
          if (openIdx === -1) {
            const possiblePrefix = tagBuffer.lastIndexOf('<');
            if (possiblePrefix !== -1 && '<think>'.startsWith(tagBuffer.slice(possiblePrefix))) {
              const safe = tagBuffer.slice(0, possiblePrefix);
              if (safe) emitted.push({ type: 'token', text: safe });
              tagBuffer = tagBuffer.slice(possiblePrefix);
              break;
            }
            emitted.push({ type: 'token', text: tagBuffer });
            tagBuffer = '';
          } else {
            const before = tagBuffer.slice(0, openIdx);
            if (before) emitted.push({ type: 'token', text: before });
            tagBuffer = tagBuffer.slice(openIdx + 7);
            insideThinkTag = true;
          }
        } else {
          const closeIdx = tagBuffer.indexOf('</think>');
          if (closeIdx === -1) {
            const possiblePrefix = tagBuffer.lastIndexOf('<');
            if (possiblePrefix !== -1 && '</think>'.startsWith(tagBuffer.slice(possiblePrefix))) {
              const safe = tagBuffer.slice(0, possiblePrefix);
              if (safe) emitted.push({ type: 'reasoning', text: safe });
              tagBuffer = tagBuffer.slice(possiblePrefix);
              break;
            }
            emitted.push({ type: 'reasoning', text: tagBuffer });
            tagBuffer = '';
          } else {
            const inside = tagBuffer.slice(0, closeIdx);
            if (inside) emitted.push({ type: 'reasoning', text: inside });
            tagBuffer = tagBuffer.slice(closeIdx + 8);
            insideThinkTag = false;
          }
        }
      }
      return emitted;
    };

    for await (const { data } of iterateSseStream(res.body)) {
      if (data === '[DONE]') continue;
      let parsed: {
        error?: { message?: string; code?: number | string };
        choices?: Array<{ delta?: { content?: string; reasoning?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
        x_groq?: { usage?: { prompt_tokens?: number; completion_tokens?: number } };
      };
      try {
        parsed = JSON.parse(data) as typeof parsed;
      } catch {
        continue;
      }

      if (parsed.error?.message) {
        const statusNum = typeof parsed.error.code === 'number' ? parsed.error.code : 400;
        throw mapGatewayHttpError(statusNum, parsed.error.message, effectiveApiKey);
      }

      const delta = parsed.choices?.[0]?.delta;
      if (delta?.reasoning) {
        emittedOutput = true;
        yield { type: 'reasoning', text: delta.reasoning };
      }
      if (delta?.content) {
        for (const ev of extractThinkEvents(delta.content)) {
          emittedOutput = true;
          yield ev;
        }
      }
      const usage = parsed.usage || parsed.x_groq?.usage;
      if (usage?.prompt_tokens) promptTokens = usage.prompt_tokens;
      if (usage?.completion_tokens) completionTokens = usage.completion_tokens;
    }

    if (tagBuffer) {
      emittedOutput = true;
      yield insideThinkTag
        ? { type: 'reasoning', text: tagBuffer }
        : { type: 'token', text: tagBuffer };
    }

    if (!emittedOutput && !opts.streamOptions.signal?.aborted) {
      throw new ProviderFriendlyError(
        'The selected model returned an empty response. Check your model ID or try again.',
        { code: 'EMPTY_RESPONSE', providerId: 'openrouter', statusCode: 502 }
      );
    }

    yield {
      type: 'done',
      promptTokens,
      completionTokens,
      usedNonStreamingFallback,
    };
  } catch (err) {
    if (err instanceof ProviderFriendlyError) throw err;
    if (opts.streamOptions.signal?.aborted && !upstream.didTimeout()) throw err;
    if (upstream.didTimeout()) {
      throw new ProviderFriendlyError(
        'The AI model timed out while responding. Please retry or switch models.',
        { code: 'GATEWAY_TIMEOUT', providerId: 'openrouter', statusCode: 504 }
      );
    }
    throw toFriendlyNetworkError('openrouter');
  } finally {
    upstream.cleanup();
  }
}

export async function testCentralGatewayModels(userId: string): Promise<{
  ok: boolean;
  gateway: 'openrouter' | 'groq' | 'custom';
  configured: boolean;
  results: Array<{
    slot: 1 | 2 | 3 | 4;
    modelId: string;
    label: string;
    enabled: boolean;
    ok: boolean;
    status: number;
    message: string;
  }>;
}> {
  const gw = resolveCentralGateway(userId);
  const cfg = getCentralAiPublicConfig(userId);
  if (!gw.configured || !gw.apiKey) {
    return {
      ok: false,
      gateway: gw.gateway,
      configured: false,
      results: cfg.models.map((m) => ({
        slot: m.slot,
        modelId: m.id,
        label: m.label,
        enabled: m.enabled,
        ok: false,
        status: 400,
        message: 'OpenRouter API key is not connected in Settings.',
      })),
    };
  }

  const endpoint = `${gw.baseUrl}/chat/completions`;
  const headers = buildGatewayHeaders(gw.apiKey, gw.gateway);

  const results = await Promise.all(
    cfg.models.map(async (slot) => {
      if (!slot.enabled) {
        return {
          slot: slot.slot,
          modelId: slot.id,
          label: slot.label,
          enabled: false,
          ok: true,
          status: 200,
          message: 'Disabled by user',
        };
      }
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: slot.id,
            messages: [{ role: 'user', content: 'Reply with OK' }],
            max_tokens: 4,
            stream: false,
          }),
          signal: AbortSignal.timeout(12_000),
        });
        if (res.ok) {
          return {
            slot: slot.slot,
            modelId: slot.id,
            label: slot.label,
            enabled: true,
            ok: true,
            status: res.status,
            message: 'Connected & verified',
          };
        }
        const errText = await res.text().catch(() => '');
        const friendly = mapGatewayHttpError(res.status, errText, gw.apiKey || undefined);
        return {
          slot: slot.slot,
          modelId: slot.id,
          label: slot.label,
          enabled: true,
          ok: false,
          status: res.status,
          message: friendly.message,
        };
      } catch {
        return {
          slot: slot.slot,
          modelId: slot.id,
          label: slot.label,
          enabled: true,
          ok: false,
          status: 502,
          message: 'Network timeout contacting gateway.',
        };
      }
    })
  );

  return {
    ok: results.some((r) => r.enabled && r.ok),
    gateway: gw.gateway,
    configured: true,
    results,
  };
}
