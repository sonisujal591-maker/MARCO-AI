import { sanitizeRawApiKey } from './keyDetection';
import {
  getModelMeta,
  getProviderMeta,
  isValidProviderId,
} from './providers';
import { getToolById, modelSupportsImageOutput } from './tools';
import type { KeyStorageMode, ProviderId } from './types';

export interface FieldErrors {
  [field: string]: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const MAX_PDF_BYTES = 6 * 1024 * 1024; // 6 MB

export function sanitizeText(value: unknown, maxLength = 12000): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLength);
}

export function isValidEmail(email: string): boolean {
  return EMAIL_RE.test(sanitizeText(email, 254));
}

export function validateToolExecution(
  toolId: string,
  rawInputs: Record<string, unknown>,
  pdfFile?: { name?: string; mimeType?: string; sizeBytes?: number; base64Data?: string } | null
): {
  valid: boolean;
  errors: FieldErrors;
  sanitizedInputs?: Record<string, string | boolean>;
} {
  const tool = getToolById(toolId);
  if (!tool) {
    return { valid: false, errors: { toolId: 'Selected AI tool was not found.' } };
  }

  const errors: FieldErrors = {};
  const sanitizedInputs: Record<string, string | boolean> = {};

  for (const field of tool.fields) {
    if (field.type === 'file') {
      if (field.required) {
        if (!pdfFile || !pdfFile.base64Data) {
          errors[field.id] = 'Please select or drop a PDF file to summarize.';
        } else if (pdfFile.mimeType !== 'application/pdf') {
          errors[field.id] = 'Only PDF (.pdf) documents are supported.';
        } else if (!pdfFile.sizeBytes || pdfFile.sizeBytes > MAX_PDF_BYTES) {
          errors[field.id] = 'PDF file must be 6 MB or smaller.';
        }
      }
      continue;
    }

    const rawVal = rawInputs[field.id];
    if (field.type === 'toggle') {
      sanitizedInputs[field.id] = Boolean(rawVal);
      continue;
    }

    const strVal = sanitizeText(rawVal ?? field.defaultValue ?? '', 12000);
    if (field.required && strVal.length < 3) {
      errors[field.id] = `${field.label} is required (minimum 3 characters).`;
    }
    sanitizedInputs[field.id] = strVal;
  }

  if (tool.isImageTool) {
    const selectedModel = String(sanitizedInputs.model || '');
    if (!modelSupportsImageOutput(selectedModel)) {
      errors.model = `Selected model "${selectedModel}" only supports text output. Choose an image-capable model.`;
    }
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors };
  }

  return { valid: true, errors: {}, sanitizedInputs };
}

export function validateChatTurn(raw: {
  messages?: Array<{ role?: unknown; content?: unknown }>;
}): {
  valid: boolean;
  error?: string;
  messages?: Array<{ role: 'user' | 'assistant'; content: string }>;
} {
  if (!Array.isArray(raw.messages) || raw.messages.length === 0) {
    return { valid: false, error: 'Please enter a message to send.' };
  }

  const sanitized: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  for (const item of raw.messages.slice(-24)) {
    const role = item.role === 'assistant' ? 'assistant' : 'user';
    const content = sanitizeText(item.content, 24000);
    if (!content) continue;
    sanitized.push({ role, content });
  }

  if (sanitized.length === 0 || sanitized[sanitized.length - 1].role !== 'user') {
    return { valid: false, error: 'The latest chat turn must be a non-empty user message.' };
  }

  return { valid: true, messages: sanitized };
}

export function validateAuthInput(
  mode: 'login' | 'register',
  raw: { name?: string; email?: string; password?: string; role?: string }
): {
  valid: boolean;
  errors: FieldErrors;
  sanitized?: { name: string; email: string; password: string; role: string };
} {
  const errors: FieldErrors = {};

  const name = sanitizeText(raw.name ?? '', 80);
  const email = sanitizeText(raw.email ?? '', 254).toLowerCase();
  const password = typeof raw.password === 'string' ? raw.password : '';
  const role = sanitizeText(raw.role ?? 'AI Workspace Member', 80) || 'AI Workspace Member';

  if (mode === 'register' && name.length < 2) {
    errors.name = 'Name must be at least 2 characters.';
  }
  if (!isValidEmail(email)) {
    errors.email = 'Enter a valid email address.';
  }
  if (password.length < 8) {
    errors.password = 'Password must be at least 8 characters.';
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: {},
    sanitized: { name, email, password, role },
  };
}

const MODEL_ID_RE = /^[a-zA-Z0-9._:/-]{2,120}$/;

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    h === 'localhost' ||
    h === '::1' ||
    h === '0.0.0.0' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal')
  ) {
    return true;
  }
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) {
    return true;
  }
  const m172 = h.match(/^172\.(\d+)\./);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  if (/^fc00:|^fd[0-9a-f]{2}:|^fe80:/i.test(h)) {
    return true;
  }
  return false;
}

export function validateCustomBaseUrl(
  rawUrl: unknown,
  options: { allowLocalhostForTests?: boolean } = {}
): { valid: boolean; url?: string; error?: string } {
  const trimmed = sanitizeText(rawUrl ?? '', 300).replace(/\/+$/, '');
  if (!trimmed) {
    return { valid: false, error: 'Enter a valid HTTPS OpenAI-compatible Base URL.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Base URL must be a valid URL (e.g. https://api.example.com/v1).' };
  }
  if (parsed.protocol !== 'https:' && !(options.allowLocalhostForTests && parsed.protocol === 'http:')) {
    return { valid: false, error: 'Custom provider Base URL must use HTTPS.' };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, error: 'Base URL must not embed credentials.' };
  }
  if (!options.allowLocalhostForTests && isPrivateOrLoopbackHost(parsed.hostname)) {
    return { valid: false, error: 'Private, loopback, or link-local hosts are blocked for security.' };
  }
  return { valid: true, url: parsed.toString().replace(/\/+$/, '') };
}

export function validateSettingsInput(raw: {
  workspaceName?: unknown;
  theme?: unknown;
  defaultTone?: unknown;
  defaultLanguage?: unknown;
  defaultProvider?: unknown;
  defaultModel?: unknown;
  perToolModels?: unknown;
  requestTimeoutMs?: unknown;
  persistHistoryOnServer?: unknown;
}): {
  valid: boolean;
  errors: FieldErrors;
  sanitized?: {
    workspaceName: string;
    theme: 'light' | 'dark';
    defaultTone: string;
    defaultLanguage: string;
    defaultProvider: ProviderId;
    defaultModel: string;
    perToolModels: Record<string, { providerId: ProviderId; modelId: string }>;
    requestTimeoutMs: number;
    persistHistoryOnServer: boolean;
  };
} {
  const errors: FieldErrors = {};
  const workspaceName = sanitizeText(raw.workspaceName, 100);
  const theme = raw.theme === 'dark' ? 'dark' : 'light';
  const defaultTone = sanitizeText(raw.defaultTone || 'Professional', 40) || 'Professional';
  const defaultLanguage = sanitizeText(raw.defaultLanguage || 'English', 40) || 'English';

  const candidateProvider: ProviderId = isValidProviderId(raw.defaultProvider)
    ? raw.defaultProvider
    : 'gemini';
  const providerMeta = getProviderMeta(candidateProvider);
  const requestedModelId = sanitizeText(raw.defaultModel ?? '', 120);
  const matchedModel = getModelMeta(requestedModelId, candidateProvider);
  const defaultModel =
    matchedModel && !matchedModel.supportsImageOutput
      ? matchedModel.id
      : MODEL_ID_RE.test(requestedModelId)
        ? requestedModelId
        : providerMeta?.defaultModelId || 'gemini-2.5-flash';

  const perToolModels: Record<string, { providerId: ProviderId; modelId: string }> = {};
  if (raw.perToolModels && typeof raw.perToolModels === 'object') {
    for (const [toolId, val] of Object.entries(raw.perToolModels as Record<string, unknown>)) {
      if (!getToolById(toolId) || !val || typeof val !== 'object') continue;
      const item = val as { providerId?: unknown; modelId?: unknown };
      if (!isValidProviderId(item.providerId)) continue;
      const cleanModelId = sanitizeText(item.modelId, 120);
      const m = getModelMeta(cleanModelId, item.providerId);
      if (m) {
        perToolModels[toolId] = { providerId: item.providerId, modelId: m.id };
      } else if (MODEL_ID_RE.test(cleanModelId)) {
        perToolModels[toolId] = { providerId: item.providerId, modelId: cleanModelId };
      }
    }
  }

  const rawTimeout = Number(raw.requestTimeoutMs);
  const requestTimeoutMs = Number.isFinite(rawTimeout)
    ? Math.min(60000, Math.max(5000, Math.round(rawTimeout)))
    : 28000;

  const persistHistoryOnServer = Boolean(raw.persistHistoryOnServer);

  if (workspaceName.length < 2) {
    errors.workspaceName = 'Workspace name must be at least 2 characters.';
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: {},
    sanitized: {
      workspaceName,
      theme,
      defaultTone,
      defaultLanguage,
      defaultProvider: candidateProvider,
      defaultModel,
      perToolModels,
      requestTimeoutMs,
      persistHistoryOnServer,
    },
  };
}

export function validateProviderConfigInput(raw: {
  providerId?: unknown;
  apiKey?: unknown;
  selectedModelId?: unknown;
  storageMode?: unknown;
  customBaseUrl?: unknown;
  providerLabel?: unknown;
  requireKey?: boolean;
}): {
  valid: boolean;
  errors: FieldErrors;
  sanitized?: {
    providerId: ProviderId;
    apiKey?: string;
    selectedModelId: string;
    storageMode: KeyStorageMode;
    customBaseUrl?: string;
    providerLabel?: string;
  };
} {
  const errors: FieldErrors = {};
  if (!isValidProviderId(raw.providerId)) {
    return { valid: false, errors: { providerId: 'Unsupported AI provider.' } };
  }
  const providerId = raw.providerId;
  const providerMeta = getProviderMeta(providerId)!;

  const rawKey = typeof raw.apiKey === 'string' ? sanitizeRawApiKey(raw.apiKey) : '';
  if (raw.requireKey && rawKey.length < 8) {
    errors.apiKey = 'Enter a valid API key (minimum 8 characters).';
  }
  if (rawKey && (rawKey.length < 8 || rawKey.length > 512)) {
    errors.apiKey = 'API key length must be between 8 and 512 characters.';
  }

  let customBaseUrl: string | undefined;
  if (raw.customBaseUrl !== undefined && String(raw.customBaseUrl).trim() !== '') {
    const urlCheck = validateCustomBaseUrl(raw.customBaseUrl);
    if (!urlCheck.valid || !urlCheck.url) {
      errors.customBaseUrl = urlCheck.error || 'Invalid custom Base URL.';
    } else {
      customBaseUrl = urlCheck.url;
    }
  }

  const requestedModel = sanitizeText(raw.selectedModelId ?? '', 120);
  const modelMeta = getModelMeta(requestedModel, providerId);
  const selectedModelId = modelMeta
    ? modelMeta.id
    : MODEL_ID_RE.test(requestedModel)
      ? requestedModel
      : providerMeta.defaultModelId;

  const storageMode: KeyStorageMode =
    raw.storageMode === 'encrypted_vault' ? 'encrypted_vault' : 'session_only';

  const providerLabel = sanitizeText(raw.providerLabel ?? '', 60) || undefined;

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: {},
    sanitized: {
      providerId,
      apiKey: rawKey || undefined,
      selectedModelId,
      storageMode,
      customBaseUrl,
      providerLabel,
    },
  };
}

export const MAX_SANDBOX_ATTACHMENT_BYTES = 512 * 1024; // 512 KB text attachment limit

export function validateSandboxInput(raw: {
  providerId?: unknown;
  modelId?: unknown;
  prompt?: unknown;
  systemPrompt?: unknown;
  messages?: unknown;
  attachments?: unknown;
  temperature?: unknown;
  maxOutputTokens?: unknown;
  topP?: unknown;
  timeoutMs?: unknown;
  stream?: unknown;
}): {
  valid: boolean;
  errors: FieldErrors;
  sanitized?: {
    providerId: ProviderId;
    modelId: string;
    prompt: string;
    systemPrompt: string;
    messages?: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
    attachments?: Array<{ name: string; textContent: string }>;
    temperature: number;
    maxOutputTokens: number;
    topP: number;
    timeoutMs: number;
    stream: boolean;
  };
} {
  const errors: FieldErrors = {};

  if (!isValidProviderId(raw.providerId)) {
    errors.providerId = 'Select a connected AI provider.';
  }
  const providerId: ProviderId = isValidProviderId(raw.providerId) ? raw.providerId : 'gemini';
  const modelIdRaw = sanitizeText(raw.modelId ?? '', 120);
  const modelMeta = getModelMeta(modelIdRaw, providerId);
  if (!modelMeta && !MODEL_ID_RE.test(modelIdRaw)) {
    errors.modelId = 'Select a valid model for this provider.';
  } else if (modelMeta?.supportsImageOutput || /-image$/i.test(modelIdRaw)) {
    errors.modelId = 'Select a text/chat model for Sandbox prompt testing.';
  }

  let sanitizedMessages:
    | Array<{ role: 'system' | 'user' | 'assistant'; content: string }>
    | undefined;
  if (Array.isArray(raw.messages) && raw.messages.length > 0) {
    sanitizedMessages = [];
    for (const entry of raw.messages.slice(0, 32)) {
      if (!entry || typeof entry !== 'object') continue;
      const item = entry as { role?: unknown; content?: unknown };
      const role =
        item.role === 'system'
          ? 'system'
          : item.role === 'assistant'
            ? 'assistant'
            : 'user';
      const content = sanitizeText(item.content ?? '', 24000);
      if (!content) continue;
      sanitizedMessages.push({ role, content });
    }
  }

  let sanitizedAttachments: Array<{ name: string; textContent: string }> | undefined;
  if (Array.isArray(raw.attachments) && raw.attachments.length > 0) {
    sanitizedAttachments = [];
    for (const entry of raw.attachments.slice(0, 3)) {
      if (!entry || typeof entry !== 'object') continue;
      const item = entry as { name?: unknown; textContent?: unknown; sizeBytes?: unknown };
      const name = sanitizeText(item.name ?? 'attachment.txt', 120);
      const textContent = sanitizeText(item.textContent ?? '', 24000);
      if (!textContent) continue;
      sanitizedAttachments.push({ name: name || 'attachment.txt', textContent });
    }
  }

  const prompt = sanitizeText(raw.prompt ?? '', 24000);
  const hasUserTurnInMessages = Boolean(sanitizedMessages?.some((m) => m.role === 'user'));
  const hasAttachments = Boolean(sanitizedAttachments && sanitizedAttachments.length > 0);
  if (prompt.length < 1 && !hasUserTurnInMessages && !hasAttachments) {
    errors.prompt =
      sanitizedMessages && sanitizedMessages.length > 0
        ? 'Your messages payload only contains system messages — add at least one user message before sending.'
        : 'Enter a prompt or attach a file to test in the AI Sandbox.';
  }

  const systemPrompt = sanitizeText(raw.systemPrompt ?? '', 8000);

  const rawTemp = Number(raw.temperature);
  const temperature = Number.isFinite(rawTemp) ? Math.min(2, Math.max(0, rawTemp)) : 0.7;

  const maxLimit = modelMeta?.maxOutputTokensLimit ?? 8192;
  const rawMax = Number(raw.maxOutputTokens);
  const maxOutputTokens = Number.isFinite(rawMax)
    ? Math.min(maxLimit, Math.max(32, Math.round(rawMax)))
    : 1024;

  const rawTopP = Number(raw.topP);
  const topP = Number.isFinite(rawTopP) ? Math.min(1, Math.max(0.05, rawTopP)) : 1;

  const rawTimeout = Number(raw.timeoutMs);
  const timeoutMs = Number.isFinite(rawTimeout)
    ? Math.min(60000, Math.max(5000, Math.round(rawTimeout)))
    : 28000;

  const stream = raw.stream !== false;

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: {},
    sanitized: {
      providerId,
      modelId: modelMeta ? modelMeta.id : modelIdRaw,
      prompt,
      systemPrompt,
      messages: sanitizedMessages && sanitizedMessages.length > 0 ? sanitizedMessages : undefined,
      attachments:
        sanitizedAttachments && sanitizedAttachments.length > 0 ? sanitizedAttachments : undefined,
      temperature,
      maxOutputTokens,
      topP,
      timeoutMs,
      stream,
    },
  };
}
