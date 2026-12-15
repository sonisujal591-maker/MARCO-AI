import { z } from 'zod';

export const MAX_MESSAGE_LENGTH = 32000;
export const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024; // 20 MB client-side parsing limit
export const GUEST_MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024;

export const ALLOWED_FILE_EXTENSIONS = new Set([
  'pdf',
  'docx',
  'xlsx',
  'csv',
  'txt',
  'md',
  'json',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
]);

export const llmProviderSchema = z.enum(['openrouter', 'groq', 'openai', 'anthropic', 'gemini']);

export const integrationKeySchema = z.enum([
  'openrouter',
  'groq',
  'openai',
  'anthropic',
  'gemini',
  'fal_ai',
  'replicate',
  'stability',
  'tavily',
  'brave',
  'openweather',
  'google_places',
]);

export const discoverKeySchema = z.object({
  providerId: integrationKeySchema,
  apiKey: z.string().trim().min(8, 'API key is too short').max(512),
});

export const adminConnectProviderSchema = z.object({
  providerId: integrationKeySchema,
  apiKey: z.string().trim().min(8, 'API key must be at least 8 characters').max(512),
  confirmOverwrite: z.boolean().optional(),
});

export const providerTestSchema = z.object({
  providerId: integrationKeySchema,
  modelId: z.string().trim().max(180).optional(),
  apiKey: z.string().trim().min(8, 'API key must be at least 8 characters').max(512).optional(),
});

export const adminModelUpdateSchema = z.object({
  displayName: z.string().trim().min(2, 'Display name must be at least 2 characters').max(80).optional(),
  enabled: z.boolean().optional(),
  isDefault: z.boolean().optional(),
});

export const attachmentSchema = z.object({
  id: z.string().max(100),
  name: z.string().min(1).max(200),
  mimeType: z.string().max(120),
  sizeBytes: z.number().int().min(0).max(MAX_FILE_SIZE_BYTES),
  kind: z.enum(['text', 'image']),
  extractedText: z.string().max(150000).optional(),
  imageDataUrl: z.string().max(10_000_000).optional(),
});

export const chatMessageInputSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().min(1).max(MAX_MESSAGE_LENGTH),
  attachments: z.array(attachmentSchema).max(6).optional(),
});

export const chatRequestSchema = z.object({
  providerId: llmProviderSchema,
  modelId: z.string().trim().min(1).max(180),
  messages: z.array(chatMessageInputSchema).min(1).max(80),
  temperature: z.number().min(0).max(2).default(0.7),
  maxTokens: z.number().int().min(64).max(32768).default(2048),
  topP: z.number().min(0.05).max(1).default(1),
  systemPrompt: z.string().max(12000).optional(),
  useWebSearch: z.boolean().optional(),
  byokKey: z.string().trim().min(8).max(512).optional(),
  searchKey: z.string().trim().min(8).max(512).optional(),
  searchProvider: z.enum(['tavily', 'brave']).optional(),
  requestId: z.string().trim().min(4).max(140).optional(),
});

export const imageGenSchema = z.object({
  providerId: z.enum(['openai', 'gemini', 'fal_ai', 'replicate', 'stability']).optional(),
  modelId: z.string().trim().max(180).optional(),
  prompt: z.string().trim().min(2).max(4000),
  negativePrompt: z.string().trim().max(2000).optional(),
  aspectRatio: z.enum(['1:1', '16:9', '9:16', '4:3', '3:4']).optional(),
  size: z.enum(['1024x1024', '1792x1024', '1024x1792']).default('1024x1024'),
  referenceImageUrl: z.string().max(12_000_000).optional(),
  byokKey: z.string().trim().min(8).max(512).optional(),
  requestId: z.string().trim().min(4).max(140).optional(),
});

export const videoGenSchema = z.object({
  prompt: z.string().trim().min(2, 'Prompt is required').max(4000),
  negativePrompt: z.string().trim().max(2000).optional(),
  modelId: z.string().trim().min(1).max(180),
  providerId: z.enum(['fal_ai', 'replicate']).optional(),
  imageUrl: z.string().max(12_000_000).optional(),
  aspectRatio: z.enum(['16:9', '9:16', '1:1']).default('16:9'),
  duration: z.enum(['5', '10']).default('5'),
  resolution: z.enum(['720p', '1080p']).default('720p'),
  requestId: z.string().trim().min(4).max(140).optional(),
});

export const weatherExtrasSchema = z.object({
  city: z.string().trim().min(1, 'City is required.').max(120),
  apiKey: z.string().trim().min(8).max(512).optional(),
});

export const placesExtrasSchema = z.object({
  query: z.string().trim().min(1, 'Query is required.').max(200),
  apiKey: z.string().trim().min(8).max(512).optional(),
});

export const settingsSchema = z.object({
  defaultProvider: llmProviderSchema,
  defaultModel: z.string().trim().max(180),
  temperature: z.number().min(0).max(2),
  maxTokens: z.number().int().min(64).max(32768),
  topP: z.number().min(0.05).max(1),
  systemPrompt: z.string().max(12000),
  showHiddenModels: z.boolean(),
  theme: z.enum(['dark', 'light']),
  language: z.enum(['en', 'gu']),
  features: z.object({
    webSearch: z.boolean(),
    imageGen: z.boolean(),
    codePreview: z.boolean(),
    voice: z.boolean(),
  }),
});

export const countryCodeSchema = z
  .string()
  .trim()
  .regex(/^\+\d{1,4}$/, 'Select a valid country code (e.g. +91, +1).');

export const phoneLocalSchema = z
  .string()
  .trim()
  .regex(/^\d{6,15}$/, 'Enter a valid mobile number (digits only).');

export const emailSchema = z.string().trim().toLowerCase().email('Enter a valid email address.');

export const passwordValueSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters.')
  .max(128, 'Password is too long.');

export const bootstrapAdminSchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required.').max(100),
    email: emailSchema,
    password: passwordValueSchema,
    confirmPassword: z.string(),
    countryCode: countryCodeSchema.optional(),
    phoneNumber: phoneLocalSchema.optional(),
  })
  .refine((v) => v.password === v.confirmPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  });

export const emailSignupSchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required.').max(100),
    email: emailSchema,
    password: passwordValueSchema,
    confirmPassword: z.string(),
    otpVerificationToken: z.string().min(16).max(512).optional(),
  })
  .refine((v) => v.password === v.confirmPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  });

export const emailLoginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Password is required.').max(128),
});

export const phoneLoginSchema = z.object({
  countryCode: countryCodeSchema,
  phoneNumber: phoneLocalSchema,
  password: z.string().min(1, 'Password is required.').max(128),
});

export const otpSendSchema = z.object({
  channel: z.enum(['sms', 'email']),
  purpose: z.enum(['signup', 'login', 'reset_password', 'verify_phone']),
  email: emailSchema.optional(),
  countryCode: countryCodeSchema.optional(),
  phoneNumber: phoneLocalSchema.optional(),
});

export const otpVerifySchema = z.object({
  channel: z.enum(['sms', 'email']),
  purpose: z.enum(['signup', 'login', 'reset_password', 'verify_phone']),
  email: emailSchema.optional(),
  countryCode: countryCodeSchema.optional(),
  phoneNumber: phoneLocalSchema.optional(),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6-digit verification code.'),
});

export const phoneSignupCompleteSchema = z
  .object({
    verificationToken: z.string().min(16).max(512),
    name: z.string().trim().min(1, 'Name is required.').max(100),
    email: emailSchema.optional(),
    password: passwordValueSchema.optional(),
    confirmPassword: z.string().optional(),
  })
  .refine(
    (v) => {
      if (!v.password && !v.confirmPassword) return true;
      return v.password === v.confirmPassword;
    },
    { message: 'Passwords do not match.', path: ['confirmPassword'] }
  );

export const googleLoginSchema = z.object({
  credential: z.string().trim().min(20, 'Invalid Google credential.'),
});

export const passwordResetSchema = z
  .object({
    resetToken: z.string().min(16).max(512),
    newPassword: passwordValueSchema,
    confirmPassword: z.string(),
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  });

export const passwordChangeSchema = z
  .object({
    currentPassword: z.string().max(128).optional(),
    newPassword: passwordValueSchema,
    confirmPassword: z.string(),
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  });

export const profileUpdateSchema = z.object({
  name: z.string().trim().min(1, 'Name is required.').max(100),
});

export const conversationSaveSchema = z.object({
  id: z.string().trim().min(1).max(160),
  title: z.string().max(240),
  pinned: z.boolean().optional(),
  projectId: z.string().max(160).nullable().optional(),
  systemPrompt: z.string().max(12000).nullable().optional(),
  providerId: llmProviderSchema,
  modelId: z.string().trim().max(180),
  shareId: z.string().max(160).nullable().optional(),
  messages: z.array(z.record(z.string(), z.unknown())).max(500),
  createdAt: z.string().max(80),
  updatedAt: z.string().max(80),
});

export const projectSaveSchema = z.object({
  id: z.string().trim().min(1).max(160),
  name: z.string().trim().min(1).max(160),
  customInstruction: z.string().max(12000),
  files: z.array(attachmentSchema).max(20),
  createdAt: z.string().max(80),
  updatedAt: z.string().max(80),
});

export const promptSaveSchema = z.object({
  id: z.string().trim().min(1).max(160),
  title: z.string().trim().min(1).max(160),
  tag: z.string().trim().min(1).max(60),
  content: z.string().trim().min(1).max(20000),
  createdAt: z.string().max(80),
});

export const centralModelSlotSchema = z.object({
  slot: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  id: z.string().trim().min(1).max(180),
  label: z.string().trim().min(1).max(80),
  providerTag: z.string().trim().min(1).max(40),
  enabled: z.boolean(),
  capability: z.enum(['chat', 'vision', 'reasoning', 'image-gen', 'hidden']),
  description: z.string().trim().max(200).optional(),
});

export const adminCentralAiConfigSchema = z
  .object({
    defaultModelId: z.string().trim().min(1).max(180),
    models: z.array(centralModelSlotSchema).min(1).max(20),
  })
  .refine((v) => v.models.some((m) => m.enabled), {
    message: 'At least one AI model must remain enabled.',
    path: ['models'],
  });

/* --------------------- Pricing, Credits & Razorpay Schemas ----------------- */

export const paidPlanIdSchema = z.enum(['basic', 'pro', 'ultra']);
export const billingCycleSchema = z.enum(['monthly', 'yearly']);

export const validateCouponSchema = z.object({
  code: z.string().trim().min(2).max(40),
  planId: paidPlanIdSchema,
  billingCycle: billingCycleSchema.default('monthly'),
});

export const createRazorpayOrderSchema = z.object({
  planId: paidPlanIdSchema,
  billingCycle: billingCycleSchema.default('monthly'),
  couponCode: z.string().trim().max(40).optional(),
  recurringConsent: z.boolean().optional().default(false),
  customerGstin: z.string().trim().max(20).optional(),
  customerState: z.string().trim().max(60).optional(),
});

export const verifyRazorpayPaymentSchema = z.object({
  orderId: z.string().trim().min(3).max(120),
  razorpay_order_id: z.string().trim().max(120).optional(),
  razorpay_subscription_id: z.string().trim().max(120).optional(),
  razorpay_payment_id: z.string().trim().min(4).max(120),
  razorpay_signature: z.string().trim().min(16).max(256),
  customerGstin: z.string().trim().max(20).optional(),
  customerState: z.string().trim().max(60).optional(),
});

export const reportPaymentFailureSchema = z.object({
  orderId: z.string().trim().min(3).max(120),
  razorpay_payment_id: z.string().trim().max(120).optional(),
  reason: z.string().trim().min(1).max(400),
});

export const switchPlanSchema = z.object({
  targetPlanId: paidPlanIdSchema,
  billingCycle: billingCycleSchema.default('monthly'),
  couponCode: z.string().trim().max(40).optional(),
  recurringConsent: z.boolean().optional().default(false),
});

export const adminPlanUpsertSchema = z.object({
  id: z.enum(['free', 'basic', 'pro', 'ultra']),
  name: z.string().trim().min(1).max(60),
  nameGu: z.string().trim().max(60).optional().default(''),
  tagline: z.string().trim().min(1).max(200),
  monthlyPriceInrPaise: z.number().int().min(0).max(50_000_000),
  yearlyPriceInrPaise: z.number().int().min(0).max(500_000_000),
  monthlyDiscountPct: z.number().int().min(0).max(95).default(0),
  yearlyDiscountPct: z.number().int().min(0).max(95).default(20),
  monthlyCredits: z.number().int().min(0).max(10_000_000),
  dailyMessageLimit: z.number().int().min(1).max(1_000_000),
  maxUploadBytes: z.number().int().min(1024).max(100 * 1024 * 1024),
  imageLimitMonthly: z.number().int().min(0).max(1_000_000),
  videoLimitMonthly: z.number().int().min(0).max(1_000_000),
  modelCategories: z.array(z.string().trim().min(1).max(40)).min(1).max(10),
  maxImageResolution: z.string().trim().min(1).max(60),
  maxVideoDurationSec: z.number().int().min(0).max(300),
  storageLimitMb: z.number().int().min(10).max(10_000_000),
  priorityQueue: z.boolean(),
  commercialRights: z.boolean(),
  supportLevel: z.string().trim().min(1).max(80),
  razorpayMonthlyPlanId: z.string().trim().max(120).nullable().optional(),
  razorpayYearlyPlanId: z.string().trim().max(120).nullable().optional(),
  isRecommended: z.boolean(),
  enabled: z.boolean(),
  sortOrder: z.number().int().min(0).max(100),
  features: z
    .array(
      z.object({
        id: z.string().trim().max(120).optional(),
        label: z.string().trim().min(1).max(180),
        comparisonKey: z.string().trim().max(60).nullable().optional(),
        comparisonValue: z.string().trim().max(120).nullable().optional(),
        included: z.boolean().default(true),
      })
    )
    .max(40)
    .optional(),
});

export const adminCreditRateSchema = z.object({
  id: z.string().trim().min(2).max(100),
  category: z.enum(['basic_chat', 'advanced_chat', 'image', 'video']),
  modelPattern: z.string().trim().min(1).max(140),
  displayName: z.string().trim().min(1).max(120),
  creditsPerUnit: z.number().int().min(1).max(10000),
  durationMultipliers: z.record(z.string(), z.number().min(0.5).max(20)).optional().default({ '5': 1, '10': 2 }),
  enabled: z.boolean().default(true),
});

export const adminCouponSchema = z.object({
  id: z.string().trim().max(120).optional(),
  code: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[A-Za-z0-9_-]+$/, 'Coupon code can only use letters, numbers, - and _.'),
  discountType: z.enum(['percentage', 'fixed_inr']),
  discountValue: z.number().int().min(1).max(5_000_000),
  applicablePlans: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
  firstPurchaseOnly: z.boolean().default(false),
  maxRedemptions: z.number().int().min(1).max(1_000_000).nullable().optional(),
  expiresAt: z.string().trim().max(80).nullable().optional(),
  enabled: z.boolean().default(true),
});

export const adminPaymentSettingsSchema = z.object({
  mode: z.enum(['test', 'live']),
  razorpayKeyId: z.string().trim().max(120).optional(),
  razorpayKeySecret: z.string().trim().max(256).optional(),
  razorpayWebhookSecret: z.string().trim().max(256).optional(),
  recurringEnabled: z.boolean(),
  promoBadgeEnabled: z.boolean(),
  promoBadgeText: z.string().trim().max(120),
});

export const adminGstSettingsSchema = z.object({
  businessName: z.string().trim().min(1).max(160),
  businessAddress: z.string().trim().min(1).max(400),
  gstin: z.string().trim().max(30),
  stateCode: z.string().trim().min(1).max(10),
  gstRatePct: z.number().min(0).max(50),
  invoicePrefix: z.string().trim().min(1).max(30),
});

export const adminRefundSchema = z.object({
  reason: z.string().trim().min(2).max(300).default('Admin issued refund'),
  revokePlan: z.boolean().default(true),
});

export const adminCreditAdjustSchema = z.object({
  userId: z.string().trim().min(1).max(120),
  delta: z.number().int().min(-1_000_000).max(1_000_000).refine((v) => v !== 0, 'Adjustment cannot be 0'),
  reason: z.string().trim().min(2).max(200),
});
