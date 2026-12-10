import { isValidProviderId, PROVIDERS } from '../shared/modelFilter';
import type { ChatSettings, ProviderId } from '../shared/types';
import { getConfiguredProviderIds } from './providers';

let currentSettings: ChatSettings = {
  defaultProvider: 'gemini',
  defaultModel: PROVIDERS.gemini.defaultModelId,
  temperature: 0.7,
  maxTokens: 2048,
};

export function getServerSettings(): ChatSettings {
  const configured = getConfiguredProviderIds();
  if (configured.length > 0 && !configured.includes(currentSettings.defaultProvider)) {
    const firstProvider: ProviderId = configured[0];
    currentSettings = {
      ...currentSettings,
      defaultProvider: firstProvider,
      defaultModel: PROVIDERS[firstProvider].defaultModelId,
    };
  }
  return { ...currentSettings };
}

export function updateServerSettings(next: ChatSettings): ChatSettings {
  const safeProvider = isValidProviderId(next.defaultProvider)
    ? next.defaultProvider
    : currentSettings.defaultProvider;

  currentSettings = {
    defaultProvider: safeProvider,
    defaultModel: next.defaultModel || PROVIDERS[safeProvider].defaultModelId,
    temperature: next.temperature,
    maxTokens: next.maxTokens,
  };
  return { ...currentSettings };
}
