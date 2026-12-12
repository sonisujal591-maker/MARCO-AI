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
  parseDataUrlImage,
  type ProviderChatInputMessage,
  ProviderFriendlyError,
  type ProviderStreamOptions,
  runStreamWithCallbacks,
  type StreamChatOptions,
  toFriendlyNetworkError,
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
  let res: Response;
  try {
    res = await fetch(`${getGeminiBaseUrl()}/models?pageSize=100`, {
      headers: { 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw toFriendlyNetworkError('gemini');
  }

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

function buildGeminiContents(messagesInput: ProviderChatInputMessage[]) {
  return messagesInput.map((m) => {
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

export async function* streamGeminiEvents(
  messagesInput: ProviderChatInputMessage[],
  model: string,
  options: ProviderStreamOptions
): AsyncGenerator<AdapterStreamEvent> {
  const base = getGeminiBaseUrl();
  const modelName = model.replace(/^models\//, '');
  const payloadBody: Record<string, unknown> = {
    contents: buildGeminiContents(messagesInput),
    generationConfig: {
      temperature: options.temperature,
      maxOutputTokens: options.maxTokens,
      topP: options.topP,
    },
  };
  if (options.systemPrompt?.trim()) {
    payloadBody.systemInstruction = { parts: [{ text: options.systemPrompt.trim() }] };
  }

  const upstream = createUpstreamTimeoutSignal(options.signal, 55_000);

  const attemptRequest = async (stream: boolean) => {
    const method = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
    return fetch(`${base}/models/${encodeURIComponent(modelName)}:${method}`, {
      method: 'POST',
      headers: {
        'x-goog-api-key': options.apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payloadBody),
      signal: upstream.signal,
    });
  };

  try {
    let res: Response;
    try {
      res = await attemptRequest(true);
    } catch (err) {
      if (options.signal?.aborted && !upstream.didTimeout()) throw err;
      throw toFriendlyNetworkError('gemini');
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
          throw toFriendlyNetworkError('gemini');
        }
        if (!res.ok) {
          const retryErr = await res.text().catch(() => '');
          throw toFriendlyProviderError('gemini', 'Google Gemini', res.status, retryErr);
        }
      } else {
        throw toFriendlyProviderError('gemini', 'Google Gemini', res.status, errText);
      }
    }

    const contentType = res.headers.get('content-type') || '';
    if (usedNonStreamingFallback || !res.body || contentType.includes('application/json')) {
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      };
      let emittedJson = false;
      for (const part of json.candidates?.[0]?.content?.parts || []) {
        if (!part.text) continue;
        emittedJson = true;
        if (part.thought) yield { type: 'reasoning', text: part.text };
        else yield { type: 'token', text: part.text };
      }
      if (!emittedJson) {
        throw new ProviderFriendlyError(
          'The selected model returned an empty response. Check your model ID or try again.',
          { code: 'EMPTY_RESPONSE', providerId: 'gemini', statusCode: 502 }
        );
      }
      yield {
        type: 'done',
        promptTokens: json.usageMetadata?.promptTokenCount,
        completionTokens: json.usageMetadata?.candidatesTokenCount,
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
        candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      };
      try {
        parsed = JSON.parse(data) as typeof parsed;
      } catch {
        continue;
      }

      if (parsed.error?.message) {
        throw new ProviderFriendlyError(
          'This model could not process that request. Try switching models or shortening your prompt.',
          { code: 'GEMINI_STREAM_ERROR', providerId: 'gemini', statusCode: 400 }
        );
      }

      for (const part of parsed.candidates?.[0]?.content?.parts || []) {
        if (!part.text) continue;
        emittedOutput = true;
        if (part.thought) yield { type: 'reasoning', text: part.text };
        else yield { type: 'token', text: part.text };
      }
      if (parsed.usageMetadata?.promptTokenCount) {
        promptTokens = parsed.usageMetadata.promptTokenCount;
      }
      if (parsed.usageMetadata?.candidatesTokenCount) {
        completionTokens = parsed.usageMetadata.candidatesTokenCount;
      }
    }

    if (!emittedOutput && !options.signal?.aborted) {
      throw new ProviderFriendlyError(
        'The selected model returned an empty response. Check your model ID or try again.',
        { code: 'EMPTY_RESPONSE', providerId: 'gemini', statusCode: 502 }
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
    throw toFriendlyNetworkError('gemini');
  } finally {
    upstream.cleanup();
  }
}

export function streamGeminiChat(opts: StreamChatOptions): Promise<AdapterStreamResult> {
  return runStreamWithCallbacks(streamGeminiEvents(opts.messages, opts.modelId, opts), opts);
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
    let res: Response;
    try {
      res = await fetch(`${base}/models/${encodeURIComponent(modelId)}:predict`, {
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
    } catch {
      throw toFriendlyNetworkError('gemini');
    }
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
    let res: Response;
    try {
      res = await fetch(`${base}/models/${encodeURIComponent(modelId)}:generateContent`, {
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
    } catch {
      throw toFriendlyNetworkError('gemini');
    }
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
