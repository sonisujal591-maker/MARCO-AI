import type {
  ClassifiedModel,
  IntegrationKeyId,
  LlmProviderId,
  RateLimitCause,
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
      type: 'retry';
      attempt: number;
      maxRetries: number;
      waitMs: number;
      retryAfterSeconds?: number;
      message: string;
    }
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
  onRetry?: (info: {
    attempt: number;
    maxRetries: number;
    waitMs: number;
    retryAfterSeconds?: number;
    message: string;
  }) => void;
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
  readonly rateLimitCause?: RateLimitCause;
  readonly retryAfterSeconds?: number;
  readonly retryAttempts?: number;
  readonly providerMessage?: string;

  constructor(
    message: string,
    opts: {
      code: string;
      providerId?: IntegrationKeyId;
      statusCode?: number;
      runtimeHideReason?: string;
      rateLimitCause?: RateLimitCause;
      retryAfterSeconds?: number;
      retryAttempts?: number;
      providerMessage?: string;
    }
  ) {
    super(message);
    this.name = 'ProviderFriendlyError';
    this.code = opts.code;
    this.providerId = opts.providerId ?? 'openrouter';
    this.statusCode = opts.statusCode ?? 502;
    this.runtimeHideReason = opts.runtimeHideReason;
    this.rateLimitCause = opts.rateLimitCause;
    this.retryAfterSeconds = opts.retryAfterSeconds;
    this.retryAttempts = opts.retryAttempts;
    this.providerMessage = opts.providerMessage;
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

interface ParsedProviderErrorPayload {
  message: string;
  code: string;
  type: string;
  statusText: string;
  details: Array<Record<string, unknown>>;
}

export function parseProviderErrorPayload(
  rawBody: string,
  apiKeyToRedact?: string
): ParsedProviderErrorPayload {
  let parsed: unknown = null;
  try {
    parsed = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    parsed = null;
  }

  const root = Array.isArray(parsed) ? (parsed[0] as Record<string, unknown> | undefined) : (parsed as Record<string, unknown> | null);
  const errObj =
    root && typeof root.error === 'object' && root.error !== null
      ? (root.error as Record<string, unknown>)
      : root || {};

  const rawMsg =
    (typeof errObj.message === 'string' && errObj.message) ||
    (typeof root?.message === 'string' && root.message) ||
    (typeof root?.detail === 'string' && root.detail) ||
    '';

  const message = sanitizeSecretText(rawMsg.trim(), apiKeyToRedact).slice(0, 320);
  const code = typeof errObj.code === 'string' || typeof errObj.code === 'number' ? String(errObj.code) : '';
  const type = typeof errObj.type === 'string' ? errObj.type : '';
  const statusText = typeof errObj.status === 'string' ? errObj.status : '';
  const details = Array.isArray(errObj.details)
    ? (errObj.details.filter((d) => typeof d === 'object' && d !== null) as Array<Record<string, unknown>>)
    : [];

  return { message, code, type, statusText, details };
}

function parseDurationToSeconds(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const numOnly = Number(trimmed);
  if (Number.isFinite(numOnly) && numOnly >= 0) {
    return Math.ceil(numOnly);
  }
  const msMatch = /^(\d+(?:\.\d+)?)\s*ms$/i.exec(trimmed);
  if (msMatch) {
    return Math.max(1, Math.ceil(Number(msMatch[1]) / 1000));
  }
  const secMatch = /^(\d+(?:\.\d+)?)\s*s$/i.exec(trimmed);
  if (secMatch) {
    return Math.max(1, Math.ceil(Number(secMatch[1])));
  }
  const minSecMatch = /^(?:(\d+)m)?\s*(\d+(?:\.\d+)?)s$/i.exec(trimmed);
  if (minSecMatch) {
    const mins = Number(minSecMatch[1] || '0');
    const secs = Number(minSecMatch[2] || '0');
    return Math.max(1, Math.ceil(mins * 60 + secs));
  }
  return undefined;
}

export function parseRetryAfterSeconds(
  headers: Headers | Record<string, string | undefined> | undefined,
  rawBody: string
): number | undefined {
  const getHeader = (name: string): string | undefined => {
    if (!headers) return undefined;
    if (typeof (headers as Headers).get === 'function') {
      return (headers as Headers).get(name) ?? undefined;
    }
    const lower = name.toLowerCase();
    for (const [k, v] of Object.entries(headers as Record<string, string | undefined>)) {
      if (k.toLowerCase() === lower) return v;
    }
    return undefined;
  };

  const retryAfter = getHeader('retry-after');
  if (retryAfter) {
    const numeric = Number(retryAfter.trim());
    if (Number.isFinite(numeric) && numeric >= 0) {
      return Math.ceil(numeric);
    }
    const parsedDate = Date.parse(retryAfter);
    if (Number.isFinite(parsedDate)) {
      const diffSec = Math.ceil((parsedDate - Date.now()) / 1000);
      if (diffSec >= 0) return diffSec;
    }
  }

  const resetHeaders = [
    getHeader('x-ratelimit-reset-requests'),
    getHeader('x-ratelimit-reset-tokens'),
    getHeader('anthropic-ratelimit-requests-reset'),
    getHeader('anthropic-ratelimit-tokens-reset'),
  ];
  for (const val of resetHeaders) {
    if (!val) continue;
    const sec = parseDurationToSeconds(val);
    if (sec !== undefined) return sec;
    const isoMs = Date.parse(val);
    if (Number.isFinite(isoMs)) {
      const diffSec = Math.ceil((isoMs - Date.now()) / 1000);
      if (diffSec > 0 && diffSec <= 3600) return diffSec;
    }
  }

  const parsed = parseProviderErrorPayload(rawBody);
  for (const d of parsed.details) {
    if (typeof d.retryDelay === 'string') {
      const sec = parseDurationToSeconds(d.retryDelay);
      if (sec !== undefined) return sec;
    }
  }

  const text = parsed.message || rawBody;
  const tryAgainMatch =
    /(?:try again in|retry in|retry after)\s+(\d+m\s*\d+(?:\.\d+)?s|\d+(?:\.\d+)?\s*(?:ms|s|seconds?))/i.exec(
      text
    );
  if (tryAgainMatch) {
    return parseDurationToSeconds(tryAgainMatch[1].replace(/seconds?/i, 's'));
  }

  return undefined;
}

export interface Http429Analysis {
  cause: RateLimitCause;
  retryable: boolean;
  retryAfterSeconds?: number;
  providerMessage?: string;
  recognized: boolean;
  error: ProviderFriendlyError;
}

export function analyzeHttp429Response(opts: {
  providerId: LlmProviderId;
  providerName: string;
  status: number;
  headers?: Headers | Record<string, string | undefined>;
  rawBody: string;
  apiKeyToRedact?: string;
}): Http429Analysis {
  const { providerId, providerName, status, headers, rawBody, apiKeyToRedact } = opts;
  const parsed = parseProviderErrorPayload(rawBody, apiKeyToRedact);
  const retryAfterSeconds = parseRetryAfterSeconds(headers, rawBody);
  const combined = `${parsed.code} ${parsed.type} ${parsed.statusText} ${parsed.message}`.toLowerCase();

  let hasZeroQuotaViolation = /\blimit\s*:\s*0\b/i.test(parsed.message);
  let hasDailyQuotaMetric = /perday|per_day|daily/i.test(parsed.message);
  let hasMinuteQuotaMetric = /perminute|per_minute|rpm|tpm/i.test(parsed.message);

  for (const detail of parsed.details) {
    const violations = Array.isArray(detail.violations)
      ? (detail.violations as Array<Record<string, unknown>>)
      : [];
    for (const v of violations) {
      const metric = String(v.quotaMetric || v.quotaId || '').toLowerCase();
      const val = String(v.quotaValue ?? '');
      if (val === '0') hasZeroQuotaViolation = true;
      if (metric.includes('perday') || metric.includes('per_day') || metric.includes('daily')) {
        hasDailyQuotaMetric = true;
      }
      if (metric.includes('perminute') || metric.includes('per_minute')) {
        hasMinuteQuotaMetric = true;
      }
    }
  }

  const isCredits =
    status === 402 ||
    parsed.code.toLowerCase() === 'insufficient_credits' ||
    /(credit balance is too low|insufficient[_ ]credits|out of credits|more credits|can only afford|add credit|billing.*limit|spending limit|hard limit|prepaid balance)/i.test(
      combined
    );

  const isZeroOrRestricted =
    hasZeroQuotaViolation ||
    /(organization has been restricted|account.*restricted|not available on free tier|tier restriction|region not supported|requires billing|enable billing)/i.test(
      combined
    );

  const isQuotaExhausted =
    parsed.code.toLowerCase() === 'insufficient_quota' ||
    parsed.type.toLowerCase() === 'insufficient_quota' ||
    hasDailyQuotaMetric ||
    /(exceeded your current quota|insufficient[_ ]quota|quota exhausted|daily limit|free-models-per-day|monthly quota|check your plan and billing)/i.test(
      combined
    );

  const isRateLimit =
    parsed.code.toLowerCase() === 'rate_limit_exceeded' ||
    parsed.type.toLowerCase() === 'rate_limit_error' ||
    parsed.type.toLowerCase() === 'requests' ||
    parsed.type.toLowerCase() === 'tokens' ||
    parsed.statusText.toUpperCase() === 'RESOURCE_EXHAUSTED' ||
    hasMinuteQuotaMetric ||
    retryAfterSeconds !== undefined ||
    /(rate limit|rate_limit|requests per min|tokens per min|too many requests|rpm|tpm|free-models-per-min|temporarily rate-limited|try again in)/i.test(
      combined
    );

  const safeProviderDetail =
    parsed.message && (isCredits || isZeroOrRestricted || isQuotaExhausted || isRateLimit)
      ? parsed.message
      : undefined;

  if (isCredits) {
    const msg = `${providerName} credits are exhausted. Add billing credits in your ${providerName} account or manually select another connected provider/model. Your API key remains saved.${
      safeProviderDetail ? ` Provider detail: ${safeProviderDetail}` : ''
    }`;
    return {
      cause: 'credits_exhausted',
      retryable: false,
      retryAfterSeconds,
      providerMessage: safeProviderDetail,
      recognized: true,
      error: new ProviderFriendlyError(msg, {
        code: 'PROVIDER_CREDITS_EXHAUSTED',
        providerId,
        statusCode: status === 402 ? 402 : 429,
        rateLimitCause: 'credits_exhausted',
        retryAfterSeconds,
        providerMessage: safeProviderDetail,
      }),
    };
  }

  if (isZeroOrRestricted) {
    const msg = `${providerName} restricted this model (free-tier quota is 0 or billing/tier access is required). Your API key remains connected — manually select another model supported by your account or enable billing.${
      safeProviderDetail ? ` Provider detail: ${safeProviderDetail}` : ''
    }`;
    return {
      cause: 'provider_restriction',
      retryable: false,
      retryAfterSeconds,
      providerMessage: safeProviderDetail,
      recognized: true,
      error: new ProviderFriendlyError(msg, {
        code: 'PROVIDER_RESTRICTED',
        providerId,
        statusCode: 429,
        rateLimitCause: 'provider_restriction',
        retryAfterSeconds,
        providerMessage: safeProviderDetail,
      }),
    };
  }

  if (isQuotaExhausted) {
    const msg = `${providerName} API quota is exhausted for this model or plan. Your API key remains saved — manually select another model supported by your account or check your ${providerName} billing/quota.${
      safeProviderDetail ? ` Provider detail: ${safeProviderDetail}` : ''
    }`;
    return {
      cause: 'quota_exhausted',
      retryable: false,
      retryAfterSeconds,
      providerMessage: safeProviderDetail,
      recognized: true,
      error: new ProviderFriendlyError(msg, {
        code: 'PROVIDER_QUOTA_EXHAUSTED',
        providerId,
        statusCode: 429,
        rateLimitCause: 'quota_exhausted',
        retryAfterSeconds,
        providerMessage: safeProviderDetail,
      }),
    };
  }

  if (isRateLimit) {
    const waitNote = retryAfterSeconds
      ? ` Wait ${retryAfterSeconds}s (Retry-After) and retry, or manually choose another model.`
      : ' Wait a moment and retry, or manually choose another model.';
    const msg = `${providerName} rate limit reached (HTTP 429).${waitNote}${
      safeProviderDetail ? ` Provider detail: ${safeProviderDetail}` : ''
    }`;
    return {
      cause: 'rate_limit',
      retryable: true,
      retryAfterSeconds,
      providerMessage: safeProviderDetail,
      recognized: true,
      error: new ProviderFriendlyError(msg, {
        code: 'PROVIDER_RATE_LIMITED',
        providerId,
        statusCode: 429,
        rateLimitCause: 'rate_limit',
        retryAfterSeconds,
        providerMessage: safeProviderDetail,
      }),
    };
  }

  // Generic unrecognized 429 payload (preserves safe redaction without exposing unknown raw body)
  return {
    cause: 'rate_limit',
    retryable: true,
    retryAfterSeconds,
    recognized: false,
    error: new ProviderFriendlyError(
      'Rate limit or credit limit reached for this provider. Try another model or add credit.',
      {
        code: 'PROVIDER_RATE_LIMITED',
        providerId,
        statusCode: 429,
        rateLimitCause: 'rate_limit',
        retryAfterSeconds,
      }
    ),
  };
}

export function inferSseErrorStatus(errObj?: Record<string, unknown>): number {
  if (!errObj) return 400;
  if (typeof errObj.code === 'number' && errObj.code >= 400 && errObj.code < 600) {
    return errObj.code;
  }
  const codeStr = typeof errObj.code === 'string' ? errObj.code.toLowerCase() : '';
  const typeStr = typeof errObj.type === 'string' ? errObj.type.toLowerCase() : '';
  const statusStr = typeof errObj.status === 'string' ? errObj.status.toUpperCase() : '';
  if (
    statusStr === 'RESOURCE_EXHAUSTED' ||
    codeStr === 'rate_limit_exceeded' ||
    codeStr === 'insufficient_quota' ||
    typeStr === 'rate_limit_error' ||
    typeStr === 'insufficient_quota'
  ) {
    return 429;
  }
  if (codeStr === 'insufficient_credits') return 402;
  if (typeStr === 'overloaded_error' || statusStr === 'UNAVAILABLE') return 529;
  if (typeStr === 'authentication_error' || codeStr === 'invalid_api_key') return 401;
  return 400;
}

export function toFriendlyProviderError(
  providerId: LlmProviderId,
  providerName: string,
  status: number,
  rawBody: string,
  headers?: Headers | Record<string, string | undefined>,
  apiKeyToRedact?: string
): ProviderFriendlyError {
  const parsed = parseProviderErrorPayload(rawBody, apiKeyToRedact);
  const safeDetail =
    parsed.message && parsed.message !== 'INTERNAL_SECRET_RAW_JSON_TRACE'
      ? parsed.message
      : undefined;
  const combinedText = `${parsed.code} ${parsed.type} ${parsed.statusText} ${parsed.message}`.toLowerCase();
  const detailReasons = parsed.details
    .map((d) => String(d.reason || ''))
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (status === 401) {
    return new ProviderFriendlyError(
      'API key is invalid or has no access. Check it in Settings.',
      {
        code: 'PROVIDER_AUTH_FAILED',
        providerId,
        statusCode: 401,
        ...(safeDetail ? { providerMessage: safeDetail } : {}),
      }
    );
  }
  if (status === 403) {
    if (
      /(api_key_service_blocked|api_key_http_referrer_blocked|api_key_ip_address_blocked|api_key_android_app_blocked|api_key_ios_app_blocked)/i.test(
        `${combinedText} ${detailReasons}`
      ) ||
      /(referer|referrer|ip address|blocked|api key.*restrict|service.*disabled|has not been used in project)/i.test(
        combinedText
      )
    ) {
      return new ProviderFriendlyError(
        `${providerName} API key is restricted or the API is not enabled for this key (HTTP 403). Check your key restrictions in Google AI Studio / Cloud Console.${
          safeDetail ? ` Provider detail: ${safeDetail}` : ''
        }`,
        {
          code: 'API_KEY_RESTRICTED',
          providerId,
          statusCode: 403,
          rateLimitCause: 'provider_restriction',
          ...(safeDetail ? { providerMessage: safeDetail } : {}),
        }
      );
    }
    if (/(region|country|territory|permission|tier|billing|quota|not enabled|location)/i.test(combinedText)) {
      return new ProviderFriendlyError(
        `${providerName} denied access to this model or feature (HTTP 403). Your API key remains saved — check model permissions or select another model.${
          safeDetail ? ` Provider detail: ${safeDetail}` : ''
        }`,
        {
          code: 'PROVIDER_RESTRICTED',
          providerId,
          statusCode: 403,
          rateLimitCause: 'provider_restriction',
          ...(safeDetail ? { providerMessage: safeDetail } : {}),
        }
      );
    }
    return new ProviderFriendlyError(
      'API key is invalid or has no access. Check it in Settings.',
      {
        code: 'PROVIDER_AUTH_FAILED',
        providerId,
        statusCode: 403,
        ...(safeDetail ? { providerMessage: safeDetail } : {}),
      }
    );
  }
  if (status === 402 || status === 429) {
    return analyzeHttp429Response({
      providerId,
      providerName,
      status,
      headers,
      rawBody,
      apiKeyToRedact,
    }).error;
  }
  if (status === 404) {
    return new ProviderFriendlyError(
      'This model is not available for your key. Pick another model.',
      {
        code: 'MODEL_NOT_FOUND',
        providerId,
        statusCode: 404,
        ...(safeDetail ? { providerMessage: safeDetail } : {}),
      }
    );
  }
  if (isUnsupportedChatModelMessage(rawBody)) {
    return new ProviderFriendlyError(
      `This model is not available for chat. Pick another model.${
        safeDetail ? ` Provider detail: ${safeDetail}` : ''
      }`,
      {
        code: 'MODEL_UNSUPPORTED',
        providerId,
        statusCode: 400,
        runtimeHideReason: 'Not supported for chat completions',
        ...(safeDetail ? { providerMessage: safeDetail } : {}),
      }
    );
  }
  if (isNonStreamingErrorMessage(rawBody)) {
    return new ProviderFriendlyError(
      `This model does not support streaming requests. Pick another model.${
        safeDetail ? ` Provider detail: ${safeDetail}` : ''
      }`,
      {
        code: 'MODEL_NO_STREAMING',
        providerId,
        statusCode: 400,
        runtimeHideReason: 'Does not support streaming',
        ...(safeDetail ? { providerMessage: safeDetail } : {}),
      }
    );
  }
  if (status === 400) {
    if (
      /(api_key_invalid|invalid_api_key|api key not valid|api key expired)/i.test(
        `${combinedText} ${detailReasons}`
      )
    ) {
      return new ProviderFriendlyError(
        `API key is invalid or rejected by ${providerName}. Check it in Settings.${
          safeDetail ? ` Provider detail: ${safeDetail}` : ''
        }`,
        {
          code: 'PROVIDER_AUTH_FAILED',
          providerId,
          statusCode: 401,
          ...(safeDetail ? { providerMessage: safeDetail } : {}),
        }
      );
    }
    if (
      /(not supported for generatecontent|unsupported.*method|does not support.*generatecontent|supportedgenerationmethods)/i.test(
        combinedText
      )
    ) {
      return new ProviderFriendlyError(
        `This model does not support generateContent chat generation (HTTP 400). Select another verified chat model.${
          safeDetail ? ` Provider detail: ${safeDetail}` : ''
        }`,
        {
          code: 'UNSUPPORTED_METHOD',
          providerId,
          statusCode: 400,
          runtimeHideReason: 'Unsupported generation method',
          ...(safeDetail ? { providerMessage: safeDetail } : {}),
        }
      );
    }
    if (
      /(unexpected model name|invalid model|model.*not found|models\/.*is not found|unknown model)/i.test(
        combinedText
      )
    ) {
      return new ProviderFriendlyError(
        `Invalid or unavailable model ID for ${providerName} (HTTP 400). Select a verified model.${
          safeDetail ? ` Provider detail: ${safeDetail}` : ''
        }`,
        {
          code: 'INVALID_MODEL_ID',
          providerId,
          statusCode: 400,
          ...(safeDetail ? { providerMessage: safeDetail } : {}),
        }
      );
    }
    if (
      parsed.statusText.toUpperCase() === 'INVALID_ARGUMENT' ||
      /(developer instruction is not enabled|system_instruction|generation_config|max_output_tokens|maxoutputtokens|temperature|top_p|contents|parts)/i.test(
        combinedText
      )
    ) {
      return new ProviderFriendlyError(
        `${providerName} rejected the request parameters (HTTP 400). Try switching models or adjusting generation settings.${
          safeDetail ? ` Provider detail: ${safeDetail}` : ''
        }`,
        {
          code: 'INVALID_PARAMETERS',
          providerId,
          statusCode: 400,
          ...(safeDetail ? { providerMessage: safeDetail } : {}),
        }
      );
    }
    return new ProviderFriendlyError(
      `This model could not process that request (HTTP 400). Try switching models or shortening your prompt.${
        safeDetail ? ` Provider detail: ${safeDetail}` : ''
      }`,
      {
        code: 'PROVIDER_BAD_REQUEST',
        providerId,
        statusCode: 400,
        ...(safeDetail ? { providerMessage: safeDetail } : {}),
      }
    );
  }
  if (status === 503 || status === 529) {
    return new ProviderFriendlyError(
      `${providerName} servers are temporarily overloaded (HTTP ${status}). Retry in a moment or select another model.`,
      {
        code: 'PROVIDER_OVERLOADED',
        providerId,
        statusCode: status,
        ...(safeDetail ? { providerMessage: safeDetail } : {}),
      }
    );
  }
  return new ProviderFriendlyError('Could not reach the provider. Retry in a moment.', {
    code: 'PROVIDER_UNAVAILABLE',
    providerId,
    statusCode: 502,
    ...(safeDetail ? { providerMessage: safeDetail } : {}),
  });
}

export function toFriendlyNetworkError(providerId: LlmProviderId): ProviderFriendlyError {
  return new ProviderFriendlyError('Could not reach the provider. Retry in a moment.', {
    code: 'PROVIDER_NETWORK_ERROR',
    providerId,
    statusCode: 502,
  });
}

export async function waitWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return;
  if (signal?.aborted) throw new Error('ABORTED');
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('ABORTED'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export interface ControlledRetryOptions {
  providerId: LlmProviderId;
  providerName: string;
  apiKey?: string;
  doFetch: () => Promise<Response>;
  signal?: AbortSignal;
  didTimeout?: () => boolean;
  maxRetries?: number;
  maxSingleWaitMs?: number;
}

function getRetryBackoffBaseMs(): number {
  const raw = Number(process.env.MARCO_RETRY_BASE_MS || '800');
  if (Number.isFinite(raw) && raw >= 5) return Math.min(raw, 5000);
  return 800;
}

export type ControlledRetryYield =
  | {
      type: 'retry';
      attempt: number;
      maxRetries: number;
      waitMs: number;
      retryAfterSeconds?: number;
      message: string;
    }
  | { type: 'response'; response: Response; retryAttempts: number }
  | { type: 'raw_error'; status: number; rawBody: string; headers: Headers; retryAttempts: number };

/**
 * Executes an upstream provider request with controlled exponential backoff and strict Retry-After compliance.
 * - Strictly caps retries (default max 2 retries = 3 total attempts) to prevent unlimited automatic retries.
 * - Never retries billing/credits/quota/restriction errors (402, insufficient_quota, limit: 0, daily quota).
 * - Respects Retry-After: if wait exceeds maxSingleWaitMs (10s), aborts immediately with exact Retry-After info instead of retrying early or stalling indefinitely.
 */
export async function* streamWithControlledRetry(
  opts: ControlledRetryOptions
): AsyncGenerator<ControlledRetryYield> {
  const maxRetries = Math.max(0, Math.min(opts.maxRetries ?? 2, 3));
  const maxSingleWaitMs = opts.maxSingleWaitMs ?? 10_000;
  const baseMs = getRetryBackoffBaseMs();

  let retriesUsed = 0;

  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    let res: Response;
    try {
      res = await opts.doFetch();
    } catch (err) {
      if (opts.signal?.aborted && !opts.didTimeout?.()) {
        throw err;
      }
      throw toFriendlyNetworkError(opts.providerId);
    }

    if (res.ok) {
      yield { type: 'response', response: res, retryAttempts: retriesUsed };
      return;
    }

    const rawBody = await res.text().catch(() => '');

    if (res.status === 429) {
      const analysis = analyzeHttp429Response({
        providerId: opts.providerId,
        providerName: opts.providerName,
        status: res.status,
        headers: res.headers,
        rawBody,
        apiKeyToRedact: opts.apiKey,
      });

      if (!analysis.retryable) {
        throw analysis.error;
      }

      const retryAfterMs =
        analysis.retryAfterSeconds !== undefined ? analysis.retryAfterSeconds * 1000 : 0;

      if (retryAfterMs > maxSingleWaitMs) {
        throw new ProviderFriendlyError(
          `${opts.providerName} rate limit reached. Provider Retry-After header requires waiting ${analysis.retryAfterSeconds}s — please wait ${analysis.retryAfterSeconds}s and retry, or manually select another model.${
            analysis.providerMessage ? ` Provider detail: ${analysis.providerMessage}` : ''
          }`,
          {
            code: 'PROVIDER_RATE_LIMITED',
            providerId: opts.providerId,
            statusCode: 429,
            rateLimitCause: 'rate_limit',
            retryAfterSeconds: analysis.retryAfterSeconds,
            retryAttempts: retriesUsed,
            providerMessage: analysis.providerMessage,
          }
        );
      }

      if (attempt <= maxRetries) {
        const expMs = baseMs * Math.pow(2, attempt - 1);
        const jitterMs = Math.min(150, Math.floor(baseMs * 0.2));
        const waitMs = Math.max(expMs + jitterMs, retryAfterMs);
        const waitSecLabel = Math.max(1, Math.ceil(waitMs / 1000));
        retriesUsed++;

        yield {
          type: 'retry',
          attempt,
          maxRetries,
          waitMs,
          retryAfterSeconds: analysis.retryAfterSeconds,
          message: analysis.retryAfterSeconds
            ? `${opts.providerName} rate limit (HTTP 429). Respecting Retry-After (${analysis.retryAfterSeconds}s) — controlled retry ${attempt}/${maxRetries}...`
            : `${opts.providerName} rate limit (HTTP 429). Waiting ${waitSecLabel}s (exponential backoff) — controlled retry ${attempt}/${maxRetries}...`,
        };

        await waitWithAbort(waitMs, opts.signal);
        continue;
      }

      // Final attempt failed with retryable 429
      if (!analysis.recognized) {
        throw analysis.error;
      }
      const finalMsg = `${opts.providerName} rate limit still active after ${retriesUsed} controlled ${
        retriesUsed === 1 ? 'retry' : 'retries'
      }.${
        analysis.retryAfterSeconds
          ? ` Retry-After: ${analysis.retryAfterSeconds}s.`
          : ''
      } Please wait a moment and try again, or manually select another model.${
        analysis.providerMessage ? ` Provider detail: ${analysis.providerMessage}` : ''
      }`;

      throw new ProviderFriendlyError(finalMsg, {
        code: 'PROVIDER_RATE_LIMITED',
        providerId: opts.providerId,
        statusCode: 429,
        rateLimitCause: 'rate_limit',
        retryAfterSeconds: analysis.retryAfterSeconds,
        retryAttempts: retriesUsed,
        providerMessage: analysis.providerMessage,
      });
    }

    if ((res.status === 503 || res.status === 529) && attempt <= maxRetries) {
      const waitMs = baseMs * Math.pow(2, attempt - 1);
      retriesUsed++;
      yield {
        type: 'retry',
        attempt,
        maxRetries,
        waitMs,
        message: `${opts.providerName} temporarily overloaded (HTTP ${res.status}). Controlled retry ${attempt}/${maxRetries}...`,
      };
      await waitWithAbort(waitMs, opts.signal);
      continue;
    }

    yield { type: 'raw_error', status: res.status, rawBody, headers: res.headers, retryAttempts: retriesUsed };
    return;
  }
}

export async function fetchOnceWithControlledRetry(
  opts: ControlledRetryOptions
): Promise<{ response: Response; retryAttempts: number } | { status: number; rawBody: string; headers: Headers; retryAttempts: number }> {
  for await (const step of streamWithControlledRetry(opts)) {
    if (step.type === 'response') {
      return { response: step.response, retryAttempts: step.retryAttempts };
    }
    if (step.type === 'raw_error') {
      return {
        status: step.status,
        rawBody: step.rawBody,
        headers: step.headers,
        retryAttempts: step.retryAttempts,
      };
    }
  }
  throw toFriendlyNetworkError(opts.providerId);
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
  opts: Pick<StreamChatOptions, 'onText' | 'onReasoning' | 'onRetry'>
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
    } else if (ev.type === 'retry') {
      opts.onRetry?.({
        attempt: ev.attempt,
        maxRetries: ev.maxRetries,
        waitMs: ev.waitMs,
        retryAfterSeconds: ev.retryAfterSeconds,
        message: ev.message,
      });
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
  timeoutMs = 70_000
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
