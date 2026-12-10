import { isValidProviderId, PROVIDERS } from './modelFilter';
import type { ChatSettings, ProviderId } from './types';

export const MAX_MESSAGE_LENGTH = 32000;
export const MAX_MESSAGES_PER_REQUEST = 60;
export const MAX_TOTAL_CHARS = 180000;
export const MIN_TEMPERATURE = 0;
export const MAX_TEMPERATURE = 2;
export const MIN_MAX_TOKENS = 64;
export const MAX_MAX_TOKENS = 16384;

export interface ValidatedMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

export function sanitizeText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\u0000/g, '').trim().slice(0, maxLength);
}

export function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

export function validateChatRequest(body: unknown): {
  valid: boolean;
  error?: string;
  sanitized?: {
    providerId: ProviderId;
    modelId: string;
    messages: ValidatedMessage[];
    temperature: number;
    maxTokens: number;
  };
} {
  if (!body || typeof body !== 'object') {
    return { valid: false, error: 'Invalid request body.' };
  }

  const payload = body as Record<string, unknown>;
  if (!isValidProviderId(payload.providerId)) {
    return { valid: false, error: 'Please select a valid AI provider.' };
  }

  const providerId = payload.providerId;
  const modelId = sanitizeText(payload.modelId, 160);
  if (!modelId || !/^[a-zA-Z0-9._:/-]+$/.test(modelId)) {
    return { valid: false, error: 'Please select a valid chat model.' };
  }

  if (!Array.isArray(payload.messages) || payload.messages.length === 0) {
    return { valid: false, error: 'Conversation must include at least one message.' };
  }

  if (payload.messages.length > MAX_MESSAGES_PER_REQUEST) {
    return {
      valid: false,
      error: `Conversation history exceeds the maximum of ${MAX_MESSAGES_PER_REQUEST} messages per request.`,
    };
  }

  const sanitizedMessages: ValidatedMessage[] = [];
  let totalChars = 0;

  for (const rawMsg of payload.messages) {
    if (!rawMsg || typeof rawMsg !== 'object') {
      return { valid: false, error: 'Each message must be an object with role and content.' };
    }
    const msg = rawMsg as Record<string, unknown>;
    const role = msg.role;
    if (role !== 'user' && role !== 'assistant' && role !== 'system') {
      return { valid: false, error: 'Unsupported message role.' };
    }

    if (typeof msg.content !== 'string') {
      return { valid: false, error: 'Message content must be text.' };
    }

    const cleanedContent = msg.content.replace(/\u0000/g, '').trim();
    if (!cleanedContent) {
      return { valid: false, error: 'Message content cannot be empty.' };
    }

    if (cleanedContent.length > MAX_MESSAGE_LENGTH) {
      return {
        valid: false,
        error: `Message exceeds the maximum length of ${MAX_MESSAGE_LENGTH.toLocaleString()} characters.`,
      };
    }

    totalChars += cleanedContent.length;
    if (totalChars > MAX_TOTAL_CHARS) {
      return {
        valid: false,
        error: `Combined conversation length exceeds ${MAX_TOTAL_CHARS.toLocaleString()} characters.`,
      };
    }

    sanitizedMessages.push({ role, content: cleanedContent });
  }

  if (!sanitizedMessages.some((m) => m.role === 'user')) {
    return { valid: false, error: 'At least one user message is required.' };
  }

  const temperature = Math.round(clampNumber(payload.temperature, MIN_TEMPERATURE, MAX_TEMPERATURE, 0.7) * 100) / 100;
  const maxTokens = Math.round(clampNumber(payload.maxTokens, MIN_MAX_TOKENS, MAX_MAX_TOKENS, 2048));

  return {
    valid: true,
    sanitized: {
      providerId,
      modelId,
      messages: sanitizedMessages,
      temperature,
      maxTokens,
    },
  };
}

export function validateSettingsPayload(
  body: unknown,
  current: ChatSettings
): { valid: boolean; error?: string; sanitized?: ChatSettings } {
  if (!body || typeof body !== 'object') {
    return { valid: false, error: 'Invalid settings payload.' };
  }
  const payload = body as Record<string, unknown>;

  const defaultProvider: ProviderId = isValidProviderId(payload.defaultProvider)
    ? payload.defaultProvider
    : current.defaultProvider;

  const rawModel = sanitizeText(payload.defaultModel, 160);
  const defaultModel =
    rawModel && /^[a-zA-Z0-9._:/-]+$/.test(rawModel)
      ? rawModel
      : PROVIDERS[defaultProvider].defaultModelId;

  const temperature =
    Math.round(
      clampNumber(payload.temperature, MIN_TEMPERATURE, MAX_TEMPERATURE, current.temperature) * 100
    ) / 100;

  const maxTokens = Math.round(
    clampNumber(payload.maxTokens, MIN_MAX_TOKENS, MAX_MAX_TOKENS, current.maxTokens)
  );

  return {
    valid: true,
    sanitized: {
      defaultProvider,
      defaultModel,
      temperature,
      maxTokens,
    },
  };
}
