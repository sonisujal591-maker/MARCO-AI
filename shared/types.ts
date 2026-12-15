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
export type PaymentGatewayKind = 'razorpay' | 'stripe' | 'marco_pay';
export type PaymentMethodType = 'card' | 'upi' | 'netbanking' | 'wallet' | 'stripe_checkout' | 'razorpay';
export type PaymentTransactionStatus = 'pending' | 'succeeded' | 'failed' | 'refunded' | 'canceled';

export interface UserSubscriptionSummary {
  plan: PlanId;
  status: SubscriptionStatus;
  billingCycle?: BillingCycle;
  currentPeriodStart?: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd?: boolean;
  razorpaySubscriptionId?: string | null;
  manualGrantReason?: string | null;
}

export interface PlanFeatureRow {
  id: string;
  planId: string;
  label: string;
  labelGu?: string | null;
  comparisonKey?: string | null;
  comparisonValue?: string | null;
  included: boolean;
  sortOrder: number;
}

export interface DynamicPlanConfig {
  id: PlanId;
  slug: string;
  name: string;
  nameGu: string;
  tagline: string;
  monthlyPriceInrPaise: number;
  yearlyPriceInrPaise: number;
  monthlyDiscountPct: number;
  yearlyDiscountPct: number;
  monthlyCredits: number;
  dailyMessageLimit: number;
  maxUploadBytes: number;
  imageLimitMonthly: number;
  videoLimitMonthly: number;
  modelCategories: string[];
  maxImageResolution: string;
  maxVideoDurationSec: number;
  storageLimitMb: number;
  priorityQueue: boolean;
  commercialRights: boolean;
  supportLevel: string;
  razorpayMonthlyPlanId: string | null;
  razorpayYearlyPlanId: string | null;
  isRecommended: boolean;
  enabled: boolean;
  sortOrder: number;
  features: PlanFeatureRow[];
  comparisonMap: Record<string, string>;
}

export interface ModelCreditRateRecord {
  id: string;
  category: 'basic_chat' | 'advanced_chat' | 'image' | 'video';
  modelPattern: string;
  displayName: string;
  creditsPerUnit: number;
  durationMultipliers: Record<string, number>;
  enabled: boolean;
  updatedAt: string;
}

export interface CreditWalletSummary {
  userId: string;
  availableCredits: number;
  reservedCredits: number;
  usedCredits: number;
  remainingCredits: number;
  lifetimeGranted: number;
  cycleStart: string | null;
  cycleEnd: string | null;
  updatedAt: string;
}

export interface CreditTransactionRecord {
  id: string;
  userId: string;
  kind: 'grant' | 'renewal' | 'reserve' | 'settle' | 'refund' | 'deduct' | 'admin_adjust' | 'expire';
  amount: number;
  balanceAfter: number;
  featureType: string | null;
  modelId: string | null;
  referenceId: string | null;
  description: string;
  createdAt: string;
}

export interface CouponRecord {
  id: string;
  code: string;
  discountType: 'percentage' | 'fixed_inr';
  discountValue: number;
  applicablePlans: string[];
  firstPurchaseOnly: boolean;
  maxRedemptions: number | null;
  redeemedCount: number;
  expiresAt: string | null;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CouponValidationResult {
  valid: boolean;
  code: string;
  discountType: 'percentage' | 'fixed_inr';
  discountValue: number;
  subtotalPaise: number;
  discountPaise: number;
  taxablePaise: number;
  gstRatePct: number;
  gstPaise: number;
  totalPaise: number;
  reason?: string;
}

export interface RazorpayCheckoutOrderPayload {
  orderId: string;
  razorpayOrderId: string | null;
  razorpaySubscriptionId: string | null;
  razorpayKeyId: string;
  mode: 'test' | 'live';
  flow: 'order' | 'subscription';
  planId: PlanId;
  planName: string;
  billingCycle: BillingCycle;
  subtotalPaise: number;
  discountPaise: number;
  taxablePaise: number;
  gstRatePct: number;
  gstPaise: number;
  totalPaise: number;
  currency: 'INR';
  couponCode: string | null;
  prefill: {
    name: string;
    email: string;
    contact: string;
  };
}

export interface PaymentHistoryRecord {
  id: string;
  orderId: string;
  userId: string;
  userEmail?: string;
  userName?: string | null;
  planId: string;
  planName?: string;
  billingCycle: BillingCycle;
  razorpayPaymentId: string | null;
  razorpayOrderId: string | null;
  razorpaySubscriptionId: string | null;
  method: string | null;
  methodDetails: string | null;
  amountPaise: number;
  currency: string;
  status: 'captured' | 'authorized' | 'failed' | 'refunded';
  refundId: string | null;
  refundAmountPaise: number;
  refundReason: string | null;
  refundedAt: string | null;
  failureReason: string | null;
  verifiedVia: string | null;
  invoiceId: string | null;
  invoiceNumber: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface InvoiceRecord {
  id: string;
  invoiceNumber: string;
  paymentId: string;
  orderId: string;
  userId: string;
  customerName: string;
  customerEmail: string;
  customerGstin: string | null;
  customerState: string | null;
  planName: string;
  billingCycle: string;
  subtotalPaise: number;
  discountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
  currency: string;
  issuedAt: string;
}

export interface PublicPricingResponse {
  plans: DynamicPlanConfig[];
  creditRates: ModelCreditRateRecord[];
  promoBanner: {
    enabled: boolean;
    text: string;
  };
  gst: {
    gstRatePct: number;
    businessName: string;
  };
  razorpay: {
    configured: boolean;
    mode: 'test' | 'live';
    recurringEnabled: boolean;
  };
}

export interface PaymentSettingsAdminView {
  gateway: 'razorpay';
  mode: 'test' | 'live';
  razorpayKeyId: string;
  keySecretConfigured: boolean;
  keySecretHint: string | null;
  webhookSecretConfigured: boolean;
  webhookSecretHint: string | null;
  recurringEnabled: boolean;
  lastVerifiedAt: string | null;
  lastError: string | null;
  promoBadgeEnabled: boolean;
  promoBadgeText: string;
  webhookUrlPath: string;
}

export interface GstSettingsRecord {
  businessName: string;
  businessAddress: string;
  gstin: string;
  stateCode: string;
  gstRatePct: number;
  invoicePrefix: string;
  nextSequence: number;
  updatedAt: string;
}

export interface AdminBillingOverview {
  totalRevenuePaise: number;
  monthlyRevenuePaise: number;
  activeSubscriptionsCount: number;
  failedPaymentsCount: number;
  refundedAmountPaise: number;
  totalCreditsGranted: number;
  totalCreditsUsed: number;
  subscriptions: Array<{
    userId: string;
    email: string;
    name: string | null;
    plan: string;
    status: string;
    billingCycle: string;
    currentPeriodEnd: string | null;
    cancelAtPeriodEnd: boolean;
    availableCredits: number;
    usedCredits: number;
  }>;
  payments: PaymentHistoryRecord[];
  webhookEvents: Array<{
    id: string;
    eventId: string;
    eventType: string;
    status: string;
    processedAt: string;
  }>;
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
    currency: 'INR' | 'USD';
  };
}

export interface BillingStatusResponse {
  plan: PlanId;
  status: SubscriptionStatus;
  billingCycle?: BillingCycle;
  currentPeriodStart?: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd?: boolean;
  razorpaySubscriptionId?: string | null;
  manualGrantReason?: string | null;
  usageToday: number;
  dailyLimit: number;
  maxUploadBytes: number;
  canUseImageGen: boolean;
  canUseWebSearch: boolean;
  canUseVideoGen?: boolean;
  hasStripeCustomer: boolean;
  features: PlanFeatures;
  credits?: CreditWalletSummary;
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
  isOwnerAdmin?: boolean;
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
