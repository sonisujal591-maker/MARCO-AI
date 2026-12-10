export type ProviderId = 'groq' | 'openai' | 'anthropic' | 'gemini';

export type ThemeMode = 'dark' | 'light';

export interface ModelInfo {
  id: string;
  label: string;
  providerId: ProviderId;
  contextWindow?: number;
  maxOutputTokens?: number;
}

export interface ProviderStatus {
  id: ProviderId;
  name: string;
  shortName: string;
  connected: boolean;
  envVarName: string;
  statusMessage: string;
  models: ModelInfo[];
}

export interface ChatAttachment {
  id: string;
  name: string;
  sizeBytes: number;
  mimeType: string;
  textContent: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  providerId?: ProviderId;
  modelId?: string;
  attachments?: Array<{ name: string; sizeBytes: number }>;
  createdAt: string;
}

export interface Conversation {
  id: string;
  title: string;
  providerId: ProviderId;
  modelId: string;
  messages: ChatMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface ChatSettings {
  defaultProvider: ProviderId;
  defaultModel: string;
  temperature: number;
  maxTokens: number;
}

export interface AuthStatus {
  authenticated: boolean;
  requiresSetup: boolean;
  expiresAt: string | null;
}

export interface ChatErrorState {
  message: string;
  code?: string;
  providerName?: string;
  retryable?: boolean;
}
