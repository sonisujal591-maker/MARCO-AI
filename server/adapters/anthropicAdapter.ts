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
  parseDataUrlImage,
  type ProviderChatInputMessage,
  ProviderFriendlyError,
  type ProviderStreamOptions,
  runStreamWithCallbacks,
  type StreamChatOptions,
  streamWithControlledRetry,
  toFriendlyNetworkError,
  toFriendlyProviderError,
} from './types';

function getAnthropicBaseUrl(): string {
  return (process.env.ANTHROPIC_API_BASE || 'https://api.anthropic.com/v1').replace(/\/+$/, '');
}

const ANTHROPIC_VERSION = '2023-06-01';

export async function discoverAnthropicModels(
  apiKey: string,
  getRuntimeHidden?: (modelId: string) => string | undefined
): Promise<ModelDiscoveryResult> {
  const outcome = await fetchOnceWithControlledRetry({
    providerId: 'anthropic',
    providerName: 'Anthropic',
    apiKey,
    maxRetries: 1,
    doFetch: () =>
      fetch(`${getAnthropicBaseUrl()}/models?limit=100`, {
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': ANTHROPIC_VERSION,
        },
        signal: AbortSignal.timeout(15_000),
      }),
  });

  if ('status' in outcome) {
    throw toFriendlyProviderError(
      'anthropic',
      'Anthropic',
      outcome.status,
      outcome.rawBody,
      outcome.headers,
      apiKey
    );
  }

  const payload = (await outcome.response.json()) as { data?: Array<{ id: string }> };
  const rawList = Array.isArray(payload.data) ? payload.data : [];

  const models: ClassifiedModel[] = [];
  const hiddenModels: ClassifiedModel[] = [];
  const seen = new Set<string>();

  for (const item of rawList) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    const classified = classifyModel('anthropic', item.id, {
      runtimeHiddenReason: getRuntimeHidden?.(item.id),
    });
    if (classified.capability === 'hidden') hiddenModels.push(classified);
    else models.push(classified);
  }

  models.sort((a, b) => a.label.localeCompare(b.label));
  hiddenModels.sort((a, b) => a.label.localeCompare(b.label));
  return { models, hiddenModels };
}

function buildAnthropicMessages(messagesInput: ProviderChatInputMessage[]) {
  return messagesInput.map((m) => {
    const textCtx = buildAttachmentTextContext(m.attachments);
    const images = (m.attachments || []).filter((a) => a.kind === 'image' && a.imageDataUrl);
    if (m.role === 'user' && images.length > 0) {
      const blocks: Array<Record<string, unknown>> = [];
      for (const img of images) {
        const parsed = img.imageDataUrl ? parseDataUrlImage(img.imageDataUrl) : null;
        if (parsed) {
          blocks.push({
            type: 'image',
            source: {
              type: 'base64',
              media_type: parsed.mimeType,
              data: parsed.base64Data,
            },
          });
        }
      }
      blocks.push({ type: 'text', text: `${m.content}${textCtx}` });
      return { role: 'user', content: blocks };
    }
    return { role: m.role, content: `${m.content}${textCtx}` };
  });
}

export async function* streamAnthropicEvents(
  messagesInput: ProviderChatInputMessage[],
  model: string,
  options: ProviderStreamOptions
): AsyncGenerator<AdapterStreamEvent> {
  const endpoint = `${getAnthropicBaseUrl()}/messages`;
  const messages = buildAnthropicMessages(messagesInput);
  const supportsThinking = /(claude-3-7|claude-sonnet-4|claude-opus-4)/i.test(model);
  const upstream = createUpstreamTimeoutSignal(options.signal, 70_000);

  const attemptRequest = async (stream: boolean) => {
    const body: Record<string, unknown> = {
      model,
      messages,
      max_tokens: options.maxTokens,
      stream,
    };
    if (options.systemPrompt?.trim()) {
      body.system = options.systemPrompt.trim();
    }
    if (supportsThinking && options.maxTokens >= 2048) {
      body.thinking = {
        type: 'enabled',
        budget_tokens: Math.min(1024, Math.floor(options.maxTokens / 2)),
      };
    } else {
      body.temperature = Math.min(1, options.temperature);
      body.top_p = options.topP;
    }

    return fetch(endpoint, {
      method: 'POST',
      headers: {
        'x-api-key': options.apiKey,
        'anthropic-version': ANTHROPIC_VERSION,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: upstream.signal,
    });
  };

  try {
    let res: Response | null = null;
    let rawError: { status: number; rawBody: string; headers: Headers } | null = null;

    for await (const step of streamWithControlledRetry({
      providerId: 'anthropic',
      providerName: 'Anthropic',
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
          providerId: 'anthropic',
          providerName: 'Anthropic',
          apiKey: options.apiKey,
          maxRetries: 1,
          doFetch: () => attemptRequest(false),
          signal: upstream.signal,
          didTimeout: upstream.didTimeout,
        });
        if ('status' in fallbackOutcome) {
          throw toFriendlyProviderError(
            'anthropic',
            'Anthropic',
            fallbackOutcome.status,
            fallbackOutcome.rawBody,
            fallbackOutcome.headers,
            options.apiKey
          );
        }
        res = fallbackOutcome.response;
      } else if (rawError) {
        throw toFriendlyProviderError(
          'anthropic',
          'Anthropic',
          rawError.status,
          rawError.rawBody,
          rawError.headers,
          options.apiKey
        );
      } else {
        throw toFriendlyNetworkError('anthropic');
      }
    }

    const contentType = res.headers.get('content-type') || '';
    if (usedNonStreamingFallback || !res.body || contentType.includes('application/json')) {
      const json = (await res.json()) as {
        content?: Array<{ type: string; text?: string; thinking?: string }>;
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      let emittedJson = false;
      for (const block of json.content || []) {
        if (block.type === 'thinking' && block.thinking) {
          emittedJson = true;
          yield { type: 'reasoning', text: block.thinking };
        } else if (block.type === 'text' && block.text) {
          emittedJson = true;
          yield { type: 'token', text: block.text };
        }
      }
      if (!emittedJson) {
        throw new ProviderFriendlyError(
          'The selected model returned an empty response. Check your model ID or try again.',
          { code: 'EMPTY_RESPONSE', providerId: 'anthropic', statusCode: 502 }
        );
      }
      yield {
        type: 'done',
        promptTokens: json.usage?.input_tokens,
        completionTokens: json.usage?.output_tokens,
        usedNonStreamingFallback: true,
      };
      return;
    }

    let promptTokens: number | undefined;
    let completionTokens: number | undefined;
    let emittedOutput = false;

    for await (const { data } of iterateSseStream(res.body)) {
      if (data === '[DONE]') continue;
      let parsed: {
        type?: string;
        error?: Record<string, unknown> & { message?: string };
        message?: { usage?: { input_tokens?: number } };
        usage?: { output_tokens?: number };
        delta?: { type?: string; text?: string; thinking?: string };
      };
      try {
        parsed = JSON.parse(data) as typeof parsed;
      } catch {
        continue;
      }

      if (parsed.type === 'error' || parsed.error?.message) {
        throw toFriendlyProviderError(
          'anthropic',
          'Anthropic',
          inferSseErrorStatus(parsed.error),
          JSON.stringify(parsed),
          undefined,
          options.apiKey
        );
      }
      if (parsed.message?.usage?.input_tokens) {
        promptTokens = parsed.message.usage.input_tokens;
      }
      if (parsed.usage?.output_tokens) {
        completionTokens = parsed.usage.output_tokens;
      }
      if (parsed.type === 'content_block_delta' && parsed.delta) {
        if (parsed.delta.type === 'thinking_delta' && parsed.delta.thinking) {
          emittedOutput = true;
          yield { type: 'reasoning', text: parsed.delta.thinking };
        } else if (parsed.delta.type === 'text_delta' && parsed.delta.text) {
          emittedOutput = true;
          yield { type: 'token', text: parsed.delta.text };
        }
      }
    }

    if (!emittedOutput && !options.signal?.aborted) {
      throw new ProviderFriendlyError(
        'The selected model returned an empty response. Check your model ID or try again.',
        { code: 'EMPTY_RESPONSE', providerId: 'anthropic', statusCode: 502 }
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
    throw toFriendlyNetworkError('anthropic');
  } finally {
    upstream.cleanup();
  }
}

export function streamAnthropicChat(opts: StreamChatOptions): Promise<AdapterStreamResult> {
  return runStreamWithCallbacks(streamAnthropicEvents(opts.messages, opts.modelId, opts), opts);
}
