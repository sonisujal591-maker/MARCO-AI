import type {
  AiStatusSnapshot,
  ApiConnectionStatus,
  ApiKeyDetectionResult,
  ConnectionStageEvent,
  ConnectionState,
  GenerationRecord,
  KeyStorageMode,
  ProviderAccountState,
  ProviderConnectionStatus,
  ProviderId,
  SandboxRunMetrics,
  ToolApiRoute,
  UserProfile,
  WorkspaceSettings,
} from '../shared/types';
import type { FieldErrors } from '../shared/validation';

export class ApiError extends Error {
  status: number;
  code: string;
  fields?: FieldErrors;
  providerId?: ProviderId;
  providerName?: string;
  providerLabel?: string;
  connectionState?: ConnectionState;
  reason?: string;
  suggestedSolution?: string;
  retryAfterSeconds?: number;
  billingDetails?: string;
  creditInfo?: string;
  needsProviderSelection?: boolean;
  needsBillableProbeConfirmation?: boolean;
  detection?: ApiKeyDetectionResult;

  constructor(
    message: string,
    status: number,
    code = 'API_ERROR',
    fields?: FieldErrors,
    extra: {
      providerId?: ProviderId;
      providerName?: string;
      providerLabel?: string;
      connectionState?: ConnectionState;
      reason?: string;
      suggestedSolution?: string;
      retryAfterSeconds?: number;
      billingDetails?: string;
      creditInfo?: string;
      needsProviderSelection?: boolean;
      needsBillableProbeConfirmation?: boolean;
      detection?: ApiKeyDetectionResult;
    } = {}
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
    this.providerId = extra.providerId;
    this.providerName = extra.providerName || extra.providerLabel;
    this.providerLabel = extra.providerLabel || extra.providerName;
    this.connectionState = extra.connectionState;
    this.reason = extra.reason;
    this.suggestedSolution = extra.suggestedSolution;
    this.retryAfterSeconds = extra.retryAfterSeconds;
    this.billingDetails = extra.billingDetails;
    this.creditInfo = extra.creditInfo;
    this.needsProviderSelection = extra.needsProviderSelection;
    this.needsBillableProbeConfirmation = extra.needsBillableProbeConfirmation;
    this.detection = extra.detection;
  }
}

// Keep auth token and ephemeral workspace session ID strictly in JS memory (never localStorage/sessionStorage)
let authToken: string | null = null;
const workspaceSessionId =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `ws-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

export function setAuthToken(token: string | null): void {
  authToken = token;
}

function buildSecurityHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  headers.set('x-workspace-session', workspaceSessionId);
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }
  return headers;
}

function buildApiErrorFromPayload(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payload: any,
  fallbackStatus: number,
  fallbackCode: string,
  fallbackMessage?: string
): ApiError {
  return new ApiError(
    payload?.error || fallbackMessage || `Request failed (${fallbackStatus}).`,
    payload?.httpStatus || fallbackStatus,
    payload?.code || fallbackCode,
    payload?.fields,
    {
      providerId: payload?.providerId,
      providerName: payload?.providerName || payload?.providerLabel,
      providerLabel: payload?.providerLabel || payload?.providerName,
      connectionState: payload?.connectionState,
      reason: payload?.reason || payload?.error,
      suggestedSolution: payload?.suggestedSolution,
      retryAfterSeconds: payload?.retryAfterSeconds,
      billingDetails: payload?.billingDetails,
      creditInfo: payload?.creditInfo,
      needsProviderSelection: payload?.needsProviderSelection,
      needsBillableProbeConfirmation: payload?.needsBillableProbeConfirmation,
      detection: payload?.detection,
    }
  );
}

async function requestJson<T>(
  url: string,
  options: RequestInit = {},
  timeoutMs = 25000
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const externalSignal = options.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const headers = buildSecurityHeaders(options.headers);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  try {
    const response = await fetch(url, {
      ...options,
      headers,
      signal: controller.signal,
    });

    const contentType = response.headers.get('content-type') || '';
    const payload = contentType.includes('application/json') ? await response.json() : null;

    if (!response.ok) {
      throw buildApiErrorFromPayload(payload, response.status, 'HTTP_ERROR');
    }

    return payload as T;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err instanceof DOMException && err.name === 'AbortError') {
      if (externalSignal?.aborted) {
        throw new ApiError('Request stopped by user.', 499, 'REQUEST_ABORTED');
      }
      throw new ApiError('The request timed out. Please try again.', 408, 'TIMEOUT', undefined, {
        connectionState: 'PROVIDER_UNAVAILABLE',
        reason: 'Request exceeded client timeout window.',
        suggestedSolution: 'Increase timeout in Sandbox parameters or retry with a shorter prompt.',
      });
    }
    throw new ApiError('Network error. Check your connection and try again.', 0, 'NETWORK_ERROR');
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

async function readSseStream<TDone>(
  response: Response,
  onChunk: (text: string) => void
): Promise<TDone> {
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw buildApiErrorFromPayload(payload, response.status, 'STREAM_ERROR');
  }

  if (!response.body) {
    throw new ApiError('Streaming response body unavailable.', 502, 'STREAM_UNAVAILABLE');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let donePayload: TDone | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const blocks = buffer.split('\n\n');
    buffer = blocks.pop() ?? '';

    for (const block of blocks) {
      const lines = block.split('\n');
      let eventType = 'message';
      let dataLine = '';
      for (const line of lines) {
        if (line.startsWith('event: ')) eventType = line.slice(7).trim();
        if (line.startsWith('data: ')) dataLine += line.slice(6);
      }
      if (!dataLine) continue;

      const parsed = JSON.parse(dataLine);
      if (eventType === 'chunk' && parsed.text) {
        onChunk(parsed.text);
      } else if (eventType === 'error') {
        throw buildApiErrorFromPayload(parsed, 502, 'STREAM_ERROR', 'AI streaming failed.');
      } else if (eventType === 'done') {
        donePayload = parsed as unknown as TDone;
      }
    }
  }

  return (donePayload ?? {}) as TDone;
}

export async function fetchAiStatus(): Promise<AiStatusSnapshot> {
  return requestJson<AiStatusSnapshot>('/api/ai/status');
}

export async function testAiConnection(model?: string): Promise<{
  status: ApiConnectionStatus;
  latencyMs: number;
  model: string;
  message: string;
  snapshot: AiStatusSnapshot;
}> {
  return requestJson('/api/ai/test-connection', {
    method: 'POST',
    body: JSON.stringify({ model }),
  });
}

// Connected-Only Providers API
export async function fetchProviders(): Promise<{
  connectedProviders: ProviderAccountState[];
}> {
  return requestJson('/api/providers');
}

export async function autoDetectAndConnectStream(params: {
  apiKey: string;
  storageMode: KeyStorageMode;
  providerOverride?: ProviderId;
  customBaseUrl?: string;
  providerLabel?: string;
  preferredModelId?: string;
  allowBillableProbe?: boolean;
  onStage: (stage: ConnectionStageEvent) => void;
  signal?: AbortSignal;
}): Promise<{
  state: ProviderAccountState;
  connectedProviders?: ProviderAccountState[];
  testResult: {
    status: ProviderConnectionStatus;
    connectionState?: ConnectionState;
    verified?: boolean;
    httpStatus: number;
    latencyMs: number;
    modelId: string;
    message: string;
    creditInfo?: string;
  };
  detection: ApiKeyDetectionResult;
}> {
  const headers = buildSecurityHeaders({ 'Content-Type': 'application/json' });
  const response = await fetch('/api/providers/auto-connect', {
    method: 'POST',
    headers,
    signal: params.signal,
    body: JSON.stringify({
      apiKey: params.apiKey,
      storageMode: params.storageMode,
      providerOverride: params.providerOverride,
      customBaseUrl: params.customBaseUrl,
      providerLabel: params.providerLabel,
      preferredModelId: params.preferredModelId,
      allowBillableProbe: params.allowBillableProbe,
    }),
  });

  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw buildApiErrorFromPayload(
      payload,
      response.status,
      'AUTO_CONNECT_ERROR',
      `Connection failed (${response.status}).`
    );
  }

  if (!response.body) {
    throw new ApiError('Connection progress stream unavailable.', 502, 'STREAM_UNAVAILABLE');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let donePayload: {
    state: ProviderAccountState;
    connectedProviders?: ProviderAccountState[];
    testResult: {
      status: ProviderConnectionStatus;
      connectionState?: ConnectionState;
      verified?: boolean;
      httpStatus: number;
      latencyMs: number;
      modelId: string;
      message: string;
      creditInfo?: string;
    };
    detection: ApiKeyDetectionResult;
  } | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const blocks = buffer.split('\n\n');
    buffer = blocks.pop() ?? '';

    for (const block of blocks) {
      const lines = block.split('\n');
      let eventType = 'message';
      let dataLine = '';
      for (const line of lines) {
        if (line.startsWith('event: ')) eventType = line.slice(7).trim();
        if (line.startsWith('data: ')) dataLine += line.slice(6);
      }
      if (!dataLine) continue;

      const parsed = JSON.parse(dataLine);
      if (eventType === 'stage') {
        params.onStage(parsed as ConnectionStageEvent);
      } else if (eventType === 'error') {
        throw buildApiErrorFromPayload(
          parsed,
          502,
          'PROVIDER_CONNECTION_FAILED',
          'Connection failed.'
        );
      } else if (eventType === 'done') {
        donePayload = parsed;
      }
    }
  }

  if (!donePayload?.state) {
    throw new ApiError('Connection ended before confirmation was received.', 502, 'INCOMPLETE_STREAM');
  }
  return donePayload;
}

export async function saveVerifiedProvider(params: {
  providerId: ProviderId;
  apiKey: string;
  selectedModelId: string;
  storageMode: KeyStorageMode;
  customBaseUrl?: string;
  providerLabel?: string;
  availableModels?: unknown[];
  latencyMs?: number;
}): Promise<{
  state: ProviderAccountState;
  connectedProviders?: ProviderAccountState[];
}> {
  return requestJson('/api/providers/save-verified', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function reconnectProvider(params: {
  providerId: ProviderId;
  selectedModelId?: string;
}): Promise<{
  status: ProviderConnectionStatus;
  connectionState?: ConnectionState;
  verified?: boolean;
  httpStatus: number;
  latencyMs: number;
  modelId: string;
  message: string;
  reason?: string;
  suggestedSolution?: string;
  errorCode?: string;
  retryAfterSeconds?: number;
  billingDetails?: string;
  creditInfo?: string;
  state: ProviderAccountState;
  connectedProviders?: ProviderAccountState[];
}> {
  return requestJson('/api/providers/reconnect', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function connectProvider(params: {
  providerId: ProviderId;
  apiKey?: string;
  selectedModelId: string;
  storageMode: KeyStorageMode;
  testNow?: boolean;
  reuseExisting?: boolean;
}): Promise<{
  state: ProviderAccountState;
  connectedProviders?: ProviderAccountState[];
  testResult: {
    status: ProviderConnectionStatus;
    httpStatus: number;
    latencyMs: number;
    modelId: string;
    message: string;
  } | null;
}> {
  return requestJson('/api/providers/connect', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function saveProviderConfig(params: {
  providerId: ProviderId;
  apiKey?: string;
  selectedModelId: string;
  storageMode: KeyStorageMode;
  customBaseUrl?: string;
  providerLabel?: string;
}): Promise<{ state: ProviderAccountState; connectedProviders?: ProviderAccountState[] }> {
  return requestJson('/api/providers/save', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function testProviderApi(params: {
  providerId: ProviderId;
  selectedModelId?: string;
  apiKey?: string;
}): Promise<{
  status: ProviderConnectionStatus;
  httpStatus: number;
  latencyMs: number;
  modelId: string;
  message: string;
  state: ProviderAccountState;
  connectedProviders?: ProviderAccountState[];
}> {
  return requestJson('/api/providers/test', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function disconnectProvider(providerId: ProviderId): Promise<{
  state: ProviderAccountState;
  connectedProviders?: ProviderAccountState[];
}> {
  return requestJson('/api/providers/disconnect', {
    method: 'POST',
    body: JSON.stringify({ providerId }),
  });
}

export interface PdfPayload {
  name: string;
  mimeType: string;
  sizeBytes: number;
  base64Data: string;
}

export async function executeAiTool(params: {
  route: ToolApiRoute;
  toolId: string;
  inputs: Record<string, string | boolean>;
  providerId?: ProviderId;
  model?: string;
  pdfFile?: PdfPayload | null;
  signal?: AbortSignal;
}): Promise<{
  outputText?: string;
  imageDataUrl?: string;
  caption?: string;
  providerId?: ProviderId;
  modelUsed: string;
  latencyMs?: number;
  historyItem: GenerationRecord | null;
}> {
  return requestJson(
    params.route,
    {
      method: 'POST',
      signal: params.signal,
      body: JSON.stringify({
        toolId: params.toolId,
        inputs: params.inputs,
        providerId: params.providerId,
        model: params.model,
        pdfFile: params.pdfFile ?? undefined,
      }),
    },
    45000
  );
}

export async function streamAiTool(params: {
  toolId: string;
  inputs: Record<string, string | boolean>;
  providerId?: ProviderId;
  model?: string;
  onChunk: (text: string) => void;
  signal?: AbortSignal;
}): Promise<{
  providerId?: ProviderId;
  modelUsed: string;
  latencyMs?: number;
  historyItem: GenerationRecord | null;
}> {
  const headers = buildSecurityHeaders({ 'Content-Type': 'application/json' });
  const response = await fetch('/api/ai/stream-tool', {
    method: 'POST',
    headers,
    signal: params.signal,
    body: JSON.stringify({
      toolId: params.toolId,
      inputs: params.inputs,
      providerId: params.providerId,
      model: params.model,
    }),
  });

  return readSseStream(response, params.onChunk);
}

export async function streamAiChat(params: {
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  providerId?: ProviderId;
  model?: string;
  onChunk: (text: string) => void;
  signal?: AbortSignal;
}): Promise<{
  providerId?: ProviderId;
  modelUsed: string;
  latencyMs?: number;
}> {
  const headers = buildSecurityHeaders({ 'Content-Type': 'application/json' });
  const response = await fetch('/api/ai/chat', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      messages: params.messages,
      providerId: params.providerId,
      model: params.model,
    }),
    signal: params.signal,
  });

  return readSseStream(response, params.onChunk);
}

export async function runSandboxRequest(params: {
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
  onChunk?: (text: string) => void;
  signal?: AbortSignal;
}): Promise<{
  outputText?: string;
  metrics: SandboxRunMetrics;
}> {
  if (!params.stream) {
    return requestJson(
      '/api/sandbox/run',
      {
        method: 'POST',
        signal: params.signal,
        body: JSON.stringify(params),
      },
      params.timeoutMs + 2000
    );
  }

  const headers = buildSecurityHeaders({ 'Content-Type': 'application/json' });
  const response = await fetch('/api/sandbox/run', {
    method: 'POST',
    headers,
    signal: params.signal,
    body: JSON.stringify(params),
  });

  return readSseStream<{ metrics: SandboxRunMetrics }>(response, (chunk) => {
    params.onChunk?.(chunk);
  });
}

export function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = res.indexOf(',');
      resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
    };
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.readAsDataURL(file);
  });
}

export function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Could not read text file.'));
    reader.readAsText(file);
  });
}

// History & Favorites
export async function fetchHistory(): Promise<GenerationRecord[]> {
  const res = await requestJson<{ history: GenerationRecord[] }>('/api/history');
  return res.history;
}

export async function saveResultRecord(payload: {
  toolId: string;
  promptPreview: string;
  inputs: Record<string, string | boolean>;
  outputText?: string;
  imageDataUrl?: string;
  providerId?: ProviderId;
  modelUsed: string;
  savedTitle: string;
  isFavorite: boolean;
}): Promise<GenerationRecord> {
  const res = await requestJson<{ record: GenerationRecord }>('/api/history', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.record;
}

export async function updateHistoryItem(
  id: string,
  updates: { isFavorite?: boolean; savedTitle?: string }
): Promise<GenerationRecord> {
  const res = await requestJson<{ record: GenerationRecord }>(
    `/api/history/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(updates),
    }
  );
  return res.record;
}

export async function deleteHistoryItem(id: string): Promise<void> {
  await requestJson(`/api/history/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function clearHistory(): Promise<void> {
  await requestJson('/api/history', { method: 'DELETE' });
}

export async function fetchFavorites(): Promise<string[]> {
  const res = await requestJson<{ favoriteToolIds: string[] }>('/api/favorites');
  return res.favoriteToolIds;
}

export async function toggleFavoriteTool(toolId: string): Promise<string[]> {
  const res = await requestJson<{ favoriteToolIds: string[] }>('/api/favorites/toggle', {
    method: 'POST',
    body: JSON.stringify({ toolId }),
  });
  return res.favoriteToolIds;
}

// Auth & Settings
export async function registerAccount(input: {
  name: string;
  email: string;
  password: string;
  role: string;
}): Promise<{ user: UserProfile; token: string }> {
  const res = await requestJson<{ user: UserProfile; token: string }>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  setAuthToken(res.token);
  return res;
}

export async function loginAccount(input: {
  email: string;
  password: string;
}): Promise<{ user: UserProfile; token: string }> {
  const res = await requestJson<{ user: UserProfile; token: string }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  setAuthToken(res.token);
  return res;
}

export async function logoutAccount(): Promise<void> {
  try {
    await requestJson('/api/auth/logout', { method: 'POST' });
  } finally {
    setAuthToken(null);
  }
}

export async function fetchSettings(): Promise<WorkspaceSettings> {
  const res = await requestJson<{ settings: WorkspaceSettings }>('/api/settings');
  return res.settings;
}

export async function saveSettings(
  updates: Omit<WorkspaceSettings, 'updatedAt'>
): Promise<WorkspaceSettings> {
  const res = await requestJson<{ settings: WorkspaceSettings }>('/api/settings', {
    method: 'PATCH',
    body: JSON.stringify(updates),
  });
  return res.settings;
}
