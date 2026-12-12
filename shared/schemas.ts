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
