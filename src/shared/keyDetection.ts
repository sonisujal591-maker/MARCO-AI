import { getProviderMeta } from './providers';
import type { ApiKeyDetectionResult, ProviderId } from './types';

const ZERO_WIDTH_AND_CONTROL_RE =
  /[\u0000-\u001F\u007F\u00A0\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g;

/**
 * Silently sanitize any pasted or typed API key:
 * - Strip zero-width, non-breaking spaces, and control characters
 * - Strip surrounding quotes (" ' ` “ ” ‘ ’)
 * - Strip leading "Bearer " (case-insensitive)
 * - Remove ALL whitespace, line breaks, and tabs
 */
export function sanitizeRawApiKey(rawKey: string): string {
  if (typeof rawKey !== 'string') return '';

  let cleaned = rawKey.replace(ZERO_WIDTH_AND_CONTROL_RE, '').trim();

  const stripQuotes = (val: string): string => {
    let next = val.trim();
    while (
      next.length >= 2 &&
      ((next.startsWith('"') && next.endsWith('"')) ||
        (next.startsWith("'") && next.endsWith("'")) ||
        (next.startsWith('`') && next.endsWith('`')) ||
        (next.startsWith('“') && next.endsWith('”')) ||
        (next.startsWith('‘') && next.endsWith('’')))
    ) {
      next = next.slice(1, -1).trim();
    }
    return next;
  };

  cleaned = stripQuotes(cleaned);
  cleaned = cleaned.replace(/^bearer\s+/i, '').trim();
  cleaned = stripQuotes(cleaned);
  cleaned = cleaned.replace(/\s+/g, '');

  return cleaned;
}

export function getProviderDetectionSpecs(providerId: ProviderId): {
  providerLabel: string;
  authMethodLabel: string;
  endpointPreview: string;
  defaultBaseUrl: string;
  defaultModelId: string;
} {
  const meta = getProviderMeta(providerId);
  const defaultModelId = meta?.defaultModelId || 'gpt-4o-mini';

  switch (providerId) {
    case 'gemini':
      return {
        providerLabel: 'Google Gemini',
        authMethodLabel: 'Authorization: Bearer',
        endpointPreview: 'https://generativelanguage.googleapis.com/v1beta/openai/models',
        defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/',
        defaultModelId,
      };
    case 'anthropic':
      return {
        providerLabel: 'Anthropic Claude',
        authMethodLabel: 'x-api-key + anthropic-version',
        endpointPreview: 'https://api.anthropic.com/v1/models',
        defaultBaseUrl: 'https://api.anthropic.com/v1',
        defaultModelId,
      };
    case 'openrouter':
      return {
        providerLabel: 'OpenRouter',
        authMethodLabel: 'Authorization: Bearer',
        endpointPreview: 'https://openrouter.ai/api/v1/models',
        defaultBaseUrl: 'https://openrouter.ai/api/v1',
        defaultModelId,
      };
    case 'groq':
      return {
        providerLabel: 'Groq',
        authMethodLabel: 'Authorization: Bearer',
        endpointPreview: 'https://api.groq.com/openai/v1/models',
        defaultBaseUrl: 'https://api.groq.com/openai/v1',
        defaultModelId,
      };
    case 'nvidia':
      return {
        providerLabel: 'NVIDIA NIM',
        authMethodLabel: 'Authorization: Bearer',
        endpointPreview: 'https://integrate.api.nvidia.com/v1/models',
        defaultBaseUrl: 'https://integrate.api.nvidia.com/v1',
        defaultModelId,
      };
    case 'cerebras':
      return {
        providerLabel: 'Cerebras',
        authMethodLabel: 'Authorization: Bearer',
        endpointPreview: 'https://api.cerebras.ai/v1/models',
        defaultBaseUrl: 'https://api.cerebras.ai/v1',
        defaultModelId,
      };
    case 'openai':
      return {
        providerLabel: 'OpenAI GPT',
        authMethodLabel: 'Authorization: Bearer',
        endpointPreview: 'https://api.openai.com/v1/models',
        defaultBaseUrl: 'https://api.openai.com/v1',
        defaultModelId,
      };
    case 'deepseek':
      return {
        providerLabel: 'DeepSeek',
        authMethodLabel: 'Authorization: Bearer',
        endpointPreview: 'https://api.deepseek.com/models',
        defaultBaseUrl: 'https://api.deepseek.com',
        defaultModelId,
      };
    case 'mistral':
      return {
        providerLabel: 'Mistral',
        authMethodLabel: 'Authorization: Bearer',
        endpointPreview: 'https://api.mistral.ai/v1/models',
        defaultBaseUrl: 'https://api.mistral.ai/v1',
        defaultModelId,
      };
    case 'xai':
      return {
        providerLabel: 'xAI Grok',
        authMethodLabel: 'Authorization: Bearer',
        endpointPreview: 'https://api.x.ai/v1/models',
        defaultBaseUrl: 'https://api.x.ai/v1',
        defaultModelId,
      };
    case 'custom':
      return {
        providerLabel: 'Custom OpenAI-Compatible',
        authMethodLabel: 'Authorization: Bearer',
        endpointPreview: 'Custom Base URL (/models)',
        defaultBaseUrl: '',
        defaultModelId: 'gpt-4o-mini',
      };
  }
}

export function detectApiKeyProvider(rawKey: string): ApiKeyDetectionResult {
  const key = sanitizeRawApiKey(rawKey);
  const trimmedLength = key.length;

  if (!key) {
    return {
      trimmedLength: 0,
      confidence: 'unknown',
      primaryProviderId: null,
      candidateProviders: [],
      providerLabel: 'Awaiting API key',
      authMethodLabel: 'Auto-detected from key format',
      endpointPreview: 'Ready to inspect key prefix',
      defaultBaseUrl: '',
      defaultModelId: '',
      reason: 'Paste an API key to detect provider, base URL, and default model.',
    };
  }

  // 1. Google Gemini: AIza...
  if (/^AIza[0-9A-Za-z_-]{8,}$/.test(key)) {
    const specs = getProviderDetectionSpecs('gemini');
    return {
      trimmedLength,
      confidence: 'high',
      primaryProviderId: 'gemini',
      candidateProviders: ['gemini'],
      ...specs,
      reason: 'Matched Google AIza key prefix.',
    };
  }

  // 2. Groq: gsk_...
  if (/^gsk_[0-9A-Za-z_-]{8,}$/.test(key)) {
    const specs = getProviderDetectionSpecs('groq');
    return {
      trimmedLength,
      confidence: 'high',
      primaryProviderId: 'groq',
      candidateProviders: ['groq'],
      ...specs,
      reason: 'Matched Groq gsk_ key prefix.',
    };
  }

  // 3. OpenRouter: sk-or-...
  if (/^sk-or-[0-9A-Za-z_-]{8,}$/.test(key)) {
    const specs = getProviderDetectionSpecs('openrouter');
    return {
      trimmedLength,
      confidence: 'high',
      primaryProviderId: 'openrouter',
      candidateProviders: ['openrouter'],
      ...specs,
      reason: 'Matched OpenRouter sk-or- key prefix.',
    };
  }

  // 4. NVIDIA NIM: nvapi-...
  if (/^nvapi-[0-9A-Za-z_-]{8,}$/.test(key)) {
    const specs = getProviderDetectionSpecs('nvidia');
    return {
      trimmedLength,
      confidence: 'high',
      primaryProviderId: 'nvidia',
      candidateProviders: ['nvidia'],
      ...specs,
      reason: 'Matched NVIDIA NIM nvapi- key prefix.',
    };
  }

  // 5. Cerebras: csk-...
  if (/^csk-[0-9A-Za-z_-]{8,}$/.test(key)) {
    const specs = getProviderDetectionSpecs('cerebras');
    return {
      trimmedLength,
      confidence: 'high',
      primaryProviderId: 'cerebras',
      candidateProviders: ['cerebras'],
      ...specs,
      reason: 'Matched Cerebras csk- key prefix.',
    };
  }

  // 6. Anthropic Claude: sk-ant-...
  if (/^sk-ant-[0-9A-Za-z_-]{8,}$/.test(key)) {
    const specs = getProviderDetectionSpecs('anthropic');
    return {
      trimmedLength,
      confidence: 'high',
      primaryProviderId: 'anthropic',
      candidateProviders: ['anthropic'],
      ...specs,
      reason: 'Matched Anthropic sk-ant- key prefix.',
    };
  }

  // 7. xAI Grok: xai-...
  if (/^xai-[0-9A-Za-z_-]{8,}$/.test(key)) {
    const specs = getProviderDetectionSpecs('xai');
    return {
      trimmedLength,
      confidence: 'high',
      primaryProviderId: 'xai',
      candidateProviders: ['xai'],
      ...specs,
      reason: 'Matched xAI Grok xai- key prefix.',
    };
  }

  // 8. OpenAI modern project/service keys: sk-proj-..., sk-svcacct-..., sk-None-...
  if (/^sk-(?:proj|svcacct|None)-[0-9A-Za-z_-]{8,}$/.test(key)) {
    const specs = getProviderDetectionSpecs('openai');
    return {
      trimmedLength,
      confidence: 'high',
      primaryProviderId: 'openai',
      candidateProviders: ['openai'],
      ...specs,
      reason: 'Matched OpenAI sk- key prefix.',
    };
  }

  // 9. Standard sk-... keys -> OpenAI primary (with DeepSeek / custom candidates)
  if (/^sk-[0-9a-fA-F]{28,64}$/.test(key)) {
    const specs = getProviderDetectionSpecs('openai');
    return {
      trimmedLength,
      confidence: 'ambiguous',
      primaryProviderId: 'openai',
      candidateProviders: ['openai', 'deepseek', 'custom'],
      ...specs,
      reason: 'Detected sk- key (OpenAI primary; DeepSeek / custom also supported).',
    };
  }

  if (/^sk-[0-9A-Za-z_-]{8,}$/.test(key)) {
    const specs = getProviderDetectionSpecs('openai');
    return {
      trimmedLength,
      confidence: 'high',
      primaryProviderId: 'openai',
      candidateProviders: ['openai', 'deepseek', 'custom'],
      ...specs,
      reason: 'Matched OpenAI sk- key prefix.',
    };
  }

  // 10. Mistral keys are commonly 32 alphanumeric chars without a fixed prefix
  if (/^[0-9A-Za-z]{32}$/.test(key)) {
    const specs = getProviderDetectionSpecs('mistral');
    return {
      trimmedLength,
      confidence: 'ambiguous',
      primaryProviderId: 'mistral',
      candidateProviders: ['mistral', 'custom'],
      ...specs,
      reason: '32-character alphanumeric token matches Mistral or a custom Bearer endpoint.',
    };
  }

  // 11. Anything else -> Custom OpenAI-compatible
  const specs = getProviderDetectionSpecs('custom');
  return {
    trimmedLength,
    confidence: 'unknown',
    primaryProviderId: 'custom',
    candidateProviders: ['custom', 'mistral'],
    ...specs,
    reason: 'Custom OpenAI-compatible key detected. Enter your Base URL to verify.',
  };
}
