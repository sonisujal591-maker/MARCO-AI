import type {
  ClassifiedModel,
  IntegrationKeyId,
  LlmProviderId,
  ProviderCategory,
  UniversalProviderOption,
} from './types';

export interface IntegrationDescriptor {
  id: IntegrationKeyId;
  name: string;
  category: 'llm' | 'search' | 'optional';
  envVarName: string;
  description: string;
}

export const UNIVERSAL_PROVIDERS: UniversalProviderOption[] = [
  {
    providerId: 'openrouter',
    name: 'OpenRouter',
    category: 'chat',
    categories: ['chat'],
    envVarName: 'OPENROUTER_API_KEY',
    description: 'Unified gateway for GPT, Claude, Gemini, Llama, DeepSeek, and Qwen chat & reasoning models.',
    keyPlaceholder: 'sk-or-v1-...',
  },
  {
    providerId: 'openai',
    name: 'OpenAI',
    category: 'chat',
    categories: ['chat', 'image'],
    envVarName: 'OPENAI_API_KEY',
    description: 'GPT-4.1, GPT-5, o-series reasoning, Vision, and GPT Image / DALL-E models.',
    keyPlaceholder: 'sk-...',
  },
  {
    providerId: 'gemini',
    name: 'Google Gemini',
    category: 'chat',
    categories: ['chat', 'image'],
    envVarName: 'GEMINI_API_KEY',
    description: 'Gemini Flash, Pro, Thinking, Vision, and Imagen / Gemini image generation.',
    keyPlaceholder: 'AIza...',
  },
  {
    providerId: 'anthropic',
    name: 'Anthropic',
    category: 'chat',
    categories: ['chat'],
    envVarName: 'ANTHROPIC_API_KEY',
    description: 'Claude Sonnet, Haiku, and Opus models with vision and extended thinking.',
    keyPlaceholder: 'sk-ant-...',
  },
  {
    providerId: 'groq',
    name: 'Groq',
    category: 'chat',
    categories: ['chat'],
    envVarName: 'GROQ_API_KEY',
    description: 'Ultra-low-latency Llama, Qwen, and DeepSeek LPU inference.',
    keyPlaceholder: 'gsk_...',
  },
  {
    providerId: 'fal_ai',
    name: 'fal.ai',
    category: 'video',
    categories: ['image', 'video'],
    envVarName: 'FAL_API_KEY',
    description: 'Flux image generation and Kling, MiniMax, Wan, LTX, and Veo video studio.',
    keyPlaceholder: 'key_id:key_secret',
  },
  {
    providerId: 'replicate',
    name: 'Replicate',
    category: 'video',
    categories: ['image', 'video'],
    envVarName: 'REPLICATE_API_TOKEN',
    description: 'Official Replicate predictions API for Flux images and Wan / MiniMax / Luma video.',
    keyPlaceholder: 'r8_...',
  },
  {
    providerId: 'stability',
    name: 'Stability AI',
    category: 'image',
    categories: ['image'],
    envVarName: 'STABILITY_API_KEY',
    description: 'Stable Image Ultra, Core, and SD 3.5 image generation endpoints.',
    keyPlaceholder: 'sk-...',
  },
  {
    providerId: 'tavily',
    name: 'Tavily Search',
    category: 'search',
    categories: ['search'],
    envVarName: 'TAVILY_API_KEY',
    description: 'Real-time AI web search grounding with cited sources.',
    keyPlaceholder: 'tvly-...',
  },
  {
    providerId: 'brave',
    name: 'Brave Search',
    category: 'search',
    categories: ['search'],
    envVarName: 'BRAVE_API_KEY',
    description: 'Privacy-first web search API with live citations.',
    keyPlaceholder: 'BSA...',
  },
  {
    providerId: 'openweather',
    name: 'OpenWeather',
    category: 'utilities',
    categories: ['utilities'],
    envVarName: 'OPENWEATHER_API_KEY',
    description: 'Live global weather lookup inside chat.',
    keyPlaceholder: 'OpenWeather API key',
  },
  {
    providerId: 'google_places',
    name: 'Google Places',
    category: 'utilities',
    categories: ['utilities'],
    envVarName: 'GOOGLE_PLACES_API_KEY',
    description: 'Real-world location & local business lookup inside chat.',
    keyPlaceholder: 'AIza...',
  },
];

export const INTEGRATIONS: IntegrationDescriptor[] = UNIVERSAL_PROVIDERS.map((p) => ({
  id: p.providerId,
  name: p.name,
  category:
    p.category === 'chat' ? 'llm' : p.category === 'search' ? 'search' : 'optional',
  envVarName: p.envVarName,
  description: p.description,
}));

export const PROVIDER_CATEGORY_LABELS: Record<ProviderCategory, string> = {
  chat: 'CHAT',
  image: 'IMAGE',
  video: 'VIDEO',
  search: 'SEARCH',
  utilities: 'UTILITIES',
};

export const LLM_PROVIDER_ORDER: LlmProviderId[] = ['groq', 'openai', 'anthropic', 'gemini'];

export function isLlmProviderId(value: unknown): value is LlmProviderId {
  return (
    value === 'openrouter' ||
    (typeof value === 'string' && LLM_PROVIDER_ORDER.includes(value as LlmProviderId))
  );
}

export function isIntegrationKeyId(value: unknown): value is IntegrationKeyId {
  return typeof value === 'string' && INTEGRATIONS.some((i) => i.id === value);
}

const HIDDEN_MODEL_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /(embedding|embed)/i, reason: 'Embedding model' },
  { pattern: /(prompt-guard|llama-guard|safeguard|guard)/i, reason: 'Safety / guard model' },
  { pattern: /classifier/i, reason: 'Text classification model' },
  { pattern: /moderation/i, reason: 'Moderation endpoint' },
  { pattern: /whisper/i, reason: 'Speech-to-text (Whisper)' },
  { pattern: /(\btts\b|-tts|playai-tts|orpheus)/i, reason: 'Text-to-speech model' },
  { pattern: /transcribe/i, reason: 'Audio transcription model' },
  { pattern: /realtime/i, reason: 'Realtime audio websocket model' },
  { pattern: /(\baudio\b|-audio|audio-preview)/i, reason: 'Audio-only model' },
  {
    pattern: /(rerank|aqa|babbage|davinci|robotics|computer-use|sora|veo|deep-research)/i,
    reason: 'Non-chat specialized model',
  },
];

const IMAGE_GEN_PATTERN = /(dall-e|gpt-image|imagen|-image($|-)|flash-image|flash-lite-image|nano-banana|flux|stable-image|sd3)/i;

const REASONING_PATTERN =
  /(^o[134](-|$)|gpt-5|deepseek-r1|r1-distill|qwq|qwen3|thinking|reasoner|claude-3-7|claude-sonnet-4|claude-opus-4|gemini-2\.5-pro|gemini-2\.5-flash-thinking)/i;

const VISION_PATTERN =
  /(gpt-4o|gpt-4\.1|gpt-5|o3|o4|claude-3|claude-sonnet-4|claude-opus-4|claude-haiku-4|gemini-1\.5|gemini-2\.|gemini-3\.|llama-3\.2.*vision|llama-4)/i;

function estimatePricing(
  providerId: LlmProviderId,
  modelId: string
): { inputCostPer1M: number; outputCostPer1M: number } {
  const lower = modelId.toLowerCase();
  if (lower.includes('opus')) return { inputCostPer1M: 15, outputCostPer1M: 75 };
  if (lower.includes('sonnet')) return { inputCostPer1M: 3, outputCostPer1M: 15 };
  if (lower.includes('haiku')) return { inputCostPer1M: 0.8, outputCostPer1M: 4 };
  if (lower.includes('gpt-4.1-mini') || lower.includes('gpt-4o-mini') || lower.includes('flash')) {
    return { inputCostPer1M: 0.15, outputCostPer1M: 0.6 };
  }
  if (lower.includes('gpt-4.1') || lower.includes('gpt-5') || lower.includes('2.5-pro')) {
    return { inputCostPer1M: 2.5, outputCostPer1M: 10 };
  }
  if (providerId === 'groq') return { inputCostPer1M: 0.25, outputCostPer1M: 0.59 };
  if (providerId === 'openrouter' && lower.includes(':free')) {
    return { inputCostPer1M: 0, outputCostPer1M: 0 };
  }
  return { inputCostPer1M: 1.0, outputCostPer1M: 3.0 };
}

export function formatModelDisplayName(modelId: string): string {
  return modelId.replace(/^models\//, '').split('/').pop() || modelId;
}

export function isChatCapableModel(model: Pick<ClassifiedModel, 'capability'>): boolean {
  return model.capability === 'chat' || model.capability === 'vision' || model.capability === 'reasoning';
}

/**
 * Classifies a provider model by capability (chat, vision, reasoning, image-gen, or hidden).
 */
export function classifyModel(
  providerId: LlmProviderId,
  rawModelId: string,
  meta?: {
    supportedGenerationMethods?: string[];
    runtimeHiddenReason?: string;
    contextWindow?: number;
    outputTokenLimit?: number;
  }
): ClassifiedModel {
  const id = rawModelId.replace(/^models\//, '').trim();
  const label = formatModelDisplayName(id);
  const pricing = estimatePricing(providerId, id);

  if (meta?.runtimeHiddenReason) {
    return {
      id,
      label,
      providerId,
      capability: 'hidden',
      supportsStreaming: false,
      supportsVision: false,
      supportsReasoning: false,
      hiddenReason: meta.runtimeHiddenReason,
      contextWindow: meta?.contextWindow,
      outputTokenLimit: meta?.outputTokenLimit,
      ...pricing,
    };
  }

  for (const rule of HIDDEN_MODEL_PATTERNS) {
    if (rule.pattern.test(id)) {
      return {
        id,
        label,
        providerId,
        capability: 'hidden',
        supportsStreaming: false,
        supportsVision: false,
        supportsReasoning: false,
        hiddenReason: rule.reason,
        contextWindow: meta?.contextWindow,
        outputTokenLimit: meta?.outputTokenLimit,
        ...pricing,
      };
    }
  }

  if (IMAGE_GEN_PATTERN.test(id)) {
    return {
      id,
      label,
      providerId,
      capability: 'image-gen',
      supportsStreaming: false,
      supportsVision: false,
      supportsReasoning: false,
      contextWindow: meta?.contextWindow,
      outputTokenLimit: meta?.outputTokenLimit,
      ...pricing,
    };
  }

  const isAgentOrInteraction = /antigravity|agent|interactions/i.test(id) || (Array.isArray(meta?.supportedGenerationMethods) && meta.supportedGenerationMethods.some(m => /interactions|agent/i.test(m)));

  // Gemini supportedGenerationMethods check: hide models without generateContent (unless agent/interaction)
  if (
    providerId === 'gemini' &&
    !isAgentOrInteraction &&
    Array.isArray(meta?.supportedGenerationMethods) &&
    !meta.supportedGenerationMethods.includes('generateContent')
  ) {
    return {
      id,
      label,
      providerId,
      capability: 'hidden',
      supportsStreaming: false,
      supportsVision: false,
      supportsReasoning: false,
      hiddenReason: 'Does not support generateContent',
      contextWindow: meta?.contextWindow,
      outputTokenLimit: meta?.outputTokenLimit,
      ...pricing,
    };
  }

  // OpenAI: restrict chat models to IDs starting with "gpt-" or "o" (o1, o3, o4, etc.)
  if (providerId === 'openai' && !/^(gpt-|o\d)/i.test(id)) {
    return {
      id,
      label,
      providerId,
      capability: 'hidden',
      supportsStreaming: false,
      supportsVision: false,
      supportsReasoning: false,
      hiddenReason: 'Non-chat OpenAI model',
      contextWindow: meta?.contextWindow,
      outputTokenLimit: meta?.outputTokenLimit,
      ...pricing,
    };
  }

  const supportsReasoning = REASONING_PATTERN.test(id);
  const supportsVision = VISION_PATTERN.test(id);
  const capability = supportsReasoning ? 'reasoning' : supportsVision ? 'vision' : 'chat';

  return {
    id,
    label,
    providerId,
    capability,
    supportsStreaming: true,
    supportsVision,
    supportsReasoning,
    contextWindow: meta?.contextWindow ?? (providerId === 'gemini' ? 1000000 : 128000),
    outputTokenLimit: meta?.outputTokenLimit,
    ...pricing,
  };
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

export function estimateMessageCostUsd(
  promptTokens: number,
  completionTokens: number,
  model?: Pick<ClassifiedModel, 'inputCostPer1M' | 'outputCostPer1M'>
): number {
  const inRate = model?.inputCostPer1M ?? 1.0;
  const outRate = model?.outputCostPer1M ?? 3.0;
  const cost = (promptTokens / 1_000_000) * inRate + (completionTokens / 1_000_000) * outRate;
  return Math.round(cost * 1_000_000) / 1_000_000;
}
