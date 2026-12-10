import { z } from 'zod';

export const MAX_MESSAGE_LENGTH = 32000;
export const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024; // 20 MB (authenticated users)
export const GUEST_MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB (guests)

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

export const llmProviderSchema = z.enum(['groq', 'openai', 'anthropic', 'gemini']);

export const integrationKeySchema = z.enum([
  'groq',
  'openai',
  'anthropic',
  'gemini',
  'tavily',
  'brave',
  'openweather',
  'google_places',
]);

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email('Enter a valid email address.')
  .max(254, 'Email is too long.');

export const strongPasswordSchema = z
  .string()
  .min(10, 'Password must be at least 10 characters.')
  .max(256, 'Password must be at most 256 characters.');

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Password is required').max(256),
});

export const setupAccountSchema = z
  .object({
    email: emailSchema,
    password: strongPasswordSchema,
    confirm: z.string().min(1, 'Please confirm your password.').max(256),
  })
  .refine((d) => d.password === d.confirm, {
    message: 'Passwords do not match.',
    path: ['confirm'],
  })
  .refine((d) => d.password.toLowerCase() !== d.email.toLowerCase(), {
    message: 'Password must not equal your email address.',
    path: ['password'],
  });

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required').max(256),
    newPassword: strongPasswordSchema,
    confirm: z.string().min(1, 'Please confirm your new password.').max(256),
  })
  .refine((d) => d.newPassword === d.confirm, {
    message: 'New passwords do not match.',
    path: ['confirm'],
  });

export const adminAllowEmailSchema = z.object({
  email: emailSchema,
  role: z.enum(['admin', 'user']).default('user'),
});

export const adminUpdateUserSchema = z.object({
  disabled: z.boolean(),
});

export const adminGrantProSchema = z.object({
  reason: z.string().trim().min(3, 'Enter a reason (at least 3 characters).').max(300),
  revoke: z.boolean().optional(),
});

export const verifyKeySchema = z.object({
  providerId: integrationKeySchema,
  apiKey: z.string().trim().min(8, 'API key is too short').max(512),
  shared: z.boolean().optional(),
});

export const guestVerifyKeySchema = z.object({
  providerId: llmProviderSchema,
  apiKey: z.string().trim().min(8, 'API key is too short').max(512),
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
});

export const imageGenSchema = z.object({
  providerId: z.enum(['openai', 'gemini']).optional(),
  modelId: z.string().trim().max(180).optional(),
  prompt: z.string().trim().min(2).max(4000),
  size: z.enum(['1024x1024', '1792x1024', '1024x1792']).default('1024x1024'),
});

export const settingsSchema = z.object({
  defaultProvider: llmProviderSchema,
  defaultModel: z.string().trim().min(1).max(180),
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

export const exportDocSchema = z.object({
  format: z.enum(['md', 'pdf', 'docx', 'pptx', 'xlsx']),
  title: z.string().trim().min(1).max(120),
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(60000),
        modelId: z.string().max(120).optional(),
        createdAt: z.string().max(60).optional(),
      })
    )
    .min(1)
    .max(200),
});

export const createPaymentOrderSchema = z.object({
  planId: z.literal('pro').default('pro'),
  billingCycle: z.enum(['monthly', 'yearly']).default('monthly'),
  preferredGateway: z.enum(['stripe', 'marco_pay']).optional(),
});

export const processGatewayPaymentSchema = z.object({
  orderId: z.string().trim().min(6).max(120),
  paymentMethod: z.enum(['card', 'upi', 'netbanking', 'wallet']),
  cardHolder: z.string().trim().min(2).max(120).optional(),
  cardLast4: z
    .string()
    .trim()
    .regex(/^\d{4}$/, 'Invalid card suffix.')
    .optional(),
  cardBrand: z.string().trim().min(2).max(32).optional(),
  cardExpiry: z
    .string()
    .trim()
    .regex(/^\d{2}\/\d{2}$/, 'Expiry must be MM/YY.')
    .optional(),
  upiId: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9]{2,32}$/, 'Enter a valid UPI ID (e.g. name@bank).')
    .optional(),
  bankName: z.string().trim().min(2).max(80).optional(),
  walletProvider: z.string().trim().min(2).max(60).optional(),
});

export const cancelSubscriptionSchema = z.object({
  reason: z.string().trim().max(300).optional(),
});
