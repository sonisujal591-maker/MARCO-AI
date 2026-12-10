export type ToolCategoryId =
  | 'writing'
  | 'social'
  | 'productivity'
  | 'utilities'
  | 'image';

export type ToolApiRoute =
  | '/api/ai/generate'
  | '/api/ai/summarize'
  | '/api/ai/translate'
  | '/api/ai/rewrite'
  | '/api/ai/chat'
  | '/api/ai/image';

export type FieldType = 'textarea' | 'text' | 'select' | 'toggle' | 'file';

export interface ToolFieldOption {
  label: string;
  value: string;
}

export interface ToolFieldConfig {
  id: string;
  label: string;
  type: FieldType;
  placeholder?: string;
  required?: boolean;
  defaultValue: string | boolean;
  options?: ToolFieldOption[];
  rows?: number;
  helperText?: string;
}

export interface AiToolConfig {
  id: string;
  name: string;
  category: ToolCategoryId;
  shortDescription: string;
  featured?: boolean;
  apiRoute: ToolApiRoute;
  requiresPaidImageKey?: boolean;
  isChatWorkspace?: boolean;
  isPdfUpload?: boolean;
  isImageTool?: boolean;
  iconName: string;
  systemInstruction: string;
  outputLabel: string;
  fields: ToolFieldConfig[];
}

export type ProviderId =
  | 'gemini'
  | 'anthropic'
  | 'openai'
  | 'deepseek'
  | 'groq'
  | 'openrouter'
  | 'nvidia'
  | 'cerebras'
  | 'mistral'
  | 'xai'
  | 'custom';

export type ModelTier = 'fast' | 'quality' | 'image';

export interface ModelMetadata {
  id: string;
  providerId: ProviderId;
  label: string;
  tier: ModelTier;
  tierNote: string;
  contextWindow: number;
  maxOutputTokensLimit: number;
  supportsStreaming: boolean;
  supportsTemperature: boolean;
  supportsSystemPrompt: boolean;
  supportsPdf: boolean;
  supportsImageOutput: boolean;
  discovered?: boolean;
}

export interface ProviderMetadata {
  id: ProviderId;
  name: string;
  shortName: string;
  description: string;
  keyPlaceholder: string;
  docsUrl: string;
  defaultBaseUrl: string;
  defaultModelId: string;
  models: ModelMetadata[];
}

export type ConnectionState =
  | 'DETECTING'
  | 'VERIFYING'
  | 'CONNECTED'
  | 'AUTHENTICATION_FAILED'
  | 'BILLING_REQUIRED'
  | 'PERMISSION_DENIED'
  | 'RATE_LIMITED'
  | 'PROVIDER_UNAVAILABLE'
  | 'DISCONNECTED';

export type ProviderConnectionStatus = 'connected' | 'not_connected' | 'connection_error';

export type KeyStorageMode = 'session_only' | 'encrypted_vault';

export type DetectionConfidence = 'high' | 'ambiguous' | 'unknown';

export interface ApiKeyDetectionResult {
  trimmedLength: number;
  confidence: DetectionConfidence;
  primaryProviderId: ProviderId | null;
  candidateProviders: ProviderId[];
  providerLabel: string;
  authMethodLabel: string;
  endpointPreview: string;
  defaultBaseUrl: string;
  defaultModelId: string;
  reason: string;
}

export type ConnectionStageId =
  | 'reading'
  | 'detecting'
  | 'validating'
  | 'testing'
  | 'discovering'
  | 'complete'
  | 'error';

export interface ConnectionStageEvent {
  stage: ConnectionStageId;
  label: string;
  status: 'active' | 'done' | 'error';
  detail?: string;
  providerId?: ProviderId;
}

export interface ProviderErrorInfo {
  providerId: ProviderId;
  providerName: string;
  httpStatus: number;
  errorCode: string;
  connectionState: ConnectionState;
  reason: string;
  suggestedSolution: string;
  retryAfterSeconds?: number;
  billingDetails?: string;
}

export interface ProviderAccountState {
  providerId: ProviderId;
  providerLabel?: string;
  baseUrl?: string;
  customBaseUrl?: string;
  viaProxy?: boolean;
  status: ProviderConnectionStatus;
  connectionState: ConnectionState;
  verified: boolean;
  selectedModelId: string;
  availableModels: ModelMetadata[];
  configured: boolean;
  storageMode: KeyStorageMode | 'server_env' | 'none';
  maskedHint: string;
  lastTestedAt: string | null;
  lastVerifiedAt: string | null;
  lastLatencyMs: number | null;
  lastError: string | null;
  lastHttpStatus?: number | null;
  lastErrorCode?: string | null;
  suggestedSolution?: string | null;
  retryAfterSeconds?: number | null;
  billingDetails?: string | null;
  creditInfo?: string | null;
  totalRequests: number;
}

export interface SandboxAttachment {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  textContent: string;
}

export interface SandboxRunMetrics {
  providerId: ProviderId;
  actualProvider: string;
  modelId: string;
  actualModel: string;
  httpStatus: number;
  requestStartTime: string;
  firstTokenLatencyMs?: number | null;
  latencyMs: number;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  aborted?: boolean;
}

export interface SavedSandboxPrompt {
  id: string;
  title: string;
  providerId: ProviderId;
  modelId: string;
  systemPrompt: string;
  prompt: string;
  temperature: number;
  maxOutputTokens: number;
  topP: number;
  createdAt: string;
}

export interface SandboxHistoryItem {
  id: string;
  providerId: ProviderId;
  providerName: string;
  modelId: string;
  systemPrompt: string;
  prompt: string;
  outputPreview: string;
  outputText?: string;
  metrics?: SandboxRunMetrics;
  errorMessage?: string;
  createdAt: string;
}

export interface GenerationRecord {
  id: string;
  toolId: string;
  toolName: string;
  category: ToolCategoryId;
  promptPreview: string;
  inputs: Record<string, string | boolean>;
  outputText?: string;
  imageDataUrl?: string;
  providerId?: ProviderId;
  modelUsed: string;
  savedTitle?: string;
  isFavorite: boolean;
  createdAt: string;
}

export interface ChatAttachment {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  textContent?: string;
  base64Pdf?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  providerId?: ProviderId;
  modelId?: string;
  attachmentNames?: string[];
  createdAt: string;
}

export interface ChatSession {
  id: string;
  title: string;
  messages: ChatMessage[];
  updatedAt: string;
}

export type ApiConnectionStatus = 'connected' | 'not_configured' | 'connection_error';

export interface AiStatusSnapshot {
  status: ApiConnectionStatus;
  provider: string;
  textModel: string;
  imageModel: string;
  paidImageEnabled: boolean;
  totalRequests: number;
  lastTestedAt: string | null;
  lastError: string | null;
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  role: string;
  createdAt: string;
}

export interface WorkspaceSettings {
  workspaceName: string;
  theme: 'light' | 'dark';
  defaultTone: string;
  defaultLanguage: string;
  defaultProvider: ProviderId;
  defaultModel: string;
  perToolModels: Record<string, { providerId: ProviderId; modelId: string }>;
  requestTimeoutMs: number;
  persistHistoryOnServer: boolean;
  updatedAt: string;
}
