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
  const res = await fetch(`${getGroqBaseUrl()}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw toFriendlyProviderError('groq', 'Groq', res.status, body);
  }
  const payload = (await res.json()) as { data?: OpenAICompatibleModelItem[] };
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

function buildGroqMessages(opts: StreamChatOptions) {
  const formatted: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [];
  if (opts.systemPrompt?.trim()) {
    formatted.push({ role: 'system', content: opts.systemPrompt.trim() });
  }
  for (const m of opts.messages) {
    const extra = buildAttachmentTextContext(m.attachments);
    formatted.push({
      role: m.role,
      content: `${m.content}${extra}`,
    });
  }
  return formatted;
}

export async function streamGroqChat(opts: StreamChatOptions): Promise<AdapterStreamResult> {
  const endpoint = `${getGroqBaseUrl()}/chat/completions`;
  const messages = buildGroqMessages(opts);

  const attemptRequest = async (stream: boolean) => {
    return fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${opts.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: opts.modelId,
        messages,
        temperature: opts.temperature,
        max_tokens: opts.maxTokens,
        top_p: opts.topP,
        stream,
      }),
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
        throw toFriendlyProviderError('groq', 'Groq', res.status, retryErr);
      }
    } else {
      throw toFriendlyProviderError('groq', 'Groq', res.status, errText);
    }
  }

  if (usedNonStreamingFallback || !res.body) {
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string; reasoning?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const raw = json.choices?.[0]?.message?.content || '';
    const reasoning = json.choices?.[0]?.message?.reasoning || '';
    if (reasoning) opts.onReasoning?.(reasoning);
    if (raw) opts.onText(raw);
    return {
      fullText: raw,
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
  let insideThinkTag = false;
  let tagBuffer = '';

  const emitWithThinkExtraction = (delta: string) => {
    tagBuffer += delta;
    while (tagBuffer.length > 0) {
      if (!insideThinkTag) {
        const openIdx = tagBuffer.indexOf('<think>');
        if (openIdx === -1) {
          // Hold back short partial "<think" prefix
          const possiblePrefix = tagBuffer.lastIndexOf('<');
          if (possiblePrefix !== -1 && '<think>'.startsWith(tagBuffer.slice(possiblePrefix))) {
            const safe = tagBuffer.slice(0, possiblePrefix);
            if (safe) {
              fullText += safe;
              opts.onText(safe);
            }
            tagBuffer = tagBuffer.slice(possiblePrefix);
            break;
          }
          fullText += tagBuffer;
          opts.onText(tagBuffer);
          tagBuffer = '';
        } else {
          const before = tagBuffer.slice(0, openIdx);
          if (before) {
            fullText += before;
            opts.onText(before);
          }
          tagBuffer = tagBuffer.slice(openIdx + 7);
          insideThinkTag = true;
        }
      } else {
        const closeIdx = tagBuffer.indexOf('</think>');
        if (closeIdx === -1) {
          const possiblePrefix = tagBuffer.lastIndexOf('<');
          if (possiblePrefix !== -1 && '</think>'.startsWith(tagBuffer.slice(possiblePrefix))) {
            const safe = tagBuffer.slice(0, possiblePrefix);
            if (safe) {
              fullReasoning += safe;
              opts.onReasoning?.(safe);
            }
            tagBuffer = tagBuffer.slice(possiblePrefix);
            break;
          }
          fullReasoning += tagBuffer;
          opts.onReasoning?.(tagBuffer);
          tagBuffer = '';
        } else {
          const inside = tagBuffer.slice(0, closeIdx);
          if (inside) {
            fullReasoning += inside;
            opts.onReasoning?.(inside);
          }
          tagBuffer = tagBuffer.slice(closeIdx + 8);
          insideThinkTag = false;
        }
      }
    }
  };

  await consumeSseStream(res.body, (_event, data) => {
    if (data === '[DONE]') return;
    try {
      const parsed = JSON.parse(data) as {
        error?: { message?: string };
        choices?: Array<{ delta?: { content?: string; reasoning?: string } }>;
        x_groq?: { usage?: { prompt_tokens?: number; completion_tokens?: number } };
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      if (parsed.error?.message) {
        throw new ProviderFriendlyError(
          'This model is not available for chat. Pick another model.',
          { code: 'GROQ_STREAM_ERROR', providerId: 'groq', statusCode: 400 }
        );
      }
      const delta = parsed.choices?.[0]?.delta;
      if (delta?.reasoning) {
        fullReasoning += delta.reasoning;
        opts.onReasoning?.(delta.reasoning);
      }
      if (delta?.content) {
        emitWithThinkExtraction(delta.content);
      }
      const usage = parsed.usage || parsed.x_groq?.usage;
      if (usage?.prompt_tokens) promptTokens = usage.prompt_tokens;
      if (usage?.completion_tokens) completionTokens = usage.completion_tokens;
    } catch (err) {
      if (err instanceof ProviderFriendlyError) throw err;
    }
  });

  if (tagBuffer) {
    if (insideThinkTag) {
      fullReasoning += tagBuffer;
      opts.onReasoning?.(tagBuffer);
    } else {
      fullText += tagBuffer;
      opts.onText(tagBuffer);
    }
  }

  return {
    fullText,
    fullReasoning: fullReasoning || undefined,
    promptTokens,
    completionTokens,
    usedNonStreamingFallback,
  };
}
