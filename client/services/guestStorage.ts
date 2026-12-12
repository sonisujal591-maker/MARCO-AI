import { INTEGRATIONS } from '../../shared/modelClassifier';
import type {
  IntegrationKeyStatus,
  LlmProviderId,
  ProviderSummary,
} from '../../shared/types';

export function mergeProvidersWithLocalKeys(
  envProviders: ProviderSummary[]
): ProviderSummary[] {
  if (envProviders.length > 0) {
    return envProviders;
  }

  return (['openrouter', 'groq', 'openai', 'anthropic', 'gemini'] as LlmProviderId[]).map((id) => ({
    id,
    name:
      id === 'openrouter'
        ? 'MARCO Studio Models'
        : id === 'groq'
        ? 'Groq'
        : id === 'openai'
        ? 'OpenAI'
        : id === 'anthropic'
        ? 'Anthropic'
        : 'Google Gemini',
    shortName:
      id === 'openrouter'
        ? 'MARCO AI'
        : id === 'anthropic'
        ? 'Claude'
        : id === 'gemini'
        ? 'Gemini'
        : id.toUpperCase(),
    connected: false,
    source: 'none',
    lastSyncedAt: null,
    statusMessage: 'Not configured',
    models: [],
    hiddenModels: [],
  }));
}

export function buildMergedKeyStatuses(
  envKeys: IntegrationKeyStatus[]
): IntegrationKeyStatus[] {
  return INTEGRATIONS.map((item) => {
    const serverEntry = envKeys.find((k) => k.id === item.id);
    if (serverEntry?.connected) {
      return {
        id: item.id,
        name: item.name,
        category: item.category,
        envVarName: item.envVarName,
        connected: true,
        source: serverEntry.source || 'vault',
        last4: serverEntry.last4,
        description: item.description,
      };
    }
    return {
      id: item.id,
      name: item.name,
      category: item.category,
      envVarName: item.envVarName,
      connected: false,
      source: 'none',
      description: item.description,
    };
  });
}
