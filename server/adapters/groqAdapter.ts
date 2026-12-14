import { classifyModel } from '../../shared/modelClassifier';
import type { ClassifiedModel } from '../../shared/types';
import {
  type AdapterStreamEvent,
  type AdapterStreamResult,
  buildAttachmentTextContext,
  createUpstreamTimeoutSignal,
  fetchOnceWithControlledRetry,
  inferSseErrorStatus,
  isNonStreamingErrorMessage,
  iterateSseStream,
  type ModelDiscoveryResult,
  type ProviderChatInputMessage,
  ProviderFriendlyError,
  type ProviderStreamOptions,
  runStreamWithCallbacks,
  type StreamChatOptions,
  streamWithControlledRetry,
  toFriendlyNetworkError,
  toFriendlyProviderError,
} from './types';

function getGroqBaseUrl(): string {
  return (process.env.GROQ_API_BASE || 'https://api.groq.com/openai/v1').replace(/\/+$/, '');
}

interface OpenAICompatibleModelItem {
  id: string;
  context_window?: number;
  active?: boolean;
}

export async function discoverGroqModels(
  apiKey: string,
  getRuntimeHidden?: (modelId: string) => string | undefined
): Promise<ModelDiscoveryResult> {
  const outcome = await fetchOnceWithControlledRetry({
    providerId: 'groq',
    providerName: 'Groq',
    apiKey,
    maxRetries: 1,
    doFetch: () =>
      fetch(`${getGroqBaseUrl()}/models`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(15_000),
      }),
  });

  if ('status' in outcome) {
    throw toFriendlyProviderError('groq', 'Groq', outcome.status, outcome.rawBody, outcome.headers, apiKey);
  }
  const payload = (await outcome.response.json()) as { data?: OpenAICompatibleModelItem[] };
  const rawList = Array.isArray(payload.data) ? payload.data : [];

  const models: ClassifiedModel[] = [];
  const hiddenModels: ClassifiedModel[] = [];
  const seen = new Set<string>();

  for (const item of rawList) {
    if (!item?.id || seen.has(item.id) || item.active === false) continue;
    seen.add(item.id);
    const classified = classifyModel('groq', item.id, {
      contextWindow: item.context_window,
      runtimeHiddenReason: getRuntimeHidden?.(item.id),
    });
    if (classified.capability === 'hidden') hiddenModels.push(classified);
    else models.push(classified);
  }

  models.sort((a, b) => a.label.localeCompare(b.label));
  hiddenModels.sort((a, b) => a.label.localeCompare(b.label));
  return { models, hiddenModels };
}

function buildGroqMessages(
  messagesInput: ProviderChatInputMessage[],
  systemPrompt?: string
) {
  const formatted: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [];
  if (systemPrompt?.trim()) {
    formatted.push({ role: 'system', content: systemPrompt.trim() });
  }
  for (const m of messagesInput) {
    const extra = buildAttachmentTextContext(m.attachments);
    formatted.push({
      role: m.role,
      content: `${m.content}${extra}`,
    });
  }
  return formatted;
}

export async function* streamGroqEvents(
  messagesInput: ProviderChatInputMessage[],
  model: string,
  options: ProviderStreamOptions
): AsyncGenerator<AdapterStreamEvent> {
  const endpoint = `${getGroqBaseUrl()}/chat/completions`;
  const messages = buildGroqMessages(messagesInput, options.systemPrompt);
  const upstream = createUpstreamTimeoutSignal(options.signal, 70_000);

  const attemptRequest = async (stream: boolean) => {
    return fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${options.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: options.temperature,
        max_tokens: options.maxTokens,
        top_p: options.topP,
        stream,
      }),
      signal: upstream.signal,
    });
  };

  try {
    let res: Response | null = null;
    let rawError: { status: number; rawBody: string; headers: Headers } | null = null;

    for await (const step of streamWithControlledRetry({
      providerId: 'groq',
      providerName: 'Groq',
      apiKey: options.apiKey,
      doFetch: () => attemptRequest(true),
      signal: upstream.signal,
      didTimeout: upstream.didTimeout,
    })) {
      if (step.type === 'retry') {
        yield {
          type: 'retry',
          attempt: step.attempt,
          maxRetries: step.maxRetries,
          waitMs: step.waitMs,
          retryAfterSeconds: step.retryAfterSeconds,
          message: step.message,
        };
      } else if (step.type === 'response') {
        res = step.response;
      } else if (step.type === 'raw_error') {
        rawError = { status: step.status, rawBody: step.rawBody, headers: step.headers };
      }
    }

    let usedNonStreamingFallback = false;

    if (!res) {
      if (rawError && isNonStreamingErrorMessage(rawError.rawBody)) {
        usedNonStreamingFallback = true;
        const fallbackOutcome = await fetchOnceWithControlledRetry({
          providerId: 'groq',
          providerName: 'Groq',
          apiKey: options.apiKey,
          maxRetries: 1,
          doFetch: () => attemptRequest(false),
          signal: upstream.signal,
          didTimeout: upstream.didTimeout,
        });
        if ('status' in fallbackOutcome) {
          throw toFriendlyProviderError(
            'groq',
            'Groq',
            fallbackOutcome.status,
            fallbackOutcome.rawBody,
            fallbackOutcome.headers,
            options.apiKey
          );
        }
        res = fallbackOutcome.response;
      } else if (rawError) {
        throw toFriendlyProviderError(
          'groq',
          'Groq',
          rawError.status,
          rawError.rawBody,
          rawError.headers,
          options.apiKey
        );
      } else {
        throw toFriendlyNetworkError('groq');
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
          { code: 'EMPTY_RESPONSE', providerId: 'groq', statusCode: 502 }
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
        error?: Record<string, unknown> & { message?: string };
        choices?: Array<{ delta?: { content?: string; reasoning?: string } }>;
        x_groq?: { usage?: { prompt_tokens?: number; completion_tokens?: number } };
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      try {
        parsed = JSON.parse(data) as typeof parsed;
      } catch {
        continue;
      }

      if (parsed.error?.message) {
        throw toFriendlyProviderError(
          'groq',
          'Groq',
          inferSseErrorStatus(parsed.error),
          JSON.stringify(parsed),
          undefined,
          options.apiKey
        );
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

    if (!emittedOutput && !options.signal?.aborted) {
      throw new ProviderFriendlyError(
        'The selected model returned an empty response. Check your model ID or try again.',
        { code: 'EMPTY_RESPONSE', providerId: 'groq', statusCode: 502 }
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
    if (options.signal?.aborted && !upstream.didTimeout()) throw err;
    throw toFriendlyNetworkError('groq');
  } finally {
    upstream.cleanup();
  }
}

export function streamGroqChat(opts: StreamChatOptions): Promise<AdapterStreamResult> {
  return runStreamWithCallbacks(streamGroqEvents(opts.messages, opts.modelId, opts), opts);
}
