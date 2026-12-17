import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { createServer as createViteServer } from 'vite';
import { withMarcoCreatorIdentity } from './shared/identity';
import {
  chatRequestSchema,
  discoverKeySchema,
  imageGenSchema,
  placesExtrasSchema,
  weatherExtrasSchema,
} from './shared/schemas';
import type { SearchSource } from './shared/types';
import {
  discoverIntegrationTransient,
  generateStatelessImage,
  getEnvProvidersOverview,
  getStatelessWorkspaceConfig,
  streamStatelessProviderChat,
} from './server/adapters';
import { ProviderFriendlyError } from './server/adapters/types';
import { type AuthenticatedRequest, incrementUserDailyUsage, requireAuth } from './server/auth';
import { createAuthRouter } from './server/authRoutes';
import { createBillingRouter } from './server/billingRoutes';
import {
  getCentralAiPublicConfig,
  getCentralProviderSummary,
} from './server/centralAiService';
import {
  assertHasCredits,
  deductCreditsIdempotent,
  resolveCreditsRequired,
} from './server/creditService';
import { getMarcoDb, closeMarcoDb } from './server/db';
import { logError, logInfo } from './server/logger';
import { createRateLimiter, getClientIp } from './server/rateLimit';
import {
  fetchPlacesCardStateless,
  fetchWeatherCardStateless,
  runWebSearchStateless,
} from './server/webSearch';
import { createWorkspaceRouter } from './server/workspaceRoutes';
import { createVideoRouter } from './server/videoRoutes';
import { getProvidersStatus } from './server/providerService.js';
import { loadUserProviderCatalogSnapshot } from './server/providerRegistry';


const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function parseAllowedOrigins(): string[] {
  const raw = [process.env.ALLOWED_ORIGIN, process.env.APP_URL]
    .filter(Boolean)
    .join(',');
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      try {
        return new URL(item).origin;
      } catch {
        return item;
      }
    });
}

function isOriginAllowed(req: Request, allowedOrigins: string[]): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  if (allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
    return true;
  }
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '')
    .toString()
    .split(',')[0]
    .trim();
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function createMarcoApp(options?: {
  attachFrontend?: boolean;
}): Promise<express.Express> {
  const app = express();
  const isProd = process.env.NODE_ENV === 'production';
  const allowedOrigins = parseAllowedOrigins();

  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(
    helmet({
      frameguard: false,
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    })
  );

  // Strict CORS allowlist via ALLOWED_ORIGIN or same-host origin
  app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (origin && isOriginAllowed(req, allowedOrigins)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, X-Requested-With, Authorization, X-Razorpay-Signature, X-Idempotency-Key'
      );
      res.setHeader('Vary', 'Origin');
    } else if (origin && req.path.startsWith('/api/')) {
      return res.status(403).json({ error: 'Origin not allowed.', code: 'CORS_FORBIDDEN' });
    }
    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    return next();
  });

  // Strict 10 MB body limit + rawBody capture for HMAC webhook signature verification
  app.use(
    express.json({
      limit: '10mb',
      verify: (req, _res, buf) => {
        (req as Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );

  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    const bodyErr = err as { type?: string; status?: number };
    if (bodyErr?.type === 'entity.too.large' || bodyErr?.status === 413) {
      return res.status(413).json({
        error: 'Request payload exceeds the 10 MB proxy limit.',
        code: 'PAYLOAD_TOO_LARGE',
      });
    }
    return next(err);
  });

  const ipRateLimiter = createRateLimiter({
    windowMs: 60_000,
    max: () => getStatelessWorkspaceConfig().rateLimitPerHour,
    keyPrefix: 'marco-proxy-ip',
    keyFn: (req) => getClientIp(req),
  });

  /* --------------------------- Health & Config ----------------------------- */

  // Initialize SQLite database safely (additive migrations only)
  getMarcoDb();

  app.get('/healthz', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.get('/api/providers/status', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const providers = await getProvidersStatus(req.authUser!.id);
      return res.json({ providers });
    } catch {
      return res.status(500).json({ error: 'Could not fetch provider statuses.' });
    }
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    try {
      getMarcoDb().prepare('SELECT 1').get();
      res.json({ ok: true, db: 'ok', centralAiConfigured: false });
    } catch {
      res.status(503).json({ ok: false, db: 'error', centralAiConfigured: false });
    }
  });

  /* --------------------- Authentication & Workspace API -------------------- */

  app.use('/api/auth', createAuthRouter());
  app.use('/api', createBillingRouter());
  app.use('/api', createWorkspaceRouter());
  app.use('/api/video', createVideoRouter());

  /* --------------------- Protected Provider Discovery ---------------------- */

  app.get('/api/models', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const start = Date.now();
    const userId = req.authUser!.id;
    try {
      const snapshot = loadUserProviderCatalogSnapshot(userId);
      const openRouterCred = snapshot.credById.get('openrouter');
      const hasOpenRouterKey = Boolean(
        openRouterCred && openRouterCred.status === 'connected' && openRouterCred.encrypted_api_key
      );
      const centralAi = getCentralAiPublicConfig(userId, hasOpenRouterKey);
      const centralProvider =
        snapshot.dbSummaries.get('openrouter') || getCentralProviderSummary(userId, centralAi);
      const { providers: envProviders, envKeys } = await getEnvProvidersOverview(userId, snapshot);
      const providers = [centralProvider, ...envProviders];
      const catalogModels = snapshot.activeModels;
      const imageModels = snapshot.imageModels;
      const videoModels = snapshot.videoModels;

      const capabilities = {
        chat: centralAi.configured || providers.some((p) => p.connected && p.models.length > 0),
        image:
          imageModels.length > 0 ||
          envKeys.some(
            (k) =>
              (k.id === 'openai' ||
                k.id === 'gemini' ||
                k.id === 'fal_ai' ||
                k.id === 'replicate' ||
                k.id === 'stability') &&
              k.connected
          ),
        video:
          videoModels.length > 0 ||
          envKeys.some((k) => (k.id === 'fal_ai' || k.id === 'replicate') && k.connected),
        search: envKeys.some((k) => (k.id === 'tavily' || k.id === 'brave') && k.connected),
        weather: envKeys.some((k) => k.id === 'openweather' && k.connected),
        places: envKeys.some((k) => k.id === 'google_places' && k.connected),
      };

      logInfo('proxy_models_overview', {
        statusCode: 200,
        provider: centralAi.configured ? centralAi.gateway : 'all',
        latencyMs: Date.now() - start,
      });
      return res.json({
        centralAi,
        providers,
        envKeys,
        config: getStatelessWorkspaceConfig(userId, centralAi.configured),
        catalogModels,
        imageModels,
        videoModels,
        capabilities,
      });
    } catch {
      logError('proxy_models_overview_error', {
        statusCode: 500,
        provider: 'all',
        latencyMs: Date.now() - start,
        errorType: 'MODELS_ERROR',
      });
      return res.status(500).json({
        error: 'Unable to load provider overview.',
        code: 'MODELS_ERROR',
      });
    }
  });

  app.post('/api/models/discover', requireAuth, ipRateLimiter, async (req: AuthenticatedRequest, res: Response) => {
    const start = Date.now();
    const parsed = discoverKeySchema.safeParse(req.body);
    if (!parsed.success) {
      logInfo('proxy_discover', {
        statusCode: 400,
        provider: 'unknown',
        latencyMs: Date.now() - start,
        errorType: 'VALIDATION_ERROR',
      });
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid API key payload.',
        code: 'VALIDATION_ERROR',
      });
    }

    const { providerId, apiKey } = parsed.data;
    try {
      const result = await discoverIntegrationTransient(providerId, apiKey);
      logInfo('proxy_discover', {
        statusCode: 200,
        provider: providerId,
        latencyMs: Date.now() - start,
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      const statusCode = err instanceof ProviderFriendlyError ? err.statusCode : 400;
      const errorType = err instanceof ProviderFriendlyError ? err.code : 'KEY_VERIFY_FAILED';
      const msg =
        err instanceof ProviderFriendlyError
          ? err.message
          : 'Could not verify that API key.';
      if (err instanceof ProviderFriendlyError && err.retryAfterSeconds) {
        res.setHeader('Retry-After', String(err.retryAfterSeconds));
      }
      logInfo('proxy_discover', {
        statusCode,
        provider: providerId,
        latencyMs: Date.now() - start,
        errorType,
      });
      return res.status(statusCode).json({
        error: msg,
        code: errorType,
        ...(err instanceof ProviderFriendlyError
          ? {
              rateLimitCause: err.rateLimitCause,
              retryAfterSeconds: err.retryAfterSeconds,
              retryAttempts: err.retryAttempts,
              providerMessage: err.providerMessage,
            }
          : {}),
      });
    }
  });

  /* ------------------------ Protected SSE Chat Proxy ----------------------- */

  const handleChatStream = async (req: AuthenticatedRequest, res: Response) => {
    const start = Date.now();
    const parsed = chatRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid chat payload.',
        code: 'VALIDATION_ERROR',
      });
    }

    const {
      providerId,
      modelId,
      messages,
      temperature,
      maxTokens,
      topP,
      systemPrompt,
      useWebSearch,
      byokKey,
      searchKey,
      searchProvider,
      requestId,
    } = parsed.data;

    const userId = req.authUser!.id;
    const creditsNeeded = resolveCreditsRequired({ featureType: 'chat', modelId });
    try {
      assertHasCredits(userId, creditsNeeded);
    } catch (creditErr) {
      const code = creditErr instanceof ProviderFriendlyError ? creditErr.code : 'INSUFFICIENT_CREDITS';
      return res.status(402).json({
        error: creditErr instanceof Error ? creditErr.message : 'Insufficient AI credits.',
        code,
      });
    }

    const idempotencyKey =
      requestId?.trim() ||
      (typeof req.headers['x-idempotency-key'] === 'string' && req.headers['x-idempotency-key'].trim()) ||
      `chat-stream:${crypto.randomUUID()}`;

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const writeSse = (event: string, data: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        controller.abort();
      }
    });

    let effectiveSystemPrompt = withMarcoCreatorIdentity(systemPrompt);
    let sources: SearchSource[] = [];
    let receivedOutputChars = 0;

    try {
      if (useWebSearch) {
        const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user');
        if (lastUserMsg?.content) {
          const searchResult = await runWebSearchStateless({
            userId,
            query: lastUserMsg.content,
            searchKey,
            searchProvider,
          }).catch(() => null);
          if (searchResult && searchResult.sources.length > 0) {
            sources = searchResult.sources;
            writeSse('sources', { sources });
            effectiveSystemPrompt = `${effectiveSystemPrompt}\n\n${searchResult.contextText}`;
          }
        }
      }

      for await (const ev of streamStatelessProviderChat({
        userId,
        providerId,
        modelId,
        messages,
        byokKey,
        streamOptions: {
          temperature,
          maxTokens,
          topP,
          systemPrompt: effectiveSystemPrompt,
          signal: controller.signal,
        },
      })) {
        if (controller.signal.aborted) break;
        if (ev.type === 'retry') {
          writeSse('retry', {
            attempt: ev.attempt,
            maxRetries: ev.maxRetries,
            waitMs: ev.waitMs,
            retryAfterSeconds: ev.retryAfterSeconds,
            message: ev.message,
          });
        } else if (ev.type === 'reasoning') {
          receivedOutputChars += ev.text.length;
          writeSse('reasoning', { text: ev.text });
        } else if (ev.type === 'token') {
          receivedOutputChars += ev.text.length;
          writeSse('token', { text: ev.text });
        } else if (ev.type === 'done') {
          if (req.authUser?.id) {
            incrementUserDailyUsage(req.authUser.id);
            if (receivedOutputChars > 0) {
              try {
                deductCreditsIdempotent({
                  userId: req.authUser.id,
                  amount: creditsNeeded,
                  featureType: 'chat',
                  modelId,
                  idempotencyKey,
                  description: `Chat (${providerId}:${modelId}) — ${creditsNeeded} credits`,
                });
              } catch {
                // Ignore if concurrent check exhausted remaining credits on final chunk
              }
            }
          }
          writeSse('done', {
            usedNonStreamingFallback: Boolean(ev.usedNonStreamingFallback),
            usage: {
              promptTokens: ev.promptTokens,
              completionTokens: ev.completionTokens,
            },
            ms: Date.now() - start,
            sources,
          });
        }
      }

      logInfo('proxy_chat_stream', {
        statusCode: 200,
        provider: providerId,
        latencyMs: Date.now() - start,
      });
    } catch (err) {
      const errorCode = err instanceof ProviderFriendlyError ? err.code : 'CHAT_ERROR';
      const statusCode = err instanceof ProviderFriendlyError ? err.statusCode : 500;
      const errorMsg =
        err instanceof ProviderFriendlyError
          ? err.message
          : 'Could not complete chat response. Please try again.';
      logError('proxy_chat_stream_error', {
        statusCode,
        provider: providerId,
        model: modelId,
        latencyMs: Date.now() - start,
        errorType: errorCode,
        ...(err instanceof ProviderFriendlyError && err.providerMessage
          ? { providerMessage: err.providerMessage }
          : {}),
      });
      writeSse('error', {
        message: errorMsg,
        code: errorCode,
        statusCode,
        providerId,
        modelHidden: err instanceof ProviderFriendlyError ? Boolean(err.runtimeHideReason) : false,
        rateLimitCause: err instanceof ProviderFriendlyError ? err.rateLimitCause : undefined,
        retryAfterSeconds: err instanceof ProviderFriendlyError ? err.retryAfterSeconds : undefined,
        retryAttempts: err instanceof ProviderFriendlyError ? err.retryAttempts : undefined,
        providerMessage: err instanceof ProviderFriendlyError ? err.providerMessage : undefined,
      });
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  };

  app.post('/api/chat', requireAuth, ipRateLimiter, handleChatStream);
  app.post('/api/chat/stream', requireAuth, ipRateLimiter, handleChatStream);

  app.post(
    '/api/chat/completions',
    requireAuth,
    ipRateLimiter,
    async (req: AuthenticatedRequest, res: Response) => {
      const start = Date.now();
      const parsed = chatRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid chat payload.',
          code: 'VALIDATION_ERROR',
        });
      }

      const {
        providerId,
        modelId,
        messages,
        temperature,
        maxTokens,
        topP,
        systemPrompt,
        useWebSearch,
        byokKey,
        searchKey,
        searchProvider,
        requestId,
      } = parsed.data;

      const userId = req.authUser!.id;
      const creditsNeeded = resolveCreditsRequired({ featureType: 'chat', modelId });
      try {
        assertHasCredits(userId, creditsNeeded);
      } catch (creditErr) {
        return res.status(402).json({
          error: creditErr instanceof Error ? creditErr.message : 'Insufficient AI credits.',
          code: 'INSUFFICIENT_CREDITS',
        });
      }
      const idempotencyKey =
        requestId?.trim() ||
        (typeof req.headers['x-idempotency-key'] === 'string' && req.headers['x-idempotency-key'].trim()) ||
        `chat-comp:${crypto.randomUUID()}`;

      const controller = new AbortController();
      res.on('close', () => {
        if (!res.writableEnded) {
          controller.abort();
        }
      });

      let effectiveSystemPrompt = withMarcoCreatorIdentity(systemPrompt);
      let sources: SearchSource[] = [];
      let content = '';
      let reasoning = '';
      let promptTokens: number | undefined;
      let completionTokens: number | undefined;

      try {
        if (useWebSearch) {
          const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user');
          if (lastUserMsg?.content) {
            const searchResult = await runWebSearchStateless({
              userId,
              query: lastUserMsg.content,
              searchKey,
              searchProvider,
            }).catch(() => null);
            if (searchResult && searchResult.sources.length > 0) {
              sources = searchResult.sources;
              effectiveSystemPrompt = `${effectiveSystemPrompt}\n\n${searchResult.contextText}`;
            }
          }
        }

        for await (const ev of streamStatelessProviderChat({
          userId,
          providerId,
          modelId,
          messages,
          byokKey,
          streamOptions: {
            temperature,
            maxTokens,
            topP,
            systemPrompt: effectiveSystemPrompt,
            signal: controller.signal,
          },
        })) {
          if (controller.signal.aborted) break;
          if (ev.type === 'reasoning') reasoning += ev.text;
          else if (ev.type === 'token') content += ev.text;
          else if (ev.type === 'done') {
            promptTokens = ev.promptTokens;
            completionTokens = ev.completionTokens;
          }
        }

        if (!content.trim()) {
          return res.status(502).json({
            error: 'Provider returned an empty completion response.',
            code: 'EMPTY_RESPONSE',
            providerId,
          });
        }

        incrementUserDailyUsage(userId);
        deductCreditsIdempotent({
          userId,
          amount: creditsNeeded,
          featureType: 'chat',
          modelId,
          idempotencyKey,
          description: `Chat completion (${providerId}:${modelId}) — ${creditsNeeded} credits`,
        });
        logInfo('proxy_chat_completion', {
          statusCode: 200,
          provider: providerId,
          latencyMs: Date.now() - start,
        });

        return res.json({
          ok: true,
          providerId,
          modelId,
          content,
          ...(reasoning ? { reasoning } : {}),
          sources,
          usage: {
            promptTokens,
            completionTokens,
          },
          ms: Date.now() - start,
        });
      } catch (err) {
        const statusCode = err instanceof ProviderFriendlyError ? err.statusCode : 500;
        const code = err instanceof ProviderFriendlyError ? err.code : 'CHAT_ERROR';
        const error =
          err instanceof ProviderFriendlyError
            ? err.message
            : 'Could not complete chat response. Please try again.';
        if (err instanceof ProviderFriendlyError && err.retryAfterSeconds) {
          res.setHeader('Retry-After', String(err.retryAfterSeconds));
        }
        logError('proxy_chat_completion_error', {
          statusCode,
          provider: providerId,
          model: modelId,
          latencyMs: Date.now() - start,
          errorType: code,
          ...(err instanceof ProviderFriendlyError && err.providerMessage
            ? { providerMessage: err.providerMessage }
            : {}),
        });
        return res.status(statusCode).json({
          error,
          code,
          providerId,
          ...(err instanceof ProviderFriendlyError
            ? {
                rateLimitCause: err.rateLimitCause,
                retryAfterSeconds: err.retryAfterSeconds,
                retryAttempts: err.retryAttempts,
                providerMessage: err.providerMessage,
              }
            : {}),
        });
      }
    }
  );

  /* ------------------------ Protected Image & Utilities -------------------- */

  app.post('/api/image', requireAuth, ipRateLimiter, async (req: AuthenticatedRequest, res: Response) => {
    const start = Date.now();
    const parsed = imageGenSchema.safeParse(req.body);
    if (!parsed.success) {
      logInfo('proxy_image', {
        statusCode: 400,
        provider: 'image',
        latencyMs: Date.now() - start,
        errorType: 'VALIDATION_ERROR',
      });
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid image request.',
        code: 'VALIDATION_ERROR',
      });
    }

    const userId = req.authUser!.id;
    const imgCreditsNeeded = resolveCreditsRequired({
      featureType: 'image',
      modelId: parsed.data.modelId,
    });
    const imgIdempotencyKey =
      parsed.data.requestId?.trim() ||
      (typeof req.headers['x-idempotency-key'] === 'string' && req.headers['x-idempotency-key'].trim()) ||
      `img:${crypto.randomUUID()}`;

    try {
      assertHasCredits(userId, imgCreditsNeeded);
      const generated = await generateStatelessImage({
        ...parsed.data,
        userId,
      });
      deductCreditsIdempotent({
        userId,
        amount: imgCreditsNeeded,
        featureType: 'image',
        modelId: generated.modelId,
        idempotencyKey: imgIdempotencyKey,
        description: `Image generated (${generated.providerId}:${generated.modelId}) — ${imgCreditsNeeded} credits`,
      });
      logInfo('proxy_image', {
        statusCode: 200,
        provider: generated.providerId,
        latencyMs: Date.now() - start,
      });
      return res.json({
        dataUrl: generated.dataUrl,
        modelId: generated.modelId,
        providerId: generated.providerId,
        prompt: parsed.data.prompt,
      });
    } catch (err) {
      const statusCode = err instanceof ProviderFriendlyError ? err.statusCode : 502;
      const errorType = err instanceof ProviderFriendlyError ? err.code : 'IMAGE_GEN_FAILED';
      const msg =
        err instanceof ProviderFriendlyError
          ? err.message
          : 'Could not generate an image right now.';
      if (err instanceof ProviderFriendlyError && err.retryAfterSeconds) {
        res.setHeader('Retry-After', String(err.retryAfterSeconds));
      }
      logInfo('proxy_image', {
        statusCode,
        provider: parsed.data.providerId || 'image',
        latencyMs: Date.now() - start,
        errorType,
      });
      return res.status(statusCode).json({
        error: msg,
        code: errorType,
        ...(err instanceof ProviderFriendlyError
          ? {
              rateLimitCause: err.rateLimitCause,
              retryAfterSeconds: err.retryAfterSeconds,
              providerMessage: err.providerMessage,
            }
          : {}),
      });
    }
  });

  app.post('/api/extras/weather', requireAuth, ipRateLimiter, async (req: AuthenticatedRequest, res: Response) => {
    const start = Date.now();
    const parsed = weatherExtrasSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'City is required.',
        code: 'VALIDATION_ERROR',
      });
    }
    try {
      const weather = await fetchWeatherCardStateless(
        parsed.data.city,
        req.authUser!.id,
        parsed.data.apiKey
      );
      logInfo('proxy_extras_weather', {
        statusCode: 200,
        provider: 'openweather',
        latencyMs: Date.now() - start,
      });
      return res.json({ weather });
    } catch (err) {
      logInfo('proxy_extras_weather', {
        statusCode: 400,
        provider: 'openweather',
        latencyMs: Date.now() - start,
        errorType: 'WEATHER_FAILED',
      });
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Weather lookup failed.',
        code: 'WEATHER_FAILED',
      });
    }
  });

  app.post('/api/extras/places', requireAuth, ipRateLimiter, async (req: AuthenticatedRequest, res: Response) => {
    const start = Date.now();
    const parsed = placesExtrasSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Query is required.',
        code: 'VALIDATION_ERROR',
      });
    }
    try {
      const places = await fetchPlacesCardStateless(
        parsed.data.query,
        req.authUser!.id,
        parsed.data.apiKey
      );
      logInfo('proxy_extras_places', {
        statusCode: 200,
        provider: 'google_places',
        latencyMs: Date.now() - start,
      });
      return res.json({ places });
    } catch (err) {
      logInfo('proxy_extras_places', {
        statusCode: 400,
        provider: 'google_places',
        latencyMs: Date.now() - start,
        errorType: 'PLACES_FAILED',
      });
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Places lookup failed.',
        code: 'PLACES_FAILED',
      });
    }
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API route not found.', code: 'NOT_FOUND' });
  });

  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    logError('api_unhandled_error', {
      statusCode: 500,
      provider: 'server',
      latencyMs: 0,
      errorType: err instanceof Error ? err.name : 'INTERNAL_ERROR',
    });
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error.', code: 'INTERNAL_ERROR' });
    }
  });

  /* --------------------- Static Production / Vite Dev ----------------------- */

  if (options?.attachFrontend !== false) {
    const distDir = path.resolve(__dirname, 'dist');
    if (isProd && fs.existsSync(distDir)) {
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
  }

  return app;
}

async function startServer() {
  const app = await createMarcoApp({ attachFrontend: true });
  const isProd = process.env.NODE_ENV === 'production';
  const port = Number(process.env.PORT || 3000);
  const httpServer = app.listen(port, '0.0.0.0', () => {
    logInfo('marco_proxy_listening', {
      statusCode: 200,
      provider: 'server',
      latencyMs: 0,
      mode: isProd ? 'production' : 'development',
      port,
    });
  });

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    const forceTimer = setTimeout(() => {
      closeMarcoDb();
      process.exit(0);
    }, 5000);
    forceTimer.unref();
    httpServer.close(() => {
      closeMarcoDb();
      clearTimeout(forceTimer);
      process.exit(0);
    });
  };

  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

const isTestEnv =
  Boolean(process.env.NODE_TEST_CONTEXT) || process.env.MARCO_DISABLE_AUTO_START === '1';
if (!isTestEnv) {
  startServer().catch((err) => {
    logError('marco_proxy_fatal', {
      statusCode: 500,
      provider: 'server',
      latencyMs: 0,
      errorType: err instanceof Error ? err.name : 'FATAL',
    });
    process.exit(1);
  });
}
