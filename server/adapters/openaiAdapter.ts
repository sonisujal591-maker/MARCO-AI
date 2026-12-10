import { classifyModel } from '../../shared/modelClassifier';
import type { ClassifiedModel } from '../../shared/types';
import {
  type AdapterStreamResult,
  buildAttachmentTextContext,
  consumeSseStream,
  isNonStreamingErrorMessage,
  type ModelDiscoveryResult,
  ProviderFriendlyError,
  type StreamChatOptions,
  toFriendlyProviderError,
} from './types';

function getOpenAiBaseUrl(): string {
  return (process.env.OPENAI_API_BASE || 'https://api.openai.com/v1').replace(/\/+$/, '');
}

export async function discoverOpenAiModels(
  apiKey: string,
  getRuntimeHidden?: (modelId: string) => string | undefined
): Promise<ModelDiscoveryResult> {
  const res = await fetch(`${getOpenAiBaseUrl()}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(15_000),
  });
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

function buildOpenAiMessages(opts: StreamChatOptions) {
  const messages: Array<Record<string, unknown>> = [];
  if (opts.systemPrompt?.trim()) {
    messages.push({ role: 'system', content: opts.systemPrompt.trim() });
  }
  for (const m of opts.messages) {
    const textCtx = buildAttachmentTextContext(m.attachments);
    const imageAttachments = (m.attachments || []).filter((a) => a.kind === 'image' && a.imageDataUrl);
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

export async function streamOpenAiChat(opts: StreamChatOptions): Promise<AdapterStreamResult> {
  const endpoint = `${getOpenAiBaseUrl()}/chat/completions`;
  const messages = buildOpenAiMessages(opts);
  const isOSeriesOrGpt5 = /^(o[134]|gpt-5)/i.test(opts.modelId);

  const attemptRequest = async (stream: boolean) => {
    const body: Record<string, unknown> = {
      model: opts.modelId,
      messages,
      stream,
    };
    if (stream) {
      body.stream_options = { include_usage: true };
    }
    if (isOSeriesOrGpt5) {
      body.max_completion_tokens = opts.maxTokens;
    } else {
      body.max_tokens = opts.maxTokens;
      body.temperature = opts.temperature;
      body.top_p = opts.topP;
    }

    return fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${opts.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: opts.signal,
    });
  };

  let res = await attemptRequest(true);
  let usedNonStreamingFallback = false;

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    if (isNonStreamingErrorMessage(errText)) {
      usedNonStreamingFallback = true;
      res = await attemptRequest(false);
      if (!res.ok) {
        const retryErr = await res.text().catch(() => '');
        throw toFriendlyProviderError('openai', 'OpenAI', res.status, retryErr);
      }
    } else {
      throw toFriendlyProviderError('openai', 'OpenAI', res.status, errText);
    }
  }

  if (usedNonStreamingFallback || !res.body) {
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string; reasoning_content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const text = json.choices?.[0]?.message?.content || '';
    const reasoning = json.choices?.[0]?.message?.reasoning_content || '';
    if (reasoning) opts.onReasoning?.(reasoning);
    if (text) opts.onText(text);
    return {
      fullText: text,
      fullReasoning: reasoning || undefined,
      promptTokens: json.usage?.prompt_tokens,
      completionTokens: json.usage?.completion_tokens,
      usedNonStreamingFallback,
    };
  }

  let fullText = '';
  let fullReasoning = '';
  let promptTokens: number | undefined;
  let completionTokens: number | undefined;

  await consumeSseStream(res.body, (_event, data) => {
    if (data === '[DONE]') return;
    try {
      const parsed = JSON.parse(data) as {
        error?: { message?: string };
        choices?: Array<{ delta?: { content?: string; reasoning_content?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      if (parsed.error?.message) {
        throw new ProviderFriendlyError(
          'OpenAI could not complete that message with the selected model.',
          { code: 'OPENAI_STREAM_ERROR', providerId: 'openai', statusCode: 400 }
        );
      }
      const delta = parsed.choices?.[0]?.delta;
      if (delta?.reasoning_content) {
        fullReasoning += delta.reasoning_content;
        opts.onReasoning?.(delta.reasoning_content);
      }
      if (delta?.content) {
        fullText += delta.content;
        opts.onText(delta.content);
      }
      if (parsed.usage?.prompt_tokens) promptTokens = parsed.usage.prompt_tokens;
      if (parsed.usage?.completion_tokens) completionTokens = parsed.usage.completion_tokens;
    } catch (err) {
      if (err instanceof ProviderFriendlyError) throw err;
    }
  });

  return {
    fullText,
    fullReasoning: fullReasoning || undefined,
    promptTokens,
    completionTokens,
    usedNonStreamingFallback,
  };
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

  const res = await fetch(`${getOpenAiBaseUrl()}/images/generations`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${opts.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(90_000),
  });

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
