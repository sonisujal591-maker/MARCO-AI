import type { ClassifiedModel, LlmProviderId, UploadedFilePayload } from '../../shared/types';

export interface ProviderChatInputMessage {
  role: 'user' | 'assistant';
  content: string;
  attachments?: UploadedFilePayload[];
}

export interface StreamChatOptions {
  apiKey: string;
  modelId: string;
  messages: ProviderChatInputMessage[];
  systemPrompt?: string;
  temperature: number;
  maxTokens: number;
  topP: number;
  signal?: AbortSignal;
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
  streamChat: (opts: StreamChatOptions) => Promise<AdapterStreamResult>;
}

export class ProviderFriendlyError extends Error {
  readonly code: string;
  readonly providerId: LlmProviderId;
  readonly statusCode: number;
  readonly runtimeHideReason?: string;

  constructor(
    message: string,
    opts: {
      code: string;
      providerId: LlmProviderId;
      statusCode?: number;
      runtimeHideReason?: string;
    }
  ) {
    super(message);
    this.name = 'ProviderFriendlyError';
    this.code = opts.code;
    this.providerId = opts.providerId;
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

export function isUnsupportedChatModelMessage(rawText: string): boolean {
  return /(text classification|not a chat model|does not support chat|only supports embeddings|audio.*only|whisper|moderation)/i.test(
    rawText
  );
}

export function toFriendlyProviderError(
  providerId: LlmProviderId,
  providerName: string,
  status: number,
  rawBody: string
): ProviderFriendlyError {
  if (status === 401 || status === 403) {
    return new ProviderFriendlyError(
      `Your ${providerName} API key was rejected. Re-verify your key in Settings.`,
      { code: 'PROVIDER_AUTH_FAILED', providerId, statusCode: 401 }
    );
  }
  if (status === 429) {
    return new ProviderFriendlyError(
      `${providerName} rate limit reached. Wait a moment or switch to another model.`,
      { code: 'PROVIDER_RATE_LIMITED', providerId, statusCode: 429 }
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
  if (status === 404) {
    return new ProviderFriendlyError(
      `This model is not currently accessible on your ${providerName} account. Pick another model.`,
      { code: 'MODEL_NOT_FOUND', providerId, statusCode: 404 }
    );
  }
  if (status === 400) {
    return new ProviderFriendlyError(
      `${providerName} could not process that request with the selected model. Try switching models or shortening your prompt.`,
      { code: 'PROVIDER_BAD_REQUEST', providerId, statusCode: 400 }
    );
  }
  return new ProviderFriendlyError(
    `${providerName} is temporarily unavailable. Please retry or switch models.`,
    { code: 'PROVIDER_UNAVAILABLE', providerId, statusCode: 502 }
  );
}

export async function consumeSseStream(
  body: ReadableStream<Uint8Array>,
  onEvent: (eventName: string, data: string) => void
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let currentEvent = 'message';
  let dataLines: string[] = [];

  const flush = () => {
    if (dataLines.length > 0) {
      onEvent(currentEvent, dataLines.join('\n'));
      currentEvent = 'message';
      dataLines = [];
    }
  };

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
        flush();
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
  flush();
}
