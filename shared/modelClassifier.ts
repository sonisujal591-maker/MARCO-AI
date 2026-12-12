import type { ClassifiedModel, IntegrationKeyId, LlmProviderId } from './types';

export interface IntegrationDescriptor {
  id: IntegrationKeyId;
  name: string;
  category: 'llm' | 'search' | 'optional';
  envVarName: string;
  description: string;
}

export const INTEGRATIONS: IntegrationDescriptor[] = [
  {
    id: 'groq',
    name: 'Groq',
    category: 'llm',
    envVarName: 'GROQ_API_KEY',
    description: 'Ultra-low-latency Llama, Qwen, and DeepSeek LPU inference.',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    category: 'llm',
    envVarName: 'OPENAI_API_KEY',
    description: 'GPT-4.1, GPT-5, o-series reasoning, and GPT Image models.',
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    category: 'llm',
    envVarName: 'ANTHROPIC_API_KEY',
    description: 'Claude Sonnet, Haiku, and Opus models with extended thinking.',
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    category: 'llm',
    envVarName: 'GEMINI_API_KEY',
    description: 'Gemini Flash, Pro, Thinking, and Imagen / Gemini image models.',
  },
  {
    id: 'tavily',
    name: 'Tavily Search',
    category: 'search',
    envVarName: 'TAVILY_API_KEY',
    description: 'Optional web search grounding with cited sources.',
  },
  {
    id: 'brave',
    name: 'Brave Search',
    category: 'search',
    envVarName: 'BRAVE_API_KEY',
    description: 'Optional privacy-first web search results.',
  },
  {
    id: 'openweather',
    name: 'OpenWeather',
    category: 'optional',
    envVarName: 'OPENWEATHER_API_KEY',
    description: 'Optional live weather lookup card inside chat.',
  },
  {
    id: 'google_places',
    name: 'Google Places',
    category: 'optional',
    envVarName: 'GOOGLE_PLACES_API_KEY',
    description: 'Optional local places lookup card inside chat.',
  },
  {
    id: 'fal_ai',
    name: 'Fal.ai Video Studio',
    category: 'optional',
    envVarName: 'FAL_API_KEY',
    description: 'Generative AI video models (Kling, Minimax, Wan, LTX, Veo).',
  },
];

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
    pattern: /(rerank|aqa|babbage|davinci|robotics|computer-use|sora|veo)/i,
    reason: 'Non-chat specialized model',
  },
];

const IMAGE_GEN_PATTERN = /(dall-e|gpt-image|imagen|-image($|-)|flash-image|flash-lite-image)/i;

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
      ...pricing,
    };
  }

  // Gemini supportedGenerationMethods check: hide models without generateContent
  if (
    providerId === 'gemini' &&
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
