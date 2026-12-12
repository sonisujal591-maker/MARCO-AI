import type {
  ClassifiedModel,
  IntegrationKeyId,
  LlmProviderId,
  UploadedFilePayload,
} from '../../shared/types';

export interface ProviderChatInputMessage {
  role: 'user' | 'assistant';
  content: string;
  attachments?: UploadedFilePayload[];
}

export interface ProviderStreamOptions {
  apiKey: string;
  systemPrompt?: string;
  temperature: number;
  maxTokens: number;
  topP: number;
  signal?: AbortSignal;
}

export type AdapterStreamEvent =
  | { type: 'token'; text: string }
  | { type: 'reasoning'; text: string }
  | {
      type: 'done';
      promptTokens?: number;
      completionTokens?: number;
      usedNonStreamingFallback: boolean;
    };

export interface StreamChatOptions extends ProviderStreamOptions {
  modelId: string;
  messages: ProviderChatInputMessage[];
  onText: (chunk: string) => void;
  onReasoning?: (chunk: string) => void;
}

export interface AdapterStreamResult {
  fullText: string;
  fullReasoning?: string;
  promptTokens?: number;
  completionTokens?: number;
  usedNonStreamingFallback: boolean;
}

export interface ModelDiscoveryResult {
  models: ClassifiedModel[];
  hiddenModels: ClassifiedModel[];
}

export interface ProviderAdapter {
  id: LlmProviderId;
  name: string;
  shortName: string;
  discoverModels: (
    apiKey: string,
    getRuntimeHidden?: (modelId: string) => string | undefined
  ) => Promise<ModelDiscoveryResult>;
  stream: (
    messages: ProviderChatInputMessage[],
    model: string,
    options: ProviderStreamOptions
  ) => AsyncIterable<AdapterStreamEvent>;
  streamChat: (opts: StreamChatOptions) => Promise<AdapterStreamResult>;
}

export class ProviderFriendlyError extends Error {
  readonly code: string;
  readonly providerId: IntegrationKeyId;
  readonly statusCode: number;
  readonly runtimeHideReason?: string;

  constructor(
    message: string,
    opts: {
      code: string;
      providerId?: IntegrationKeyId;
      statusCode?: number;
      runtimeHideReason?: string;
    }
  ) {
    super(message);
    this.name = 'ProviderFriendlyError';
    this.code = opts.code;
    this.providerId = opts.providerId ?? 'openrouter';
    this.statusCode = opts.statusCode ?? 502;
    this.runtimeHideReason = opts.runtimeHideReason;
  }
}

export function buildAttachmentTextContext(attachments?: UploadedFilePayload[]): string {
  if (!attachments || attachments.length === 0) return '';
  const textAttachments = attachments.filter((a) => a.kind === 'text' && a.extractedText);
  if (textAttachments.length === 0) return '';
  return textAttachments
    .map((a) => `\n\n--- Attached file: ${a.name} ---\n${a.extractedText}\n--- End of ${a.name} ---`)
    .join('');
}

export function parseDataUrlImage(dataUrl: string): { mimeType: string; base64Data: string } | null {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) return null;
  return { mimeType: match[1], base64Data: match[2] };
}

export function isNonStreamingErrorMessage(rawText: string): boolean {
  return /(does not support streaming|streaming is not supported|stream.*not supported|unsupported.*stream)/i.test(
    rawText
  );
}

export function sanitizeSecretText(raw: string, rawSecret?: string): string {
  let text = String(raw || '');
  if (rawSecret && rawSecret.trim().length >= 6) {
    text = text.split(rawSecret.trim()).join('[REDACTED]');
  }
  return text
    .replace(/\b(sk-[A-Za-z0-9_-]{8,}|gsk_[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{8,}|r8_[A-Za-z0-9_-]{8,}|tvly-[A-Za-z0-9_-]{8,})\b/g, '[REDACTED]')
    .replace(/(Bearer|Key)\s+[A-Za-z0-9._-]{8,}/gi, '$1 [REDACTED]')
    .replace(/(x-api-key|x-goog-api-key)\s*[:=]\s*[^\s,;]+/gi, '$1: [REDACTED]');
}

export function isUnsupportedChatModelMessage(rawText: string): boolean {
  return /(text classification|not a chat model|does not support chat|only supports embeddings|audio.*only|whisper|moderation)/i.test(
    rawText
  );
}

export function toFriendlyProviderError(
  providerId: LlmProviderId,
  _providerName: string,
  status: number,
  rawBody: string
): ProviderFriendlyError {
  if (status === 401 || status === 403) {
    return new ProviderFriendlyError(
      'API key is invalid or has no access. Check it in Settings.',
      { code: 'PROVIDER_AUTH_FAILED', providerId, statusCode: 401 }
    );
  }
  if (status === 429) {
    return new ProviderFriendlyError(
      'Rate limit or credit limit reached for this provider. Try another model or add credit.',
      { code: 'PROVIDER_RATE_LIMITED', providerId, statusCode: 429 }
    );
  }
  if (status === 404) {
    return new ProviderFriendlyError(
      'This model is not available for your key. Pick another model.',
      { code: 'MODEL_NOT_FOUND', providerId, statusCode: 404 }
    );
  }
  if (isUnsupportedChatModelMessage(rawBody)) {
    return new ProviderFriendlyError(
      'This model is not available for chat. Pick another model.',
      {
        code: 'MODEL_UNSUPPORTED',
        providerId,
        statusCode: 400,
        runtimeHideReason: 'Not supported for chat completions',
      }
    );
  }
  if (isNonStreamingErrorMessage(rawBody)) {
    return new ProviderFriendlyError(
      'This model is not available for chat. Pick another model.',
      {
        code: 'MODEL_NO_STREAMING',
        providerId,
        statusCode: 400,
        runtimeHideReason: 'Does not support streaming',
      }
    );
  }
  if (status === 400) {
    return new ProviderFriendlyError(
      'This model could not process that request. Try switching models or shortening your prompt.',
      { code: 'PROVIDER_BAD_REQUEST', providerId, statusCode: 400 }
    );
  }
  return new ProviderFriendlyError('Could not reach the provider. Retry in a moment.', {
    code: 'PROVIDER_UNAVAILABLE',
    providerId,
    statusCode: 502,
  });
}

export function toFriendlyNetworkError(providerId: LlmProviderId): ProviderFriendlyError {
  return new ProviderFriendlyError('Could not reach the provider. Retry in a moment.', {
    code: 'PROVIDER_NETWORK_ERROR',
    providerId,
    statusCode: 502,
  });
}

export async function* iterateSseStream(
  body: ReadableStream<Uint8Array>
): AsyncGenerator<{ event: string; data: string }> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let currentEvent = 'message';
  let dataLines: string[] = [];

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newlineIdx: number;
      while ((newlineIdx = buffer.indexOf('\n')) !== -1) {
        const rawLine = buffer.slice(0, newlineIdx);
        buffer = buffer.slice(newlineIdx + 1);
        const line = rawLine.replace(/\r$/, '');
        if (line === '') {
          if (dataLines.length > 0) {
            const event = currentEvent;
            const data = dataLines.join('\n');
            currentEvent = 'message';
            dataLines = [];
            yield { event, data };
          }
          continue;
        }
        if (line.startsWith(':')) continue;
        if (line.startsWith('event:')) {
          currentEvent = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trimStart());
        }
      }
    }

    const tail = buffer.replace(/\r$/, '');
    if (tail.startsWith('data:')) {
      dataLines.push(tail.slice(5).trimStart());
    }
    if (dataLines.length > 0) {
      yield { event: currentEvent, data: dataLines.join('\n') };
    }
  } finally {
    reader.releaseLock();
  }
}

export async function consumeSseStream(
  body: ReadableStream<Uint8Array>,
  onEvent: (eventName: string, data: string) => void
): Promise<void> {
  for await (const item of iterateSseStream(body)) {
    onEvent(item.event, item.data);
  }
}

export async function runStreamWithCallbacks(
  streamIterable: AsyncIterable<AdapterStreamEvent>,
  opts: Pick<StreamChatOptions, 'onText' | 'onReasoning'>
): Promise<AdapterStreamResult> {
  let fullText = '';
  let fullReasoning = '';
  let promptTokens: number | undefined;
  let completionTokens: number | undefined;
  let usedNonStreamingFallback = false;

  for await (const ev of streamIterable) {
    if (ev.type === 'token') {
      fullText += ev.text;
      opts.onText(ev.text);
    } else if (ev.type === 'reasoning') {
      fullReasoning += ev.text;
      opts.onReasoning?.(ev.text);
    } else if (ev.type === 'done') {
      promptTokens = ev.promptTokens;
      completionTokens = ev.completionTokens;
      usedNonStreamingFallback = ev.usedNonStreamingFallback;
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

export function createUpstreamTimeoutSignal(
  clientSignal?: AbortSignal,
  timeoutMs = 55_000
): { signal: AbortSignal; cleanup: () => void; didTimeout: () => boolean } {
  const controller = new AbortController();
  let timedOut = false;

  const onClientAbort = () => {
    controller.abort();
  };

  if (clientSignal) {
    if (clientSignal.aborted) {
      controller.abort();
    } else {
      clientSignal.addEventListener('abort', onClientAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      if (clientSignal) {
        clientSignal.removeEventListener('abort', onClientAbort);
      }
    },
  };
}
