import type { BillingCycle, PaidPlanId, PlanId } from '../../shared/plans';
import type {
  AdminBillingOverview,
  AuthStatus,
  BillingStatusResponse,
  CentralAiAdminConfig,
  CentralAiPublicConfig,
  CentralModelSlot,
  ConnectedProviderRecord,
  Conversation,
  CouponRecord,
  CouponValidationResult,
  CreditTransactionRecord,
  CreditWalletSummary,
  DynamicPlanConfig,
  GstSettingsRecord,
  GuestConfig,
  IntegrationKeyId,
  IntegrationKeyStatus,
  InvoiceRecord,
  LlmProviderId,
  MarcoCatalogModel,
  MarcoSettings,
  ModelCreditRateRecord,
  PaymentHistoryRecord,
  PaymentMethodType,
  PaymentSettingsAdminView,
  PaymentTransactionRecord,
  Project,
  PromptTemplate,
  ProviderConnectionTestResult,
  ProviderSummary,
  PublicPricingResponse,
  RateLimitCause,
  RazorpayCheckoutOrderPayload,
  SearchSource,
  UniversalProviderOption,
  UploadedFilePayload,
  UserPublic,
} from '../../shared/types';

export interface StudioCapabilities {
  chat: boolean;
  image: boolean;
  video: boolean;
  search: boolean;
  weather: boolean;
  places: boolean;
}

export class ApiClientError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly providerId?: LlmProviderId;
  readonly modelHidden?: boolean;
  readonly rateLimitCause?: RateLimitCause;
  readonly retryAfterSeconds?: number;
  readonly retryAttempts?: number;
  readonly providerMessage?: string;

  constructor(
    message: string,
    opts: {
      status: number;
      code?: string;
      providerId?: LlmProviderId;
      modelHidden?: boolean;
      rateLimitCause?: RateLimitCause;
      retryAfterSeconds?: number;
      retryAttempts?: number;
      providerMessage?: string;
    }
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = opts.status;
    this.code = opts.code;
    this.providerId = opts.providerId;
    this.modelHidden = opts.modelHidden;
    this.rateLimitCause = opts.rateLimitCause;
    this.retryAfterSeconds = opts.retryAfterSeconds;
    this.retryAttempts = opts.retryAttempts;
    this.providerMessage = opts.providerMessage;
  }
}

let sessionExpiredHandler: (() => void) | null = null;

export function setSessionExpiredHandler(cb: (() => void) | null): void {
  sessionExpiredHandler = cb;
}

async function requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('X-Requested-With', 'marco-ai');
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...init,
    credentials: 'include',
    headers,
  });

  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = {};
  }

  if (!res.ok) {
    const code = typeof json.code === 'string' ? json.code : undefined;
    if (res.status === 401 && code === 'AUTH_REQUIRED' && !url.startsWith('/api/auth/')) {
      sessionExpiredHandler?.();
    }
    throw new ApiClientError(
      typeof json.error === 'string' ? json.error : `Request failed (${res.status})`,
      {
        status: res.status,
        code,
        providerId:
          typeof json.providerId === 'string' ? (json.providerId as LlmProviderId) : undefined,
        rateLimitCause:
          typeof json.rateLimitCause === 'string'
            ? (json.rateLimitCause as RateLimitCause)
            : undefined,
        retryAfterSeconds:
          typeof json.retryAfterSeconds === 'number' ? json.retryAfterSeconds : undefined,
        retryAttempts: typeof json.retryAttempts === 'number' ? json.retryAttempts : undefined,
        providerMessage:
          typeof json.providerMessage === 'string' ? json.providerMessage : undefined,
      }
    );
  }

  return json as T;
}

/* ---------------------------- Auth Endpoints ------------------------------- */

export function fetchAuthStatus(): Promise<AuthStatus> {
  return requestJson<AuthStatus>('/api/auth/me');
}

export function bootstrapAdminAccount(payload: {
  name: string;
  email: string;
  password: string;
  confirmPassword: string;
  countryCode?: string;
  phoneNumber?: string;
}): Promise<{ ok: boolean; user: UserPublic; billing: BillingStatusResponse; expiresAt: string }> {
  return requestJson('/api/auth/bootstrap', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function signUpWithEmail(payload: {
  name: string;
  email: string;
  password: string;
  confirmPassword: string;
  otpVerificationToken?: string;
}): Promise<{ ok: boolean; user: UserPublic; billing: BillingStatusResponse; expiresAt: string }> {
  return requestJson('/api/auth/signup/email', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function signInWithEmail(payload: {
  email: string;
  password: string;
}): Promise<{ ok: boolean; user: UserPublic; billing: BillingStatusResponse; expiresAt: string }> {
  return requestJson('/api/auth/login/email', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function signInWithPhone(payload: {
  countryCode: string;
  phoneNumber: string;
  password: string;
}): Promise<{ ok: boolean; user: UserPublic; billing: BillingStatusResponse; expiresAt: string }> {
  return requestJson('/api/auth/login/phone', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function sendOtpChallenge(payload: {
  channel: 'sms' | 'email';
  purpose: 'signup' | 'login' | 'reset_password' | 'verify_phone';
  email?: string;
  countryCode?: string;
  phoneNumber?: string;
}): Promise<{
  ok: boolean;
  channel: 'sms' | 'email';
  purpose: string;
  targetMasked: string;
  expiresInSeconds: number;
  cooldownSeconds: number;
}> {
  return requestJson('/api/auth/otp/send', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function verifyOtpChallenge(payload: {
  channel: 'sms' | 'email';
  purpose: 'signup' | 'login' | 'reset_password' | 'verify_phone';
  email?: string;
  countryCode?: string;
  phoneNumber?: string;
  code: string;
}): Promise<{
  ok: boolean;
  authenticated: boolean;
  user?: UserPublic;
  billing?: BillingStatusResponse;
  verificationToken?: string;
}> {
  return requestJson('/api/auth/otp/verify', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function completePhoneSignUp(payload: {
  verificationToken: string;
  name: string;
  email?: string;
  password?: string;
  confirmPassword?: string;
}): Promise<{ ok: boolean; user: UserPublic; billing: BillingStatusResponse; expiresAt: string }> {
  return requestJson('/api/auth/signup/phone', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function signInWithGoogleCredential(
  credential: string
): Promise<{ ok: boolean; user: UserPublic; billing: BillingStatusResponse; expiresAt: string }> {
  return requestJson('/api/auth/google', {
    method: 'POST',
    body: JSON.stringify({ credential }),
  });
}

export function resetPasswordWithOtp(payload: {
  resetToken: string;
  newPassword: string;
  confirmPassword: string;
}): Promise<{ ok: boolean; user: UserPublic; billing: BillingStatusResponse; expiresAt: string }> {
  return requestJson('/api/auth/password/reset', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function changeAccountPassword(payload: {
  currentPassword?: string;
  newPassword: string;
  confirmPassword: string;
}): Promise<{ ok: boolean; user: UserPublic }> {
  return requestJson('/api/auth/password/change', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateAccountProfile(payload: {
  name: string;
}): Promise<{ ok: boolean; user: UserPublic }> {
  return requestJson('/api/auth/profile', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function logoutAccount(): Promise<{ ok: boolean }> {
  return requestJson('/api/auth/logout', { method: 'POST' });
}

/* ------------------------- Workspace & Billing API ------------------------- */

export function listServerConversations(): Promise<{ conversations: Conversation[] }> {
  return requestJson('/api/conversations');
}

export function saveServerConversation(conv: Conversation): Promise<{ ok: boolean }> {
  return requestJson(`/api/conversations/${encodeURIComponent(conv.id)}`, {
    method: 'PUT',
    body: JSON.stringify(conv),
  });
}

export function deleteServerConversation(id: string): Promise<{ ok: boolean }> {
  return requestJson(`/api/conversations/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function listServerProjects(): Promise<{ projects: Project[] }> {
  return requestJson('/api/projects');
}

export function saveServerProject(project: Project): Promise<{ ok: boolean }> {
  return requestJson(`/api/projects/${encodeURIComponent(project.id)}`, {
    method: 'PUT',
    body: JSON.stringify(project),
  });
}

export function deleteServerProject(id: string): Promise<{ ok: boolean }> {
  return requestJson(`/api/projects/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function listServerPrompts(): Promise<{ prompts: PromptTemplate[] }> {
  return requestJson('/api/prompts');
}

export function saveServerPrompt(prompt: PromptTemplate): Promise<{ ok: boolean }> {
  return requestJson(`/api/prompts/${encodeURIComponent(prompt.id)}`, {
    method: 'PUT',
    body: JSON.stringify(prompt),
  });
}

export function deleteServerPrompt(id: string): Promise<{ ok: boolean }> {
  return requestJson(`/api/prompts/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function fetchServerSettings(): Promise<{ settings: MarcoSettings | null }> {
  return requestJson('/api/user/settings');
}

export function saveServerSettings(
  settings: MarcoSettings
): Promise<{ ok: boolean; settings: MarcoSettings }> {
  return requestJson('/api/user/settings', {
    method: 'PUT',
    body: JSON.stringify(settings),
  });
}

export function fetchServerBillingStatus(): Promise<{ billing: BillingStatusResponse }> {
  return requestJson('/api/billing/me');
}

export function listServerTransactions(): Promise<{ transactions: PaymentTransactionRecord[] }> {
  return requestJson('/api/billing/transactions');
}

export function upgradeServerBillingPlan(payload: {
  billingCycle: BillingCycle;
  paymentMethod: PaymentMethodType;
  paymentDetailsMasked?: string;
}): Promise<{ ok: boolean; billing: BillingStatusResponse; transaction: PaymentTransactionRecord }> {
  return requestJson('/api/billing/upgrade', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function cancelServerBillingPlan(): Promise<{ ok: boolean; billing: BillingStatusResponse }> {
  return requestJson('/api/billing/cancel', {
    method: 'POST',
  });
}

/* ---------------- Public Pricing, Credits & Razorpay Checkout -------------- */

export function fetchPublicPricing(): Promise<{ ok: boolean } & PublicPricingResponse> {
  return requestJson('/api/pricing/public');
}

export function validateBillingCoupon(payload: {
  code: string;
  planId: PaidPlanId;
  billingCycle: BillingCycle;
}): Promise<{ ok: boolean } & CouponValidationResult> {
  return requestJson('/api/billing/validate-coupon', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function createRazorpayOrder(payload: {
  planId: PaidPlanId;
  billingCycle: BillingCycle;
  couponCode?: string;
  recurringConsent?: boolean;
  customerGstin?: string;
  customerState?: string;
}): Promise<{ ok: boolean; checkout: RazorpayCheckoutOrderPayload }> {
  return requestJson('/api/billing/razorpay/order', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function verifyRazorpayPayment(payload: {
  orderId: string;
  razorpay_order_id?: string;
  razorpay_subscription_id?: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
  customerGstin?: string;
  customerState?: string;
}): Promise<{
  ok: boolean;
  alreadyProcessed: boolean;
  billing: BillingStatusResponse;
  payment: PaymentHistoryRecord;
  invoice: InvoiceRecord;
}> {
  return requestJson('/api/billing/razorpay/verify', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function reportRazorpayPaymentFailure(payload: {
  orderId: string;
  razorpay_payment_id?: string;
  reason: string;
}): Promise<{ ok: boolean; billing: BillingStatusResponse }> {
  return requestJson('/api/billing/razorpay/fail', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function cancelBillingSubscription(
  immediate = false
): Promise<{ ok: boolean; billing: BillingStatusResponse }> {
  return requestJson('/api/billing/subscription/cancel', {
    method: 'POST',
    body: JSON.stringify({ immediate }),
  });
}

export function fetchBillingDashboard(): Promise<{
  ok: boolean;
  billing: BillingStatusResponse;
  wallet: CreditWalletSummary;
  creditTransactions: CreditTransactionRecord[];
  payments: PaymentHistoryRecord[];
  invoices: InvoiceRecord[];
}> {
  return requestJson('/api/billing/dashboard');
}

export async function downloadInvoicePdfBlob(invoiceId: string, invoiceNumber?: string): Promise<void> {
  const res = await fetch(`/api/billing/invoices/${encodeURIComponent(invoiceId)}/pdf`, {
    method: 'GET',
    credentials: 'include',
    headers: { 'X-Requested-With': 'marco-ai' },
  });
  if (!res.ok) {
    const errJson = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ApiClientError(errJson.error || `Could not download invoice (${res.status})`, {
      status: res.status,
    });
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${invoiceNumber || 'MARCO-INVOICE'}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* --------------------------- Admin Billing & Pricing ----------------------- */

export function fetchAdminBillingOverview(): Promise<{
  ok: boolean;
  plans: DynamicPlanConfig[];
  creditRates: ModelCreditRateRecord[];
  coupons: CouponRecord[];
  paymentSettings: PaymentSettingsAdminView;
  gstSettings: GstSettingsRecord;
  overview: AdminBillingOverview;
}> {
  return requestJson('/api/admin/billing/overview');
}

export function saveAdminPlan(payload: {
  id: PlanId;
  name: string;
  nameGu?: string;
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
  razorpayMonthlyPlanId?: string | null;
  razorpayYearlyPlanId?: string | null;
  isRecommended: boolean;
  enabled: boolean;
  sortOrder: number;
  features?: Array<{
    id?: string;
    label: string;
    comparisonKey?: string | null;
    comparisonValue?: string | null;
    included: boolean;
  }>;
}): Promise<{ ok: boolean; plan: DynamicPlanConfig }> {
  return requestJson('/api/admin/billing/plans', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function saveAdminCreditRate(payload: {
  id: string;
  category: 'basic_chat' | 'advanced_chat' | 'image' | 'video';
  modelPattern: string;
  displayName: string;
  creditsPerUnit: number;
  durationMultipliers?: Record<string, number>;
  enabled?: boolean;
}): Promise<{ ok: boolean; creditRates: ModelCreditRateRecord[] }> {
  return requestJson('/api/admin/billing/credit-rates', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function saveAdminCoupon(payload: {
  id?: string;
  code: string;
  discountType: 'percentage' | 'fixed_inr';
  discountValue: number;
  applicablePlans: string[];
  firstPurchaseOnly: boolean;
  maxRedemptions?: number | null;
  expiresAt?: string | null;
  enabled: boolean;
}): Promise<{ ok: boolean; coupon: CouponRecord }> {
  return requestJson('/api/admin/billing/coupons', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function deleteAdminCoupon(id: string): Promise<{ ok: boolean; removed: boolean }> {
  return requestJson(`/api/admin/billing/coupons/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function saveAdminPaymentSettings(payload: {
  mode: 'test' | 'live';
  razorpayKeyId?: string;
  razorpayKeySecret?: string;
  razorpayWebhookSecret?: string;
  recurringEnabled: boolean;
  promoBadgeEnabled: boolean;
  promoBadgeText: string;
}): Promise<{ ok: boolean; paymentSettings: PaymentSettingsAdminView }> {
  return requestJson('/api/admin/billing/payment-settings', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function testAdminRazorpayConnection(): Promise<{
  ok: boolean;
  mode: 'test' | 'live';
  message: string;
  checkedAt?: string;
}> {
  return requestJson('/api/admin/billing/razorpay/test', {
    method: 'POST',
  });
}

export function saveAdminGstSettings(payload: {
  businessName: string;
  businessAddress: string;
  gstin: string;
  stateCode: string;
  gstRatePct: number;
  invoicePrefix: string;
}): Promise<{ ok: boolean; gstSettings: GstSettingsRecord }> {
  return requestJson('/api/admin/billing/gst-settings', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function issueAdminRefund(
  paymentId: string,
  payload: { reason: string; revokePlan: boolean }
): Promise<{ ok: boolean; payment: PaymentHistoryRecord; refundId: string }> {
  return requestJson(`/api/admin/billing/payments/${encodeURIComponent(paymentId)}/refund`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function adjustAdminUserCredits(payload: {
  userId: string;
  delta: number;
  reason: string;
}): Promise<{ ok: boolean; wallet: CreditWalletSummary }> {
  return requestJson('/api/admin/billing/credits/adjust', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export type { PlanId };

export function checkProxyHealth(): Promise<{ ok: boolean }> {
  return requestJson<{ ok: boolean }>('/api/health');
}

export function fetchEnvModels(): Promise<{
  centralAi?: CentralAiPublicConfig;
  providers: ProviderSummary[];
  envKeys: IntegrationKeyStatus[];
  config: GuestConfig;
  catalogModels?: MarcoCatalogModel[];
  imageModels?: MarcoCatalogModel[];
  videoModels?: MarcoCatalogModel[];
  capabilities?: StudioCapabilities;
}> {
  return requestJson('/api/models');
}

/* ------------------ User-Scoped Universal Provider & Catalog API ----------- */

export function fetchProviders(): Promise<{
  supportedProviders: UniversalProviderOption[];
  connectedProviders: ConnectedProviderRecord[];
  models: MarcoCatalogModel[];
}> {
  return requestJson('/api/providers');
}

export function connectProvider(
  providerId: IntegrationKeyId,
  apiKey: string,
  confirmOverwrite = false
): Promise<{
  ok: boolean;
  provider: ConnectedProviderRecord;
  models: MarcoCatalogModel[];
}> {
  return requestJson('/api/providers/connect', {
    method: 'POST',
    body: JSON.stringify({ providerId, apiKey, confirmOverwrite }),
  });
}

export async function testProviderConnection(payload: {
  providerId: IntegrationKeyId;
  modelId?: string;
  apiKey?: string;
}): Promise<ProviderConnectionTestResult> {
  const res = await fetch('/api/providers/test', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'marco-ai',
    },
    body: JSON.stringify(payload),
  });

  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = {};
  }

  if (res.status === 401 && json.code === 'AUTH_REQUIRED') {
    sessionExpiredHandler?.();
    throw new ApiClientError(
      typeof json.error === 'string' ? json.error : 'Authentication required.',
      { status: 401, code: 'AUTH_REQUIRED' }
    );
  }

  if (typeof json.status === 'string' && Array.isArray(json.steps)) {
    return json as unknown as ProviderConnectionTestResult;
  }

  throw new ApiClientError(
    typeof json.error === 'string' ? json.error : `Test request failed (${res.status})`,
    {
      status: res.status,
      code: typeof json.code === 'string' ? json.code : undefined,
    }
  );
}

export function reverifyProvider(providerId: IntegrationKeyId): Promise<{
  ok: boolean;
  provider: ConnectedProviderRecord | null;
  error?: string;
}> {
  return requestJson(`/api/providers/${encodeURIComponent(providerId)}/reverify`, {
    method: 'POST',
  });
}

export function pauseProvider(providerId: IntegrationKeyId): Promise<{
  ok: boolean;
  provider: ConnectedProviderRecord;
}> {
  return requestJson(`/api/providers/${encodeURIComponent(providerId)}/disconnect`, {
    method: 'POST',
  });
}

export function deleteProvider(
  providerId: IntegrationKeyId
): Promise<{ ok: boolean; removed: boolean }> {
  return requestJson(`/api/providers/${encodeURIComponent(providerId)}`, {
    method: 'DELETE',
  });
}

export function updateCatalogModel(
  id: string,
  updates: { displayName?: string; enabled?: boolean; isDefault?: boolean }
): Promise<{ ok: boolean; model: MarcoCatalogModel }> {
  return requestJson(`/api/providers/models/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(updates),
  });
}

/* ------------------ Admin Universal Provider & Catalog API ----------------- */

export function fetchAdminProviders(): Promise<{
  supportedProviders: UniversalProviderOption[];
  connectedProviders: ConnectedProviderRecord[];
  models: MarcoCatalogModel[];
}> {
  return requestJson('/api/admin/providers');
}

export function connectAdminProvider(
  providerId: IntegrationKeyId,
  apiKey: string,
  confirmOverwrite = false
): Promise<{
  ok: boolean;
  provider: ConnectedProviderRecord;
  models: MarcoCatalogModel[];
}> {
  return requestJson('/api/admin/providers/connect', {
    method: 'POST',
    body: JSON.stringify({ providerId, apiKey, confirmOverwrite }),
  });
}

export function reverifyAdminProvider(providerId: IntegrationKeyId): Promise<{
  ok: boolean;
  provider: ConnectedProviderRecord | null;
  error?: string;
}> {
  return requestJson(`/api/admin/providers/${encodeURIComponent(providerId)}/reverify`, {
    method: 'POST',
  });
}

export function pauseAdminProvider(providerId: IntegrationKeyId): Promise<{
  ok: boolean;
  provider: ConnectedProviderRecord;
}> {
  return requestJson(`/api/admin/providers/${encodeURIComponent(providerId)}/disconnect`, {
    method: 'POST',
  });
}

export function disconnectAdminProvider(
  providerId: IntegrationKeyId
): Promise<{ ok: boolean; removed: boolean }> {
  return requestJson(`/api/admin/providers/${encodeURIComponent(providerId)}`, {
    method: 'DELETE',
  });
}

export const deleteAdminProvider = disconnectAdminProvider;

export function updateAdminCatalogModel(
  id: string,
  updates: { displayName?: string; enabled?: boolean; isDefault?: boolean }
): Promise<{ ok: boolean; model: MarcoCatalogModel }> {
  return requestJson(`/api/admin/models/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(updates),
  });
}

/* ----------------------------- Video Studio API ---------------------------- */

export function fetchVideoModels(): Promise<{ ok: boolean; models: MarcoCatalogModel[] }> {
  return requestJson('/api/video/models');
}

export interface VideoHistoryRecord {
  id: string;
  userId: string;
  prompt: string;
  negativePrompt?: string;
  modelId: string;
  videoUrl: string;
  imageUrl?: string;
  aspectRatio?: string;
  duration?: string;
  createdAt: string;
}

export function fetchVideoHistory(): Promise<{ ok: boolean; history: VideoHistoryRecord[] }> {
  return requestJson('/api/video/history');
}

export function generateStudioVideo(payload: {
  prompt: string;
  negativePrompt?: string;
  modelId: string;
  providerId?: 'fal_ai' | 'replicate';
  imageUrl?: string;
  aspectRatio: '16:9' | '9:16' | '1:1';
  duration: '5' | '10';
  resolution: '720p' | '1080p';
}): Promise<{ ok: boolean; video: VideoHistoryRecord }> {
  return requestJson('/api/video/generate', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function deleteVideoHistoryItem(id: string): Promise<{ ok: boolean }> {
  return requestJson(`/api/video/history/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function fetchAdminUsersList(): Promise<{ users: UserPublic[] }> {
  return requestJson('/api/admin/users');
}

export function updateAdminUserStatus(
  userId: string,
  disabled: boolean
): Promise<{ ok: boolean }> {
  return requestJson(`/api/admin/users/${encodeURIComponent(userId)}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ disabled }),
  });
}

export async function fetchAdminCentralAiConfig(): Promise<CentralAiAdminConfig> {
  const res = await requestJson<{ config: CentralAiAdminConfig }>('/api/admin/ai-config');
  return res.config;
}

export async function updateAdminCentralAiConfig(payload: {
  defaultModelId: string;
  models: CentralModelSlot[];
}): Promise<CentralAiAdminConfig> {
  const res = await requestJson<{ ok: boolean; config: CentralAiAdminConfig }>(
    '/api/admin/ai-config',
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    }
  );
  return res.config;
}

export function testAdminCentralAiConfig(): Promise<{
  ok: boolean;
  gateway: 'openrouter' | 'groq' | 'custom';
  configured: boolean;
  results: Array<{
    slot: 1 | 2 | 3 | 4;
    modelId: string;
    label: string;
    enabled: boolean;
    ok: boolean;
    status: number;
    message: string;
  }>;
}> {
  return requestJson('/api/admin/ai-config/test', {
    method: 'POST',
  });
}

export function discoverIntegrationKey(
  providerId: IntegrationKeyId,
  apiKey: string
): Promise<{
  ok: boolean;
  status: IntegrationKeyStatus;
  providerSummary?: ProviderSummary;
}> {
  return requestJson('/api/models/discover', {
    method: 'POST',
    body: JSON.stringify({ providerId, apiKey }),
  });
}

export interface StreamChatParams {
  providerId: LlmProviderId;
  modelId: string;
  messages: Array<{
    role: 'user' | 'assistant';
    content: string;
    attachments?: UploadedFilePayload[];
  }>;
  temperature: number;
  maxTokens: number;
  topP: number;
  systemPrompt?: string;
  useWebSearch?: boolean;
  byokKey?: string;
  searchKey?: string;
  searchProvider?: 'tavily' | 'brave';
  signal?: AbortSignal;
  onChunk: (text: string) => void;
  onReasoning?: (text: string) => void;
  onSources?: (sources: SearchSource[]) => void;
  onRetry?: (info: {
    attempt: number;
    maxRetries: number;
    waitMs: number;
    retryAfterSeconds?: number;
    message: string;
  }) => void;
}

export interface StreamChatCompletion {
  usedNonStreamingFallback: boolean;
  promptTokens?: number;
  completionTokens?: number;
  responseTimeMs: number;
  sources: SearchSource[];
}

export async function streamChatCompletion(
  params: StreamChatParams
): Promise<StreamChatCompletion> {
  const timeoutController = new AbortController();
  let timedOut = false;
  let receivedDoneOrError = false;
  let receivedTokens = false;

  const onCallerAbort = () => timeoutController.abort();
  if (params.signal) {
    if (params.signal.aborted) {
      timeoutController.abort();
    } else {
      params.signal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  const timeoutTimer = window.setTimeout(() => {
    timedOut = true;
    timeoutController.abort();
  }, 75_000);

  try {
    let res: Response;
    try {
      res = await fetch('/api/chat', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'marco-ai',
        },
        body: JSON.stringify({
          providerId: params.providerId,
          modelId: params.modelId,
          messages: params.messages,
          temperature: params.temperature,
          maxTokens: params.maxTokens,
          topP: params.topP,
          systemPrompt: params.systemPrompt,
          useWebSearch: params.useWebSearch,
          ...(params.byokKey ? { byokKey: params.byokKey } : {}),
          ...(params.searchKey ? { searchKey: params.searchKey } : {}),
          ...(params.searchProvider ? { searchProvider: params.searchProvider } : {}),
        }),
        signal: timeoutController.signal,
      });
    } catch (err) {
      if (timedOut) {
        throw new ApiClientError('Could not reach the provider. Retry in a moment.', {
          status: 504,
          code: 'STREAM_TIMEOUT',
          providerId: params.providerId,
        });
      }
      if (params.signal?.aborted) {
        throw err;
      }
      throw new ApiClientError('Could not reach the provider. Retry in a moment.', {
        status: 502,
        code: 'NETWORK_ERROR',
        providerId: params.providerId,
      });
    }

    if (!res.ok || !res.body) {
      const errJson = (await res.json().catch(() => ({}))) as {
        message?: string;
        error?: string;
        code?: string;
        rateLimitCause?: RateLimitCause;
        retryAfterSeconds?: number;
        retryAttempts?: number;
        providerMessage?: string;
      };
      if (res.status === 401 && errJson.code === 'AUTH_REQUIRED') {
        sessionExpiredHandler?.();
      }
      throw new ApiClientError(
        errJson.message || errJson.error || 'Could not reach the provider. Retry in a moment.',
        {
          status: res.status,
          code: errJson.code,
          providerId: params.providerId,
          rateLimitCause: errJson.rateLimitCause,
          retryAfterSeconds: errJson.retryAfterSeconds,
          retryAttempts: errJson.retryAttempts,
          providerMessage: errJson.providerMessage,
        }
      );
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let currentEvent = 'message';
    let dataLines: string[] = [];
    let completion: StreamChatCompletion = {
      usedNonStreamingFallback: false,
      responseTimeMs: 0,
      sources: [],
    };
    let streamError: ApiClientError | null = null;

    const processEvent = () => {
      if (dataLines.length === 0) return;
      const raw = dataLines.join('\n');
      const eventName = currentEvent;
      currentEvent = 'message';
      dataLines = [];

      try {
        const payload = JSON.parse(raw) as Record<string, unknown>;
        if ((eventName === 'token' || eventName === 'chunk') && typeof payload.text === 'string') {
          receivedTokens = true;
          params.onChunk(payload.text);
        } else if (eventName === 'reasoning' && typeof payload.text === 'string') {
          receivedTokens = true;
          params.onReasoning?.(payload.text);
        } else if (eventName === 'retry') {
          params.onRetry?.({
            attempt: typeof payload.attempt === 'number' ? payload.attempt : 1,
            maxRetries: typeof payload.maxRetries === 'number' ? payload.maxRetries : 2,
            waitMs: typeof payload.waitMs === 'number' ? payload.waitMs : 1000,
            retryAfterSeconds:
              typeof payload.retryAfterSeconds === 'number' ? payload.retryAfterSeconds : undefined,
            message:
              typeof payload.message === 'string'
                ? payload.message
                : 'Rate limit reached — retrying shortly...',
          });
        } else if (eventName === 'sources' && Array.isArray(payload.sources)) {
          const sources = payload.sources as SearchSource[];
          completion.sources = sources;
          params.onSources?.(sources);
        } else if (eventName === 'done') {
          receivedDoneOrError = true;
          const usage =
            payload.usage && typeof payload.usage === 'object'
              ? (payload.usage as { promptTokens?: number; completionTokens?: number })
              : undefined;
          completion = {
            usedNonStreamingFallback: Boolean(payload.usedNonStreamingFallback),
            promptTokens:
              typeof usage?.promptTokens === 'number'
                ? usage.promptTokens
                : typeof payload.promptTokens === 'number'
                ? payload.promptTokens
                : undefined,
            completionTokens:
              typeof usage?.completionTokens === 'number'
                ? usage.completionTokens
                : typeof payload.completionTokens === 'number'
                ? payload.completionTokens
                : undefined,
            responseTimeMs:
              typeof payload.ms === 'number'
                ? payload.ms
                : typeof payload.responseTimeMs === 'number'
                ? payload.responseTimeMs
                : 0,
            sources: Array.isArray(payload.sources)
              ? (payload.sources as SearchSource[])
              : completion.sources,
          };
        } else if (eventName === 'error') {
          receivedDoneOrError = true;
          const msg =
            typeof payload.message === 'string'
              ? payload.message
              : typeof payload.error === 'string'
              ? payload.error
              : 'Could not reach the provider. Retry in a moment.';
          streamError = new ApiClientError(msg, {
            status:
              typeof payload.statusCode === 'number'
                ? payload.statusCode
                : typeof payload.status === 'number'
                ? payload.status
                : 400,
            code: typeof payload.code === 'string' ? payload.code : 'CHAT_ERROR',
            providerId:
              typeof payload.providerId === 'string'
                ? (payload.providerId as LlmProviderId)
                : params.providerId,
            modelHidden: Boolean(payload.modelHidden),
            rateLimitCause:
              typeof payload.rateLimitCause === 'string'
                ? (payload.rateLimitCause as RateLimitCause)
                : undefined,
            retryAfterSeconds:
              typeof payload.retryAfterSeconds === 'number'
                ? payload.retryAfterSeconds
                : undefined,
            retryAttempts:
              typeof payload.retryAttempts === 'number' ? payload.retryAttempts : undefined,
            providerMessage:
              typeof payload.providerMessage === 'string' ? payload.providerMessage : undefined,
          });
        }
      } catch {
        // Ignore malformed SSE event chunk
      }
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let newlineIdx: number;
        while ((newlineIdx = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, newlineIdx).replace(/\r$/, '');
          buffer = buffer.slice(newlineIdx + 1);
          if (line === '') {
            processEvent();
            if (streamError) throw streamError;
          } else if (line.startsWith('event:')) {
            currentEvent = line.slice(6).trim();
          } else if (line.startsWith('data:')) {
            dataLines.push(line.slice(5).trimStart());
          }
        }
      }
    } catch (err) {
      if (err instanceof ApiClientError) throw err;
      if (timedOut) {
        throw new ApiClientError('Could not reach the provider. Retry in a moment.', {
          status: 504,
          code: 'STREAM_TIMEOUT',
          providerId: params.providerId,
        });
      }
      if (params.signal?.aborted) {
        throw err;
      }
      throw new ApiClientError('Could not reach the provider. Retry in a moment.', {
        status: 502,
        code: 'STREAM_INTERRUPTED',
        providerId: params.providerId,
      });
    } finally {
      reader.releaseLock();
    }

    processEvent();
    if (streamError) throw streamError;

    if (!receivedDoneOrError && !receivedTokens && !params.signal?.aborted) {
      throw new ApiClientError('Could not reach the provider. Retry in a moment.', {
        status: 502,
        code: 'EMPTY_STREAM',
        providerId: params.providerId,
      });
    }

    return completion;
  } finally {
    window.clearTimeout(timeoutTimer);
    if (params.signal) {
      params.signal.removeEventListener('abort', onCallerAbort);
    }
  }
}

export function generateImage(opts: {
  providerId?: 'openai' | 'gemini' | 'fal_ai' | 'replicate' | 'stability';
  modelId?: string;
  prompt: string;
  negativePrompt?: string;
  aspectRatio?: '1:1' | '16:9' | '9:16' | '4:3' | '3:4';
  size?: '1024x1024' | '1792x1024' | '1024x1792';
  referenceImageUrl?: string;
  byokKey?: string;
}): Promise<{
  dataUrl: string;
  modelId: string;
  providerId: 'openai' | 'gemini' | 'fal_ai' | 'replicate' | 'stability';
  prompt: string;
}> {
  return requestJson('/api/image', {
    method: 'POST',
    body: JSON.stringify(opts),
  });
}

export function fetchWeatherCardData(
  city: string,
  apiKey?: string
): Promise<{
  weather: {
    location: string;
    tempC: number;
    feelsLikeC: number;
    humidity: number;
    windMps: number;
    condition: string;
  };
}> {
  return requestJson('/api/extras/weather', {
    method: 'POST',
    body: JSON.stringify({ city, ...(apiKey ? { apiKey } : {}) }),
  });
}

export function fetchPlacesCardData(
  query: string,
  apiKey?: string
): Promise<{
  places: Array<{ name: string; address: string; rating: number | null; reviews: number | null }>;
}> {
  return requestJson('/api/extras/places', {
    method: 'POST',
    body: JSON.stringify({ query, ...(apiKey ? { apiKey } : {}) }),
  });
}
