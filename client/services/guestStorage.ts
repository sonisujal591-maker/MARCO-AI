import { INTEGRATIONS } from '../../shared/modelClassifier';
import type {
  Conversation,
  GuestConfig,
  IntegrationKeyStatus,
  LlmProviderId,
  MarcoSettings,
  ProviderSummary,
} from '../../shared/types';

const GUEST_CHATS_KEY = 'marco_guest_conversations_v1';
const GUEST_SETTINGS_KEY = 'marco_guest_settings_v1';
const GUEST_BYOK_KEY = 'marco_guest_byok_v1';

export interface GuestByokStore {
  keys: Partial<Record<LlmProviderId, string>>;
  providerSummaries: Partial<Record<LlmProviderId, ProviderSummary>>;
}

export function loadGuestConversations(): Conversation[] {
  try {
    const raw = localStorage.getItem(GUEST_CHATS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Conversation[]) : [];
  } catch {
    return [];
  }
}

export function saveGuestConversations(conversations: Conversation[]): void {
  try {
    const nonEmpty = conversations.filter((c) => c.messages.length > 0);
    localStorage.setItem(GUEST_CHATS_KEY, JSON.stringify(nonEmpty));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadGuestSettings(fallback: MarcoSettings): MarcoSettings {
  try {
    const raw = localStorage.getItem(GUEST_SETTINGS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<MarcoSettings>;
    return {
      ...fallback,
      ...parsed,
      features: { ...fallback.features, ...(parsed.features ?? {}) },
    };
  } catch {
    return fallback;
  }
}

export function saveGuestSettings(settings: MarcoSettings): void {
  try {
    localStorage.setItem(GUEST_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage error
  }
}

export function loadGuestByokStore(): GuestByokStore {
  try {
    const raw = localStorage.getItem(GUEST_BYOK_KEY);
    if (!raw) return { keys: {}, providerSummaries: {} };
    const parsed = JSON.parse(raw) as Partial<GuestByokStore>;
    return {
      keys: parsed.keys || {},
      providerSummaries: parsed.providerSummaries || {},
    };
  } catch {
    return { keys: {}, providerSummaries: {} };
  }
}

export function saveGuestByokKey(
  providerId: LlmProviderId,
  apiKey: string,
  summary: ProviderSummary
): GuestByokStore {
  const current = loadGuestByokStore();
  const next: GuestByokStore = {
    keys: { ...current.keys, [providerId]: apiKey },
    providerSummaries: { ...current.providerSummaries, [providerId]: summary },
  };
  try {
    localStorage.setItem(GUEST_BYOK_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage error
  }
  return next;
}

export function removeGuestByokKey(providerId: LlmProviderId): GuestByokStore {
  const current = loadGuestByokStore();
  const nextKeys = { ...current.keys };
  const nextSummaries = { ...current.providerSummaries };
  delete nextKeys[providerId];
  delete nextSummaries[providerId];
  const next: GuestByokStore = { keys: nextKeys, providerSummaries: nextSummaries };
  try {
    localStorage.setItem(GUEST_BYOK_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage error
  }
  return next;
}

export function mergeGuestProviders(
  serverProviders: ProviderSummary[],
  guestConfig: GuestConfig,
  byokStore: GuestByokStore
): ProviderSummary[] {
  if (guestConfig.mode !== 'byok') {
    return serverProviders;
  }
  return serverProviders.map((prov) => {
    const hasLocalKey = Boolean(byokStore.keys[prov.id]);
    const localSummary = byokStore.providerSummaries[prov.id];
    if (hasLocalKey && localSummary) {
      return {
        ...localSummary,
        connected: true,
        source: 'none',
        statusMessage: `Browser key (${localSummary.models.length} models)`,
      };
    }
    return prov;
  });
}

export function buildGuestKeyStatuses(
  providers: ProviderSummary[],
  guestConfig: GuestConfig,
  byokStore: GuestByokStore
): IntegrationKeyStatus[] {
  return INTEGRATIONS.map((item) => {
    const isLlm =
      item.id === 'groq' ||
      item.id === 'openai' ||
      item.id === 'anthropic' ||
      item.id === 'gemini';

    if (isLlm && guestConfig.mode === 'byok') {
      const key = byokStore.keys[item.id as LlmProviderId];
      return {
        id: item.id,
        name: item.name,
        category: item.category,
        envVarName: item.envVarName,
        connected: Boolean(key),
        source: 'none',
        last4: key ? key.slice(-4) : undefined,
        description: item.description,
      };
    }

    if (isLlm && guestConfig.mode === 'admin') {
      const prov = providers.find((p) => p.id === item.id);
      return {
        id: item.id,
        name: item.name,
        category: item.category,
        envVarName: item.envVarName,
        connected: Boolean(prov?.connected),
        source: prov?.connected ? 'env' : 'none',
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
