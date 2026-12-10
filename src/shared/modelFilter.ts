import type { ModelInfo, ProviderId } from './types';

export interface ProviderDefinition {
  id: ProviderId;
  name: string;
  shortName: string;
  envVarName: string;
  defaultModelId: string;
  fallbackModels: ModelInfo[];
}

/**
 * Patterns for non-chat models that MUST be excluded from the model picker.
 * Covers classifiers, safety guards, embeddings, TTS, Whisper/ASR, moderation,
 * image/video generation, realtime voice, and legacy completion-only engines.
 */
const EXCLUDED_MODEL_PATTERN =
  /(classifier|guard|safeguard|embedding|embed|tts|whisper|moderation|rerank|dall-e|imagen|sora|veo|audio|realtime|transcribe|speech|aqa|babbage|davinci|robotics|computer-use|image-preview|native-audio|-image$|gpt-image)/i;

/**
 * Strict filter ensuring only chat/completion models appear in Cairn.
 */
export function isChatCompletionModel(
  providerId: ProviderId,
  modelId: string,
  supportedGenerationMethods?: string[]
): boolean {
  const cleanId = modelId.replace(/^models\//, '').trim();
  if (!cleanId) return false;
  if (EXCLUDED_MODEL_PATTERN.test(cleanId)) return false;

  switch (providerId) {
    case 'openai': {
      // Only include OpenAI chat/reasoning families (gpt-*, o1*, o3*, o4*, chatgpt-*)
      return /^(gpt-|o[134](-|$)|chatgpt-)/i.test(cleanId);
    }
    case 'anthropic': {
      return /^claude-/i.test(cleanId);
    }
    case 'gemini': {
      if (
        Array.isArray(supportedGenerationMethods) &&
        !supportedGenerationMethods.includes('generateContent')
      ) {
        return false;
      }
      return /^(gemini-|gemma-)/i.test(cleanId);
    }
    case 'groq': {
      // Groq serves chat LLMs alongside whisper/guard/tts models already stripped above
      return true;
    }
    default:
      return false;
  }
}

export const PROVIDERS: Record<ProviderId, ProviderDefinition> = {
  groq: {
    id: 'groq',
    name: 'Groq',
    shortName: 'Groq',
    envVarName: 'GROQ_API_KEY',
    defaultModelId: 'llama-3.3-70b-versatile',
    fallbackModels: [
      {
        id: 'llama-3.3-70b-versatile',
        label: 'Llama 3.3 70B Versatile',
        providerId: 'groq',
        contextWindow: 128000,
        maxOutputTokens: 8192,
      },
      {
        id: 'llama-3.1-8b-instant',
        label: 'Llama 3.1 8B Instant',
        providerId: 'groq',
        contextWindow: 128000,
        maxOutputTokens: 8192,
      },
      {
        id: 'qwen/qwen3-32b',
        label: 'Qwen3 32B',
        providerId: 'groq',
        contextWindow: 131072,
        maxOutputTokens: 8192,
      },
    ],
  },
  openai: {
    id: 'openai',
    name: 'OpenAI',
    shortName: 'OpenAI',
    envVarName: 'OPENAI_API_KEY',
    defaultModelId: 'gpt-4.1-mini',
    fallbackModels: [
      {
        id: 'gpt-4.1',
        label: 'GPT-4.1',
        providerId: 'openai',
        contextWindow: 1000000,
        maxOutputTokens: 16384,
      },
      {
        id: 'gpt-4.1-mini',
        label: 'GPT-4.1 Mini',
        providerId: 'openai',
        contextWindow: 1000000,
        maxOutputTokens: 16384,
      },
      {
        id: 'gpt-4o-mini',
        label: 'GPT-4o Mini',
        providerId: 'openai',
        contextWindow: 128000,
        maxOutputTokens: 16384,
      },
      {
        id: 'o4-mini',
        label: 'o4-mini',
        providerId: 'openai',
        contextWindow: 200000,
        maxOutputTokens: 16384,
      },
    ],
  },
  anthropic: {
    id: 'anthropic',
    name: 'Anthropic',
    shortName: 'Anthropic',
    envVarName: 'ANTHROPIC_API_KEY',
    defaultModelId: 'claude-sonnet-4-5-20250929',
    fallbackModels: [
      {
        id: 'claude-sonnet-4-5-20250929',
        label: 'Claude Sonnet 4.5',
        providerId: 'anthropic',
        contextWindow: 200000,
        maxOutputTokens: 8192,
      },
      {
        id: 'claude-haiku-4-5-20251001',
        label: 'Claude Haiku 4.5',
        providerId: 'anthropic',
        contextWindow: 200000,
        maxOutputTokens: 8192,
      },
      {
        id: 'claude-opus-4-1-20250805',
        label: 'Claude Opus 4.1',
        providerId: 'anthropic',
        contextWindow: 200000,
        maxOutputTokens: 8192,
      },
    ],
  },
  gemini: {
    id: 'gemini',
    name: 'Google Gemini',
    shortName: 'Gemini',
    envVarName: 'GEMINI_API_KEY',
    defaultModelId: 'gemini-2.5-flash',
    fallbackModels: [
      {
        id: 'gemini-2.5-flash',
        label: 'Gemini 2.5 Flash',
        providerId: 'gemini',
        contextWindow: 1000000,
        maxOutputTokens: 8192,
      },
      {
        id: 'gemini-2.5-pro',
        label: 'Gemini 2.5 Pro',
        providerId: 'gemini',
        contextWindow: 1000000,
        maxOutputTokens: 8192,
      },
    ],
  },
};

export const PROVIDER_ORDER: ProviderId[] = ['groq', 'openai', 'anthropic', 'gemini'];

export function isValidProviderId(value: unknown): value is ProviderId {
  return typeof value === 'string' && PROVIDER_ORDER.includes(value as ProviderId);
}

export function formatModelLabel(providerId: ProviderId, modelId: string): string {
  const known = PROVIDERS[providerId]?.fallbackModels.find((m) => m.id === modelId);
  if (known) return known.label;
  return modelId.replace(/^models\//, '').split('/').pop() || modelId;
}

export function normalizeAndFilterModels(
  providerId: ProviderId,
  rawIds: Array<{ id: string; methods?: string[] }>
): ModelInfo[] {
  const seen = new Set<string>();
  const filtered: ModelInfo[] = [];

  for (const item of rawIds) {
    const cleanId = item.id.replace(/^models\//, '').trim();
    if (!cleanId || seen.has(cleanId)) continue;
    if (!isChatCompletionModel(providerId, cleanId, item.methods)) continue;
    seen.add(cleanId);

    const curated = PROVIDERS[providerId].fallbackModels.find((m) => m.id === cleanId);
    filtered.push(
      curated ?? {
        id: cleanId,
        label: formatModelLabel(providerId, cleanId),
        providerId,
      }
    );
  }

  if (filtered.length === 0) {
    return [...PROVIDERS[providerId].fallbackModels];
  }

  return filtered.sort((a, b) => {
    const curatedIndexA = PROVIDERS[providerId].fallbackModels.findIndex((m) => m.id === a.id);
    const curatedIndexB = PROVIDERS[providerId].fallbackModels.findIndex((m) => m.id === b.id);
    if (curatedIndexA !== -1 && curatedIndexB !== -1) return curatedIndexA - curatedIndexB;
    if (curatedIndexA !== -1) return -1;
    if (curatedIndexB !== -1) return 1;
    return a.id.localeCompare(b.id);
  });
}
