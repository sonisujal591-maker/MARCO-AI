import { INTEGRATIONS, isLlmProviderId } from '../../shared/modelClassifier';
import type {
  IntegrationKeyId,
  IntegrationKeyStatus,
  LlmProviderId,
  ProviderSummary,
} from '../../shared/types';
import type { DecryptedIntegrationEntry } from './localDb';

export function mergeProvidersWithLocalKeys(
  envProviders: ProviderSummary[],
  localEntries: Partial<Record<IntegrationKeyId, DecryptedIntegrationEntry>>
): ProviderSummary[] {
  const baseList: ProviderSummary[] =
    envProviders.length > 0
      ? envProviders
      : (['openrouter', 'groq', 'openai', 'anthropic', 'gemini'] as LlmProviderId[]).map((id) => ({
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
          statusMessage: id === 'openrouter' ? 'Server AI gateway' : 'Not configured',
          models: [],
          hiddenModels: [],
        }));

  return baseList.map((prov) => {
    if (prov.id === 'openrouter') return prov;
    const localEntry = localEntries[prov.id];
    if (localEntry?.providerSummary) {
      return {
        ...localEntry.providerSummary,
        connected: true,
        source: 'vault',
        last4: localEntry.last4,
        statusMessage: `Encrypted in browser (${localEntry.providerSummary.models.length} models)`,
      };
    }
    return prov;
  });
}

export function buildMergedKeyStatuses(
  envKeys: IntegrationKeyStatus[],
  localEntries: Partial<Record<IntegrationKeyId, DecryptedIntegrationEntry>>
): IntegrationKeyStatus[] {
  return INTEGRATIONS.map((item) => {
    const localEntry = localEntries[item.id];
    if (localEntry) {
      return {
        id: item.id,
        name: item.name,
        category: item.category,
        envVarName: item.envVarName,
        connected: true,
        source: 'vault',
        last4: localEntry.last4,
        description: item.description,
      };
    }
    const serverEnv = envKeys.find((k) => k.id === item.id);
    if (serverEnv?.connected) {
      return {
        id: item.id,
        name: item.name,
        category: item.category,
        envVarName: item.envVarName,
        connected: true,
        source: 'env',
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

export function extractLlmKeysMap(
  entries: Partial<Record<IntegrationKeyId, DecryptedIntegrationEntry>>
): Partial<Record<LlmProviderId, string>> {
  const map: Partial<Record<LlmProviderId, string>> = {};
  for (const [id, entry] of Object.entries(entries)) {
    if (isLlmProviderId(id) && entry?.apiKey) {
      map[id] = entry.apiKey;
    }
  }
  return map;
}
