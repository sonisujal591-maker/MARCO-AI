import { classifyModel, isChatCapableModel } from '../../shared/modelClassifier';
import type { ClassifiedModel } from '../../shared/types';
import {
  type AdapterStreamEvent,
  type AdapterStreamResult,
  analyzeHttp429Response,
  buildAttachmentTextContext,
  createUpstreamTimeoutSignal,
  fetchOnceWithControlledRetry,
  inferSseErrorStatus,
  isNonStreamingErrorMessage,
  iterateSseStream,
  type ModelDiscoveryResult,
  parseDataUrlImage,
  parseProviderErrorPayload,
  type ProviderChatInputMessage,
  ProviderFriendlyError,
  type ProviderStreamOptions,
  runStreamWithCallbacks,
  type StreamChatOptions,
  streamWithControlledRetry,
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
  displayName?: string;
  supportedGenerationMethods?: string[];
  inputTokenLimit?: number;
  outputTokenLimit?: number;
  temperature?: number;
  topP?: number;
}

// Stores purely public model metadata (no API keys or user secrets)
const geminiOutputLimitCache = new Map<string, number>();

export interface DiscoverGeminiOptions {
  probeModels?: boolean;
}

async function probeSingleGeminiModel(
  baseUrl: string,
  apiKey: string,
  modelId: string
): Promise<
  | { status: 'ok' }
  | { status: 'rate_limit'; retryable: boolean; error: ProviderFriendlyError }
  | { status: 'auth_or_restricted_key'; error: ProviderFriendlyError }
  | { status: 'unavailable'; reason: string; error: ProviderFriendlyError }
> {
  let res: Response;
  try {
    res = await fetch(`${baseUrl}/models/${encodeURIComponent(modelId)}:generateContent`, {
      method: 'POST',
      headers: {
        'x-goog-api-key': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'Hi' }] }],
        generationConfig: { maxOutputTokens: 1 },
      }),
      signal: AbortSignal.timeout(7_000),
    });
  } catch {
    // Do not drop an otherwise valid model on a single transient probe timeout
    return { status: 'ok' };
  }

  if (res.ok) {
    return { status: 'ok' };
  }

  const rawBody = await res.text().catch(() => '');
  const friendly = toFriendlyProviderError(
    'gemini',
    'Google Gemini',
    res.status,
    rawBody,
    res.headers,
    apiKey
  );

  if (
    friendly.statusCode === 401 ||
    friendly.code === 'PROVIDER_AUTH_FAILED' ||
    friendly.code === 'API_KEY_RESTRICTED'
  ) {
    return { status: 'auth_or_restricted_key', error: friendly };
  }

  if (res.status === 429 || res.status === 402) {
    const analysis = analyzeHttp429Response({
      providerId: 'gemini',
      providerName: 'Google Gemini',
      status: res.status,
      headers: res.headers,
      rawBody,
      apiKeyToRedact: apiKey,
    });
    return { status: 'rate_limit', retryable: analysis.retryable, error: analysis.error };
  }

  const parsed = parseProviderErrorPayload(rawBody, apiKey);
  const reason = parsed.message || friendly.message || `HTTP ${res.status} model unavailable`;
  return { status: 'unavailable', reason, error: friendly };
}

export async function discoverGeminiModels(
  apiKey: string,
  getRuntimeHidden?: (modelId: string) => string | undefined,
  _options?: DiscoverGeminiOptions
): Promise<ModelDiscoveryResult> {
  const baseUrl = getGeminiBaseUrl();
  const rawList: GeminiModelItem[] = [];
  let pageToken: string | undefined;

  // Lightweight API key check
  const testRes = await fetch(`${baseUrl}/models?pageSize=1`, {
    headers: { 'x-goog-api-key': apiKey },
    signal: AbortSignal.timeout(8_000),
  }).catch(() => null);

  if (testRes && (testRes.status === 401 || testRes.status === 403)) {
    const body = await testRes.text().catch(() => '');
    throw toFriendlyProviderError('gemini', 'Google Gemini', testRes.status, body, testRes.headers, apiKey);
  }

  for (let page = 0; page < 3; page++) {
    const query = pageToken
      ? `pageSize=100&pageToken=${encodeURIComponent(pageToken)}`
      : 'pageSize=100';

    const res = await fetch(`${baseUrl}/models?${query}`, {
      headers: { 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);

    if (!res || !res.ok) {
      if (res) {
        const rawBody = await res.text().catch(() => '');
        throw toFriendlyProviderError('gemini', 'Google Gemini', res.status, rawBody, res.headers, apiKey);
      }
      break;
    }

    const payload = (await res.json()) as {
      models?: GeminiModelItem[];
      nextPageToken?: string;
    };
    if (Array.isArray(payload.models)) {
      rawList.push(...payload.models);
    }
    if (!payload.nextPageToken) break;
    pageToken = payload.nextPageToken;
  }

  const models: ClassifiedModel[] = [];
  const hiddenModels: ClassifiedModel[] = [];
  const seen = new Set<string>();

  for (const item of rawList) {
    const cleanId = (item.name || '').replace(/^models\//, '').trim();
    if (!cleanId || seen.has(cleanId)) continue;
    seen.add(cleanId);

    if (typeof item.outputTokenLimit === 'number' && item.outputTokenLimit > 0) {
      geminiOutputLimitCache.set(cleanId, item.outputTokenLimit);
    }

    const classified = classifyModel('gemini', cleanId, {
      supportedGenerationMethods: item.supportedGenerationMethods,
      contextWindow: item.inputTokenLimit,
      outputTokenLimit: item.outputTokenLimit,
      runtimeHiddenReason: getRuntimeHidden?.(cleanId),
    });

    if (classified.capability === 'hidden') {
      hiddenModels.push(classified);
    } else {
      if (_options?.probeModels && (classified.capability === 'chat' || classified.capability === 'reasoning' || classified.capability === 'vision')) {
        const probe = await probeSingleGeminiModel(baseUrl, apiKey, cleanId);
        if (probe.status === 'unavailable' || probe.status === 'auth_or_restricted_key') {
          continue;
        }
      }
      models.push(classified);
    }
  }

  models.sort((a, b) => a.label.localeCompare(b.label));
  hiddenModels.sort((a, b) => a.label.localeCompare(b.label));
  return { models, hiddenModels };
}

export function discoverAndProbeGeminiModels(
  apiKey: string,
  getRuntimeHidden?: (modelId: string) => string | undefined
): Promise<ModelDiscoveryResult> {
  return discoverGeminiModels(apiKey, getRuntimeHidden, { probeModels: true });
}

interface GeminiPart {
  text?: string;
  inlineData?: {
    mimeType: string;
    data: string;
  };
}

interface GeminiContentTurn {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

function buildGeminiContents(
  messagesInput: ProviderChatInputMessage[],
  inlineSystemPrompt?: string
): GeminiContentTurn[] {
  const rawTurns: GeminiContentTurn[] = [];

  for (const m of messagesInput) {
    const role: 'user' | 'model' = m.role === 'assistant' ? 'model' : 'user';
    const textCtx = buildAttachmentTextContext(m.attachments);
    const fullText = `${m.content || ''}${textCtx}`;
    const parts: GeminiPart[] = [];
    if (fullText.trim().length > 0) {
      parts.push({ text: fullText });
    }
    if (role === 'user' && m.attachments) {
      for (const att of m.attachments) {
        if (att.kind === 'image' && att.imageDataUrl) {
          const parsed = parseDataUrlImage(att.imageDataUrl);
          if (parsed && parsed.base64Data) {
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
    if (parts.length === 0) {
      continue;
    }

    const prev = rawTurns[rawTurns.length - 1];
    if (prev && prev.role === role) {
      prev.parts.push(...parts);
    } else {
      rawTurns.push({ role, parts });
    }
  }

  if (rawTurns.length === 0) {
    rawTurns.push({ role: 'user', parts: [{ text: 'Hello' }] });
  } else if (rawTurns[0].role === 'model') {
    rawTurns.unshift({ role: 'user', parts: [{ text: 'Continue.' }] });
  }

  if (inlineSystemPrompt?.trim()) {
    const prefix = `Instructions:\n${inlineSystemPrompt.trim()}\n\n`;
    const firstUser = rawTurns.find((t) => t.role === 'user');
    if (firstUser) {
      const firstTextPart = firstUser.parts.find((p) => typeof p.text === 'string');
      if (firstTextPart) {
        firstTextPart.text = `${prefix}${firstTextPart.text}`;
      } else {
        firstUser.parts.unshift({ text: prefix.trimEnd() });
      }
    }
  }

  return rawTurns;
}

function buildGeminiGenerationConfig(
  modelName: string,
  options: ProviderStreamOptions,
  overrideMaxTokens?: number
): Record<string, number> {
  const cfg: Record<string, number> = {};

  if (Number.isFinite(options.temperature)) {
    cfg.temperature = Math.min(2, Math.max(0, Number(options.temperature)));
  }
  if (Number.isFinite(options.topP) && options.topP > 0 && options.topP <= 1) {
    cfg.topP = Number(options.topP);
  }

  const cachedLimit = geminiOutputLimitCache.get(modelName);
  const safeCap = cachedLimit && cachedLimit > 0 ? cachedLimit : 8192;
  const requested = overrideMaxTokens ?? options.maxTokens;
  if (Number.isFinite(requested) && requested > 0) {
    cfg.maxOutputTokens = Math.min(Math.max(1, Math.floor(requested)), safeCap);
  }

  return cfg;
}

function buildGeminiRequestBody(
  messagesInput: ProviderChatInputMessage[],
  modelName: string,
  options: ProviderStreamOptions,
  opts?: { foldSystemIntoUser?: boolean; overrideMaxTokens?: number }
): Record<string, unknown> {
  const isGemma = /^gemma-/i.test(modelName);
  const foldSystem = Boolean(opts?.foldSystemIntoUser || isGemma);
  const trimmedSystem = options.systemPrompt?.trim() || '';

  const body: Record<string, unknown> = {
    contents: buildGeminiContents(messagesInput, foldSystem ? trimmedSystem : undefined),
    generationConfig: buildGeminiGenerationConfig(modelName, options, opts?.overrideMaxTokens),
  };

  if (!foldSystem && trimmedSystem) {
    body.systemInstruction = { parts: [{ text: trimmedSystem }] };
  }

  return body;
}

export async function* streamGeminiInteractions(
  messagesInput: ProviderChatInputMessage[],
  model: string,
  options: ProviderStreamOptions
): AsyncGenerator<AdapterStreamEvent> {
  const base = getGeminiBaseUrl();
  const agentId = model.replace(/^models\//, '').trim();

  const lastUserMsg = [...messagesInput].reverse().find((m) => m.role === 'user');
  const inputPrompt = lastUserMsg?.content || 'Hello';
  const textCtx = lastUserMsg?.attachments ? buildAttachmentTextContext(lastUserMsg.attachments) : '';
  const fullInput = `${inputPrompt}${textCtx}`;

  const requestBody: Record<string, unknown> = {
    agent: agentId,
    input: fullInput,
  };
  if (options.systemPrompt?.trim()) {
    requestBody.systemInstruction = options.systemPrompt.trim();
  }

  const upstream = createUpstreamTimeoutSignal(options.signal, 70_000);

  const attemptRequest = async (stream: boolean) => {
    const endpoint = stream ? `${base}/interactions?alt=sse` : `${base}/interactions`;
    return fetch(endpoint, {
      method: 'POST',
      headers: {
        'x-goog-api-key': options.apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
      signal: upstream.signal,
    });
  };

  try {
    let res = await attemptRequest(true);
    if (!res.ok) {
      res = await attemptRequest(false);
    }

    if (!res.ok) {
      const rawBody = await res.text().catch(() => '');
      throw toFriendlyProviderError(
        'gemini',
        'Google Gemini Interactions',
        res.status,
        rawBody,
        res.headers,
        options.apiKey
      );
    }

    const contentType = res.headers.get('content-type') || '';
    if (!res.body || contentType.includes('application/json')) {
      const json = (await res.json()) as {
        outputs?: Array<{ text?: string }>;
        steps?: Array<{ output?: string }>;
        response?: string;
        text?: string;
      };
      const text = json.outputs?.[0]?.text || json.steps?.[0]?.output || json.response || json.text || '';
      if (text) {
        yield { type: 'token', text };
      }
      yield { type: 'done', usedNonStreamingFallback: false };
      return;
    }

    let emitted = false;
    for await (const { data } of iterateSseStream(res.body)) {
      if (data === '[DONE]') continue;
      try {
        const parsed = JSON.parse(data) as {
          outputs?: Array<{ text?: string }>;
          steps?: Array<{ output?: string }>;
          delta?: string;
          text?: string;
        };
        const chunk = parsed.outputs?.[0]?.text || parsed.steps?.[0]?.output || parsed.delta || parsed.text || '';
        if (chunk) {
          emitted = true;
          yield { type: 'token', text: chunk };
        }
      } catch {
        if (data.trim()) {
          emitted = true;
          yield { type: 'token', text: data };
        }
      }
    }

    if (!emitted) {
      yield { type: 'token', text: 'Agent interaction completed.' };
    }
    yield { type: 'done', usedNonStreamingFallback: false };
  } catch (err) {
    if (err instanceof ProviderFriendlyError) throw err;
    throw toFriendlyNetworkError('gemini');
  } finally {
    upstream.cleanup();
  }
}

export async function* streamGeminiEvents(
  messagesInput: ProviderChatInputMessage[],
  model: string,
  options: ProviderStreamOptions
): AsyncGenerator<AdapterStreamEvent> {
  const base = getGeminiBaseUrl();
  const modelName = model.replace(/^models\//, '').trim();

  if (!modelName || modelName.includes('/')) {
    throw new ProviderFriendlyError(
      `Invalid Google Gemini model ID "${model}". OpenRouter or prefixed model IDs cannot be sent directly to Google Gemini.`,
      {
        code: 'INVALID_MODEL_ID',
        providerId: 'gemini',
        statusCode: 400,
      }
    );
  }

  if (/antigravity|agent|interactions/i.test(modelName)) {
    for await (const ev of streamGeminiInteractions(messagesInput, modelName, options)) {
      yield ev;
    }
    return;
  }

  let foldSystemIntoUser = /^gemma-/i.test(modelName);
  let overrideMaxTokens: number | undefined;
  const upstream = createUpstreamTimeoutSignal(options.signal, 70_000);

  const attemptRequest = async (stream: boolean) => {
    const method = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
    const payloadBody = buildGeminiRequestBody(messagesInput, modelName, options, {
      foldSystemIntoUser,
      overrideMaxTokens,
    });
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
    let res: Response | null = null;
    let rawError: { status: number; rawBody: string; headers: Headers } | null = null;

    for await (const step of streamWithControlledRetry({
      providerId: 'gemini',
      providerName: 'Google Gemini',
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

    // Automatic parameter compatibility recovery for HTTP 400 (developer/system instruction or maxOutputTokens cap)
    if (!res && rawError && rawError.status === 400) {
      const needsSystemFold =
        !foldSystemIntoUser &&
        /(developer instruction is not enabled|system_instruction|systeminstruction)/i.test(
          rawError.rawBody
        );
      const needsTokenClamp =
        overrideMaxTokens === undefined &&
        /(max_output_tokens|maxoutputtokens)/i.test(rawError.rawBody);

      if (needsSystemFold || needsTokenClamp) {
        if (needsSystemFold) foldSystemIntoUser = true;
        if (needsTokenClamp) overrideMaxTokens = Math.min(options.maxTokens || 2048, 2048);

        const retryOutcome = await fetchOnceWithControlledRetry({
          providerId: 'gemini',
          providerName: 'Google Gemini',
          apiKey: options.apiKey,
          maxRetries: 1,
          doFetch: () => attemptRequest(true),
          signal: upstream.signal,
          didTimeout: upstream.didTimeout,
        });
        if ('status' in retryOutcome) {
          rawError = {
            status: retryOutcome.status,
            rawBody: retryOutcome.rawBody,
            headers: retryOutcome.headers,
          };
        } else {
          res = retryOutcome.response;
        }
      }
    }

    let usedNonStreamingFallback = false;

    if (!res) {
      const shouldFallbackToGenerateContent =
        rawError &&
        (isNonStreamingErrorMessage(rawError.rawBody) ||
          (rawError.status === 400 && /stream/i.test(rawError.rawBody)));

      if (shouldFallbackToGenerateContent && rawError) {
        usedNonStreamingFallback = true;
        const fallbackOutcome = await fetchOnceWithControlledRetry({
          providerId: 'gemini',
          providerName: 'Google Gemini',
          apiKey: options.apiKey,
          maxRetries: 1,
          doFetch: () => attemptRequest(false),
          signal: upstream.signal,
          didTimeout: upstream.didTimeout,
        });
        if ('status' in fallbackOutcome) {
          throw toFriendlyProviderError(
            'gemini',
            'Google Gemini',
            fallbackOutcome.status,
            fallbackOutcome.rawBody,
            fallbackOutcome.headers,
            options.apiKey
          );
        }
        res = fallbackOutcome.response;
      } else if (rawError) {
        throw toFriendlyProviderError(
          'gemini',
          'Google Gemini',
          rawError.status,
          rawError.rawBody,
          rawError.headers,
          options.apiKey
        );
      } else {
        throw toFriendlyNetworkError('gemini');
      }
    }

    const contentType = res.headers.get('content-type') || '';
    if (usedNonStreamingFallback || !res.body || contentType.includes('application/json')) {
      const json = (await res.json()) as {
        candidates?: Array<{
          finishReason?: string;
          content?: { parts?: Array<{ text?: string; thought?: boolean }> };
        }>;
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
        const finishReason = json.candidates?.[0]?.finishReason;
        throw new ProviderFriendlyError(
          finishReason && finishReason !== 'STOP'
            ? `Google Gemini stopped generating (${finishReason}). Try adjusting your prompt or selecting another model.`
            : 'The selected model returned an empty response. Check your model ID or try again.',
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
    let lastFinishReason: string | undefined;

    for await (const { data } of iterateSseStream(res.body)) {
      if (data === '[DONE]') continue;
      let parsed: {
        error?: Record<string, unknown> & { message?: string };
        candidates?: Array<{
          finishReason?: string;
          content?: { parts?: Array<{ text?: string; thought?: boolean }> };
        }>;
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      };
      try {
        parsed = JSON.parse(data) as typeof parsed;
      } catch {
        continue;
      }

      if (parsed.error?.message) {
        throw toFriendlyProviderError(
          'gemini',
          'Google Gemini',
          inferSseErrorStatus(parsed.error),
          JSON.stringify(parsed),
          undefined,
          options.apiKey
        );
      }

      const candidate = parsed.candidates?.[0];
      if (candidate?.finishReason) lastFinishReason = candidate.finishReason;
      for (const part of candidate?.content?.parts || []) {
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
        lastFinishReason && lastFinishReason !== 'STOP'
          ? `Google Gemini stopped generating (${lastFinishReason}). Try adjusting your prompt or selecting another model.`
          : 'The selected model returned an empty response. Check your model ID or try again.',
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
    const outcome = await fetchOnceWithControlledRetry({
      providerId: 'gemini',
      providerName: 'Google Gemini',
      apiKey: opts.apiKey,
      maxRetries: 1,
      doFetch: () =>
        fetch(`${base}/models/${encodeURIComponent(modelId)}:predict`, {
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
        }),
    });
    if ('status' in outcome) {
      throw toFriendlyProviderError(
        'gemini',
        'Google Gemini',
        outcome.status,
        outcome.rawBody,
        outcome.headers,
        opts.apiKey
      );
    }
    const json = (await outcome.response.json()) as {
      predictions?: Array<{ bytesBase64Encoded?: string; mimeType?: string }>;
    };
    const b64 = json.predictions?.[0]?.bytesBase64Encoded;
    const mime = json.predictions?.[0]?.mimeType || 'image/png';
    if (b64) {
      return { dataUrl: `data:${mime};base64,${b64}`, modelId };
    }
  } else {
    const outcome = await fetchOnceWithControlledRetry({
      providerId: 'gemini',
      providerName: 'Google Gemini',
      apiKey: opts.apiKey,
      maxRetries: 1,
      doFetch: () =>
        fetch(`${base}/models/${encodeURIComponent(modelId)}:generateContent`, {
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
        }),
    });
    if ('status' in outcome) {
      throw toFriendlyProviderError(
        'gemini',
        'Google Gemini',
        outcome.status,
        outcome.rawBody,
        outcome.headers,
        opts.apiKey
      );
    }
    const json = (await outcome.response.json()) as {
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
