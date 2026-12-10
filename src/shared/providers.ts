import type { ModelMetadata, ProviderId, ProviderMetadata } from './types';

export const AI_PROVIDERS: ProviderMetadata[] = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    shortName: 'Gemini',
    description: 'Google multimodal and reasoning models via Gemini OpenAI-compatible & native endpoints.',
    keyPlaceholder: 'AIza...',
    docsUrl: 'https://aistudio.google.com/apikey',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    defaultModelId: 'gemini-2.5-flash',
    models: [
      {
        id: 'gemini-2.5-flash',
        providerId: 'gemini',
        label: 'Gemini 2.5 Flash',
        tier: 'fast',
        tierNote: 'Fast · High-throughput reasoning, coding, and multimodal PDF analysis',
        contextWindow: 1000000,
        maxOutputTokensLimit: 8192,
        supportsStreaming: true,
        supportsTemperature: true,
        supportsSystemPrompt: true,
        supportsPdf: true,
        supportsImageOutput: false,
      },
      {
        id: 'gemini-2.5-pro',
        providerId: 'gemini',
        label: 'Gemini 2.5 Pro',
        tier: 'quality',
        tierNote: 'Quality · Deep reasoning, complex coding, and long-context analysis',
        contextWindow: 1000000,
        maxOutputTokensLimit: 8192,
        supportsStreaming: true,
        supportsTemperature: true,
        supportsSystemPrompt: true,
        supportsPdf: true,
        supportsImageOutput: false,
      },
      {
        id: 'gemini-3.1-flash-lite-image',
        providerId: 'gemini',
        label: 'Gemini 3.1 Flash-Lite Image',
        tier: 'image',
        tierNote: 'Image · Visual generation (requires billing-enabled paid Gemini key)',
        contextWindow: 32768,
        maxOutputTokensLimit: 2048,
        supportsStreaming: false,
        supportsTemperature: false,
        supportsSystemPrompt: false,
        supportsPdf: false,
        supportsImageOutput: true,
      },
    ],
  },
  {
    id: 'anthropic',
    name: 'Anthropic Claude',
    shortName: 'Claude',
    description: 'Claude models engineered for nuanced writing, analysis, and code.',
    keyPlaceholder: 'sk-ant-...',
    docsUrl: 'https://docs.anthropic.com',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    defaultModelId: 'claude-sonnet-4-5-20250929',
    models: [
      {
        id: 'claude-sonnet-4-5-20250929',
        providerId: 'anthropic',
        label: 'Claude Sonnet 4.5',
        tier: 'quality',
        tierNote: 'Quality · Ideal balance of intelligence, coding, and writing polish',
        contextWindow: 200000,
        maxOutputTokensLimit: 8192,
        supportsStreaming: true,
        supportsTemperature: true,
        supportsSystemPrompt: true,
        supportsPdf: false,
        supportsImageOutput: false,
      },
      {
        id: 'claude-haiku-4-5-20251001',
        providerId: 'anthropic',
        label: 'Claude Haiku 4.5',
        tier: 'fast',
        tierNote: 'Fast · Near-instant responses for drafts, chat, and summaries',
        contextWindow: 200000,
        maxOutputTokensLimit: 8192,
        supportsStreaming: true,
        supportsTemperature: true,
        supportsSystemPrompt: true,
        supportsPdf: false,
        supportsImageOutput: false,
      },
      {
        id: 'claude-opus-4-1-20250805',
        providerId: 'anthropic',
        label: 'Claude Opus 4.1',
        tier: 'quality',
        tierNote: 'Quality · Deep complex reasoning and architectural synthesis',
        contextWindow: 200000,
        maxOutputTokensLimit: 8192,
        supportsStreaming: true,
        supportsTemperature: true,
        supportsSystemPrompt: true,
        supportsPdf: false,
        supportsImageOutput: false,
      },
    ],
  },
  {
    id: 'openai',
    name: 'OpenAI GPT',
    shortName: 'OpenAI',
    description: 'GPT-4.1 and o4 reasoning models via the OpenAI Chat Completions API.',
    keyPlaceholder: 'sk-...',
    docsUrl: 'https://platform.openai.com/docs',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModelId: 'gpt-4.1-mini',
    models: [
      {
        id: 'gpt-4.1',
        providerId: 'openai',
        label: 'GPT-4.1',
        tier: 'quality',
        tierNote: 'Quality · Flagship instruction following and software engineering',
        contextWindow: 1000000,
        maxOutputTokensLimit: 16384,
        supportsStreaming: true,
        supportsTemperature: true,
        supportsSystemPrompt: true,
        supportsPdf: false,
        supportsImageOutput: false,
      },
      {
        id: 'gpt-4.1-mini',
        providerId: 'openai',
        label: 'GPT-4.1 Mini',
        tier: 'fast',
        tierNote: 'Fast · Low-latency everyday writing and tool workflows',
        contextWindow: 1000000,
        maxOutputTokensLimit: 16384,
        supportsStreaming: true,
        supportsTemperature: true,
        supportsSystemPrompt: true,
        supportsPdf: false,
        supportsImageOutput: false,
      },
      {
        id: 'gpt-4o-mini',
        providerId: 'openai',
        label: 'GPT-4o Mini',
        tier: 'fast',
        tierNote: 'Fast · Compact, cost-efficient general text model',
        contextWindow: 128000,
        maxOutputTokensLimit: 16384,
        supportsStreaming: true,
        supportsTemperature: true,
        supportsSystemPrompt: true,
        supportsPdf: false,
        supportsImageOutput: false,
      },
      {
        id: 'o4-mini',
        providerId: 'openai',
        label: 'o4-mini',
        tier: 'quality',
        tierNote: 'Quality · Reasoning model (temperature parameter disabled by API)',
        contextWindow: 200000,
        maxOutputTokensLimit: 16384,
        supportsStreaming: true,
        supportsTemperature: false,
        supportsSystemPrompt: true,
        supportsPdf: false,
        supportsImageOutput: false,
      },
    ],
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    shortName: 'DeepSeek',
    description: 'DeepSeek-V3 chat and DeepSeek-R1 reasoning models.',
    keyPlaceholder: 'sk-...',
    docsUrl: 'https://api-docs.deepseek.com',
    defaultBaseUrl: 'https://api.deepseek.com',
    defaultModelId: 'deepseek-chat',
    models: [
      {
        id: 'deepseek-chat',
        providerId: 'deepseek',
        label: 'DeepSeek Chat (V3)',
        tier: 'fast',
        tierNote: 'Fast · Strong general coding and prose generation',
        contextWindow: 64000,
        maxOutputTokensLimit: 8192,
        supportsStreaming: true,
        supportsTemperature: true,
        supportsSystemPrompt: true,
        supportsPdf: false,
        supportsImageOutput: false,
      },
      {
        id: 'deepseek-reasoner',
        providerId: 'deepseek',
        label: 'DeepSeek Reasoner (R1)',
        tier: 'quality',
        tierNote: 'Quality · Chain-of-thought reasoning (temperature fixed by API)',
        contextWindow: 64000,
        maxOutputTokensLimit: 8192,
        supportsStreaming: true,
        supportsTemperature: false,
        supportsSystemPrompt: true,
        supportsPdf: false,
        supportsImageOutput: false,
      },
    ],
  },
  {
    id: 'groq',
    name: 'Groq',
    shortName: 'Groq',
    description: 'Ultra-low-latency LPU inference for open-weights models.',
    keyPlaceholder: 'gsk_...',
    docsUrl: 'https://console.groq.com/docs',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    defaultModelId: 'llama-3.3-70b-versatile',
    models: [
      {
        id: 'llama-3.3-70b-versatile',
        providerId: 'groq',
        label: 'Llama 3.3 70B Versatile',
        tier: 'quality',
        tierNote: 'Quality · High-speed 70B inference on Groq LPUs',
        contextWindow: 128000,
        maxOutputTokensLimit: 8192,
        supportsStreaming: true,
        supportsTemperature: true,
        supportsSystemPrompt: true,
        supportsPdf: false,
        supportsImageOutput: false,
      },
      {
        id: 'llama-3.1-8b-instant',
        providerId: 'groq',
        label: 'Llama 3.1 8B Instant',
        tier: 'fast',
        tierNote: 'Fast · Sub-second rapid drafts and transformations',
        contextWindow: 128000,
        maxOutputTokensLimit: 8192,
        supportsStreaming: true,
        supportsTemperature: true,
        supportsSystemPrompt: true,
        supportsPdf: false,
        supportsImageOutput: false,
      },
      {
        id: 'mixtral-8x7b-32768',
        providerId: 'groq',
        label: 'Mixtral 8x7B 32K',
        tier: 'fast',
        tierNote: 'Fast · Sparse Mixture-of-Experts model',
        contextWindow: 32768,
        maxOutputTokensLimit: 4096,
        supportsStreaming: true,
        supportsTemperature: true,
        supportsSystemPrompt: true,
        supportsPdf: false,
        supportsImageOutput: false,
      },
    ],
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    shortName: 'OpenRouter',
    description: 'Unified gateway routing across top commercial and open models.',
    keyPlaceholder: 'sk-or-v1-...',
    docsUrl: 'https://openrouter.ai/docs',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    defaultModelId: 'openai/gpt-4.1-mini',
    models: [
      {
        id: 'anthropic/claude-sonnet-4',
        providerId: 'openrouter',
        label: 'Claude Sonnet 4 (OpenRouter)',
        tier: 'quality',
        tierNote: 'Quality · Anthropic flagship via OpenRouter',
        contextWindow: 200000,
        maxOutputTokensLimit: 8192,
        supportsStreaming: true,
        supportsTemperature: true,
        supportsSystemPrompt: true,
        supportsPdf: false,
        supportsImageOutput: false,
      },
      {
        id: 'openai/gpt-4.1-mini',
        providerId: 'openrouter',
        label: 'GPT-4.1 Mini (OpenRouter)',
        tier: 'fast',
        tierNote: 'Fast · Low-latency general model via OpenRouter',
        contextWindow: 1000000,
        maxOutputTokensLimit: 8192,
        supportsStreaming: true,
        supportsTemperature: true,
        supportsSystemPrompt: true,
        supportsPdf: false,
        supportsImageOutput: false,
      },
      {
        id: 'google/gemini-2.5-flash',
        providerId: 'openrouter',
        label: 'Gemini 2.5 Flash (OpenRouter)',
        tier: 'fast',
        tierNote: 'Fast · Google Gemini Flash routed via OpenRouter',
        contextWindow: 1000000,
        maxOutputTokensLimit: 8192,
        supportsStreaming: true,
        supportsTemperature: true,
        supportsSystemPrompt: true,
        supportsPdf: false,
        supportsImageOutput: false,
      },
      {
        id: 'deepseek/deepseek-chat-v3-0324',
        providerId: 'openrouter',
        label: 'DeepSeek V3 (OpenRouter)',
        tier: 'fast',
        tierNote: 'Fast · DeepSeek Chat V3 routed via OpenRouter',
        contextWindow: 64000,
        maxOutputTokensLimit: 8192,
        supportsStreaming: true,
        supportsTemperature: true,
        supportsSystemPrompt: true,
        supportsPdf: false,
        supportsImageOutput: false,
      },
      {
        id: 'meta-llama/llama-3.3-70b-instruct',
        providerId: 'openrouter',
        label: 'Llama 3.3 70B (OpenRouter)',
        tier: 'quality',
        tierNote: 'Quality · Open-weights Llama 3.3 70B Instruct',
        contextWindow: 128000,
        maxOutputTokensLimit: 8192,
        supportsStreaming: true,
        supportsTemperature: true,
        supportsSystemPrompt: true,
        supportsPdf: false,
        supportsImageOutput: false,
      },
    ],
  },
  {
    id: 'nvidia',
    name: 'NVIDIA NIM',
    shortName: 'NVIDIA',
    description: 'Hosted Llama, Nemotron, and Mistral foundation models on NVIDIA NIM.',
    keyPlaceholder: 'nvapi-...',
    docsUrl: 'https://build.nvidia.com',
    defaultBaseUrl: 'https://integrate.api.nvidia.com/v1',
    defaultModelId: 'meta/llama-3.1-8b-instruct',
    models: [
      {
        id: 'meta/llama-3.1-8b-instruct',
        providerId: 'nvidia',
        label: 'Llama 3.1 8B Instruct (NIM)',
        tier: 'fast',
        tierNote: 'Fast · Low-latency Llama 3.1 8B on NVIDIA NIM',
        contextWindow: 128000,
        maxOutputTokensLimit: 4096,
        supportsStreaming: true,
        supportsTemperature: true,
        supportsSystemPrompt: true,
        supportsPdf: false,
        supportsImageOutput: false,
      },
      {
        id: 'meta/llama-3.3-70b-instruct',
        providerId: 'nvidia',
        label: 'Llama 3.3 70B Instruct (NIM)',
        tier: 'quality',
        tierNote: 'Quality · High-accuracy 70B reasoning on NVIDIA NIM',
        contextWindow: 128000,
        maxOutputTokensLimit: 4096,
        supportsStreaming: true,
        supportsTemperature: true,
        supportsSystemPrompt: true,
        supportsPdf: false,
        supportsImageOutput: false,
      },
    ],
  },
  {
    id: 'cerebras',
    name: 'Cerebras',
    shortName: 'Cerebras',
    description: 'Wafer-scale ultra-fast inference for Llama and Qwen models.',
    keyPlaceholder: 'csk-...',
    docsUrl: 'https://inference-docs.cerebras.ai',
    defaultBaseUrl: 'https://api.cerebras.ai/v1',
    defaultModelId: 'llama3.1-8b',
    models: [
      {
        id: 'llama3.1-8b',
        providerId: 'cerebras',
        label: 'Llama 3.1 8B (Cerebras)',
        tier: 'fast',
        tierNote: 'Fast · Instantaneous wafer-scale Llama 3.1 8B inference',
        contextWindow: 128000,
        maxOutputTokensLimit: 8192,
        supportsStreaming: true,
        supportsTemperature: true,
        supportsSystemPrompt: true,
        supportsPdf: false,
        supportsImageOutput: false,
      },
      {
        id: 'llama-3.3-70b',
        providerId: 'cerebras',
        label: 'Llama 3.3 70B (Cerebras)',
        tier: 'quality',
        tierNote: 'Quality · High-speed 70B inference on Cerebras CS-3',
        contextWindow: 128000,
        maxOutputTokensLimit: 8192,
        supportsStreaming: true,
        supportsTemperature: true,
        supportsSystemPrompt: true,
        supportsPdf: false,
        supportsImageOutput: false,
      },
    ],
  },
  {
    id: 'mistral',
    name: 'Mistral',
    shortName: 'Mistral',
    description: 'Mistral Large, Small, and Codestral enterprise endpoints.',
    keyPlaceholder: '...',
    docsUrl: 'https://docs.mistral.ai',
    defaultBaseUrl: 'https://api.mistral.ai/v1',
    defaultModelId: 'mistral-small-latest',
    models: [
      {
        id: 'mistral-large-latest',
        providerId: 'mistral',
        label: 'Mistral Large',
        tier: 'quality',
        tierNote: 'Quality · Flagship multilingual and analytical model',
        contextWindow: 128000,
        maxOutputTokensLimit: 8192,
        supportsStreaming: true,
        supportsTemperature: true,
        supportsSystemPrompt: true,
        supportsPdf: false,
        supportsImageOutput: false,
      },
      {
        id: 'mistral-small-latest',
        providerId: 'mistral',
        label: 'Mistral Small',
        tier: 'fast',
        tierNote: 'Fast · Low-latency everyday writing and extraction',
        contextWindow: 32000,
        maxOutputTokensLimit: 8192,
        supportsStreaming: true,
        supportsTemperature: true,
        supportsSystemPrompt: true,
        supportsPdf: false,
        supportsImageOutput: false,
      },
      {
        id: 'codestral-latest',
        providerId: 'mistral',
        label: 'Codestral',
        tier: 'quality',
        tierNote: 'Quality · Specialized code generation and refactoring',
        contextWindow: 256000,
        maxOutputTokensLimit: 8192,
        supportsStreaming: true,
        supportsTemperature: true,
        supportsSystemPrompt: true,
        supportsPdf: false,
        supportsImageOutput: false,
      },
    ],
  },
  {
    id: 'xai',
    name: 'xAI Grok',
    shortName: 'xAI',
    description: 'xAI Grok-3 and Grok-4 reasoning and chat models via api.x.ai.',
    keyPlaceholder: 'xai-...',
    docsUrl: 'https://docs.x.ai/docs',
    defaultBaseUrl: 'https://api.x.ai/v1',
    defaultModelId: 'grok-3-latest',
    models: [
      {
        id: 'grok-3-latest',
        providerId: 'xai',
        label: 'Grok 3 Latest',
        tier: 'quality',
        tierNote: 'Quality · Flagship xAI Grok-3 chat and coding model',
        contextWindow: 131072,
        maxOutputTokensLimit: 16384,
        supportsStreaming: true,
        supportsTemperature: true,
        supportsSystemPrompt: true,
        supportsPdf: false,
        supportsImageOutput: false,
      },
      {
        id: 'grok-3-mini',
        providerId: 'xai',
        label: 'Grok 3 Mini',
        tier: 'fast',
        tierNote: 'Fast · Lightweight reasoning and rapid responses',
        contextWindow: 131072,
        maxOutputTokensLimit: 16384,
        supportsStreaming: true,
        supportsTemperature: true,
        supportsSystemPrompt: true,
        supportsPdf: false,
        supportsImageOutput: false,
      },
      {
        id: 'grok-4-0709',
        providerId: 'xai',
        label: 'Grok 4',
        tier: 'quality',
        tierNote: 'Quality · Frontier xAI reasoning and analysis model',
        contextWindow: 256000,
        maxOutputTokensLimit: 16384,
        supportsStreaming: true,
        supportsTemperature: true,
        supportsSystemPrompt: true,
        supportsPdf: false,
        supportsImageOutput: false,
      },
    ],
  },
];

export const CUSTOM_PROVIDER_META: ProviderMetadata = {
  id: 'custom',
  name: 'Custom OpenAI-Compatible',
  shortName: 'Custom',
  description: 'Any OpenAI-compatible inference endpoint with a custom HTTPS base URL.',
  keyPlaceholder: 'Bearer token...',
  docsUrl: 'https://platform.openai.com/docs/api-reference',
  defaultBaseUrl: '',
  defaultModelId: 'gpt-4o-mini',
  models: [],
};

export const ALL_MODELS: ModelMetadata[] = AI_PROVIDERS.flatMap((p) => p.models);

export function getAllProviderMetas(includeCustom = false): ProviderMetadata[] {
  return includeCustom ? [...AI_PROVIDERS, CUSTOM_PROVIDER_META] : AI_PROVIDERS;
}

export function getProviderMeta(providerId: string): ProviderMetadata | undefined {
  if (providerId === 'custom') return CUSTOM_PROVIDER_META;
  return AI_PROVIDERS.find((p) => p.id === providerId);
}

export function getDefaultBaseUrl(providerId: ProviderId): string {
  return getProviderMeta(providerId)?.defaultBaseUrl ?? '';
}

export function inferModelCapabilities(providerId: ProviderId, modelId: string): ModelMetadata {
  const lower = modelId.toLowerCase();
  const isImage =
    lower.includes('-image') ||
    lower.includes('imagen') ||
    lower.includes('dall-e') ||
    lower.includes('gpt-image');
  const isReasoning =
    /^o[134](-|$)/.test(lower) ||
    lower.includes('reasoner') ||
    lower.includes('-r1');
  const isFast =
    lower.includes('mini') ||
    lower.includes('flash') ||
    lower.includes('haiku') ||
    lower.includes('instant') ||
    lower.includes('small') ||
    lower.includes('8b');

  const cleanLabel = modelId
    .replace(/^models\//, '')
    .split('/')
    .pop() || modelId;

  return {
    id: modelId,
    providerId,
    label: cleanLabel,
    tier: isImage ? 'image' : isFast ? 'fast' : 'quality',
    tierNote: isImage
      ? 'Image · Visual model discovered from API'
      : isReasoning
        ? 'Quality · Reasoning model (temperature managed automatically)'
        : 'Discovered live from provider API',
    contextWindow: providerId === 'gemini' ? 1000000 : 128000,
    maxOutputTokensLimit: 8192,
    supportsStreaming: !isImage,
    supportsTemperature: !isImage && !isReasoning,
    supportsSystemPrompt: !isImage,
    supportsPdf: providerId === 'gemini' && !isImage,
    supportsImageOutput: isImage,
    discovered: true,
  };
}

export function mergeDiscoveredModels(
  providerId: ProviderId,
  discoveredIds: string[]
): ModelMetadata[] {
  const curated = getProviderMeta(providerId)?.models ?? [];
  const curatedById = new Map(curated.map((m) => [m.id, m]));

  const cleaned = discoveredIds
    .map((raw) => raw.replace(/^models\//, '').trim())
    .filter(Boolean);

  if (cleaned.length === 0) {
    return [...curated];
  }

  const result: ModelMetadata[] = [];
  const seen = new Set<string>();

  for (const normalized of cleaned) {
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    const existingCurated = curatedById.get(normalized);
    result.push(existingCurated ?? inferModelCapabilities(providerId, normalized));
  }

  return result.sort((a, b) => {
    const score = (m: ModelMetadata) => {
      if (m.supportsImageOutput) return 50;
      const lower = m.id.toLowerCase();
      if (
        lower.includes('2.5-flash') ||
        lower === 'gpt-4.1-mini' ||
        lower.includes('haiku-4-5') ||
        lower === 'grok-3-latest' ||
        lower === 'llama-3.3-70b-versatile' ||
        lower === 'meta/llama-3.1-8b-instruct' ||
        lower === 'llama3.1-8b'
      ) {
        return 0;
      }
      if (
        lower.includes('2.5-pro') ||
        lower.includes('sonnet') ||
        lower === 'gpt-4.1' ||
        lower === 'deepseek-chat'
      ) {
        return 1;
      }
      if (m.tier === 'fast') return 2;
      if (m.tier === 'quality') return 3;
      return 4;
    };
    return score(a) - score(b);
  });
}

export function getModelMeta(
  modelId: string,
  providerId?: ProviderId,
  discoveredModels?: ModelMetadata[]
): ModelMetadata | undefined {
  if (discoveredModels && discoveredModels.length > 0) {
    const discoveredHit = discoveredModels.find((m) => m.id === modelId);
    if (discoveredHit) return discoveredHit;
  }
  if (providerId) {
    const provider = getProviderMeta(providerId);
    const hit = provider?.models.find((m) => m.id === modelId);
    if (hit) return hit;
  }
  return ALL_MODELS.find((m) => m.id === modelId);
}

export function isValidProviderId(value: unknown): value is ProviderId {
  return (
    value === 'custom' ||
    (typeof value === 'string' && AI_PROVIDERS.some((p) => p.id === value))
  );
}

export function getTextCapableModels(
  providerId?: ProviderId,
  discoveredModels?: ModelMetadata[]
): ModelMetadata[] {
  const source =
    discoveredModels && discoveredModels.length > 0
      ? discoveredModels
      : providerId
        ? getProviderMeta(providerId)?.models ?? []
        : ALL_MODELS;
  return source.filter((m) => !m.supportsImageOutput);
}
