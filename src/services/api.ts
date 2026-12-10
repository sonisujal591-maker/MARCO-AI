import type { AuthStatus, ChatSettings, ProviderId, ProviderStatus } from '../shared/types';

export class SessionExpiredError extends Error {
  constructor(message = 'Your session has expired. Please sign in again.') {
    super(message);
    this.name = 'SessionExpiredError';
  }
}

export class ApiRequestError extends Error {
  status: number;
  code?: string;
  providerName?: string;

  constructor(message: string, status: number, code?: string, providerName?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.providerName = providerName;
  }
}

let sessionExpiredHandler: (() => void) | null = null;

export function registerSessionExpiredHandler(handler: () => void) {
  sessionExpiredHandler = handler;
}

async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('X-Requested-With', 'cairn-app');
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(input, {
    ...init,
    headers,
    credentials: 'include',
  });

  if (res.status === 401 && !input.startsWith('/api/auth/')) {
    sessionExpiredHandler?.();
    throw new SessionExpiredError();
  }

  return res;
}

export async function fetchAuthStatus(): Promise<AuthStatus> {
  const res = await apiFetch('/api/auth/status');
  if (!res.ok) throw new ApiRequestError('Failed to check session status.', res.status);
  return (await res.json()) as AuthStatus;
}

export async function loginWithPassword(password: string): Promise<AuthStatus> {
  const res = await apiFetch('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ password }),
  });
  const data = (await res.json().catch(() => ({}))) as AuthStatus & {
    error?: string;
    code?: string;
  };
  if (!res.ok) {
    throw new ApiRequestError(data.error || 'Sign in failed.', res.status, data.code);
  }
  return data;
}

export async function setupWorkspacePassword(password: string): Promise<AuthStatus> {
  const res = await apiFetch('/api/auth/setup', {
    method: 'POST',
    body: JSON.stringify({ password }),
  });
  const data = (await res.json().catch(() => ({}))) as AuthStatus & {
    error?: string;
    code?: string;
  };
  if (!res.ok) {
    throw new ApiRequestError(data.error || 'Could not initialize password.', res.status, data.code);
  }
  return data;
}

export async function logoutSession(): Promise<void> {
  await apiFetch('/api/auth/logout', { method: 'POST', body: '{}' });
}

export async function fetchModelsAndSettings(): Promise<{
  providers: ProviderStatus[];
  settings: ChatSettings;
}> {
  const res = await apiFetch('/api/models');
  const data = (await res.json().catch(() => ({}))) as {
    providers?: ProviderStatus[];
    settings?: ChatSettings;
    error?: string;
    code?: string;
  };
  if (!res.ok || !data.providers || !data.settings) {
    throw new ApiRequestError(data.error || 'Unable to load models.', res.status, data.code);
  }
  return { providers: data.providers, settings: data.settings };
}

export async function saveServerSettings(settings: ChatSettings): Promise<ChatSettings> {
  const res = await apiFetch('/api/settings', {
    method: 'PUT',
    body: JSON.stringify(settings),
  });
  const data = (await res.json().catch(() => ({}))) as {
    settings?: ChatSettings;
    error?: string;
    code?: string;
  };
  if (!res.ok || !data.settings) {
    throw new ApiRequestError(data.error || 'Unable to save settings.', res.status, data.code);
  }
  return data.settings;
}

export async function streamChat(params: {
  providerId: ProviderId;
  modelId: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  temperature: number;
  maxTokens: number;
  signal: AbortSignal;
  onChunk: (text: string) => void;
}): Promise<void> {
  const res = await apiFetch('/api/chat', {
    method: 'POST',
    body: JSON.stringify({
      providerId: params.providerId,
      modelId: params.modelId,
      messages: params.messages,
      temperature: params.temperature,
      maxTokens: params.maxTokens,
    }),
    signal: params.signal,
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as {
      error?: string;
      code?: string;
      providerName?: string;
    };
    throw new ApiRequestError(
      errBody.error || 'Chat request failed.',
      res.status,
      errBody.code,
      errBody.providerName
    );
  }

  if (!res.body) {
    throw new ApiRequestError('Empty response stream from server.', 502);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let currentEvent = 'message';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const rawLine of lines) {
      const line = rawLine.trimEnd();
      if (!line) {
        currentEvent = 'message';
        continue;
      }
      if (line.startsWith('event:')) {
        currentEvent = line.slice(6).trim();
        continue;
      }
      if (line.startsWith('data:')) {
        const jsonText = line.slice(5).trim();
        if (!jsonText) continue;
        let payload: { text?: string; error?: string; code?: string; providerName?: string } = {};
        try {
          payload = JSON.parse(jsonText);
        } catch {
          continue;
        }
        if (currentEvent === 'chunk' && typeof payload.text === 'string') {
          params.onChunk(payload.text);
        } else if (currentEvent === 'error') {
          throw new ApiRequestError(
            payload.error || 'Provider returned an error.',
            502,
            payload.code,
            payload.providerName
          );
        }
      }
    }
  }
}
