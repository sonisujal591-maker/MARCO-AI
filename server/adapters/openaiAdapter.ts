import { classifyModel } from '../../shared/modelClassifier';
import type { ClassifiedModel } from '../../shared/types';
import {
  type AdapterStreamEvent,
  type AdapterStreamResult,
  buildAttachmentTextContext,
  createUpstreamTimeoutSignal,
  isNonStreamingErrorMessage,
  iterateSseStream,
  type ModelDiscoveryResult,
  type ProviderChatInputMessage,
  ProviderFriendlyError,
  type ProviderStreamOptions,
  runStreamWithCallbacks,
  type StreamChatOptions,
  toFriendlyNetworkError,
  toFriendlyProviderError,
} from './types';

function getOpenAiBaseUrl(): string {
  return (process.env.OPENAI_API_BASE || 'https://api.openai.com/v1').replace(/\/+$/, '');
}

export async function discoverOpenAiModels(
  apiKey: string,
  getRuntimeHidden?: (modelId: string) => string | undefined
): Promise<ModelDiscoveryResult> {
  let res: Response;
  try {
    res = await fetch(`${getOpenAiBaseUrl()}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw toFriendlyNetworkError('openai');
  }

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw toFriendlyProviderError('openai', 'OpenAI', res.status, body);
  }
  const payload = (await res.json()) as { data?: Array<{ id: string }> };
  const rawList = Array.isArray(payload.data) ? payload.data : [];

  const models: ClassifiedModel[] = [];
  const hiddenModels: ClassifiedModel[] = [];
  const seen = new Set<string>();

  for (const item of rawList) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    const classified = classifyModel('openai', item.id, {
      runtimeHiddenReason: getRuntimeHidden?.(item.id),
    });
    if (classified.capability === 'hidden') hiddenModels.push(classified);
    else models.push(classified);
  }

  models.sort((a, b) => a.label.localeCompare(b.label));
  hiddenModels.sort((a, b) => a.label.localeCompare(b.label));
  return { models, hiddenModels };
}

function buildOpenAiMessages(
  messagesInput: ProviderChatInputMessage[],
  systemPrompt?: string
) {
  const messages: Array<Record<string, unknown>> = [];
  if (systemPrompt?.trim()) {
    messages.push({ role: 'system', content: systemPrompt.trim() });
  }
  for (const m of messagesInput) {
    const textCtx = buildAttachmentTextContext(m.attachments);
    const imageAttachments = (m.attachments || []).filter(
      (a) => a.kind === 'image' && a.imageDataUrl
    );
    if (m.role === 'user' && imageAttachments.length > 0) {
      const parts: Array<Record<string, unknown>> = [
        { type: 'text', text: `${m.content}${textCtx}` },
      ];
      for (const img of imageAttachments) {
        parts.push({
          type: 'image_url',
          image_url: { url: img.imageDataUrl },
        });
      }
      messages.push({ role: 'user', content: parts });
    } else {
      messages.push({ role: m.role, content: `${m.content}${textCtx}` });
    }
  }
  return messages;
}

export async function* streamOpenAiEvents(
  messagesInput: ProviderChatInputMessage[],
  model: string,
  options: ProviderStreamOptions
): AsyncGenerator<AdapterStreamEvent> {
  const endpoint = `${getOpenAiBaseUrl()}/chat/completions`;
  const messages = buildOpenAiMessages(messagesInput, options.systemPrompt);
  const isOSeriesOrGpt5 = /^(o\d+|gpt-5)/i.test(model);
  const upstream = createUpstreamTimeoutSignal(options.signal, 55_000);

  const attemptRequest = async (stream: boolean) => {
    const body: Record<string, unknown> = {
      model,
      messages,
      stream,
    };
    if (stream) {
      body.stream_options = { include_usage: true };
    }
    if (isOSeriesOrGpt5) {
      body.max_completion_tokens = options.maxTokens;
    } else {
      body.max_tokens = options.maxTokens;
      body.temperature = options.temperature;
      body.top_p = options.topP;
    }

    return fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${options.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: upstream.signal,
    });
  };

  try {
    let res: Response;
    try {
      res = await attemptRequest(true);
    } catch (err) {
      if (options.signal?.aborted && !upstream.didTimeout()) throw err;
      throw toFriendlyNetworkError('openai');
    }

    let usedNonStreamingFallback = false;

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      if (isNonStreamingErrorMessage(errText)) {
        usedNonStreamingFallback = true;
        try {
          res = await attemptRequest(false);
        } catch (err) {
          if (options.signal?.aborted && !upstream.didTimeout()) throw err;
          throw toFriendlyNetworkError('openai');
        }
        if (!res.ok) {
          const retryErr = await res.text().catch(() => '');
          throw toFriendlyProviderError('openai', 'OpenAI', res.status, retryErr);
        }
      } else {
        throw toFriendlyProviderError('openai', 'OpenAI', res.status, errText);
      }
    }

    const contentType = res.headers.get('content-type') || '';
    if (usedNonStreamingFallback || !res.body || contentType.includes('application/json')) {
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string; reasoning_content?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const text = json.choices?.[0]?.message?.content || '';
      const reasoning = json.choices?.[0]?.message?.reasoning_content || '';
      if (reasoning) yield { type: 'reasoning', text: reasoning };
      if (text) yield { type: 'token', text };
      if (!text && !reasoning) {
        throw new ProviderFriendlyError(
          'The selected model returned an empty response. Check your model ID or try again.',
          { code: 'EMPTY_RESPONSE', providerId: 'openai', statusCode: 502 }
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
    let emittedOutput = false;

    for await (const { data } of iterateSseStream(res.body)) {
      if (data === '[DONE]') continue;
      let parsed: {
        error?: { message?: string };
        choices?: Array<{
          delta?: { content?: string; reasoning_content?: string; reasoning?: string };
        }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      try {
        parsed = JSON.parse(data) as typeof parsed;
      } catch {
        continue;
      }

      if (parsed.error?.message) {
        throw new ProviderFriendlyError(
          'This model is not available for your key. Pick another model.',
          { code: 'OPENAI_STREAM_ERROR', providerId: 'openai', statusCode: 400 }
        );
      }

      const delta = parsed.choices?.[0]?.delta;
      const reasoningChunk = delta?.reasoning_content || delta?.reasoning;
      if (reasoningChunk) {
        emittedOutput = true;
        yield { type: 'reasoning', text: reasoningChunk };
      }
      if (delta?.content) {
        emittedOutput = true;
        yield { type: 'token', text: delta.content };
      }
      if (parsed.usage?.prompt_tokens) promptTokens = parsed.usage.prompt_tokens;
      if (parsed.usage?.completion_tokens) completionTokens = parsed.usage.completion_tokens;
    }

    if (!emittedOutput && !options.signal?.aborted) {
      throw new ProviderFriendlyError(
        'The selected model returned an empty response. Check your model ID or try again.',
        { code: 'EMPTY_RESPONSE', providerId: 'openai', statusCode: 502 }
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
    throw toFriendlyNetworkError('openai');
  } finally {
    upstream.cleanup();
  }
}

export function streamOpenAiChat(opts: StreamChatOptions): Promise<AdapterStreamResult> {
  return runStreamWithCallbacks(streamOpenAiEvents(opts.messages, opts.modelId, opts), opts);
}

export async function generateOpenAiImage(opts: {
  apiKey: string;
  modelId?: string;
  prompt: string;
  size: string;
}): Promise<{ dataUrl: string; modelId: string }> {
  const modelId = opts.modelId || 'gpt-image-1';
  const body: Record<string, unknown> = {
    model: modelId,
    prompt: opts.prompt,
    size: opts.size,
  };
  if (modelId.startsWith('dall-e')) {
    body.response_format = 'b64_json';
  }

  let res: Response;
  try {
    res = await fetch(`${getOpenAiBaseUrl()}/images/generations`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${opts.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90_000),
    });
  } catch {
    throw toFriendlyNetworkError('openai');
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw toFriendlyProviderError('openai', 'OpenAI', res.status, errText);
  }

  const json = (await res.json()) as {
    data?: Array<{ b64_json?: string; url?: string }>;
  };
  const first = json.data?.[0];
  if (first?.b64_json) {
    return { dataUrl: `data:image/png;base64,${first.b64_json}`, modelId };
  }
  if (first?.url) {
    const imgRes = await fetch(first.url, { signal: AbortSignal.timeout(20_000) });
    if (imgRes.ok) {
      const buf = Buffer.from(await imgRes.arrayBuffer());
      return { dataUrl: `data:image/png;base64,${buf.toString('base64')}`, modelId };
    }
  }
  throw new ProviderFriendlyError('OpenAI did not return an image. Please try another prompt.', {
    code: 'IMAGE_GEN_EMPTY',
    providerId: 'openai',
    statusCode: 502,
  });
}
