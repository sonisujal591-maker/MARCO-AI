import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import {
  detectApiKeyProvider,
  getProviderDetectionSpecs,
  sanitizeRawApiKey,
} from './src/shared/keyDetection';
import {
  getProviderMeta,
  isValidProviderId,
} from './src/shared/providers';
import { buildPromptFromToolInputs, getToolById } from './src/shared/tools';
import type { ConnectionStageEvent, KeyStorageMode, ProviderId } from './src/shared/types';
import {
  sanitizeText,
  validateAuthInput,
  validateChatTurn,
  validateCustomBaseUrl,
  validateProviderConfigInput,
  validateSandboxInput,
  validateSettingsInput,
  validateToolExecution,
} from './src/shared/validation';
import {
  disconnectProviderCredential,
  getConnectedProviders,
  getProviderAccountState,
  recordProviderProbeResult,
  resolveProviderCredential,
  saveProviderConfiguration,
} from './src/server/credentialVault';
import {
  GeminiServiceError,
  getAiStatusSnapshot,
  runImageGeneration,
  runPdfSummarization,
  testGeminiConnection,
} from './src/server/geminiService';
import { testAndDiscoverProvider } from './src/server/providerAdapters';
import {
  ProviderEngineError,
  executeTextGeneration,
  routeConnectedProviderRequest,
  streamTextGeneration,
  testProviderConnection,
} from './src/server/providerEngine';
import { createRateLimiter } from './src/server/rateLimit';
import {
  addHistoryRecord,
  clearAllHistory,
  deleteHistoryRecord,
  getUserById,
  getWorkspaceSettings,
  listFavoriteToolIds,
  listHistory,
  loginUser,
  registerUser,
  revokeToken,
  toggleFavoriteToolId,
  updateHistoryRecord,
  updateWorkspaceSettings,
  verifyToken,
} from './src/server/store';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function extractBearerToken(req: Request): string {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return '';
  return header.slice('Bearer '.length).trim();
}

function getRequestScope(req: Request): { userId: string | null; scopeId: string } {
  const token = extractBearerToken(req);
  if (token) {
    const verified = verifyToken(token);
    if (verified?.userId) {
      return { userId: verified.userId, scopeId: `user:${verified.userId}` };
    }
  }

  const rawSession = req.headers['x-workspace-session'];
  const sessionId =
    typeof rawSession === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(rawSession.trim())
      ? rawSession.trim()
      : 'default';
  return { userId: null, scopeId: `session:${sessionId}` };
}

function buildStructuredErrorPayload(err: unknown, fallbackMessage: string) {
  if (err instanceof ProviderEngineError) {
    return {
      statusCode: err.statusCode,
      body: {
        error: err.message,
        code: err.code,
        providerId: err.providerId,
        providerName: err.providerName,
        httpStatus: err.httpStatus,
        connectionState: err.connectionState,
        reason: err.reason,
        suggestedSolution: err.suggestedSolution,
        retryAfterSeconds: err.retryAfterSeconds,
        billingDetails: err.billingDetails,
      },
    };
  }
  if (err instanceof GeminiServiceError) {
    return {
      statusCode: err.statusCode,
      body: {
        error: err.message,
        code: err.code,
        providerId: err.providerId,
        providerName: err.providerName,
        httpStatus: err.httpStatus,
        connectionState: err.connectionState,
        reason: err.reason,
        suggestedSolution: err.suggestedSolution,
      },
    };
  }
  return {
    statusCode: 500,
    body: {
      error: fallbackMessage,
      code: 'INTERNAL_ERROR',
      httpStatus: 500,
      connectionState: 'PROVIDER_UNAVAILABLE',
      reason: fallbackMessage,
      suggestedSolution: 'Retry the request or inspect your workspace settings.',
    },
  };
}

function attachAbortOnClose(req: Request): AbortController {
  const controller = new AbortController();
  req.on('close', () => {
    if (!req.complete) {
      controller.abort();
    }
  });
  return controller;
}

async function startServer() {
  const app = express();
  const isProd = process.env.NODE_ENV === 'production';

  app.disable('x-powered-by');

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Allow larger JSON body for PDF summarization, chat uploads, and sandbox attachments
  const largeJsonParser = express.json({ limit: '12mb' });
  const standardJsonParser = express.json({ limit: '512kb' });

  app.use((req, res, next) => {
    if (
      req.path === '/api/ai/summarize' ||
      req.path === '/api/ai/chat' ||
      req.path === '/api/sandbox/run'
    ) {
      return largeJsonParser(req, res, next);
    }
    return standardJsonParser(req, res, next);
  });

  // Convert Express payload-too-large errors into structured HTTP 413 JSON
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    const bodyErr = err as { type?: string; status?: number };
    if (bodyErr?.type === 'entity.too.large' || bodyErr?.status === 413) {
      return res.status(413).json({
        error: 'Request payload exceeds server limit (HTTP 413).',
        code: 'PAYLOAD_TOO_LARGE',
        httpStatus: 413,
        providerName: 'AI Workspace',
        connectionState: 'PROVIDER_UNAVAILABLE',
        reason: 'The request body or attached file exceeds the maximum allowed payload size.',
        suggestedSolution: 'Use a smaller attachment or shorten your prompt and retry.',
      });
    }
    return next(err);
  });

  const apiLimiter = createRateLimiter({ windowMs: 60_000, max: 180, keyPrefix: 'api' });
  const aiLimiter = createRateLimiter({ windowMs: 60_000, max: 40, keyPrefix: 'ai' });
  const authLimiter = createRateLimiter({ windowMs: 60_000, max: 25, keyPrefix: 'auth' });

  app.use('/api', apiLimiter);

  // Health & Legacy AI Status
  app.get('/api/health', (_req: Request, res: Response) => {
    const settings = getWorkspaceSettings();
    res.json({
      ok: true,
      ai: getAiStatusSnapshot(settings.defaultModel),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/ai/status', (_req: Request, res: Response) => {
    const settings = getWorkspaceSettings();
    res.json(getAiStatusSnapshot(settings.defaultModel));
  });

  app.post('/api/ai/test-connection', aiLimiter, async (req: Request, res: Response) => {
    const settings = getWorkspaceSettings();
    const model = typeof req.body?.model === 'string' ? req.body.model : settings.defaultModel;
    const result = await testGeminiConnection(model);
    res.json({
      ...result,
      snapshot: getAiStatusSnapshot(model),
    });
  });

  // Strictly Connected-Only Providers Endpoint
  app.get('/api/providers', (req: Request, res: Response) => {
    const { userId, scopeId } = getRequestScope(req);
    res.json({
      connectedProviders: getConnectedProviders({ scopeId, userId }),
    });
  });

  // Zero-persistence CORS proxy for browser-direct OpenAI-compatible & Anthropic API calls.
  // Forwards user's per-request headers/body to validated HTTPS AI endpoints; NEVER stores or logs keys.
  app.post('/api/proxy', aiLimiter, async (req: Request, res: Response) => {
    const targetUrlRaw = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const methodRaw = typeof req.body?.method === 'string' ? req.body.method.toUpperCase() : 'GET';
    if (methodRaw !== 'GET' && methodRaw !== 'POST') {
      return res.status(400).json({ error: 'Only GET and POST proxy methods are allowed.', code: 'INVALID_METHOD' });
    }

    const urlCheck = validateCustomBaseUrl(targetUrlRaw);
    if (!urlCheck.valid || !urlCheck.url) {
      return res.status(400).json({
        error: urlCheck.error || 'Proxy requires a valid public HTTPS URL.',
        code: 'INVALID_PROXY_URL',
      });
    }

    const forwardHeaders: Record<string, string> = {};
    const rawHeaders = req.body?.headers;
    if (rawHeaders && typeof rawHeaders === 'object' && !Array.isArray(rawHeaders)) {
      const blocked = new Set([
        'host',
        'connection',
        'content-length',
        'cookie',
        'origin',
        'referer',
        'x-forwarded-for',
        'x-real-ip',
      ]);
      for (const [k, v] of Object.entries(rawHeaders as Record<string, unknown>)) {
        if (typeof v !== 'string') continue;
        const lower = k.toLowerCase().trim();
        if (!lower || blocked.has(lower)) continue;
        forwardHeaders[k] = v;
      }
    }

    const controller = attachAbortOnClose(req);
    const timeout = setTimeout(() => controller.abort(), 45000);

    try {
      const hasBody = methodRaw === 'POST' && req.body?.body !== undefined;
      const bodyStr = hasBody
        ? typeof req.body.body === 'string'
          ? req.body.body
          : JSON.stringify(req.body.body)
        : undefined;
      if (hasBody && !Object.keys(forwardHeaders).some((k) => k.toLowerCase() === 'content-type')) {
        forwardHeaders['Content-Type'] = 'application/json';
      }

      const upstream = await fetch(urlCheck.url, {
        method: methodRaw,
        headers: forwardHeaders,
        body: bodyStr,
        signal: controller.signal,
      });

      const contentType = upstream.headers.get('content-type') || 'application/json; charset=utf-8';
      res.status(upstream.status);
      res.setHeader('Content-Type', contentType);

      const retryAfter = upstream.headers.get('retry-after');
      if (retryAfter) {
        res.setHeader('Retry-After', retryAfter);
      }

      if (contentType.includes('text/event-stream') && upstream.body) {
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.flushHeaders?.();
        const reader = upstream.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!res.writableEnded) {
            res.write(Buffer.from(value));
          }
        }
        return res.end();
      }

      const text = await upstream.text();
      return res.send(text);
    } catch (err) {
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      return res.status(isAbort ? 408 : 502).json({
        error: isAbort ? 'Upstream request timed out.' : 'Unable to reach upstream AI endpoint.',
        code: isAbort ? 'PROVIDER_TIMEOUT' : 'PROXY_UPSTREAM_ERROR',
      });
    } finally {
      clearTimeout(timeout);
    }
  });

  app.post('/api/providers/detect', (req: Request, res: Response) => {
    const rawKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey : '';
    const detection = detectApiKeyProvider(rawKey);
    res.json({ detection });
  });

  app.post('/api/providers/auto-connect', aiLimiter, async (req: Request, res: Response) => {
    const { userId, scopeId } = getRequestScope(req);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    const emitStage = (payload: ConnectionStageEvent) => {
      sendEvent('stage', payload);
    };

    try {
      // Stage 1: Reading API Key
      emitStage({
        stage: 'reading',
        label: 'Reading API Key',
        status: 'active',
      });

      const rawKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey : '';
      const apiKey = sanitizeRawApiKey(rawKey);
      const storageMode: KeyStorageMode =
        req.body?.storageMode === 'encrypted_vault' ? 'encrypted_vault' : 'session_only';
      const providerOverride = isValidProviderId(req.body?.providerOverride)
        ? req.body.providerOverride
        : undefined;
      const customBaseUrlRaw =
        typeof req.body?.customBaseUrl === 'string' ? req.body.customBaseUrl.trim() : '';
      const customLabelRaw = sanitizeText(req.body?.providerLabel ?? '', 60);
      const preferredModelId = sanitizeText(req.body?.preferredModelId ?? '', 120) || undefined;
      const allowBillableProbe = Boolean(req.body?.allowBillableProbe);

      if (!apiKey || apiKey.length < 8 || apiKey.length > 512) {
        emitStage({
          stage: 'reading',
          label: 'Reading API Key',
          status: 'error',
          detail: 'Key must be between 8 and 512 characters after cleaning.',
        });
        sendEvent('error', {
          error: 'Enter a valid API key (minimum 8 characters, maximum 512 characters).',
          httpStatus: 400,
          code: 'INVALID_KEY_FORMAT',
        });
        return res.end();
      }

      if (storageMode === 'encrypted_vault' && !userId) {
        emitStage({
          stage: 'reading',
          label: 'Reading API Key',
          status: 'error',
          detail: 'Sign in required for Encrypted Vault storage.',
        });
        sendEvent('error', {
          error: 'Sign in to store keys in your Encrypted Vault, or switch to Session-Only (Memory).',
          httpStatus: 401,
          code: 'AUTH_REQUIRED_FOR_VAULT',
        });
        return res.end();
      }

      emitStage({
        stage: 'reading',
        label: 'Reading API Key',
        status: 'done',
        detail: `${apiKey.length} characters trimmed and ready`,
      });

      // Stage 2: Detecting Provider
      emitStage({
        stage: 'detecting',
        label: 'Detecting Provider',
        status: 'active',
      });

      let detection = detectApiKeyProvider(apiKey);
      if (providerOverride) {
        const specs = getProviderDetectionSpecs(providerOverride);
        detection = {
          ...detection,
          confidence: 'high',
          primaryProviderId: providerOverride,
          candidateProviders: [providerOverride],
          providerLabel:
            providerOverride === 'custom' && customLabelRaw ? customLabelRaw : specs.providerLabel,
          authMethodLabel: specs.authMethodLabel,
          endpointPreview:
            providerOverride === 'custom' && customBaseUrlRaw
              ? `${customBaseUrlRaw}/models`
              : specs.endpointPreview,
          reason: `Manual provider override selected: ${specs.providerLabel}.`,
        };
      } else if (customBaseUrlRaw) {
        const specs = getProviderDetectionSpecs('custom');
        detection = {
          ...detection,
          confidence: 'high',
          primaryProviderId: 'custom',
          candidateProviders: ['custom'],
          providerLabel: customLabelRaw || specs.providerLabel,
          authMethodLabel: specs.authMethodLabel,
          endpointPreview: `${customBaseUrlRaw}/models`,
          reason: 'Custom OpenAI-compatible Base URL provided.',
        };
      }

      let validatedCustomUrl: string | undefined;
      if (customBaseUrlRaw) {
        const urlCheck = validateCustomBaseUrl(customBaseUrlRaw);
        if (!urlCheck.valid || !urlCheck.url) {
          emitStage({
            stage: 'detecting',
            label: 'Detecting Provider',
            status: 'error',
            detail: urlCheck.error,
          });
          sendEvent('error', {
            error: urlCheck.error || 'Invalid custom Base URL.',
            httpStatus: 400,
            code: 'INVALID_CUSTOM_BASE_URL',
            detection,
          });
          return res.end();
        }
        validatedCustomUrl = urlCheck.url;
      }

      if (
        !providerOverride &&
        !validatedCustomUrl &&
        detection.confidence === 'unknown'
      ) {
        emitStage({
          stage: 'detecting',
          label: 'Detecting Provider',
          status: 'error',
          detail: 'Key prefix did not match a single provider automatically.',
        });
        sendEvent('error', {
          error:
            'Could not confidently identify the provider from this API key prefix. Choose a provider or enter an OpenAI-compatible Base URL below.',
          httpStatus: 422,
          code: 'PROVIDER_DETECTION_UNCERTAIN',
          needsProviderSelection: true,
          detection,
        });
        return res.end();
      }

      if (detection.primaryProviderId === 'custom' && !validatedCustomUrl) {
        emitStage({
          stage: 'detecting',
          label: 'Detecting Provider',
          status: 'error',
          detail: 'Custom OpenAI-compatible Base URL required.',
        });
        sendEvent('error', {
          error: 'Enter the HTTPS Base URL for your custom OpenAI-compatible provider.',
          httpStatus: 400,
          code: 'CUSTOM_BASE_URL_REQUIRED',
          needsProviderSelection: true,
          detection,
        });
        return res.end();
      }

      emitStage({
        stage: 'detecting',
        label: 'Detecting Provider',
        status: 'done',
        providerId: detection.primaryProviderId ?? undefined,
        detail: `${detection.providerLabel} · ${detection.authMethodLabel}`,
      });

      // Stage 3: Validating Credentials & Adapter
      emitStage({
        stage: 'validating',
        label: 'Validating Credentials',
        status: 'active',
        providerId: detection.primaryProviderId ?? undefined,
        detail: `Initializing ${detection.providerLabel} adapter`,
      });

      const candidates: ProviderId[] = providerOverride
        ? [providerOverride]
        : detection.candidateProviders.filter((c) => c !== 'custom' || Boolean(validatedCustomUrl));

      emitStage({
        stage: 'validating',
        label: 'Validating Credentials',
        status: 'done',
        providerId: candidates[0],
        detail: `Using ${detection.authMethodLabel}`,
      });

      // Stage 4 & 5: Non-billable API Connection Test + Model Discovery
      emitStage({
        stage: 'testing',
        label: 'Testing API Connection',
        status: 'active',
        providerId: candidates[0],
        detail: `Checking ${detection.endpointPreview}`,
      });

      let finalProbe = await testAndDiscoverProvider({
        providerId: candidates[0],
        apiKey,
        preferredModelId,
        customBaseUrl: candidates[0] === 'custom' ? validatedCustomUrl : undefined,
        providerLabel: candidates[0] === 'custom' && customLabelRaw ? customLabelRaw : undefined,
        allowBillableProbe,
        onPhase: (phase) => {
        if (phase === 'discovering') {
          emitStage({
            stage: 'testing',
            label: 'Testing API Connection',
            status: 'done',
            providerId: candidates[0],
            detail: 'Authentication endpoint responded',
          });
          emitStage({
            stage: 'discovering',
            label: 'Fetching Available Models',
            status: 'active',
            providerId: candidates[0],
          });
        } else if (phase === 'verifying_generation') {
          emitStage({
            stage: 'discovering',
            label: 'Fetching Available Models',
            status: 'done',
            providerId: candidates[0],
            detail: 'Running minimal 1-token generation probe',
          });
          emitStage({
            stage: 'testing',
            label: 'Verifying Live Generation',
            status: 'active',
            providerId: candidates[0],
          });
        }
      },
    });

    // If prefix was ambiguous and first candidate returned 401 invalid key, test next built-in candidate
    if (
      !finalProbe.ok &&
      finalProbe.httpStatus === 401 &&
      !providerOverride &&
      candidates.length > 1
    ) {
      for (const fallbackCandidate of candidates.slice(1)) {
        if (fallbackCandidate === 'custom' && !validatedCustomUrl) continue;
        const nextProbe = await testAndDiscoverProvider({
          providerId: fallbackCandidate,
          apiKey,
          preferredModelId,
          customBaseUrl: fallbackCandidate === 'custom' ? validatedCustomUrl : undefined,
          allowBillableProbe,
        });
        if (nextProbe.ok || (nextProbe.httpStatus !== 401 && nextProbe.httpStatus !== 404)) {
          finalProbe = nextProbe;
          break;
        }
      }
    }

    if (!finalProbe.ok) {
      emitStage({
        stage: 'testing',
        label: 'Testing API Connection',
        status: 'error',
        providerId: finalProbe.providerId,
        detail: finalProbe.reason || finalProbe.message,
      });
      sendEvent('error', {
        error: finalProbe.message,
        httpStatus: finalProbe.httpStatus,
        code: finalProbe.errorCode || 'PROVIDER_CONNECTION_FAILED',
        connectionState: finalProbe.connectionState,
        providerId: finalProbe.providerId,
        providerName: finalProbe.providerLabel,
        providerLabel: finalProbe.providerLabel,
        reason: finalProbe.reason || finalProbe.message,
        suggestedSolution:
          finalProbe.suggestedSolution ||
          'Check your API key, permissions, and account billing settings, then retry.',
        retryAfterSeconds: finalProbe.retryAfterSeconds,
        billingDetails: finalProbe.billingDetails,
        creditInfo: finalProbe.creditInfo,
        needsBillableProbeConfirmation: finalProbe.needsBillableProbeConfirmation,
        detection,
      });
      return res.end();
    }

    emitStage({
      stage: 'discovering',
      label: 'Fetching Available Models',
      status: 'done',
      providerId: finalProbe.providerId,
      detail: `${finalProbe.discoveredModels.length} models verified`,
    });

    // Save ONLY after genuine auth + minimal generation verification succeeds
    const saved = saveProviderConfiguration({
      scopeId,
      userId,
      providerId: finalProbe.providerId,
      selectedModelId: finalProbe.selectedModelId,
      storageMode,
      apiKey,
      customBaseUrl: validatedCustomUrl,
      providerLabel: finalProbe.providerLabel,
      availableModels: finalProbe.discoveredModels,
    });

    if (!saved.ok) {
      sendEvent('error', {
        error: saved.error || 'Could not save verified credential.',
        httpStatus: 401,
        code: 'AUTH_REQUIRED_FOR_VAULT',
        connectionState: 'AUTHENTICATION_FAILED',
        reason: saved.error || 'Account sign-in required for Encrypted Vault.',
        suggestedSolution: 'Sign in or select Session-Only (Memory) storage.',
      });
      return res.end();
    }

    recordProviderProbeResult({
      scopeId,
      providerId: finalProbe.providerId,
      status: 'connected',
      connectionState: 'CONNECTED',
      verified: true,
      latencyMs: finalProbe.latencyMs,
      error: null,
      selectedModelId: finalProbe.selectedModelId,
      availableModels: finalProbe.discoveredModels,
      httpStatus: finalProbe.httpStatus,
      creditInfo: finalProbe.creditInfo ?? null,
      providerLabel: finalProbe.providerLabel,
      customBaseUrl: validatedCustomUrl,
    });

    emitStage({
      stage: 'complete',
      label: 'Connection Successful',
      status: 'done',
      providerId: finalProbe.providerId,
      detail: finalProbe.message,
    });

    sendEvent('done', {
      state: getProviderAccountState({
        scopeId,
        userId,
        providerId: finalProbe.providerId,
      }),
      connectedProviders: getConnectedProviders({ scopeId, userId }),
      testResult: {
        status: 'connected',
        connectionState: 'CONNECTED',
        verified: true,
        httpStatus: finalProbe.httpStatus,
        latencyMs: finalProbe.latencyMs,
        modelId: finalProbe.selectedModelId,
        message: finalProbe.message,
        creditInfo: finalProbe.creditInfo,
      },
      detection: {
        ...detection,
        primaryProviderId: finalProbe.providerId,
        providerLabel: finalProbe.providerLabel,
      },
    });
    return res.end();
  } catch (err) {
    console.error('Auto-connect error:', err);
    sendEvent('error', {
      error: 'Unexpected error while verifying API connection.',
      httpStatus: 500,
      code: 'INTERNAL_ERROR',
      connectionState: 'PROVIDER_UNAVAILABLE',
      reason: 'Unexpected server error while verifying API key.',
      suggestedSolution: 'Retry your connection test.',
    });
    return res.end();
  }
});

  app.post('/api/providers/save-verified', (req: Request, res: Response) => {
    const { userId, scopeId } = getRequestScope(req);
    const validation = validateProviderConfigInput({
      ...req.body,
      requireKey: true,
    });
    if (!validation.valid || !validation.sanitized || !validation.sanitized.apiKey) {
      return res.status(400).json({
        error: Object.values(validation.errors)[0] || 'Invalid verified provider configuration.',
        fields: validation.errors,
        code: 'VALIDATION_ERROR',
      });
    }
    const { providerId, apiKey, selectedModelId, storageMode, customBaseUrl, providerLabel } =
      validation.sanitized;

    const availableModels = Array.isArray(req.body?.availableModels)
      ? req.body.availableModels.slice(0, 120)
      : undefined;

    const saved = saveProviderConfiguration({
      scopeId,
      userId,
      providerId,
      selectedModelId,
      storageMode,
      apiKey,
      customBaseUrl,
      providerLabel,
      availableModels,
    });
    if (!saved.ok) {
      return res.status(401).json({ error: saved.error, code: 'AUTH_REQUIRED_FOR_VAULT' });
    }

    const latencyMs = typeof req.body?.latencyMs === 'number' ? req.body.latencyMs : 0;
    recordProviderProbeResult({
      scopeId,
      providerId,
      status: 'connected',
      connectionState: 'CONNECTED',
      verified: true,
      latencyMs,
      error: null,
      selectedModelId,
      availableModels,
      httpStatus: 200,
      providerLabel,
      customBaseUrl,
    });

    return res.json({
      state: getProviderAccountState({ scopeId, userId, providerId }),
      connectedProviders: getConnectedProviders({ scopeId, userId }),
    });
  });

app.post('/api/providers/reconnect', aiLimiter, async (req: Request, res: Response) => {
  const { userId, scopeId } = getRequestScope(req);
  const providerId = req.body?.providerId;
  if (!isValidProviderId(providerId)) {
    return res.status(400).json({ error: 'Unsupported provider.', code: 'INVALID_PROVIDER' });
  }
  const modelId = sanitizeText(req.body?.selectedModelId ?? '', 120) || undefined;
  const testResult = await testProviderConnection({
    scopeId,
    userId,
    providerId,
    modelId,
  });

  return res.json({
    ...testResult,
    state: getProviderAccountState({ scopeId, userId, providerId }),
    connectedProviders: getConnectedProviders({ scopeId, userId }),
  });
});

  app.post('/api/providers/connect', aiLimiter, async (req: Request, res: Response) => {
    const { userId, scopeId } = getRequestScope(req);
    const validation = validateProviderConfigInput({
      ...req.body,
      requireKey: !req.body?.reuseExisting,
    });
    if (!validation.valid || !validation.sanitized) {
      return res.status(400).json({
        error: Object.values(validation.errors)[0] || 'Invalid provider configuration.',
        fields: validation.errors,
        code: 'VALIDATION_ERROR',
      });
    }

    const { providerId, apiKey, selectedModelId, storageMode, customBaseUrl, providerLabel } =
      validation.sanitized;
    const saved = saveProviderConfiguration({
      scopeId,
      userId,
      providerId,
      selectedModelId,
      storageMode,
      apiKey,
      customBaseUrl,
      providerLabel,
    });
    if (!saved.ok) {
      return res.status(401).json({ error: saved.error, code: 'AUTH_REQUIRED_FOR_VAULT' });
    }

    const testResult =
      req.body?.testNow === false
        ? null
        : await testProviderConnection({
            scopeId,
            userId,
            providerId,
            modelId: selectedModelId,
            customBaseUrl,
            providerLabel,
          });

    return res.json({
      state: getProviderAccountState({ scopeId, userId, providerId }),
      connectedProviders: getConnectedProviders({ scopeId, userId }),
      testResult,
    });
  });

  app.post('/api/providers/save', (req: Request, res: Response) => {
    const { userId, scopeId } = getRequestScope(req);
    const validation = validateProviderConfigInput({
      ...req.body,
      requireKey: false,
    });
    if (!validation.valid || !validation.sanitized) {
      return res.status(400).json({
        error: Object.values(validation.errors)[0] || 'Invalid provider settings.',
        fields: validation.errors,
        code: 'VALIDATION_ERROR',
      });
    }

    const { providerId, apiKey, selectedModelId, storageMode, customBaseUrl, providerLabel } =
      validation.sanitized;
    const saved = saveProviderConfiguration({
      scopeId,
      userId,
      providerId,
      selectedModelId,
      storageMode,
      apiKey,
      customBaseUrl,
      providerLabel,
    });
    if (!saved.ok) {
      return res.status(401).json({ error: saved.error, code: 'AUTH_REQUIRED_FOR_VAULT' });
    }

    return res.json({
      state: saved.state,
      connectedProviders: getConnectedProviders({ scopeId, userId }),
    });
  });

  app.post('/api/providers/test', aiLimiter, async (req: Request, res: Response) => {
    const { userId, scopeId } = getRequestScope(req);
    const validation = validateProviderConfigInput({
      ...req.body,
      requireKey: false,
    });
    if (!validation.valid || !validation.sanitized) {
      return res.status(400).json({
        error: Object.values(validation.errors)[0] || 'Invalid provider test request.',
        fields: validation.errors,
        code: 'VALIDATION_ERROR',
      });
    }

    const { providerId, apiKey, selectedModelId, customBaseUrl, providerLabel } =
      validation.sanitized;
    const testResult = await testProviderConnection({
      scopeId,
      userId,
      providerId,
      modelId: selectedModelId,
      overrideKey: apiKey,
      customBaseUrl,
      providerLabel,
    });

    return res.json({
      ...testResult,
      state: getProviderAccountState({ scopeId, userId, providerId }),
      connectedProviders: getConnectedProviders({ scopeId, userId }),
    });
  });

  app.post('/api/providers/disconnect', (req: Request, res: Response) => {
    const { userId, scopeId } = getRequestScope(req);
    const providerId = req.body?.providerId;
    if (!isValidProviderId(providerId)) {
      return res.status(400).json({ error: 'Unknown provider.', code: 'INVALID_PROVIDER' });
    }
    const state = disconnectProviderCredential({ scopeId, userId, providerId });
    return res.json({
      state,
      connectedProviders: getConnectedProviders({ scopeId, userId }),
    });
  });

  // Shared handler for standard text generation, rewrite, and translate tools (connected-only router)
  async function handleStandardToolRoute(req: Request, res: Response) {
    const { userId, scopeId } = getRequestScope(req);
    const toolId = sanitizeText(req.body?.toolId, 80);
    const tool = getToolById(toolId);
    if (!tool || tool.isChatWorkspace || tool.isImageTool) {
      return res.status(400).json({ error: 'Invalid AI tool requested.', code: 'INVALID_TOOL' });
    }

    const validation = validateToolExecution(toolId, req.body?.inputs ?? {});
    if (!validation.valid || !validation.sanitizedInputs) {
      return res.status(400).json({
        error: 'Please fill in all required fields.',
        fields: validation.errors,
        code: 'VALIDATION_ERROR',
      });
    }

    const settings = getWorkspaceSettings();
    let target;
    try {
      target = routeConnectedProviderRequest({
        scopeId,
        userId,
        requestedProviderId: req.body?.providerId,
        requestedModelId: req.body?.model,
        perToolOverride: settings.perToolModels[tool.id],
        defaultProvider: settings.defaultProvider,
        defaultModel: settings.defaultModel,
      });
    } catch (err) {
      const mapped = buildStructuredErrorPayload(err, 'No connected AI provider available.');
      return res.status(mapped.statusCode).json(mapped.body);
    }

    const controller = attachAbortOnClose(req);
    const prompt = buildPromptFromToolInputs(tool, validation.sanitizedInputs);

    try {
      const result = await executeTextGeneration({
        scopeId,
        userId,
        providerId: target.providerId,
        modelId: target.modelId,
        systemPrompt: tool.systemInstruction,
        messages: [{ role: 'user', content: prompt }],
        timeoutMs: settings.requestTimeoutMs,
        signal: controller.signal,
      });

      let historyItem = null;
      if (settings.persistHistoryOnServer) {
        const promptPreview = String(validation.sanitizedInputs.prompt || tool.name).slice(0, 140);
        historyItem = addHistoryRecord({
          toolId: tool.id,
          toolName: tool.name,
          category: tool.category,
          promptPreview,
          inputs: validation.sanitizedInputs,
          outputText: result.text,
          providerId: result.providerId,
          modelUsed: result.modelId,
          isFavorite: false,
        });
      }

      return res.json({
        outputText: result.text,
        providerId: result.providerId,
        actualProvider: result.actualProvider,
        modelUsed: result.modelId,
        requestStartTime: result.requestStartTime,
        firstTokenLatencyMs: result.firstTokenLatencyMs,
        latencyMs: result.latencyMs,
        usage: result.usage,
        historyItem,
      });
    } catch (err) {
      const mapped = buildStructuredErrorPayload(err, 'Unexpected AI processing error.');
      if (mapped.statusCode === 500) console.error('Tool generation error:', err);
      return res.status(mapped.statusCode).json(mapped.body);
    }
  }

  app.post('/api/ai/generate', aiLimiter, handleStandardToolRoute);
  app.post('/api/ai/rewrite', aiLimiter, handleStandardToolRoute);
  app.post('/api/ai/translate', aiLimiter, handleStandardToolRoute);

  // Fast Streaming Tool Execution (SSE) across verified connected providers
  app.post('/api/ai/stream-tool', aiLimiter, async (req: Request, res: Response) => {
    const { userId, scopeId } = getRequestScope(req);
    const toolId = sanitizeText(req.body?.toolId, 80);
    const tool = getToolById(toolId);
    if (!tool || tool.isChatWorkspace || tool.isImageTool || tool.isPdfUpload) {
      return res.status(400).json({ error: 'Tool does not support text streaming.', code: 'INVALID_TOOL' });
    }

    const validation = validateToolExecution(toolId, req.body?.inputs ?? {});
    if (!validation.valid || !validation.sanitizedInputs) {
      return res.status(400).json({
        error: 'Please fill in all required fields.',
        fields: validation.errors,
        code: 'VALIDATION_ERROR',
      });
    }

    const settings = getWorkspaceSettings();
    let target;
    try {
      target = routeConnectedProviderRequest({
        scopeId,
        userId,
        requestedProviderId: req.body?.providerId,
        requestedModelId: req.body?.model,
        perToolOverride: settings.perToolModels[tool.id],
        defaultProvider: settings.defaultProvider,
        defaultModel: settings.defaultModel,
      });
    } catch (err) {
      const mapped = buildStructuredErrorPayload(err, 'No connected AI provider available.');
      return res.status(mapped.statusCode).json(mapped.body);
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    const controller = attachAbortOnClose(req);
    const prompt = buildPromptFromToolInputs(tool, validation.sanitizedInputs);

    try {
      const result = await streamTextGeneration({
        scopeId,
        userId,
        providerId: target.providerId,
        modelId: target.modelId,
        systemPrompt: tool.systemInstruction,
        messages: [{ role: 'user', content: prompt }],
        timeoutMs: settings.requestTimeoutMs,
        signal: controller.signal,
        onChunk: (chunk) => sendEvent('chunk', { text: chunk }),
      });

      let historyItem = null;
      if (settings.persistHistoryOnServer) {
        const promptPreview = String(validation.sanitizedInputs.prompt || tool.name).slice(0, 140);
        historyItem = addHistoryRecord({
          toolId: tool.id,
          toolName: tool.name,
          category: tool.category,
          promptPreview,
          inputs: validation.sanitizedInputs,
          outputText: result.text,
          providerId: result.providerId,
          modelUsed: result.modelId,
          isFavorite: false,
        });
      }

      sendEvent('done', {
        providerId: result.providerId,
        actualProvider: result.actualProvider,
        modelUsed: result.modelId,
        requestStartTime: result.requestStartTime,
        firstTokenLatencyMs: result.firstTokenLatencyMs,
        latencyMs: result.latencyMs,
        usage: result.usage,
        historyItem,
      });
      return res.end();
    } catch (err) {
      const mapped = buildStructuredErrorPayload(err, 'Unable to complete generation right now.');
      sendEvent('error', mapped.body);
      return res.end();
    }
  });

  // Summarize route (connected-only router, PDF upload routed strictly to connected Gemini)
  app.post('/api/ai/summarize', aiLimiter, async (req: Request, res: Response) => {
    const { userId, scopeId } = getRequestScope(req);
    const toolId = sanitizeText(req.body?.toolId, 80);
    const tool = getToolById(toolId);
    if (!tool) {
      return res.status(400).json({ error: 'Invalid summarization tool.', code: 'INVALID_TOOL' });
    }

    const pdfFile = req.body?.pdfFile ?? null;
    const validation = validateToolExecution(toolId, req.body?.inputs ?? {}, pdfFile);
    if (!validation.valid || !validation.sanitizedInputs) {
      return res.status(400).json({
        error: 'Please check the required input or PDF document.',
        fields: validation.errors,
        code: 'VALIDATION_ERROR',
      });
    }

    const settings = getWorkspaceSettings();
    const isPdfRequest = Boolean(tool.isPdfUpload && pdfFile?.base64Data);
    let target;
    try {
      target = routeConnectedProviderRequest({
        scopeId,
        userId,
        requestedProviderId: req.body?.providerId,
        requestedModelId: req.body?.model,
        perToolOverride: settings.perToolModels[tool.id],
        defaultProvider: settings.defaultProvider,
        defaultModel: settings.defaultModel,
        requirePdf: isPdfRequest,
      });
    } catch (err) {
      const mapped = buildStructuredErrorPayload(err, 'No connected AI provider available.');
      return res.status(mapped.statusCode).json(mapped.body);
    }

    const controller = attachAbortOnClose(req);

    try {
      let text = '';
      let usedProvider: ProviderId = target.providerId;
      let usedModel = target.modelId;

      if (isPdfRequest) {
        const geminiCred = resolveProviderCredential({
          scopeId,
          userId,
          providerId: 'gemini',
        });
        const pdfRes = await runPdfSummarization({
          tool,
          inputs: validation.sanitizedInputs,
          pdfBase64: String(pdfFile.base64Data),
          fileName: sanitizeText(pdfFile.name || 'document.pdf', 140),
          modelOverride: target.modelId,
          apiKeyOverride: geminiCred.apiKey,
        });
        text = pdfRes.text;
        usedProvider = 'gemini';
        usedModel = pdfRes.modelUsed;
      } else {
        const prompt = buildPromptFromToolInputs(tool, validation.sanitizedInputs);
        const execRes = await executeTextGeneration({
          scopeId,
          userId,
          providerId: target.providerId,
          modelId: target.modelId,
          systemPrompt: tool.systemInstruction,
          messages: [{ role: 'user', content: prompt }],
          timeoutMs: settings.requestTimeoutMs,
          signal: controller.signal,
        });
        text = execRes.text;
        usedProvider = execRes.providerId;
        usedModel = execRes.modelId;
      }

      let historyItem = null;
      if (settings.persistHistoryOnServer) {
        const promptPreview = tool.isPdfUpload
          ? `PDF: ${sanitizeText(pdfFile?.name || 'document.pdf', 100)}`
          : String(validation.sanitizedInputs.prompt || tool.name).slice(0, 140);
        historyItem = addHistoryRecord({
          toolId: tool.id,
          toolName: tool.name,
          category: tool.category,
          promptPreview,
          inputs: validation.sanitizedInputs,
          outputText: text,
          providerId: usedProvider,
          modelUsed: usedModel,
          isFavorite: false,
        });
      }

      return res.json({
        outputText: text,
        providerId: usedProvider,
        modelUsed: usedModel,
        historyItem,
      });
    } catch (err) {
      const mapped = buildStructuredErrorPayload(err, 'Unexpected summarization error.');
      if (mapped.statusCode === 500) console.error('Summarization error:', err);
      return res.status(mapped.statusCode).json(mapped.body);
    }
  });

  // Streaming AI Chat (SSE) across verified connected providers
  app.post('/api/ai/chat', aiLimiter, async (req: Request, res: Response) => {
    const { userId, scopeId } = getRequestScope(req);
    const validation = validateChatTurn(req.body ?? {});
    if (!validation.valid || !validation.messages) {
      return res.status(400).json({
        error: validation.error || 'Invalid chat payload.',
        code: 'VALIDATION_ERROR',
      });
    }

    const settings = getWorkspaceSettings();
    let target;
    try {
      target = routeConnectedProviderRequest({
        scopeId,
        userId,
        requestedProviderId: req.body?.providerId,
        requestedModelId: req.body?.model,
        perToolOverride: settings.perToolModels['ai-chat'],
        defaultProvider: settings.defaultProvider,
        defaultModel: settings.defaultModel,
      });
    } catch (err) {
      const mapped = buildStructuredErrorPayload(err, 'No connected AI provider available.');
      return res.status(mapped.statusCode).json(mapped.body);
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    const controller = attachAbortOnClose(req);

    try {
      const result = await streamTextGeneration({
        scopeId,
        userId,
        providerId: target.providerId,
        modelId: target.modelId,
        systemPrompt:
          'You are Cairn AI Assistant. Give clear, accurate, well-formatted Markdown answers with concise explanations and runnable code blocks when asked.',
        messages: validation.messages,
        timeoutMs: settings.requestTimeoutMs,
        signal: controller.signal,
        onChunk: (chunk) => sendEvent('chunk', { text: chunk }),
      });

      if (settings.persistHistoryOnServer) {
        const lastUser = validation.messages[validation.messages.length - 1];
        addHistoryRecord({
          toolId: 'ai-chat',
          toolName: 'AI Chat Assistant',
          category: 'utilities',
          promptPreview: lastUser.content.slice(0, 140),
          inputs: { prompt: lastUser.content },
          outputText: result.text,
          providerId: result.providerId,
          modelUsed: result.modelId,
          isFavorite: false,
        });
      }

      sendEvent('done', {
        providerId: result.providerId,
        actualProvider: result.actualProvider,
        modelUsed: result.modelId,
        requestStartTime: result.requestStartTime,
        firstTokenLatencyMs: result.firstTokenLatencyMs,
        latencyMs: result.latencyMs,
        usage: result.usage,
      });
      return res.end();
    } catch (err) {
      const mapped = buildStructuredErrorPayload(err, 'Unable to complete chat response right now.');
      sendEvent('error', mapped.body);
      return res.end();
    }
  });

  // AI Sandbox / API Playground Route (connected-only router + real telemetry + attachment support)
  app.post('/api/sandbox/run', aiLimiter, async (req: Request, res: Response) => {
    const { userId, scopeId } = getRequestScope(req);
    const validation = validateSandboxInput(req.body ?? {});
    if (!validation.valid || !validation.sanitized) {
      return res.status(400).json({
        error: Object.values(validation.errors)[0] || 'Invalid sandbox request.',
        fields: validation.errors,
        code: 'VALIDATION_ERROR',
      });
    }

    const {
      providerId: reqProviderId,
      modelId: reqModelId,
      prompt,
      systemPrompt,
      messages,
      attachments,
      temperature,
      maxOutputTokens,
      topP,
      timeoutMs,
      stream,
    } = validation.sanitized;

    let target;
    try {
      target = routeConnectedProviderRequest({
        scopeId,
        userId,
        requestedProviderId: reqProviderId,
        requestedModelId: reqModelId,
      });
    } catch (err) {
      const mapped = buildStructuredErrorPayload(err, 'No connected AI provider available.');
      return res.status(mapped.statusCode).json(mapped.body);
    }

    const attachmentContext =
      attachments && attachments.length > 0
        ? attachments
            .map((a) => `--- Attached File: ${a.name} ---\n${a.textContent}\n--- End File ---`)
            .join('\n\n')
        : '';

    const combinedPrompt = [attachmentContext, prompt].filter(Boolean).join('\n\n');

    const effectiveMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> =
      messages && messages.length > 0
        ? [
            ...messages,
            ...(combinedPrompt && !messages.some((m) => m.role === 'user' && m.content === combinedPrompt)
              ? [{ role: 'user' as const, content: combinedPrompt }]
              : []),
          ]
        : [{ role: 'user', content: combinedPrompt }];

    const controller = attachAbortOnClose(req);

    if (!stream) {
      try {
        const result = await executeTextGeneration({
          scopeId,
          userId,
          providerId: target.providerId,
          modelId: target.modelId,
          systemPrompt: systemPrompt || undefined,
          messages: effectiveMessages,
          temperature,
          maxOutputTokens,
          topP,
          timeoutMs,
          signal: controller.signal,
        });

        return res.json({
          outputText: result.text,
          metrics: {
            providerId: result.providerId,
            actualProvider: result.actualProvider,
            modelId: result.modelId,
            actualModel: result.modelId,
            httpStatus: result.httpStatus,
            requestStartTime: result.requestStartTime,
            firstTokenLatencyMs: result.firstTokenLatencyMs,
            latencyMs: result.latencyMs,
            promptTokens: result.usage.promptTokens,
            completionTokens: result.usage.completionTokens,
            totalTokens: result.usage.totalTokens,
          },
        });
      } catch (err) {
        const mapped = buildStructuredErrorPayload(err, 'Sandbox execution failed.');
        return res.status(mapped.statusCode).json(mapped.body);
      }
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    try {
      const result = await streamTextGeneration({
        scopeId,
        userId,
        providerId: target.providerId,
        modelId: target.modelId,
        systemPrompt: systemPrompt || undefined,
        messages: effectiveMessages,
        temperature,
        maxOutputTokens,
        topP,
        timeoutMs,
        signal: controller.signal,
        onChunk: (chunk) => sendEvent('chunk', { text: chunk }),
      });

      sendEvent('done', {
        metrics: {
          providerId: result.providerId,
          actualProvider: result.actualProvider,
          modelId: result.modelId,
          actualModel: result.modelId,
          httpStatus: result.httpStatus,
          requestStartTime: result.requestStartTime,
          firstTokenLatencyMs: result.firstTokenLatencyMs,
          latencyMs: result.latencyMs,
          promptTokens: result.usage.promptTokens,
          completionTokens: result.usage.completionTokens,
          totalTokens: result.usage.totalTokens,
        },
      });
      return res.end();
    } catch (err) {
      const mapped = buildStructuredErrorPayload(err, 'Sandbox request failed.');
      sendEvent('error', mapped.body);
      return res.end();
    }
  });

  // Image Generation Route (capability-gated + connected Gemini check)
  app.post('/api/ai/image', aiLimiter, async (req: Request, res: Response) => {
    const { userId, scopeId } = getRequestScope(req);
    const validation = validateToolExecution('ai-image', req.body?.inputs ?? {});
    if (!validation.valid || !validation.sanitizedInputs) {
      return res.status(400).json({
        error: validation.errors.model || validation.errors.prompt || 'Invalid image request.',
        fields: validation.errors,
        code: 'VALIDATION_ERROR',
      });
    }

    const inputs = validation.sanitizedInputs;
    let target;
    try {
      target = routeConnectedProviderRequest({
        scopeId,
        userId,
        requestedProviderId: 'gemini',
        requestedModelId: inputs.model,
        requireImageOutput: true,
      });
    } catch (err) {
      const mapped = buildStructuredErrorPayload(err, 'Google Gemini must be connected for image generation.');
      return res.status(mapped.statusCode).json(mapped.body);
    }

    const geminiCred = resolveProviderCredential({ scopeId, userId, providerId: 'gemini' });
    try {
      const result = await runImageGeneration({
        prompt: String(inputs.prompt),
        model: target.modelId,
        aspectRatio: String(inputs.aspectRatio || '1:1'),
        stylePreset: String(inputs.stylePreset || 'Editorial Photography'),
        apiKeyOverride: geminiCred.apiKey,
      });

      const settings = getWorkspaceSettings();
      let historyItem = null;
      if (settings.persistHistoryOnServer) {
        historyItem = addHistoryRecord({
          toolId: 'ai-image',
          toolName: 'AI Image Generator',
          category: 'image',
          promptPreview: String(inputs.prompt).slice(0, 140),
          inputs,
          imageDataUrl: result.imageDataUrl,
          outputText: result.caption,
          providerId: 'gemini',
          modelUsed: result.modelUsed,
          isFavorite: false,
        });
      }

      return res.json({ ...result, historyItem });
    } catch (err) {
      const mapped = buildStructuredErrorPayload(err, 'Unexpected image generation error.');
      if (mapped.statusCode === 500) console.error('Image generation error:', err);
      return res.status(mapped.statusCode).json(mapped.body);
    }
  });

  // History & Favorites
  app.get('/api/history', (_req: Request, res: Response) => {
    res.json({ history: listHistory() });
  });

  app.post('/api/history', (req: Request, res: Response) => {
    const toolId = sanitizeText(req.body?.toolId, 80);
    const tool = getToolById(toolId);
    if (!tool) {
      return res.status(400).json({ error: 'Unknown tool.', code: 'INVALID_TOOL' });
    }
    const outputText = sanitizeText(req.body?.outputText ?? '', 30000);
    const savedTitle = sanitizeText(req.body?.savedTitle ?? '', 120);
    const promptPreview = sanitizeText(req.body?.promptPreview ?? tool.name, 140);

    const record = addHistoryRecord({
      toolId: tool.id,
      toolName: tool.name,
      category: tool.category,
      promptPreview,
      inputs: typeof req.body?.inputs === 'object' && req.body.inputs ? req.body.inputs : {},
      outputText: outputText || undefined,
      imageDataUrl: typeof req.body?.imageDataUrl === 'string' ? req.body.imageDataUrl : undefined,
      providerId: isValidProviderId(req.body?.providerId) ? req.body.providerId : undefined,
      modelUsed: sanitizeText(req.body?.modelUsed ?? 'gemini-4-hydrogen', 80),
      savedTitle: savedTitle || undefined,
      isFavorite: Boolean(req.body?.isFavorite),
    });

    return res.status(201).json({ record });
  });

  app.patch('/api/history/:id', (req: Request, res: Response) => {
    const id = sanitizeText(req.params.id, 60);
    const updates: { isFavorite?: boolean; savedTitle?: string } = {};
    if (typeof req.body?.isFavorite === 'boolean') updates.isFavorite = req.body.isFavorite;
    if (typeof req.body?.savedTitle === 'string') {
      updates.savedTitle = sanitizeText(req.body.savedTitle, 120);
    }

    const updated = updateHistoryRecord(id, updates);
    if (!updated) {
      return res.status(404).json({ error: 'History record not found.', code: 'NOT_FOUND' });
    }
    return res.json({ record: updated });
  });

  app.delete('/api/history/:id', (req: Request, res: Response) => {
    const deleted = deleteHistoryRecord(sanitizeText(req.params.id, 60));
    if (!deleted) {
      return res.status(404).json({ error: 'History record not found.', code: 'NOT_FOUND' });
    }
    return res.json({ deleted: true });
  });

  app.delete('/api/history', (_req: Request, res: Response) => {
    clearAllHistory();
    res.json({ cleared: true });
  });

  app.get('/api/favorites', (_req: Request, res: Response) => {
    res.json({ favoriteToolIds: listFavoriteToolIds() });
  });

  app.post('/api/favorites/toggle', (req: Request, res: Response) => {
    const toolId = sanitizeText(req.body?.toolId, 80);
    if (!getToolById(toolId)) {
      return res.status(400).json({ error: 'Invalid tool ID.', code: 'INVALID_TOOL' });
    }
    const favoriteToolIds = toggleFavoriteToolId(toolId);
    return res.json({ favoriteToolIds });
  });

  // Auth
  app.post('/api/auth/register', authLimiter, (req: Request, res: Response) => {
    const validation = validateAuthInput('register', req.body ?? {});
    if (!validation.valid || !validation.sanitized) {
      return res.status(400).json({
        error: 'Please review your registration details.',
        fields: validation.errors,
        code: 'VALIDATION_ERROR',
      });
    }

    const result = registerUser(validation.sanitized);
    if (result.error || !result.user || !result.token) {
      return res.status(409).json({
        error: result.error || 'Could not create account.',
        code: 'ACCOUNT_EXISTS',
      });
    }
    return res.status(201).json({ user: result.user, token: result.token });
  });

  app.post('/api/auth/login', authLimiter, (req: Request, res: Response) => {
    const validation = validateAuthInput('login', req.body ?? {});
    if (!validation.valid || !validation.sanitized) {
      return res.status(400).json({
        error: 'Please provide a valid email and password.',
        fields: validation.errors,
        code: 'VALIDATION_ERROR',
      });
    }

    const result = loginUser(validation.sanitized);
    if (result.error || !result.user || !result.token) {
      return res.status(401).json({
        error: result.error || 'Invalid credentials.',
        code: 'INVALID_CREDENTIALS',
      });
    }
    return res.json({ user: result.user, token: result.token });
  });

  app.get('/api/auth/me', (req: Request, res: Response) => {
    const { userId } = getRequestScope(req);
    if (!userId) {
      return res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHORIZED' });
    }
    const user = getUserById(userId);
    if (!user) {
      return res.status(401).json({ error: 'Session expired.', code: 'UNAUTHORIZED' });
    }
    return res.json({ user });
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    if (token) revokeToken(token);
    return res.json({ ok: true });
  });

  // Settings
  app.get('/api/settings', (_req: Request, res: Response) => {
    res.json({ settings: getWorkspaceSettings() });
  });

  app.patch('/api/settings', (req: Request, res: Response) => {
    const validation = validateSettingsInput(req.body ?? {});
    if (!validation.valid || !validation.sanitized) {
      return res.status(400).json({
        error: 'Please check the settings fields.',
        fields: validation.errors,
        code: 'VALIDATION_ERROR',
      });
    }
    const updated = updateWorkspaceSettings(validation.sanitized);
    return res.json({ settings: updated });
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.', code: 'NOT_FOUND' });
  });

  if (isProd) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Cairn AI Platform running at http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
