import { GoogleGenAI } from '@google/genai';
import {
  isChatCompletionModel,
  normalizeAndFilterModels,
  PROVIDER_ORDER,
  PROVIDERS,
} from '../shared/modelFilter';
import type { ModelInfo, ProviderId, ProviderStatus } from '../shared/types';
import type { ValidatedMessage } from '../shared/validation';

const MODEL_CACHE_TTL_MS = 5 * 60 * 1000;
const modelCache = new Map<ProviderId, { models: ModelInfo[]; fetchedAt: number }>();

export class ProviderChatError extends Error {
  statusCode: number;
  code: string;
  providerId: ProviderId;
  providerName: string;

  constructor(message: string, statusCode: number, code: string, providerId: ProviderId) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.providerId = providerId;
    this.providerName = PROVIDERS[providerId].name;
  }
}

/**
 * Read provider API keys strictly from server-side environment variables.
 * Never returns or logs raw key values.
 */
function getApiKeyFromEnv(providerId: ProviderId): string {
  const envName = PROVIDERS[providerId].envVarName;
  return (process.env[envName] || '').trim();
}

export function getConfiguredProviderIds(): ProviderId[] {
  return PROVIDER_ORDER.filter((id) => Boolean(getApiKeyFromEnv(id)));
}

/**
 * Scrub accidental key echoes from upstream error messages before returning to the client.
 */
function redactSecrets(message: string): string {
  return message
    .replace(/sk-[a-zA-Z0-9_-]{12,}/g, '[redacted-key]')
    .replace(/gsk_[a-zA-Z0-9_-]{12,}/g, '[redacted-key]')
    .replace(/AIza[a-zA-Z0-9_-]{12,}/g, '[redacted-key]')
    .slice(0, 400);
}

function isStreamingUnsupportedError(status: number, rawBody: string): boolean {
  if (status !== 400 && status !== 422) return false;
  return /does not support streaming|streaming is not supported|stream.*not supported|unsupported.*stream|cannot stream|param.*['"]stream['"]/i.test(
    rawBody
  );
}

async function discoverProviderModels(providerId: ProviderId, apiKey: string): Promise<ModelInfo[]> {
  const cached = modelCache.get(providerId);
  if (cached && Date.now() - cached.fetchedAt < MODEL_CACHE_TTL_MS) {
    return cached.models;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);

  try {
    let rawItems: Array<{ id: string; methods?: string[] }> = [];

    if (providerId === 'groq') {
      const res = await fetch('https://api.groq.com/openai/v1/models', {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`Groq models status ${res.status}`);
      const json = (await res.json()) as { data?: Array<{ id?: string }> };
      rawItems = (json.data ?? []).map((m) => ({ id: String(m.id || '') }));
    } else if (providerId === 'openai') {
      const res = await fetch('https://api.openai.com/v1/models', {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`OpenAI models status ${res.status}`);
      const json = (await res.json()) as { data?: Array<{ id?: string }> };
      rawItems = (json.data ?? []).map((m) => ({ id: String(m.id || '') }));
    } else if (providerId === 'anthropic') {
      const res = await fetch('https://api.anthropic.com/v1/models', {
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`Anthropic models status ${res.status}`);
      const json = (await res.json()) as { data?: Array<{ id?: string }> };
      rawItems = (json.data ?? []).map((m) => ({ id: String(m.id || '') }));
    } else if (providerId === 'gemini') {
      const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
        headers: { 'x-goog-api-key': apiKey },
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`Gemini models status ${res.status}`);
      const json = (await res.json()) as {
        models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
      };
      rawItems = (json.models ?? []).map((m) => ({
        id: String(m.name || ''),
        methods: Array.isArray(m.supportedGenerationMethods) ? m.supportedGenerationMethods : undefined,
      }));
    }

    const filtered = normalizeAndFilterModels(providerId, rawItems);
    modelCache.set(providerId, { models: filtered, fetchedAt: Date.now() });
    return filtered;
  } catch {
    // Fall back gracefully to curated chat models for this configured provider
    return [...PROVIDERS[providerId].fallbackModels];
  } finally {
    clearTimeout(timer);
  }
}

export async function getProvidersStatus(): Promise<ProviderStatus[]> {
  return Promise.all(
    PROVIDER_ORDER.map(async (providerId) => {
      const def = PROVIDERS[providerId];
      const apiKey = getApiKeyFromEnv(providerId);
      if (!apiKey) {
        return {
          id: providerId,
          name: def.name,
          shortName: def.shortName,
          connected: false,
          envVarName: def.envVarName,
          statusMessage: `Set ${def.envVarName} in your environment to enable ${def.name}.`,
          models: [],
        };
      }

      const models = await discoverProviderModels(providerId, apiKey);
      return {
        id: providerId,
        name: def.name,
        shortName: def.shortName,
        connected: true,
        envVarName: def.envVarName,
        statusMessage: `${models.length} chat model${models.length === 1 ? '' : 's'} ready`,
        models,
      };
    })
  );
}

function parseUpstreamErrorMessage(rawBody: string, fallback: string): string {
  try {
    const parsed = JSON.parse(rawBody) as {
      error?: { message?: string } | string;
      message?: string;
    };
    if (typeof parsed.error === 'string' && parsed.error.trim()) {
      return redactSecrets(parsed.error.trim());
    }
    if (parsed.error && typeof parsed.error === 'object' && parsed.error.message) {
      return redactSecrets(parsed.error.message.trim());
    }
    if (parsed.message) {
      return redactSecrets(parsed.message.trim());
    }
  } catch {
    // raw text fallback
  }
  return redactSecrets(rawBody.trim()) || fallback;
}

function mapProviderHttpError(providerId: ProviderId, status: number, rawBody: string): ProviderChatError {
  const providerName = PROVIDERS[providerId].name;
  const detail = parseUpstreamErrorMessage(rawBody, `${providerName} returned HTTP ${status}.`);

  if (status === 401 || status === 403) {
    return new ProviderChatError(
      `${providerName} rejected the configured API key. Check ${PROVIDERS[providerId].envVarName} on the server.`,
      status,
      'PROVIDER_AUTH_FAILED',
      providerId
    );
  }
  if (status === 429) {
    return new ProviderChatError(
      `${providerName} rate limit or quota exceeded. Please wait a moment and retry.`,
      429,
      'PROVIDER_RATE_LIMITED',
      providerId
    );
  }
  return new ProviderChatError(detail, status >= 400 ? status : 502, 'PROVIDER_ERROR', providerId);
}

/**
 * Consume an OpenAI-compatible SSE stream (used by Groq and OpenAI).
 */
async function readOpenAiStyleSse(
  response: globalThis.Response,
  onChunk: (text: string) => void
): Promise<string> {
  if (!response.body) throw new Error('Empty stream body from provider.');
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
        const json = JSON.parse(payload) as {
          choices?: Array<{ delta?: { content?: string }; message?: { content?: string } }>;
        };
        const delta = json.choices?.[0]?.delta?.content ?? json.choices?.[0]?.message?.content;
        if (typeof delta === 'string' && delta.length > 0) {
          fullText += delta;
          onChunk(delta);
        }
      } catch {
        // Ignore partial or heartbeat JSON chunks
      }
    }
  }
  return fullText;
}

/**
 * Execute streaming chat completion across Groq, OpenAI, Anthropic, or Gemini.
 * Automatically retries with streaming disabled if the provider rejects streaming.
 */
export async function executeStreamingChat(params: {
  providerId: ProviderId;
  modelId: string;
  messages: ValidatedMessage[];
  temperature: number;
  maxTokens: number;
  signal: AbortSignal;
  onChunk: (text: string) => void;
}): Promise<{ text: string; usedNonStreamingFallback: boolean }> {
  const { providerId, modelId, messages, temperature, maxTokens, signal, onChunk } = params;
  const apiKey = getApiKeyFromEnv(providerId);
  if (!apiKey) {
    throw new ProviderChatError(
      `${PROVIDERS[providerId].name} is not connected. Add ${PROVIDERS[providerId].envVarName} to your server environment.`,
      400,
      'PROVIDER_NOT_CONFIGURED',
      providerId
    );
  }

  if (!isChatCompletionModel(providerId, modelId)) {
    throw new ProviderChatError(
      `Model "${modelId}" is not a supported chat/completion model.`,
      400,
      'UNSUPPORTED_MODEL',
      providerId
    );
  }

  const systemInstruction =
    'You are Cairn, a thoughtful, precise AI assistant. Format responses in clean Markdown with fenced language tags on code blocks.';

  /* ----------------------------- Groq & OpenAI ----------------------------- */
  if (providerId === 'groq' || providerId === 'openai') {
    const endpoint =
      providerId === 'groq'
        ? 'https://api.groq.com/openai/v1/chat/completions'
        : 'https://api.openai.com/v1/chat/completions';

    const isReasoningModel = providerId === 'openai' && /^o[134](-|$)/i.test(modelId);
    const baseBody: Record<string, unknown> = {
      model: modelId,
      messages: [{ role: 'system', content: systemInstruction }, ...messages],
      ...(isReasoningModel
        ? { max_completion_tokens: maxTokens }
        : { temperature, max_tokens: maxTokens }),
    };

    const streamRes = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ ...baseBody, stream: true }),
      signal,
    });

    if (streamRes.ok) {
      const text = await readOpenAiStyleSse(streamRes, onChunk);
      return { text, usedNonStreamingFallback: false };
    }

    const errText = await streamRes.text();
    if (!isStreamingUnsupportedError(streamRes.status, errText)) {
      throw mapProviderHttpError(providerId, streamRes.status, errText);
    }

    // Automatic non-streaming fallback when provider says streaming is unsupported
    const fallbackRes = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ ...baseBody, stream: false }),
      signal,
    });

    if (!fallbackRes.ok) {
      throw mapProviderHttpError(providerId, fallbackRes.status, await fallbackRes.text());
    }

    const json = (await fallbackRes.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = json.choices?.[0]?.message?.content || '';
    if (text) onChunk(text);
    return { text, usedNonStreamingFallback: true };
  }

  /* ------------------------------- Anthropic ------------------------------- */
  if (providerId === 'anthropic') {
    const anthropicMessages = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({ role: m.role, content: m.content }));

    const baseBody = {
      model: modelId,
      system: systemInstruction,
      messages: anthropicMessages,
      max_tokens: maxTokens,
      temperature: Math.min(1, temperature),
    };

    const streamRes = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({ ...baseBody, stream: true }),
      signal,
    });

    if (streamRes.ok && streamRes.body) {
      const reader = streamRes.body.getReader();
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
          if (!payload) continue;
          try {
            const evt = JSON.parse(payload) as {
              type?: string;
              delta?: { type?: string; text?: string };
            };
            if (evt.type === 'content_block_delta' && evt.delta?.text) {
              fullText += evt.delta.text;
              onChunk(evt.delta.text);
            }
          } catch {
            // ignore non-JSON SSE keepalives
          }
        }
      }
      return { text: fullText, usedNonStreamingFallback: false };
    }

    const errText = await streamRes.text();
    if (!isStreamingUnsupportedError(streamRes.status, errText)) {
      throw mapProviderHttpError(providerId, streamRes.status, errText);
    }

    const fallbackRes = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({ ...baseBody, stream: false }),
      signal,
    });

    if (!fallbackRes.ok) {
      throw mapProviderHttpError(providerId, fallbackRes.status, await fallbackRes.text());
    }

    const json = (await fallbackRes.json()) as {
      content?: Array<{ type?: string; text?: string }>;
    };
    const text = (json.content ?? [])
      .filter((c) => c.type === 'text' && typeof c.text === 'string')
      .map((c) => c.text)
      .join('');
    if (text) onChunk(text);
    return { text, usedNonStreamingFallback: true };
  }

  /* ----------------------------- Google Gemini ----------------------------- */
  const ai = new GoogleGenAI({ apiKey });
  const contents = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));

  try {
    const stream = await ai.models.generateContentStream({
      model: modelId,
      contents,
      config: {
        systemInstruction,
        temperature,
        maxOutputTokens: maxTokens,
      },
    });

    let fullText = '';
    for await (const chunk of stream) {
      if (signal.aborted) break;
      const piece = chunk.text || '';
      if (piece) {
        fullText += piece;
        onChunk(piece);
      }
    }
    return { text: fullText, usedNonStreamingFallback: false };
  } catch (err) {
    if (signal.aborted) {
      return { text: '', usedNonStreamingFallback: false };
    }
    const errMsg = err instanceof Error ? err.message : String(err);
    if (isStreamingUnsupportedError(400, errMsg)) {
      const response = await ai.models.generateContent({
        model: modelId,
        contents,
        config: {
          systemInstruction,
          temperature,
          maxOutputTokens: maxTokens,
        },
      });
      const text = response.text || '';
      if (text) onChunk(text);
      return { text, usedNonStreamingFallback: true };
    }
    throw new ProviderChatError(
      redactSecrets(errMsg || 'Google Gemini failed to respond.'),
      502,
      'PROVIDER_ERROR',
      'gemini'
    );
  }
}
