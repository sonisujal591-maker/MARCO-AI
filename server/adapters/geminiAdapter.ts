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

function getGeminiBaseUrl(): string {
  return (
    process.env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com/v1beta'
  ).replace(/\/+$/, '');
}

interface GeminiModelItem {
  name: string;
  supportedGenerationMethods?: string[];
  inputTokenLimit?: number;
}

export async function discoverGeminiModels(
  apiKey: string,
  getRuntimeHidden?: (modelId: string) => string | undefined
): Promise<ModelDiscoveryResult> {
  const res = await fetch(`${getGeminiBaseUrl()}/models?pageSize=100`, {
    headers: { 'x-goog-api-key': apiKey },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw toFriendlyProviderError('gemini', 'Google Gemini', res.status, body);
  }

  const payload = (await res.json()) as { models?: GeminiModelItem[] };
  const rawList = Array.isArray(payload.models) ? payload.models : [];

  const models: ClassifiedModel[] = [];
  const hiddenModels: ClassifiedModel[] = [];
  const seen = new Set<string>();

  for (const item of rawList) {
    const cleanId = (item.name || '').replace(/^models\//, '');
    if (!cleanId || seen.has(cleanId)) continue;
    seen.add(cleanId);
    const classified = classifyModel('gemini', cleanId, {
      supportedGenerationMethods: item.supportedGenerationMethods,
      contextWindow: item.inputTokenLimit,
      runtimeHiddenReason: getRuntimeHidden?.(cleanId),
    });
    if (classified.capability === 'hidden') hiddenModels.push(classified);
    else models.push(classified);
  }

  models.sort((a, b) => a.label.localeCompare(b.label));
  hiddenModels.sort((a, b) => a.label.localeCompare(b.label));
  return { models, hiddenModels };
}

function buildGeminiContents(opts: StreamChatOptions) {
  return opts.messages.map((m) => {
    const textCtx = buildAttachmentTextContext(m.attachments);
    const parts: Array<Record<string, unknown>> = [{ text: `${m.content}${textCtx}` }];
    if (m.role === 'user' && m.attachments) {
      for (const att of m.attachments) {
        if (att.kind === 'image' && att.imageDataUrl) {
          const parsed = parseDataUrlImage(att.imageDataUrl);
          if (parsed) {
            parts.push({
              inlineData: {
                mimeType: parsed.mimeType,
                data: parsed.base64Data,
              },
            });
          }
        }
      }
    }
    return {
      role: m.role === 'assistant' ? 'model' : 'user',
      parts,
    };
  });
}

export async function streamGeminiChat(opts: StreamChatOptions): Promise<AdapterStreamResult> {
  const base = getGeminiBaseUrl();
  const modelName = opts.modelId.replace(/^models\//, '');
  const payloadBody: Record<string, unknown> = {
    contents: buildGeminiContents(opts),
    generationConfig: {
      temperature: opts.temperature,
      maxOutputTokens: opts.maxTokens,
      topP: opts.topP,
    },
  };
  if (opts.systemPrompt?.trim()) {
    payloadBody.systemInstruction = { parts: [{ text: opts.systemPrompt.trim() }] };
  }

  const attemptRequest = async (stream: boolean) => {
    const method = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
    return fetch(`${base}/models/${encodeURIComponent(modelName)}:${method}`, {
      method: 'POST',
      headers: {
        'x-goog-api-key': opts.apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payloadBody),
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
        throw toFriendlyProviderError('gemini', 'Google Gemini', res.status, retryErr);
      }
    } else {
      throw toFriendlyProviderError('gemini', 'Google Gemini', res.status, errText);
    }
  }

  const extractParts = (
    parts: Array<{ text?: string; thought?: boolean }> | undefined,
    onThought: (t: string) => void,
    onText: (t: string) => void
  ) => {
    if (!parts) return;
    for (const part of parts) {
      if (!part.text) continue;
      if (part.thought) onThought(part.text);
      else onText(part.text);
    }
  };

  if (usedNonStreamingFallback || !res.body) {
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };
    let fullText = '';
    let fullReasoning = '';
    extractParts(
      json.candidates?.[0]?.content?.parts,
      (t) => {
        fullReasoning += t;
        opts.onReasoning?.(t);
      },
      (t) => {
        fullText += t;
        opts.onText(t);
      }
    );
    return {
      fullText,
      fullReasoning: fullReasoning || undefined,
      promptTokens: json.usageMetadata?.promptTokenCount,
      completionTokens: json.usageMetadata?.candidatesTokenCount,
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
        candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      };
      if (parsed.error?.message) {
        throw new ProviderFriendlyError(
          'Google Gemini could not complete that message with the selected model.',
          { code: 'GEMINI_STREAM_ERROR', providerId: 'gemini', statusCode: 400 }
        );
      }
      extractParts(
        parsed.candidates?.[0]?.content?.parts,
        (t) => {
          fullReasoning += t;
          opts.onReasoning?.(t);
        },
        (t) => {
          fullText += t;
          opts.onText(t);
        }
      );
      if (parsed.usageMetadata?.promptTokenCount) {
        promptTokens = parsed.usageMetadata.promptTokenCount;
      }
      if (parsed.usageMetadata?.candidatesTokenCount) {
        completionTokens = parsed.usageMetadata.candidatesTokenCount;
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

export async function generateGeminiImage(opts: {
  apiKey: string;
  modelId?: string;
  prompt: string;
}): Promise<{ dataUrl: string; modelId: string }> {
  const base = getGeminiBaseUrl();
  const modelId = (opts.modelId || 'gemini-2.0-flash-preview-image-generation').replace(
    /^models\//,
    ''
  );

  if (modelId.startsWith('imagen')) {
    const res = await fetch(`${base}/models/${encodeURIComponent(modelId)}:predict`, {
      method: 'POST',
      headers: {
        'x-goog-api-key': opts.apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        instances: [{ prompt: opts.prompt }],
        parameters: { sampleCount: 1 },
      }),
      signal: AbortSignal.timeout(90_000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw toFriendlyProviderError('gemini', 'Google Gemini', res.status, errText);
    }
    const json = (await res.json()) as {
      predictions?: Array<{ bytesBase64Encoded?: string; mimeType?: string }>;
    };
    const b64 = json.predictions?.[0]?.bytesBase64Encoded;
    const mime = json.predictions?.[0]?.mimeType || 'image/png';
    if (b64) {
      return { dataUrl: `data:${mime};base64,${b64}`, modelId };
    }
  } else {
    const res = await fetch(`${base}/models/${encodeURIComponent(modelId)}:generateContent`, {
      method: 'POST',
      headers: {
        'x-goog-api-key': opts.apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: opts.prompt }] }],
        generationConfig: {
          responseModalities: ['TEXT', 'IMAGE'],
        },
      }),
      signal: AbortSignal.timeout(90_000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw toFriendlyProviderError('gemini', 'Google Gemini', res.status, errText);
    }
    const json = (await res.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> };
      }>;
    };
    for (const part of json.candidates?.[0]?.content?.parts || []) {
      if (part.inlineData?.data) {
        const mime = part.inlineData.mimeType || 'image/png';
        return { dataUrl: `data:${mime};base64,${part.inlineData.data}`, modelId };
      }
    }
  }

  throw new ProviderFriendlyError(
    'Google Gemini did not return an image for that prompt. Try another description or image model.',
    { code: 'IMAGE_GEN_EMPTY', providerId: 'gemini', statusCode: 502 }
  );
}
