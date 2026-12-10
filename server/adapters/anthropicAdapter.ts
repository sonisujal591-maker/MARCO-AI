import { classifyModel } from '../../shared/modelClassifier';
import type { ClassifiedModel } from '../../shared/types';
import {
  type AdapterStreamResult,
  buildAttachmentTextContext,
  consumeSseStream,
  isNonStreamingErrorMessage,
  type ModelDiscoveryResult,
  parseDataUrlImage,
  ProviderFriendlyError,
  type StreamChatOptions,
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
  const res = await fetch(`${getAnthropicBaseUrl()}/models?limit=100`, {
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': ANTHROPIC_VERSION,
    },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw toFriendlyProviderError('anthropic', 'Anthropic', res.status, body);
  }

  const payload = (await res.json()) as { data?: Array<{ id: string }> };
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

function buildAnthropicMessages(opts: StreamChatOptions) {
  return opts.messages.map((m) => {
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

export async function streamAnthropicChat(opts: StreamChatOptions): Promise<AdapterStreamResult> {
  const endpoint = `${getAnthropicBaseUrl()}/messages`;
  const messages = buildAnthropicMessages(opts);
  const supportsThinking = /(claude-3-7|claude-sonnet-4|claude-opus-4)/i.test(opts.modelId);

  const attemptRequest = async (stream: boolean) => {
    const body: Record<string, unknown> = {
      model: opts.modelId,
      messages,
      max_tokens: opts.maxTokens,
      stream,
    };
    if (opts.systemPrompt?.trim()) {
      body.system = opts.systemPrompt.trim();
    }
    if (supportsThinking && opts.maxTokens >= 2048) {
      body.thinking = { type: 'enabled', budget_tokens: Math.min(1024, Math.floor(opts.maxTokens / 2)) };
    } else {
      body.temperature = Math.min(1, opts.temperature);
      body.top_p = opts.topP;
    }

    return fetch(endpoint, {
      method: 'POST',
      headers: {
        'x-api-key': opts.apiKey,
        'anthropic-version': ANTHROPIC_VERSION,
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
        throw toFriendlyProviderError('anthropic', 'Anthropic', res.status, retryErr);
      }
    } else {
      throw toFriendlyProviderError('anthropic', 'Anthropic', res.status, errText);
    }
  }

  if (usedNonStreamingFallback || !res.body) {
    const json = (await res.json()) as {
      content?: Array<{ type: string; text?: string; thinking?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    let fullText = '';
    let fullReasoning = '';
    for (const block of json.content || []) {
      if (block.type === 'thinking' && block.thinking) {
        fullReasoning += block.thinking;
        opts.onReasoning?.(block.thinking);
      } else if (block.type === 'text' && block.text) {
        fullText += block.text;
        opts.onText(block.text);
      }
    }
    return {
      fullText,
      fullReasoning: fullReasoning || undefined,
      promptTokens: json.usage?.input_tokens,
      completionTokens: json.usage?.output_tokens,
      usedNonStreamingFallback,
    };
  }

  let fullText = '';
  let fullReasoning = '';
  let promptTokens: number | undefined;
  let completionTokens: number | undefined;

  await consumeSseStream(res.body, (_event, data) => {
    try {
      const parsed = JSON.parse(data) as {
        type?: string;
        error?: { message?: string };
        message?: { usage?: { input_tokens?: number } };
        usage?: { output_tokens?: number };
        delta?: { type?: string; text?: string; thinking?: string };
      };
      if (parsed.type === 'error') {
        throw new ProviderFriendlyError(
          'Anthropic could not complete that message with the selected model.',
          { code: 'ANTHROPIC_STREAM_ERROR', providerId: 'anthropic', statusCode: 400 }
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
          fullReasoning += parsed.delta.thinking;
          opts.onReasoning?.(parsed.delta.thinking);
        } else if (parsed.delta.type === 'text_delta' && parsed.delta.text) {
          fullText += parsed.delta.text;
          opts.onText(parsed.delta.text);
        }
      }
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
