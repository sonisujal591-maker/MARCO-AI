import type {
  AllowedEmailEntry,
  AuditLogEntry,
  AuthStatus,
  BillingStatusResponse,
  Conversation,
  GuestConfig,
  IntegrationKeyId,
  IntegrationKeyStatus,
  LlmProviderId,
  MarcoSettings,
  Project,
  PromptTemplate,
  ProviderSummary,
  SearchSource,
  UploadedFilePayload,
  UserPublic,
  UserRole,
} from '../../shared/types';

export class ApiClientError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly providerId?: LlmProviderId;
  readonly modelHidden?: boolean;

  constructor(
    message: string,
    opts: { status: number; code?: string; providerId?: LlmProviderId; modelHidden?: boolean }
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = opts.status;
    this.code = opts.code;
    this.providerId = opts.providerId;
    this.modelHidden = opts.modelHidden;
  }
}

let unauthorizedHandler: (() => void) | null = null;
let hasAuthenticatedSession = false;

export function setOnSessionExpired(handler: () => void): void {
  unauthorizedHandler = handler;
}

export function setClientSessionActive(active: boolean): void {
  hasAuthenticatedSession = active;
}

async function requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('X-Requested-With', 'marco-ai');
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...init,
    headers,
    credentials: 'include',
  });

  if (res.status === 401 && hasAuthenticatedSession && !url.startsWith('/api/auth/')) {
    hasAuthenticatedSession = false;
    unauthorizedHandler?.();
  }

  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = {};
  }

  if (!res.ok) {
    throw new ApiClientError(
      typeof json.error === 'string' ? json.error : `Request failed (${res.status})`,
      {
        status: res.status,
        code: typeof json.code === 'string' ? json.code : undefined,
        providerId:
          typeof json.providerId === 'string' ? (json.providerId as LlmProviderId) : undefined,
      }
    );
  }

  return json as T;
}

/* ---------------------------------- Auth ---------------------------------- */

export function getAuthStatus(): Promise<AuthStatus> {
  return requestJson<AuthStatus>('/api/auth/me');
}

export function bootstrapInitialAdmin(
  email: string,
  password: string,
  confirm: string
): Promise<AuthStatus> {
  return requestJson<AuthStatus>('/api/auth/bootstrap', {
    method: 'POST',
    body: JSON.stringify({ email, password, confirm }),
  });
}

export function setupAccountPassword(
  email: string,
  password: string,
  confirm: string
): Promise<AuthStatus> {
  return requestJson<AuthStatus>('/api/auth/setup', {
    method: 'POST',
    body: JSON.stringify({ email, password, confirm }),
  });
}

export function loginWorkspace(email: string, password: string): Promise<AuthStatus> {
  return requestJson<AuthStatus>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
}

export function logoutWorkspace(): Promise<{ ok: boolean }> {
  return requestJson<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
}

export function changeOwnPassword(
  currentPassword: string,
  newPassword: string,
  confirm: string
): Promise<{ ok: boolean }> {
  return requestJson<{ ok: boolean }>('/api/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword, confirm }),
  });
}

/* --------------------------------- Admin ---------------------------------- */

export function fetchAdminUsers(): Promise<{
  users: UserPublic[];
  allowlist: AllowedEmailEntry[];
}> {
  return requestJson('/api/admin/users');
}

export function addAdminAllowEmail(
  email: string,
  role: UserRole
): Promise<{ users: UserPublic[]; allowlist: AllowedEmailEntry[] }> {
  return requestJson('/api/admin/allowlist', {
    method: 'POST',
    body: JSON.stringify({ email, role }),
  });
}

export function removeAdminAllowEmail(
  email: string
): Promise<{ users: UserPublic[]; allowlist: AllowedEmailEntry[] }> {
  return requestJson(`/api/admin/allowlist/${encodeURIComponent(email)}`, {
    method: 'DELETE',
  });
}

export function setAdminUserDisabled(
  id: string,
  disabled: boolean
): Promise<{ user: UserPublic }> {
  return requestJson(`/api/admin/users/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ disabled }),
  });
}

export function resetAdminUserPassword(id: string): Promise<{ ok: boolean }> {
  return requestJson(`/api/admin/users/${encodeURIComponent(id)}/reset-password`, {
    method: 'POST',
  });
}

export function deleteAdminUser(id: string): Promise<{ ok: boolean }> {
  return requestJson(`/api/admin/users/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function fetchAdminAuditLogs(): Promise<{ logs: AuditLogEntry[] }> {
  return requestJson('/api/admin/audit-logs');
}

export function grantAdminUserPro(
  id: string,
  reason: string,
  revoke = false
): Promise<{ ok: boolean; user: UserPublic }> {
  return requestJson(`/api/admin/users/${encodeURIComponent(id)}/grant-pro`, {
    method: 'POST',
    body: JSON.stringify({ reason, revoke }),
  });
}

/* -------------------------------- Billing --------------------------------- */

export function fetchBillingMe(): Promise<BillingStatusResponse> {
  return requestJson<BillingStatusResponse>('/api/billing/me');
}

export function createBillingCheckout(): Promise<{ url: string }> {
  return requestJson<{ url: string }>('/api/billing/checkout', {
    method: 'POST',
  });
}

export function createBillingPortal(): Promise<{ url: string }> {
  return requestJson<{ url: string }>('/api/billing/portal', {
    method: 'POST',
  });
}

/* ----------------------------- Keys & Models ------------------------------ */

export function fetchIntegrationKeys(): Promise<{ keys: IntegrationKeyStatus[] }> {
  return requestJson<{ keys: IntegrationKeyStatus[] }>('/api/keys');
}

export function verifyIntegrationKey(
  providerId: IntegrationKeyId,
  apiKey: string,
  shared?: boolean
): Promise<{
  ok: boolean;
  status: IntegrationKeyStatus;
  providerSummary?: ProviderSummary;
}> {
  return requestJson('/api/keys/verify', {
    method: 'POST',
    body: JSON.stringify({ providerId, apiKey, shared }),
  });
}

export function removeIntegrationKey(
  providerId: IntegrationKeyId,
  shared?: boolean
): Promise<{ ok: boolean; status: IntegrationKeyStatus }> {
  const qs = shared ? '?shared=true' : '';
  return requestJson(`/api/keys/${encodeURIComponent(providerId)}${qs}`, {
    method: 'DELETE',
  });
}

export function verifyGuestByokKey(
  providerId: LlmProviderId,
  apiKey: string
): Promise<{ ok: boolean; providerSummary: ProviderSummary }> {
  return requestJson('/api/models/guest-verify', {
    method: 'POST',
    body: JSON.stringify({ providerId, apiKey }),
  });
}

export function fetchModelsAndSettings(): Promise<{
  providers: ProviderSummary[];
  settings: MarcoSettings;
  guestConfig: GuestConfig;
}> {
  return requestJson('/api/models');
}

export function syncModels(providerId?: LlmProviderId): Promise<{
  providers: ProviderSummary[];
  provider?: ProviderSummary;
}> {
  return requestJson('/api/models/sync', {
    method: 'POST',
    body: JSON.stringify(providerId ? { providerId } : {}),
  });
}

export function fetchSettingsBundle(): Promise<{
  settings: MarcoSettings;
  providers: ProviderSummary[];
  keys: IntegrationKeyStatus[];
}> {
  return requestJson('/api/settings');
}

export function updateSettings(settings: MarcoSettings): Promise<{ settings: MarcoSettings }> {
  return requestJson('/api/settings', {
    method: 'PUT',
    body: JSON.stringify(settings),
  });
}

/* ------------------------------ Chat Streaming ---------------------------- */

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
  signal?: AbortSignal;
  onChunk: (text: string) => void;
  onReasoning?: (text: string) => void;
  onSources?: (sources: SearchSource[]) => void;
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
  }, 60_000);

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

    if (res.status === 401) {
      if (hasAuthenticatedSession) {
        hasAuthenticatedSession = false;
        unauthorizedHandler?.();
      }
      const errJson = (await res.json().catch(() => ({}))) as {
        message?: string;
        error?: string;
        code?: string;
      };
      throw new ApiClientError(
        errJson.message || errJson.error || 'Sign in to use this feature.',
        {
          status: 401,
          code: errJson.code || 'SESSION_EXPIRED',
        }
      );
    }

    if (!res.ok || !res.body) {
      const errJson = (await res.json().catch(() => ({}))) as {
        message?: string;
        error?: string;
        code?: string;
      };
      throw new ApiClientError(
        errJson.message || errJson.error || 'Could not reach the provider. Retry in a moment.',
        {
          status: res.status,
          code: errJson.code,
          providerId: params.providerId,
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
            status: 400,
            code: typeof payload.code === 'string' ? payload.code : 'CHAT_ERROR',
            providerId:
              typeof payload.providerId === 'string'
                ? (payload.providerId as LlmProviderId)
                : params.providerId,
            modelHidden: Boolean(payload.modelHidden),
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

/* ------------------------- Files, Images, Exports ------------------------- */

export async function uploadAndExtractFiles(files: File[]): Promise<UploadedFilePayload[]> {
  const form = new FormData();
  for (const file of files) {
    form.append('files', file);
  }
  const data = await requestJson<{ files: UploadedFilePayload[] }>('/api/files/extract', {
    method: 'POST',
    body: form,
  });
  return data.files;
}

export function generateImage(opts: {
  providerId?: 'openai' | 'gemini';
  modelId?: string;
  prompt: string;
  size?: '1024x1024' | '1792x1024' | '1024x1792';
}): Promise<{
  dataUrl: string;
  modelId: string;
  providerId: 'openai' | 'gemini';
  prompt: string;
}> {
  return requestJson('/api/image', {
    method: 'POST',
    body: JSON.stringify(opts),
  });
}

export function exportChatDocument(opts: {
  format: 'md' | 'pdf' | 'docx' | 'pptx' | 'xlsx';
  title: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string; modelId?: string; createdAt?: string }>;
}): Promise<{ fileName: string; downloadUrl: string }> {
  return requestJson('/api/docs/generate', {
    method: 'POST',
    body: JSON.stringify(opts),
  });
}

/* --------------------- Conversations, Projects, Prompts ------------------- */

export function fetchConversations(): Promise<{ conversations: Conversation[] }> {
  return requestJson('/api/conversations');
}

export function saveConversation(conv: Conversation): Promise<{ conversation: Conversation }> {
  return requestJson(`/api/conversations/${encodeURIComponent(conv.id)}`, {
    method: 'PUT',
    body: JSON.stringify(conv),
  });
}

export function deleteConversation(id: string): Promise<{ ok: boolean }> {
  return requestJson(`/api/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function shareConversation(id: string): Promise<{ shareId: string }> {
  return requestJson(`/api/conversations/${encodeURIComponent(id)}/share`, {
    method: 'POST',
  });
}

export function fetchSharedConversation(shareId: string): Promise<{ conversation: Conversation }> {
  return requestJson(`/api/share/${encodeURIComponent(shareId)}`);
}

export function fetchProjects(): Promise<{ projects: Project[] }> {
  return requestJson('/api/projects');
}

export function saveProject(project: Project): Promise<{ project: Project }> {
  return requestJson(`/api/projects/${encodeURIComponent(project.id)}`, {
    method: 'PUT',
    body: JSON.stringify(project),
  });
}

export function deleteProject(id: string): Promise<{ ok: boolean }> {
  return requestJson(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function fetchPromptTemplates(): Promise<{ prompts: PromptTemplate[] }> {
  return requestJson('/api/prompts');
}

export function savePromptTemplate(prompt: PromptTemplate): Promise<{ prompt: PromptTemplate }> {
  return requestJson(`/api/prompts/${encodeURIComponent(prompt.id)}`, {
    method: 'PUT',
    body: JSON.stringify(prompt),
  });
}

export function deletePromptTemplate(id: string): Promise<{ ok: boolean }> {
  return requestJson(`/api/prompts/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function fetchWeatherCardData(city: string): Promise<{
  weather: {
    location: string;
    tempC: number;
    feelsLikeC: number;
    humidity: number;
    windMps: number;
    condition: string;
  };
}> {
  return requestJson(`/api/extras/weather?city=${encodeURIComponent(city)}`);
}

export function fetchPlacesCardData(q: string): Promise<{
  places: Array<{ name: string; address: string; rating: number | null; reviews: number | null }>;
}> {
  return requestJson(`/api/extras/places?q=${encodeURIComponent(q)}`);
}
