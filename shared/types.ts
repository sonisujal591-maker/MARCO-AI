import type { BillingCycle, PlanDefinition, PlanFeatures, PlanId, SubscriptionStatus } from './plans';

export type LlmProviderId = 'openrouter' | 'groq' | 'openai' | 'anthropic' | 'gemini';
export type IntegrationKeyId =
  | LlmProviderId
  | 'tavily'
  | 'brave'
  | 'openweather'
  | 'google_places'
  | 'fal_ai'
  | 'replicate'
  | 'stability';

export type ProviderCategory = 'chat' | 'image' | 'video' | 'search' | 'utilities';

export type ModelCapability =
  | 'chat'
  | 'vision'
  | 'reasoning'
  | 'image-gen'
  | 'video-gen'
  | 'audio'
  | 'hidden';

export type ThemeMode = 'dark' | 'light';
export type UiLanguage = 'en' | 'gu';
export type UserRole = 'admin' | 'user';
export type PaymentGatewayKind = 'stripe' | 'marco_pay';
export type PaymentMethodType = 'card' | 'upi' | 'netbanking' | 'wallet' | 'stripe_checkout';
export type PaymentTransactionStatus = 'pending' | 'succeeded' | 'failed' | 'refunded' | 'canceled';

export interface UserSubscriptionSummary {
  plan: PlanId;
  status: SubscriptionStatus;
  currentPeriodEnd: string | null;
  manualGrantReason?: string | null;
}

export interface PaymentTransactionRecord {
  id: string;
  userId?: string;
  orderId: string;
  plan: PlanId;
  billingCycle: BillingCycle;
  amountCents: number;
  currency: string;
  gateway: PaymentGatewayKind;
  paymentMethod: PaymentMethodType;
  paymentDetailsMasked: string | null;
  status: PaymentTransactionStatus;
  receiptNumber: string | null;
  failureReason: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface PaymentOrderResponse {
  orderId: string;
  transactionId: string;
  plan: PlanId;
  billingCycle: BillingCycle;
  amountCents: number;
  currency: string;
  gateway: PaymentGatewayKind;
  stripeCheckoutUrl?: string;
}

export interface BillingPlansResponse {
  plans: Record<PlanId, PlanDefinition>;
  gateway: {
    stripeConfigured: boolean;
    marcoPayEnabled: boolean;
    supportedMethods: PaymentMethodType[];
    currency: 'USD';
  };
}

export interface BillingStatusResponse {
  plan: PlanId;
  status: SubscriptionStatus;
  currentPeriodEnd: string | null;
  manualGrantReason?: string | null;
  usageToday: number;
  dailyLimit: number;
  maxUploadBytes: number;
  canUseImageGen: boolean;
  canUseWebSearch: boolean;
  hasStripeCustomer: boolean;
  features: PlanFeatures;
}

export type AuthProviderKind = 'password' | 'email_otp' | 'phone_otp' | 'google';

export interface UserPublic {
  id: string;
  email: string;
  name?: string | null;
  phoneNumber?: string | null;
  phoneVerified?: boolean;
  emailVerified?: boolean;
  authProvider?: AuthProviderKind;
  role: UserRole;
  hasPassword: boolean;
  disabled: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  subscription?: UserSubscriptionSummary;
}

export interface AllowedEmailEntry {
  email: string;
  role: UserRole;
  source: 'env' | 'admin';
  hasAccount: boolean;
  hasPassword: boolean;
  createdAt: string | null;
}

export interface AuditLogEntry {
  id: number;
  actorUserId: string | null;
  actorEmail: string;
  action: string;
  targetEmail: string | null;
  details: string;
  createdAt: string;
}

export interface ClassifiedModel {
  id: string;
  label: string;
  providerId: LlmProviderId;
  capability: ModelCapability;
  supportsStreaming: boolean;
  supportsVision: boolean;
  supportsReasoning: boolean;
  hiddenReason?: string;
  contextWindow?: number;
  outputTokenLimit?: number;
  inputCostPer1M?: number;
  outputCostPer1M?: number;
  rawModelId?: string;
}

export interface ProviderSummary {
  id: LlmProviderId;
  name: string;
  shortName: string;
  connected: boolean;
  source: 'vault' | 'shared' | 'env' | 'none';
  last4?: string;
  lastSyncedAt?: string | null;
  statusMessage: string;
  models: ClassifiedModel[];
  hiddenModels: ClassifiedModel[];
}

export interface IntegrationKeyStatus {
  id: IntegrationKeyId;
  name: string;
  category: 'llm' | 'search' | 'optional';
  envVarName: string;
  connected: boolean;
  source: 'vault' | 'shared' | 'env' | 'none';
  last4?: string;
  description: string;
}

export interface ConnectedProviderRecord {
  providerId: IntegrationKeyId;
  name: string;
  category: ProviderCategory;
  capabilities: string[];
  status: 'connected' | 'error' | 'disconnected';
  keyHint: string | null;
  modelCount: number;
  lastVerifiedAt: string | null;
  lastError: string | null;
  source: 'db' | 'env';
}

export interface MarcoCatalogModel {
  id: string;
  providerId: IntegrationKeyId;
  rawModelId: string;
  displayName: string;
  category: ProviderCategory;
  capability: ModelCapability;
  endpoint: string;
  supportedModes: string[];
  enabled: boolean;
  isDefault: boolean;
}

export interface UniversalProviderOption {
  providerId: IntegrationKeyId;
  name: string;
  category: ProviderCategory;
  categories: ProviderCategory[];
  envVarName: string;
  description: string;
  keyPlaceholder: string;
}

export type RateLimitCause =
  | 'rate_limit'
  | 'credits_exhausted'
  | 'quota_exhausted'
  | 'provider_restriction';

export type ProviderConnectionTestStatus =
  | 'Connected Successfully'
  | 'Authentication Failed'
  | 'Invalid API Key'
  | 'Model Not Found'
  | 'Rate Limit Reached'
  | 'Credits Exhausted'
  | 'Quota Exhausted'
  | 'Provider Restricted'
  | 'API Request Failed'
  | 'Chat Response Failed';

export interface ProviderConnectionTestStep {
  step: 'api_key' | 'auth' | 'api_request' | 'ai_response' | 'chat_format';
  label: string;
  ok: boolean;
  detail: string;
}

export interface ProviderConnectionTestResult {
  ok: boolean;
  providerId: IntegrationKeyId;
  providerName: string;
  status: ProviderConnectionTestStatus;
  statusCode: number;
  modelTested?: string;
  latencyMs: number;
  responsePreview?: string;
  error?: string;
  rateLimitCause?: RateLimitCause;
  retryAfterSeconds?: number;
  retryAttempts?: number;
  providerMessage?: string;
  accessibleModels?: Array<{
    rawModelId: string;
    displayName: string;
    capability: ModelCapability;
  }>;
  steps: ProviderConnectionTestStep[];
}

export interface UploadedFilePayload {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'text' | 'image';
  extractedText?: string;
  imageDataUrl?: string;
}

export interface SearchSource {
  title: string;
  url: string;
  snippet: string;
}

export interface MessageMetrics {
  promptTokens: number;
  completionTokens: number;
  estimatedCostUsd: number;
  responseTimeMs: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  reasoning?: string;
  providerId?: LlmProviderId;
  modelId?: string;
  attachments?: Array<{ name: string; kind: 'text' | 'image'; imageDataUrl?: string }>;
  generatedImage?: {
    dataUrl: string;
    prompt: string;
    modelId: string;
    providerId: IntegrationKeyId;
  };
  sources?: SearchSource[];
  metrics?: MessageMetrics;
  comparePeerId?: string;
  createdAt: string;
}

export interface Conversation {
  id: string;
  title: string;
  pinned?: boolean;
  projectId?: string | null;
  systemPrompt?: string;
  providerId: LlmProviderId;
  modelId: string;
  shareId?: string | null;
  messages: ChatMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface Project {
  id: string;
  name: string;
  customInstruction: string;
  files: UploadedFilePayload[];
  createdAt: string;
  updatedAt: string;
}

export interface PromptTemplate {
  id: string;
  title: string;
  tag: string;
  content: string;
  createdAt: string;
}

export interface MarcoSettings {
  defaultProvider: LlmProviderId;
  defaultModel: string;
  temperature: number;
  maxTokens: number;
  topP: number;
  systemPrompt: string;
  showHiddenModels: boolean;
  theme: ThemeMode;
  language: UiLanguage;
  features: {
    webSearch: boolean;
    imageGen: boolean;
    codePreview: boolean;
    voice: boolean;
  };
}

export type GuestModeKeys = 'admin' | 'none' | 'byok';

export interface GuestConfig {
  mode: GuestModeKeys;
  rateLimitPerHour: number;
  allowImageGen: boolean;
  allowWebSearch: boolean;
  maxUploadBytes: number;
}

export interface AuthProvidersStatus {
  smsConfigured: boolean;
  emailOtpConfigured: boolean;
  googleConfigured: boolean;
  googleClientId: string | null;
  missingSmsEnv: string[];
  missingEmailEnv: string[];
  missingGoogleEnv: string[];
}

export interface AuthStatus {
  authenticated: boolean;
  needsBootstrap: boolean;
  sharedKeysEnabled: boolean;
  guestConfig: GuestConfig;
  user: UserPublic | null;
  billing?: BillingStatusResponse | null;
  providersStatus?: AuthProvidersStatus;
  expiresAt: string | null;
}

export interface ArtifactPayload {
  title: string;
  language: string;
  code: string;
}

export interface CentralModelSlot {
  slot: 1 | 2 | 3 | 4;
  id: string;
  label: string;
  providerTag: string;
  enabled: boolean;
  capability: ModelCapability;
  description?: string;
}

export interface CentralAiPublicConfig {
  gateway: 'openrouter' | 'groq' | 'custom';
  configured: boolean;
  defaultModelId: string;
  models: CentralModelSlot[];
}

export interface CentralAiAdminConfig extends CentralAiPublicConfig {
  keyHint: string | null;
  gatewayUrl: string;
}
