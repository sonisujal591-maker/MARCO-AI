import { getProviderMeta } from '../shared/providers';
import type { ConnectionState, ProviderErrorInfo, ProviderId } from '../shared/types';

export class ProviderEngineError extends Error {
  statusCode: number;
  httpStatus: number;
  code: string;
  connectionState: ConnectionState;
  providerId: ProviderId;
  providerName: string;
  reason: string;
  suggestedSolution: string;
  providerCode?: string;
  retryAfterSeconds?: number;
  billingDetails?: string;

  constructor(
    message: string,
    statusCode: number,
    code: string,
    providerId: ProviderId,
    options: {
      httpStatus?: number;
      connectionState?: ConnectionState;
      providerName?: string;
      reason?: string;
      suggestedSolution?: string;
      providerCode?: string;
      retryAfterSeconds?: number;
      billingDetails?: string;
    } = {}
  ) {
    super(message);
    this.statusCode = statusCode;
    this.httpStatus = options.httpStatus ?? statusCode;
    this.code = code;
    this.providerId = providerId;
    this.providerName =
      options.providerName || getProviderMeta(providerId)?.name || providerId;
    this.connectionState = options.connectionState ?? 'PROVIDER_UNAVAILABLE';
    this.reason = options.reason ?? message;
    this.suggestedSolution =
      options.suggestedSolution ?? 'Verify your API key, permissions, and account status, then retry.';
    this.providerCode = options.providerCode;
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.billingDetails = options.billingDetails;
  }

  toErrorInfo(): ProviderErrorInfo {
    return {
      providerId: this.providerId,
      providerName: this.providerName,
      httpStatus: this.httpStatus,
      errorCode: this.code,
      connectionState: this.connectionState,
      reason: this.reason,
      suggestedSolution: this.suggestedSolution,
      retryAfterSeconds: this.retryAfterSeconds,
      billingDetails: this.billingDetails,
    };
  }
}

export interface UpstreamErrorParsed {
  message: string;
  code?: string;
  type?: string;
  metadataText?: string;
}

export function parseRetryAfterSeconds(
  headers?: Headers | Record<string, string | string[] | undefined> | null
): number | undefined {
  if (!headers) return undefined;
  let raw: string | undefined;
  if (typeof (headers as Headers).get === 'function') {
    raw = (headers as Headers).get('retry-after') ?? undefined;
  } else {
    const rec = headers as Record<string, string | string[] | undefined>;
    const val = rec['retry-after'] ?? rec['Retry-After'];
    raw = Array.isArray(val) ? val[0] : val;
  }
  if (!raw) return undefined;
  const trimmed = raw.trim();
  const asNum = Number(trimmed);
  if (Number.isFinite(asNum) && asNum >= 0) {
    return Math.ceil(asNum);
  }
  const asDate = Date.parse(trimmed);
  if (Number.isFinite(asDate)) {
    const diffSec = Math.ceil((asDate - Date.now()) / 1000);
    return diffSec > 0 ? diffSec : 1;
  }
  return undefined;
}

export function extractUpstreamErrorInfo(rawBody: string): UpstreamErrorParsed {
  const trimmed = (rawBody || '').trim();
  if (!trimmed) return { message: '' };

  try {
    const json = JSON.parse(trimmed) as {
      error?:
        | {
            message?: string;
            code?: string | number;
            type?: string;
            status?: string;
            metadata?: { raw?: string; provider_name?: string; [k: string]: unknown };
          }
        | string;
      message?: string;
      detail?: string;
      code?: string | number;
      type?: string;
    };

    if (json && typeof json.error === 'object' && json.error !== null) {
      const errObj = json.error;
      const metadataParts: string[] = [];
      if (errObj.metadata?.provider_name) {
        metadataParts.push(`upstream: ${String(errObj.metadata.provider_name)}`);
      }
      if (errObj.metadata?.raw) {
        metadataParts.push(String(errObj.metadata.raw));
      }
      return {
        message: typeof errObj.message === 'string' ? errObj.message.trim() : '',
        code: errObj.code !== undefined ? String(errObj.code) : errObj.status,
        type: errObj.type,
        metadataText: metadataParts.join(' · ') || undefined,
      };
    }

    if (typeof json?.error === 'string') {
      return {
        message: json.error.trim(),
        code: json.code !== undefined ? String(json.code) : undefined,
        type: json.type,
      };
    }

    return {
      message:
        (typeof json?.message === 'string' && json.message.trim()) ||
        (typeof json?.detail === 'string' && json.detail.trim()) ||
        '',
      code: json?.code !== undefined ? String(json.code) : undefined,
      type: json?.type,
    };
  } catch {
    // Also handle SDK error strings that wrap JSON inside Error.message
    const braceIdx = trimmed.indexOf('{');
    if (braceIdx > 0) {
      try {
        const inner = extractUpstreamErrorInfo(trimmed.slice(braceIdx));
        if (inner.message) return inner;
      } catch {
        // fall through
      }
    }
    return { message: trimmed.slice(0, 360) };
  }
}

function sanitizeProviderMessage(msg: string): string {
  return msg
    .replace(/sk-[a-zA-Z0-9_-]{8,}/g, 'sk-***')
    .replace(/xai-[a-zA-Z0-9_-]{8,}/g, 'xai-***')
    .replace(/AIza[a-zA-Z0-9_-]{8,}/g, 'AIza***')
    .replace(/gsk_[a-zA-Z0-9_-]{8,}/g, 'gsk_***')
    .replace(/nvapi-[a-zA-Z0-9_-]{8,}/g, 'nvapi-***')
    .replace(/csk-[a-zA-Z0-9_-]{8,}/g, 'csk-***')
    .slice(0, 360);
}

function isBillingOrCreditMessage(lowerCombined: string, lowerCode: string): boolean {
  return (
    lowerCombined.includes('free tier is not available') ||
    lowerCombined.includes('set up billing') ||
    lowerCombined.includes('upgrade to the paid tier') ||
    lowerCombined.includes('enable billing') ||
    lowerCombined.includes('billing account') ||
    lowerCombined.includes('insufficient balance') ||
    lowerCombined.includes('insufficient credit') ||
    lowerCombined.includes('insufficient_credit') ||
    lowerCombined.includes('credit balance is too low') ||
    (lowerCombined.includes('credits') &&
      (lowerCombined.includes('exhausted') ||
        lowerCombined.includes('required') ||
        lowerCombined.includes('more credits') ||
        lowerCombined.includes('zero') ||
        lowerCombined.includes('no credit'))) ||
    lowerCombined.includes('payment required') ||
    lowerCombined.includes('billing_not_active') ||
    lowerCombined.includes('billing_hard_limit_reached') ||
    lowerCombined.includes('spending limit') ||
    lowerCombined.includes('spend limit') ||
    lowerCombined.includes('prepaid') ||
    lowerCombined.includes('top up') ||
    lowerCombined.includes('add funds') ||
    lowerCombined.includes('purchase credits') ||
    lowerCode === 'insufficient_quota' ||
    lowerCode === 'billing_not_active' ||
    lowerCode === 'billing_hard_limit_reached'
  );
}

function buildBillingSolution(providerId: ProviderId, label: string): string {
  switch (providerId) {
    case 'gemini':
      return 'Enable billing on the Google Cloud project linked to this Gemini API key (or use an API key from a billing-enabled project), then reconnect.';
    case 'openrouter':
      return 'Add OpenRouter credits or raise the spending limit for this API key in your OpenRouter dashboard.';
    case 'anthropic':
      return 'Add prepaid credits or configure a payment method in Anthropic Console -> Billing.';
    case 'deepseek':
      return 'Top up your DeepSeek account balance in platform.deepseek.com before running completions.';
    case 'openai':
      return 'Add billing credits or increase your monthly usage limit in OpenAI Platform -> Billing.';
    default:
      return `Ensure billing, credits, or paid tier access is active on your ${label} account, then retry.`;
  }
}

export function parseAndMapProviderError(params: {
  providerId: ProviderId;
  providerLabel?: string;
  httpStatus: number;
  rawBody: string;
  headers?: Headers | Record<string, string | string[] | undefined> | null;
}): ProviderEngineError {
  const meta = getProviderMeta(params.providerId);
  const label = params.providerLabel || meta?.name || params.providerId;
  const parsed = extractUpstreamErrorInfo(params.rawBody);
  const cleanDetail = sanitizeProviderMessage(
    [parsed.message, parsed.metadataText].filter(Boolean).join(' — ')
  );
  const lowerCombined = `${params.rawBody} ${parsed.message} ${parsed.metadataText ?? ''}`.toLowerCase();
  const lowerCode = (parsed.code ?? parsed.type ?? '').toLowerCase();
  const retryAfterSeconds = parseRetryAfterSeconds(params.headers);
  const upstreamStatus = params.httpStatus || 502;

  // 1. Billing / Credits / Free-Tier Restriction (402, 403 free-tier/billing, 400 credit balance)
  if (
    upstreamStatus === 402 ||
    ((upstreamStatus === 403 || upstreamStatus === 400) &&
      (isBillingOrCreditMessage(lowerCombined, lowerCode) ||
        lowerCombined.includes('failed_precondition')))
  ) {
    const solution = buildBillingSolution(params.providerId, label);
    const reason =
      cleanDetail ||
      `${label} rejected generation because billing, credits, or paid-tier access is required.`;
    const fullMsg = `${label} requires billing or credits (HTTP ${upstreamStatus}): ${reason}`;

    return new ProviderEngineError(
      fullMsg,
      upstreamStatus === 400 ? 402 : upstreamStatus,
      'BILLING_REQUIRED',
      params.providerId,
      {
        httpStatus: upstreamStatus,
        connectionState: 'BILLING_REQUIRED',
        providerName: label,
        reason,
        suggestedSolution: solution,
        providerCode: parsed.code || parsed.type,
        billingDetails: reason,
      }
    );
  }

  // 2. HTTP 401 Authentication Failed (Invalid / Expired / Revoked Key)
  if (
    upstreamStatus === 401 ||
    lowerCode === 'invalid_api_key' ||
    lowerCombined.includes('api_key_invalid') ||
    lowerCombined.includes('api key not valid') ||
    lowerCombined.includes('incorrect api key') ||
    lowerCombined.includes('invalid x-api-key') ||
    lowerCombined.includes('invalid authentication credentials')
  ) {
    const reason = cleanDetail || `${label} rejected the API key as invalid, expired, or revoked.`;
    const solution = `Double-check that your ${label} API key was copied completely without extra characters and has not been revoked.`;
    const msg = `${label} authentication failed (HTTP ${upstreamStatus || 401}): ${reason}`;
    return new ProviderEngineError(msg, 401, 'AUTHENTICATION_FAILED', params.providerId, {
      httpStatus: upstreamStatus || 401,
      connectionState: 'AUTHENTICATION_FAILED',
      providerName: label,
      reason,
      suggestedSolution: solution,
      providerCode: parsed.code || parsed.type,
    });
  }

  // 3. HTTP 403 Permission Denied (non-billing)
  if (upstreamStatus === 403) {
    const reason =
      cleanDetail || `${label} denied permission for this API key, project, or region.`;
    const solution = `Check ${label} API enablement, key restrictions (IP/referrer/API scopes), organization access, or regional availability.`;
    const msg = `${label} permission denied (HTTP 403): ${reason}`;
    return new ProviderEngineError(msg, 403, 'PERMISSION_DENIED', params.providerId, {
      httpStatus: 403,
      connectionState: 'PERMISSION_DENIED',
      providerName: label,
      reason,
      suggestedSolution: solution,
      providerCode: parsed.code || parsed.type,
    });
  }

  // 4. HTTP 404 Model or Endpoint Not Found
  if (upstreamStatus === 404 || lowerCode === 'model_not_found') {
    const reason = cleanDetail || `Requested ${label} model or endpoint was not found.`;
    const solution = `Verify the selected model ID is enabled for your ${label} account or choose another discovered model.`;
    const msg = `${label} model or endpoint not found (HTTP 404): ${reason}`;
    return new ProviderEngineError(msg, 404, 'MODEL_NOT_FOUND', params.providerId, {
      httpStatus: 404,
      connectionState: 'PROVIDER_UNAVAILABLE',
      providerName: label,
      reason,
      suggestedSolution: solution,
      providerCode: parsed.code || parsed.type,
    });
  }

  // 5. HTTP 408 Request Timeout
  if (upstreamStatus === 408 || upstreamStatus === 504) {
    const reason = cleanDetail || `${label} timed out while processing the request.`;
    const solution = 'Increase the timeout setting in Sandbox or retry with a shorter prompt or faster model.';
    return new ProviderEngineError(
      `${label} request timed out (HTTP ${upstreamStatus}).`,
      upstreamStatus,
      'PROVIDER_TIMEOUT',
      params.providerId,
      {
        httpStatus: upstreamStatus,
        connectionState: 'PROVIDER_UNAVAILABLE',
        providerName: label,
        reason,
        suggestedSolution: solution,
        providerCode: parsed.code || parsed.type,
      }
    );
  }

  // 6. HTTP 413 Payload Too Large
  if (upstreamStatus === 413) {
    const reason = cleanDetail || `Request payload exceeds ${label}'s maximum context or size limit.`;
    const solution = 'Shorten your prompt, remove large attachments, or switch to a larger-context model.';
    return new ProviderEngineError(
      `${label} rejected payload as too large (HTTP 413): ${reason}`,
      413,
      'PAYLOAD_TOO_LARGE',
      params.providerId,
      {
        httpStatus: 413,
        connectionState: 'PROVIDER_UNAVAILABLE',
        providerName: label,
        reason,
        suggestedSolution: solution,
        providerCode: parsed.code || parsed.type,
      }
    );
  }

  // 7. HTTP 429 Rate Limit / Quota Exhaustion
  if (
    upstreamStatus === 429 ||
    lowerCode === 'rate_limit_exceeded' ||
    lowerCombined.includes('resource_exhausted') ||
    lowerCombined.includes('rate limit')
  ) {
    const retryNote = retryAfterSeconds
      ? ` Wait ${retryAfterSeconds}s before retrying.`
      : ' Wait briefly before retrying.';
    const billingHint = isBillingOrCreditMessage(lowerCombined, lowerCode);
    const reason = cleanDetail || `${label} rate or quota limit reached.`;
    const solution = billingHint
      ? buildBillingSolution(params.providerId, label)
      : `Reduce request frequency or switch to a higher-throughput model.${retryNote}`;
    return new ProviderEngineError(
      `${label} rate limit reached (HTTP 429): ${reason}${retryNote}`,
      429,
      'RATE_LIMITED',
      params.providerId,
      {
        httpStatus: 429,
        connectionState: 'RATE_LIMITED',
        providerName: label,
        reason,
        suggestedSolution: solution,
        providerCode: parsed.code || parsed.type,
        retryAfterSeconds,
        billingDetails: billingHint ? reason : undefined,
      }
    );
  }

  // 8. HTTP 400 Bad Request / Unsupported Parameter
  if (upstreamStatus === 400) {
    const reason = cleanDetail || `${label} rejected the request parameters.`;
    const solution = 'Check model compatibility, JSON payload structure, temperature range, and token limits.';
    return new ProviderEngineError(
      `${label} bad request (HTTP 400): ${reason}`,
      400,
      'BAD_REQUEST',
      params.providerId,
      {
        httpStatus: 400,
        connectionState: 'PROVIDER_UNAVAILABLE',
        providerName: label,
        reason,
        suggestedSolution: solution,
        providerCode: parsed.code || parsed.type,
      }
    );
  }

  // 9. HTTP 500 / 502 / 503 Upstream Availability
  const outStatus =
    upstreamStatus === 500 || upstreamStatus === 502 || upstreamStatus === 503
      ? upstreamStatus
      : 502;
  const reason = cleanDetail || `${label} returned an upstream server error (HTTP ${upstreamStatus}).`;
  const solution = `${label} is experiencing an upstream service issue. Retry shortly or switch to another connected provider.`;
  return new ProviderEngineError(
    `${label} unavailable (HTTP ${upstreamStatus}): ${reason}`,
    outStatus,
    'PROVIDER_UNAVAILABLE',
    params.providerId,
    {
      httpStatus: upstreamStatus,
      connectionState: 'PROVIDER_UNAVAILABLE',
      providerName: label,
      reason,
      suggestedSolution: solution,
      providerCode: parsed.code || parsed.type,
    }
  );
}
