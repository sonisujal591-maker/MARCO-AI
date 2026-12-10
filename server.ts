import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import { isIntegrationKeyId, isLlmProviderId } from './shared/modelClassifier';
import {
  adminAllowEmailSchema,
  adminGrantProSchema,
  adminUpdateUserSchema,
  changePasswordSchema,
  chatRequestSchema,
  exportDocSchema,
  guestVerifyKeySchema,
  imageGenSchema,
  loginSchema,
  MAX_FILE_SIZE_BYTES,
  settingsSchema,
  setupAccountSchema,
  verifyKeySchema,
} from './shared/schemas';
import type { Conversation, Project, PromptTemplate, SearchSource } from './shared/types';
import {
  executeGuestImageGeneration,
  executeGuestProviderChat,
  executeImageGenerationForUser,
  executeProviderChatForUser,
  getAllIntegrationKeyStatusesForUser,
  getGuestConfig,
  getGuestModeKeys,
  getProvidersOverviewForGuest,
  getProvidersOverviewForUser,
  removeStoredKeyForUser,
  runProviderDiagnosticsForUser,
  syncProviderModelsForUser,
  verifyAndStoreKeyForUser,
  verifyGuestByokKeyTransient,
} from './server/adapters';
import { ProviderFriendlyError } from './server/adapters/types';
import {
  attachOptionalAuth,
  type AuthenticatedRequest,
  authenticateEmailLogin,
  bootstrapInitialAdmin,
  checkLoginLockout,
  clearLoginLockout,
  createSessionCookieForUser,
  destroySessionFromRequest,
  GENERIC_AUTH_ERROR,
  getActiveSessionUser,
  hashPassword,
  invalidateUserSessions,
  recordFailedLoginAttempt,
  requireAdmin,
  requireAuth,
  setupAllowlistedAccount,
  validatePasswordRules,
  verifyCsrfProtection,
  verifyPasswordHash,
} from './server/auth';
import {
  BillingError,
  createCheckoutSessionForUser,
  createPortalSessionForUser,
  getBillingStatusForUser,
  handleStripeWebhookRequest,
} from './server/billing';
import { scrubPotentialKeys } from './server/cryptoVault';
import {
  addAllowedEmail,
  consumeUserDailyMessageQuota,
  countAllUsers,
  createUserRecord,
  DEFAULT_SETTINGS,
  deleteUserConversation,
  deleteUserProject,
  deleteUserPromptTemplate,
  deleteUserRecord,
  findUserByEmail,
  findUserById,
  getUserConversationById,
  getUserConversationByShareId,
  getUserSettings,
  initDatabase,
  isSharedApiKeysEnabled,
  listAllowedEmailsMerged,
  listAuditLogs,
  listUserConversations,
  listUserProjects,
  listUserPromptTemplates,
  listUsersPublic,
  removeAllowedEmail,
  resolveUserIntegrationKey,
  saveUserSettings,
  updateUserDisabled,
  updateUserPasswordHash,
  upsertUserConversation,
  upsertUserProject,
  upsertUserPromptTemplate,
  upsertUserSubscription,
  writeAuditLog,
} from './server/db';
import { generateExportDocument, resolveSafeExportPath } from './server/docGenerator';
import { processUploadedFile } from './server/fileProcessor';
import { logError, logInfo } from './server/logger';
import { createRateLimiter, getClientIp } from './server/rateLimit';
import {
  fetchPlacesCardForUser,
  fetchWeatherCardForUser,
  runWebSearchForGuest,
  runWebSearchForUser,
} from './server/webSearch';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE_BYTES, files: 6 },
});

export async function createMarcoApp(options?: {
  attachFrontend?: boolean;
  skipDbInit?: boolean;
}): Promise<express.Express> {
  if (!options?.skipDbInit) {
    initDatabase();
    await bootstrapInitialAdmin();
  }

  const app = express();
  const isProd = process.env.NODE_ENV === 'production';

  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(
    helmet({
      frameguard: false,
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    })
  );

  app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    const host = (req.headers['x-forwarded-host'] || req.headers.host || '')
      .toString()
      .split(',')[0]
      .trim();
    const configuredAppOrigin = process.env.APP_URL
      ? (() => {
          try {
            return new URL(process.env.APP_URL).origin;
          } catch {
            return null;
          }
        })()
      : null;

    if (origin && host) {
      try {
        const parsedOrigin = new URL(origin);
        if (parsedOrigin.host === host || (configuredAppOrigin && origin === configuredAppOrigin)) {
          res.setHeader('Access-Control-Allow-Origin', origin);
          res.setHeader('Access-Control-Allow-Credentials', 'true');
          res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
          res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Requested-With');
          res.setHeader('Vary', 'Origin');
        }
      } catch {
        // Ignore malformed origin header
      }
    }
    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    return next();
  });

  // Stripe webhook MUST be registered BEFORE express.json() so signature verification receives the raw Buffer body
  app.post(
    '/api/billing/webhook',
    express.raw({ type: 'application/json', limit: '2mb' }),
    async (req: Request, res: Response) => {
      try {
        const rawBody = Buffer.isBuffer(req.body)
          ? req.body
          : Buffer.from(
              typeof req.body === 'string' ? req.body : JSON.stringify(req.body || '')
            );
        const sig = req.headers['stripe-signature'];
        const signatureHeader = Array.isArray(sig) ? sig[0] : sig;
        const result = await handleStripeWebhookRequest({
          rawBody,
          signatureHeader,
        });
        return res.json(result);
      } catch (err) {
        if (err instanceof BillingError) {
          return res.status(err.statusCode).json({ error: err.message, code: err.code });
        }
        return res.status(400).json({ error: 'Invalid webhook signature.', code: 'INVALID_SIGNATURE' });
      }
    }
  );

  app.use(express.json({ limit: '16mb' }));

  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    const bodyErr = err as { type?: string; status?: number; code?: string };
    if (bodyErr?.type === 'entity.too.large' || bodyErr?.status === 413) {
      return res.status(413).json({
        error: 'Request payload exceeds server size limit.',
        code: 'PAYLOAD_TOO_LARGE',
      });
    }
    if (bodyErr?.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({
        error: 'Uploaded file exceeds the 20 MB limit.',
        code: 'FILE_TOO_LARGE',
      });
    }
    return next(err);
  });

  const perUserChatLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 30,
    keyPrefix: 'marco-chat-user',
    keyFn: (req) => (req as AuthenticatedRequest).user?.id || getClientIp(req),
  });

  const guestChatLimiter = createRateLimiter({
    windowMs: 60 * 60_000, // 1 hour
    max: () => getGuestConfig().rateLimitPerHour,
    keyPrefix: 'marco-chat-guest',
    keyFn: (req) => getClientIp(req),
  });

  const chatRateLimitMiddleware = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (req.user) {
      return perUserChatLimiter(req, res, next);
    }
    return guestChatLimiter(req, res, next);
  };

  /* --------------------------- Public Health & Auth ------------------------- */

  app.get('/healthz', (_req: Request, res: Response) => {
    res.json({ ok: true, service: 'MARCO AI', timestamp: new Date().toISOString() });
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, service: 'MARCO AI', timestamp: new Date().toISOString() });
  });

  const handleAuthMe = (req: Request, res: Response) => {
    const active = getActiveSessionUser(req, res);
    res.json({
      authenticated: Boolean(active),
      needsBootstrap: countAllUsers() === 0,
      sharedKeysEnabled: isSharedApiKeysEnabled(),
      guestConfig: getGuestConfig(),
      user: active?.user ?? null,
      expiresAt: active ? new Date(active.expiresAt).toISOString() : null,
    });
  };

  app.get('/api/auth/me', handleAuthMe);
  app.get('/api/auth/status', handleAuthMe);

  // One-time initial admin bootstrap ONLY when zero users exist in SQLite (when ADMIN_EMAIL/ADMIN_PASSWORD aren't set)
  app.post('/api/auth/bootstrap', async (req: Request, res: Response) => {
    if (!verifyCsrfProtection(req)) {
      return res.status(403).json({ error: 'Invalid request origin.', code: 'CSRF_FAILED' });
    }
    if (countAllUsers() > 0) {
      return res.status(403).json({
        error: 'Workspace is already initialized.',
        code: 'ALREADY_INITIALIZED',
      });
    }
    const parsed = setupAccountSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid setup input.',
        code: 'VALIDATION_ERROR',
      });
    }

    const hash = await hashPassword(parsed.data.password);
    const created = createUserRecord({
      email: parsed.data.email,
      passwordHash: hash,
      role: 'admin',
    });
    addAllowedEmail(created.email, 'admin', null);
    writeAuditLog({
      actorUserId: created.id,
      actorEmail: created.email,
      action: 'bootstrap_admin',
      targetEmail: created.email,
      details: 'Initial admin account created via first-run bootstrap.',
    });
    const { expiresAt } = createSessionCookieForUser(created.id, req, res);
    logInfo('auth_initial_admin_bootstrapped', { email: created.email });
    return res.status(201).json({
      authenticated: true,
      needsBootstrap: false,
      sharedKeysEnabled: isSharedApiKeysEnabled(),
      guestConfig: getGuestConfig(),
      user: created,
      expiresAt,
    });
  });

  // First-time account setup for allowlisted emails (or users whose password was reset by admin)
  app.post('/api/auth/setup', async (req: Request, res: Response) => {
    if (!verifyCsrfProtection(req)) {
      return res.status(403).json({ error: 'Invalid request origin.', code: 'CSRF_FAILED' });
    }

    const parsed = setupAccountSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || GENERIC_AUTH_ERROR,
        code: 'VALIDATION_ERROR',
      });
    }

    const ip = getClientIp(req);
    const { email, password } = parsed.data;
    const lockout = checkLoginLockout(ip, email);
    if (lockout.locked) {
      res.setHeader('Retry-After', String(lockout.retryAfterSeconds));
      return res.status(429).json({
        error: 'Too many failed attempts. Please try again in 15 minutes.',
        code: 'LOGIN_LOCKED',
      });
    }

    const user = await setupAllowlistedAccount(email, password);
    if (!user) {
      recordFailedLoginAttempt(ip, email);
      return res.status(401).json({
        error: GENERIC_AUTH_ERROR,
        code: 'INVALID_CREDENTIALS',
      });
    }

    clearLoginLockout(ip, email);
    const { expiresAt } = createSessionCookieForUser(user.id, req, res);
    writeAuditLog({
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'user_password_setup',
      targetEmail: user.email,
      details: 'Allowlisted user completed first-time password setup.',
    });
    logInfo('auth_setup_success', { userId: user.id });
    return res.status(201).json({
      authenticated: true,
      needsBootstrap: false,
      sharedKeysEnabled: isSharedApiKeysEnabled(),
      guestConfig: getGuestConfig(),
      user,
      expiresAt,
    });
  });

  app.post('/api/auth/login', async (req: Request, res: Response) => {
    if (!verifyCsrfProtection(req)) {
      return res.status(403).json({ error: 'Invalid request origin.', code: 'CSRF_FAILED' });
    }

    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(401).json({
        error: GENERIC_AUTH_ERROR,
        code: 'INVALID_CREDENTIALS',
      });
    }

    const ip = getClientIp(req);
    const { email, password } = parsed.data;
    const lockout = checkLoginLockout(ip, email);
    if (lockout.locked) {
      res.setHeader('Retry-After', String(lockout.retryAfterSeconds));
      return res.status(429).json({
        error: 'Too many failed attempts. Please try again in 15 minutes.',
        code: 'LOGIN_LOCKED',
      });
    }

    const user = await authenticateEmailLogin(email, password);
    if (!user) {
      recordFailedLoginAttempt(ip, email);
      logInfo('auth_login_failed', { email });
      return res.status(401).json({
        error: GENERIC_AUTH_ERROR,
        code: 'INVALID_CREDENTIALS',
      });
    }

    clearLoginLockout(ip, email);
    const { expiresAt } = createSessionCookieForUser(user.id, req, res);
    logInfo('auth_login_success', { userId: user.id, role: user.role });
    return res.json({
      authenticated: true,
      needsBootstrap: false,
      sharedKeysEnabled: isSharedApiKeysEnabled(),
      guestConfig: getGuestConfig(),
      user,
      expiresAt,
    });
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    if (!verifyCsrfProtection(req)) {
      return res.status(403).json({ error: 'Invalid request origin.', code: 'CSRF_FAILED' });
    }
    destroySessionFromRequest(req, res);
    return res.json({ ok: true });
  });

  /* -------------------- Public / Guest-Capable AI Routes -------------------- */

  app.get('/api/models', attachOptionalAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const guestConfig = getGuestConfig();
      if (req.user) {
        const providers = await getProvidersOverviewForUser(req.user.id, false);
        return res.json({
          providers,
          settings: getUserSettings(req.user.id),
          guestConfig,
        });
      }
      const providers = await getProvidersOverviewForGuest(false);
      return res.json({
        providers,
        settings: DEFAULT_SETTINGS,
        guestConfig,
      });
    } catch (err) {
      logError('models_list_error', { reason: err instanceof Error ? err.message : 'unknown' });
      return res.status(500).json({
        error: 'Unable to load available AI models.',
        code: 'MODELS_ERROR',
      });
    }
  });

  app.post('/api/models/sync', attachOptionalAuth, async (req: AuthenticatedRequest, res: Response) => {
    if (!verifyCsrfProtection(req)) {
      return res.status(403).json({ error: 'Invalid request origin.', code: 'CSRF_FAILED' });
    }
    const providerParam = typeof req.body?.providerId === 'string' ? req.body.providerId : null;
    try {
      if (!req.user) {
        const providers = await getProvidersOverviewForGuest(true);
        return res.json({ providers });
      }
      if (providerParam && isLlmProviderId(providerParam)) {
        const provider = await syncProviderModelsForUser(req.user.id, providerParam);
        const providers = await getProvidersOverviewForUser(req.user.id, false);
        return res.json({ provider, providers });
      }
      const providers = await getProvidersOverviewForUser(req.user.id, true);
      return res.json({ providers });
    } catch (err) {
      const msg =
        err instanceof ProviderFriendlyError ? err.message : 'Failed to refresh provider models.';
      return res.status(502).json({ error: msg, code: 'MODEL_SYNC_FAILED' });
    }
  });

  // Transient BYOK verification for guests (never stored on server, never logged)
  app.post(
    '/api/models/guest-verify',
    attachOptionalAuth,
    guestChatLimiter,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!verifyCsrfProtection(req)) {
        return res.status(403).json({ error: 'Invalid request origin.', code: 'CSRF_FAILED' });
      }
      if (getGuestModeKeys() !== 'byok') {
        return res.status(403).json({
          error: 'Sign in or ask your administrator to enable guest BYOK keys.',
          code: 'BYOK_DISABLED',
        });
      }
      const parsed = guestVerifyKeySchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid API key payload.',
          code: 'VALIDATION_ERROR',
        });
      }
      try {
        const providerSummary = await verifyGuestByokKeyTransient(
          parsed.data.providerId,
          parsed.data.apiKey
        );
        return res.json({ ok: true, providerSummary });
      } catch (err) {
        const msg =
          err instanceof ProviderFriendlyError
            ? err.message
            : err instanceof Error
            ? scrubPotentialKeys(err.message)
            : 'Could not verify that API key.';
        return res.status(400).json({ error: msg, code: 'KEY_VERIFY_FAILED' });
      }
    }
  );

  app.post(
    '/api/chat',
    attachOptionalAuth,
    (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      if (!verifyCsrfProtection(req)) {
        return res.status(403).json({ error: 'Invalid request origin.', code: 'CSRF_FAILED' });
      }
      return next();
    },
    chatRateLimitMiddleware,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = chatRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid chat request.',
          code: 'VALIDATION_ERROR',
        });
      }

      const guestConfig = getGuestConfig();
      const userId = req.user?.id || null;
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
      } = parsed.data;

      if (!userId && useWebSearch && !guestConfig.allowWebSearch) {
        return res.status(403).json({
          error: 'Sign in to use live web search.',
          code: 'SIGN_IN_REQUIRED',
        });
      }

      if (userId) {
        const billing = getBillingStatusForUser(userId);
        if (useWebSearch && !billing.canUseWebSearch) {
          return res.status(403).json({
            error: 'Web search requires a Pro plan. Upgrade to Pro to enable web grounding.',
            code: 'PRO_PLAN_REQUIRED',
          });
        }
        if (billing.usageToday >= billing.dailyLimit) {
          return res.status(429).json({
            error: 'Daily limit reached. Upgrade to Pro for more messages.',
            code: 'DAILY_LIMIT_REACHED',
            usageToday: billing.usageToday,
            dailyLimit: billing.dailyLimit,
            plan: billing.plan,
          });
        }
        const resolvedKey = resolveUserIntegrationKey(userId, providerId);
        if (!resolvedKey.apiKey) {
          return res.status(400).json({
            error: 'Add your API key in Settings to chat.',
            code: 'PROVIDER_NOT_CONNECTED',
            providerId,
          });
        }
        const quota = consumeUserDailyMessageQuota(userId);
        if (!quota.allowed) {
          return res.status(429).json({
            error: 'Daily limit reached. Upgrade to Pro for more messages.',
            code: 'DAILY_LIMIT_REACHED',
            usageToday: quota.usageToday,
            dailyLimit: quota.dailyLimit,
            plan: quota.plan,
          });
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

      const controller = new AbortController();
      res.on('close', () => {
        if (!res.writableEnded) controller.abort();
      });

      const startTime = Date.now();
      let searchSources: SearchSource[] = [];
      let effectiveSystemPrompt =
        systemPrompt?.trim() ||
        (userId ? getUserSettings(userId).systemPrompt : DEFAULT_SETTINGS.systemPrompt);
      let terminated = false;

      try {
        if (useWebSearch) {
          const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user');
          if (lastUserMsg) {
            const searchResult = userId
              ? await runWebSearchForUser(userId, lastUserMsg.content)
              : await runWebSearchForGuest(lastUserMsg.content);
            if (searchResult.sources.length > 0) {
              searchSources = searchResult.sources;
              sendEvent('sources', { sources: searchSources, provider: searchResult.provider });
              const citationBlock = searchSources
                .map((s, idx) => `[${idx + 1}] ${s.title} (${s.url}) — ${s.snippet}`)
                .join('\n');
              effectiveSystemPrompt = `${effectiveSystemPrompt}\n\nWeb Search Grounding Notes:\n${citationBlock}\n\nSynthesize and paraphrase the sources clearly in your own words; never dump long copied blocks verbatim, and cite sources inline with [1], [2], etc.`;
            }
          }
        }

        logInfo('chat_request_started', {
          mode: userId ? 'user' : 'guest',
          userId: userId ?? undefined,
          providerId,
          modelId,
          messageCount: messages.length,
          webSearch: Boolean(useWebSearch),
        });

        const result = userId
          ? await executeProviderChatForUser(userId, providerId, {
              modelId,
              messages,
              systemPrompt: effectiveSystemPrompt,
              temperature,
              maxTokens,
              topP,
              signal: controller.signal,
              onText: (text) => sendEvent('token', { text }),
              onReasoning: (reasoning) => {
                if (reasoning) sendEvent('reasoning', { text: reasoning });
              },
            })
          : await executeGuestProviderChat(providerId, {
              modelId,
              messages,
              systemPrompt: effectiveSystemPrompt,
              temperature,
              maxTokens,
              topP,
              byokKey,
              signal: controller.signal,
              onText: (text) => sendEvent('token', { text }),
              onReasoning: (reasoning) => {
                if (reasoning) sendEvent('reasoning', { text: reasoning });
              },
            });

        sendEvent('done', {
          usage: {
            promptTokens: result.promptTokens,
            completionTokens: result.completionTokens,
          },
          model: modelId,
          ms: Date.now() - startTime,
          providerId,
          usedNonStreamingFallback: result.usedNonStreamingFallback,
          sources: searchSources,
        });
        terminated = true;
      } catch (err) {
        if (!controller.signal.aborted) {
          if (err instanceof ProviderFriendlyError) {
            sendEvent('error', {
              message: err.message,
              code: err.code,
              providerId: err.providerId,
              modelHidden: Boolean(err.runtimeHideReason),
            });
          } else {
            sendEvent('error', {
              message: 'Could not reach the provider. Retry in a moment.',
              code: 'CHAT_ERROR',
            });
          }
          terminated = true;
        }
      } finally {
        if (!terminated && !res.writableEnded && !controller.signal.aborted) {
          sendEvent('error', {
            message: 'Could not reach the provider. Retry in a moment.',
            code: 'STREAM_INCOMPLETE',
          });
        }
        if (!res.writableEnded) {
          res.end();
        }
      }
    }
  );

  app.post(
    '/api/image',
    attachOptionalAuth,
    (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      if (!verifyCsrfProtection(req)) {
        return res.status(403).json({ error: 'Invalid request origin.', code: 'CSRF_FAILED' });
      }
      const guestConfig = getGuestConfig();
      if (!req.user && !guestConfig.allowImageGen) {
        return res.status(401).json({
          error: 'Sign in to use image generation.',
          code: 'SIGN_IN_REQUIRED',
        });
      }
      return next();
    },
    chatRateLimitMiddleware,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = imageGenSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid image request.',
          code: 'VALIDATION_ERROR',
        });
      }
      if (req.user) {
        const billing = getBillingStatusForUser(req.user.id);
        if (!billing.canUseImageGen) {
          return res.status(403).json({
            error: 'Image generation requires a Pro plan. Upgrade to Pro to create images.',
            code: 'PRO_PLAN_REQUIRED',
          });
        }
      }
      try {
        const generated = req.user
          ? await executeImageGenerationForUser(req.user.id, parsed.data)
          : await executeGuestImageGeneration(parsed.data);
        logInfo('image_generated', {
          mode: req.user ? 'user' : 'guest',
          userId: req.user?.id,
          providerId: generated.providerId,
          modelId: generated.modelId,
        });
        return res.json({
          dataUrl: generated.dataUrl,
          modelId: generated.modelId,
          providerId: generated.providerId,
          prompt: parsed.data.prompt,
        });
      } catch (err) {
        const msg =
          err instanceof ProviderFriendlyError
            ? err.message
            : 'Could not generate an image right now.';
        const statusCode = err instanceof ProviderFriendlyError ? err.statusCode : 502;
        return res.status(statusCode).json({ error: msg, code: 'IMAGE_GEN_FAILED' });
      }
    }
  );

  app.post(
    '/api/files/extract',
    attachOptionalAuth,
    (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      if (!verifyCsrfProtection(req)) {
        return res.status(403).json({ error: 'Invalid request origin.', code: 'CSRF_FAILED' });
      }
      return next();
    },
    upload.array('files', 6),
    async (req: AuthenticatedRequest, res: Response) => {
      const files = req.files as Express.Multer.File[] | undefined;
      if (!files || files.length === 0) {
        return res.status(400).json({ error: 'No files provided.', code: 'NO_FILES' });
      }
      if (!req.user) {
        const guestConfig = getGuestConfig();
        const oversized = files.find((f) => f.size > guestConfig.maxUploadBytes);
        if (oversized) {
          return res.status(413).json({
            error: 'Guest file uploads are limited to 5 MB. Sign in to upload files up to 20 MB.',
            code: 'GUEST_FILE_TOO_LARGE',
          });
        }
      } else {
        const billing = getBillingStatusForUser(req.user.id);
        const oversized = files.find((f) => f.size > billing.maxUploadBytes);
        if (oversized) {
          return res.status(413).json({
            error:
              billing.plan === 'free'
                ? 'Free plan uploads are limited to 5 MB. Upgrade to Pro for files up to 20 MB.'
                : 'Uploaded file exceeds the 20 MB limit.',
            code: billing.plan === 'free' ? 'FREE_FILE_TOO_LARGE' : 'FILE_TOO_LARGE',
          });
        }
      }
      try {
        const processed = await Promise.all(files.map((f) => processUploadedFile(f)));
        return res.json({ files: processed });
      } catch (err) {
        return res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to parse uploaded file.',
          code: 'FILE_PARSE_ERROR',
        });
      }
    }
  );

  app.post('/api/docs/generate', attachOptionalAuth, async (req: Request, res: Response) => {
    if (!verifyCsrfProtection(req)) {
      return res.status(403).json({ error: 'Invalid request origin.', code: 'CSRF_FAILED' });
    }
    const parsed = exportDocSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid export payload.',
        code: 'VALIDATION_ERROR',
      });
    }
    try {
      const { fileName, mimeType } = await generateExportDocument(parsed.data);
      return res.json({
        fileName,
        mimeType,
        downloadUrl: `/api/docs/download/${encodeURIComponent(fileName)}`,
      });
    } catch (err) {
      logError('doc_export_failed', { reason: err instanceof Error ? err.message : 'unknown' });
      return res.status(500).json({ error: 'Failed to export document.', code: 'EXPORT_FAILED' });
    }
  });

  app.get('/api/docs/download/:file', (req: Request, res: Response) => {
    const safePath = resolveSafeExportPath(req.params.file);
    if (!safePath) {
      return res.status(404).json({ error: 'Export file expired or not found.', code: 'NOT_FOUND' });
    }
    return res.download(safePath, path.basename(safePath));
  });

  /* --------------------------- Authenticated Routes ------------------------- */

  app.use('/api', requireAuth);

  app.post('/api/auth/change-password', async (req: AuthenticatedRequest, res: Response) => {
    const parsed = changePasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid password payload.',
        code: 'VALIDATION_ERROR',
      });
    }

    const userRecord = findUserById(req.user!.id);
    if (!userRecord || !userRecord.passwordHash) {
      return res.status(401).json({ error: 'Session invalid.', code: 'SESSION_EXPIRED' });
    }

    const currentMatches = await verifyPasswordHash(
      parsed.data.currentPassword,
      userRecord.passwordHash
    );
    if (!currentMatches) {
      return res.status(400).json({
        error: 'Current password is incorrect.',
        code: 'INVALID_CURRENT_PASSWORD',
      });
    }

    const ruleError = validatePasswordRules(userRecord.email, parsed.data.newPassword);
    if (ruleError) {
      return res.status(400).json({ error: ruleError, code: 'WEAK_PASSWORD' });
    }

    const nextHash = await hashPassword(parsed.data.newPassword);
    updateUserPasswordHash(userRecord.id, nextHash);
    invalidateUserSessions(userRecord.id, req.sessionId);
    writeAuditLog({
      actorUserId: userRecord.id,
      actorEmail: userRecord.email,
      action: 'change_own_password',
      targetEmail: userRecord.email,
      details: 'User changed their own password.',
    });
    return res.json({ ok: true });
  });

  /* ------------------------------ Admin Routes ------------------------------ */

  app.get('/api/admin/users', requireAdmin, (_req: AuthenticatedRequest, res: Response) => {
    res.json({
      users: listUsersPublic(),
      allowlist: listAllowedEmailsMerged(),
    });
  });

  app.post('/api/admin/allowlist', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const parsed = adminAllowEmailSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid email address.',
        code: 'VALIDATION_ERROR',
      });
    }

    const { email, role } = parsed.data;
    addAllowedEmail(email, role, req.user!.email);
    const existing = findUserByEmail(email);
    if (!existing) {
      createUserRecord({ email, passwordHash: null, role });
    }

    writeAuditLog({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'allowlist_add_email',
      targetEmail: email,
      details: `Added ${email} to allow list (role=${role}) awaiting first-time password setup.`,
    });

    return res.status(201).json({
      users: listUsersPublic(),
      allowlist: listAllowedEmailsMerged(),
    });
  });

  app.delete(
    '/api/admin/allowlist/:email',
    requireAdmin,
    (req: AuthenticatedRequest, res: Response) => {
      const email = decodeURIComponent(req.params.email).trim().toLowerCase();
      if (email === req.user!.email) {
        return res.status(400).json({
          error: 'You cannot remove your own active admin email from the allow list.',
          code: 'SELF_REMOVE_FORBIDDEN',
        });
      }
      removeAllowedEmail(email);
      writeAuditLog({
        actorUserId: req.user!.id,
        actorEmail: req.user!.email,
        action: 'allowlist_remove_email',
        targetEmail: email,
        details: `Removed ${email} from admin allow list.`,
      });
      return res.json({
        users: listUsersPublic(),
        allowlist: listAllowedEmailsMerged(),
      });
    }
  );

  app.patch('/api/admin/users/:id', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const parsed = adminUpdateUserSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid status payload.', code: 'VALIDATION_ERROR' });
    }

    const target = findUserById(req.params.id);
    if (!target) {
      return res.status(404).json({ error: 'User not found.', code: 'NOT_FOUND' });
    }
    if (target.id === req.user!.id && parsed.data.disabled) {
      return res.status(400).json({
        error: 'You cannot disable your own active admin account.',
        code: 'SELF_DISABLE_FORBIDDEN',
      });
    }

    updateUserDisabled(target.id, parsed.data.disabled);
    writeAuditLog({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      action: parsed.data.disabled ? 'disable_user' : 'enable_user',
      targetEmail: target.email,
      details: parsed.data.disabled ? 'Disabled user account' : 'Enabled user account',
    });

    const updated = findUserById(target.id)!;
    return res.json({
      user: {
        id: updated.id,
        email: updated.email,
        role: updated.role,
        hasPassword: updated.hasPassword,
        disabled: updated.disabled,
        createdAt: updated.createdAt,
        lastLoginAt: updated.lastLoginAt,
      },
    });
  });

  // Reset a user's password: clears password_hash and revokes sessions so they set a new password via first-time setup
  app.post(
    '/api/admin/users/:id/reset-password',
    requireAdmin,
    (req: AuthenticatedRequest, res: Response) => {
      const target = findUserById(req.params.id);
      if (!target) {
        return res.status(404).json({ error: 'User not found.', code: 'NOT_FOUND' });
      }
      if (target.id === req.user!.id) {
        return res.status(400).json({
          error: 'Use Change Password in Settings to update your own password.',
          code: 'SELF_RESET_USE_SETTINGS',
        });
      }

      updateUserPasswordHash(target.id, null);
      addAllowedEmail(target.email, target.role, req.user!.email);
      invalidateUserSessions(target.id);

      writeAuditLog({
        actorUserId: req.user!.id,
        actorEmail: req.user!.email,
        action: 'reset_user_password',
        targetEmail: target.email,
        details: 'Cleared password hash and revoked active sessions so user can set a new password.',
      });
      return res.json({ ok: true });
    }
  );

  app.delete('/api/admin/users/:id', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const target = findUserById(req.params.id);
    if (!target) {
      return res.status(404).json({ error: 'User not found.', code: 'NOT_FOUND' });
    }
    if (target.id === req.user!.id) {
      return res.status(400).json({
        error: 'You cannot delete your own active admin account.',
        code: 'SELF_DELETE_FORBIDDEN',
      });
    }

    deleteUserRecord(target.id);
    writeAuditLog({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'delete_user',
      targetEmail: target.email,
      details: 'Deleted user account and associated data.',
    });
    return res.json({ ok: true });
  });

  app.get('/api/admin/audit-logs', requireAdmin, (_req: AuthenticatedRequest, res: Response) => {
    res.json({ logs: listAuditLogs(120) });
  });

  app.get(
    '/api/debug/provider',
    requireAdmin,
    async (req: AuthenticatedRequest, res: Response) => {
      const providerParam =
        typeof req.query.provider === 'string' ? req.query.provider.trim().toLowerCase() : '';
      if (!isLlmProviderId(providerParam)) {
        return res.status(400).json({
          status: 'error',
          message: 'Invalid provider. Specify groq, openai, anthropic, or gemini.',
        });
      }
      const diag = await runProviderDiagnosticsForUser(req.user!.id, providerParam);
      return res.status(diag.status === 'error' ? 502 : 200).json({
        status: diag.status,
        provider: diag.provider,
        model: diag.model,
        message: diag.message,
      });
    }
  );

  app.post('/api/admin/users/:id/grant-pro', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const parsed = adminGrantProSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Enter a reason.',
        code: 'VALIDATION_ERROR',
      });
    }
    const target = findUserById(req.params.id);
    if (!target) {
      return res.status(404).json({ error: 'User not found.', code: 'NOT_FOUND' });
    }
    const revoke = Boolean(parsed.data.revoke);
    upsertUserSubscription({
      userId: target.id,
      plan: revoke ? 'free' : 'pro',
      status: revoke ? 'free' : 'active',
      manualGrantReason: revoke ? null : parsed.data.reason,
      currentPeriodEnd: null,
    });
    writeAuditLog({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      action: revoke ? 'revoke_pro_plan' : 'grant_pro_plan',
      targetEmail: target.email,
      details: `${revoke ? 'Revoked Pro plan' : 'Granted Pro plan'}: ${parsed.data.reason}`,
    });
    const updatedUser = listUsersPublic().find((u) => u.id === target.id);
    return res.json({ ok: true, user: updatedUser });
  });

  /* --------------------------- Billing & Subscriptions ---------------------- */

  app.get('/api/billing/me', (req: AuthenticatedRequest, res: Response) => {
    return res.json(getBillingStatusForUser(req.user!.id));
  });

  app.post('/api/billing/checkout', async (req: AuthenticatedRequest, res: Response) => {
    try {
      const out = await createCheckoutSessionForUser(req.user!.id, req);
      return res.json(out);
    } catch (err) {
      if (err instanceof BillingError) {
        return res.status(err.statusCode).json({ error: err.message, code: err.code });
      }
      return res.status(502).json({
        error: 'Unable to start Stripe checkout right now.',
        code: 'CHECKOUT_FAILED',
      });
    }
  });

  app.post('/api/billing/portal', async (req: AuthenticatedRequest, res: Response) => {
    try {
      const out = await createPortalSessionForUser(req.user!.id, req);
      return res.json(out);
    } catch (err) {
      if (err instanceof BillingError) {
        return res.status(err.statusCode).json({ error: err.message, code: err.code });
      }
      return res.status(502).json({
        error: 'Unable to open Stripe billing portal right now.',
        code: 'PORTAL_FAILED',
      });
    }
  });

  /* --------------------------- Per-User API Keys ---------------------------- */

  app.get('/api/keys', (req: AuthenticatedRequest, res: Response) => {
    res.json({ keys: getAllIntegrationKeyStatusesForUser(req.user!.id) });
  });

  app.post('/api/keys/verify', async (req: AuthenticatedRequest, res: Response) => {
    const parsed = verifyKeySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid API key payload.',
        code: 'VALIDATION_ERROR',
      });
    }
    try {
      const result = await verifyAndStoreKeyForUser({
        userId: req.user!.id,
        isAdmin: req.user!.role === 'admin',
        providerId: parsed.data.providerId,
        apiKey: parsed.data.apiKey,
        shared: parsed.data.shared,
      });
      if (parsed.data.shared && req.user!.role === 'admin' && isSharedApiKeysEnabled()) {
        writeAuditLog({
          actorUserId: req.user!.id,
          actorEmail: req.user!.email,
          action: 'set_shared_api_key',
          targetEmail: null,
          details: `Updated shared ${parsed.data.providerId} API key`,
        });
      }
      logInfo('api_key_verified', { userId: req.user!.id, providerId: parsed.data.providerId });
      return res.json({
        ok: true,
        status: result.status,
        providerSummary: result.providerSummary,
      });
    } catch (err) {
      const msg =
        err instanceof ProviderFriendlyError
          ? err.message
          : err instanceof Error
          ? scrubPotentialKeys(err.message)
          : 'Could not verify that API key.';
      return res.status(400).json({ error: msg, code: 'KEY_VERIFY_FAILED' });
    }
  });

  app.delete('/api/keys/:providerId', (req: AuthenticatedRequest, res: Response) => {
    const providerId = req.params.providerId;
    if (!isIntegrationKeyId(providerId)) {
      return res.status(400).json({ error: 'Unknown integration ID.', code: 'INVALID_PROVIDER' });
    }
    const shared = req.query.shared === 'true';
    const status = removeStoredKeyForUser({
      userId: req.user!.id,
      isAdmin: req.user!.role === 'admin',
      providerId,
      shared,
    });
    logInfo('api_key_removed', { userId: req.user!.id, providerId });
    return res.json({ ok: true, status });
  });

  /* ------------------------- Per-User Settings Only ------------------------- */

  app.get('/api/settings', async (req: AuthenticatedRequest, res: Response) => {
    const [providers, keys] = await Promise.all([
      getProvidersOverviewForUser(req.user!.id, false),
      Promise.resolve(getAllIntegrationKeyStatusesForUser(req.user!.id)),
    ]);
    res.json({
      settings: getUserSettings(req.user!.id),
      providers,
      keys,
    });
  });

  app.put('/api/settings', (req: AuthenticatedRequest, res: Response) => {
    const parsed = settingsSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid settings payload.',
        code: 'VALIDATION_ERROR',
      });
    }
    const updated = saveUserSettings(req.user!.id, parsed.data);
    return res.json({ settings: updated });
  });

  /* ------------------- Per-User Chats, Projects & Prompts ------------------- */

  app.get('/api/conversations', (req: AuthenticatedRequest, res: Response) => {
    res.json({ conversations: listUserConversations(req.user!.id) });
  });

  app.put('/api/conversations/:id', (req: AuthenticatedRequest, res: Response) => {
    const conv = req.body as Conversation;
    if (!conv || typeof conv.id !== 'string' || !Array.isArray(conv.messages)) {
      return res.status(400).json({ error: 'Invalid conversation payload.', code: 'VALIDATION_ERROR' });
    }
    try {
      const saved = upsertUserConversation(req.user!.id, { ...conv, id: req.params.id });
      return res.json({ conversation: saved });
    } catch {
      return res.status(403).json({ error: 'Access denied.', code: 'FORBIDDEN' });
    }
  });

  app.post('/api/conversations/:id/share', (req: AuthenticatedRequest, res: Response) => {
    const conv = getUserConversationById(req.user!.id, req.params.id);
    if (!conv) {
      return res.status(404).json({ error: 'Conversation not found.', code: 'NOT_FOUND' });
    }
    const shareId = conv.shareId || crypto.randomBytes(8).toString('hex');
    const updated = upsertUserConversation(req.user!.id, { ...conv, shareId });
    return res.json({ shareId: updated.shareId });
  });

  app.delete('/api/conversations/:id', (req: AuthenticatedRequest, res: Response) => {
    deleteUserConversation(req.user!.id, req.params.id);
    return res.json({ ok: true });
  });

  app.get('/api/share/:shareId', (req: AuthenticatedRequest, res: Response) => {
    const conv = getUserConversationByShareId(req.user!.id, req.params.shareId);
    if (!conv) {
      return res.status(404).json({ error: 'Shared conversation not found.', code: 'NOT_FOUND' });
    }
    return res.json({ conversation: conv });
  });

  app.get('/api/projects', (req: AuthenticatedRequest, res: Response) => {
    res.json({ projects: listUserProjects(req.user!.id) });
  });

  app.put('/api/projects/:id', (req: AuthenticatedRequest, res: Response) => {
    const project = req.body as Project;
    if (!project || typeof project.name !== 'string') {
      return res.status(400).json({ error: 'Invalid project payload.', code: 'VALIDATION_ERROR' });
    }
    try {
      return res.json({
        project: upsertUserProject(req.user!.id, { ...project, id: req.params.id }),
      });
    } catch {
      return res.status(403).json({ error: 'Access denied.', code: 'FORBIDDEN' });
    }
  });

  app.delete('/api/projects/:id', (req: AuthenticatedRequest, res: Response) => {
    deleteUserProject(req.user!.id, req.params.id);
    return res.json({ ok: true });
  });

  app.get('/api/prompts', (req: AuthenticatedRequest, res: Response) => {
    res.json({ prompts: listUserPromptTemplates(req.user!.id) });
  });

  app.put('/api/prompts/:id', (req: AuthenticatedRequest, res: Response) => {
    const prompt = req.body as PromptTemplate;
    if (!prompt || typeof prompt.title !== 'string' || typeof prompt.content !== 'string') {
      return res.status(400).json({ error: 'Invalid prompt payload.', code: 'VALIDATION_ERROR' });
    }
    try {
      return res.json({
        prompt: upsertUserPromptTemplate(req.user!.id, { ...prompt, id: req.params.id }),
      });
    } catch {
      return res.status(403).json({ error: 'Access denied.', code: 'FORBIDDEN' });
    }
  });

  app.delete('/api/prompts/:id', (req: AuthenticatedRequest, res: Response) => {
    deleteUserPromptTemplate(req.user!.id, req.params.id);
    return res.json({ ok: true });
  });

  /* --------------------------- Optional Utility Cards ----------------------- */

  app.get('/api/extras/weather', async (req: AuthenticatedRequest, res: Response) => {
    const city = typeof req.query.city === 'string' ? req.query.city.trim() : '';
    if (!city) {
      return res.status(400).json({ error: 'City is required.', code: 'VALIDATION_ERROR' });
    }
    try {
      const weather = await fetchWeatherCardForUser(req.user!.id, city);
      return res.json({ weather });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Weather lookup failed.',
        code: 'WEATHER_FAILED',
      });
    }
  });

  app.get('/api/extras/places', async (req: AuthenticatedRequest, res: Response) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!query) {
      return res.status(400).json({ error: 'Query is required.', code: 'VALIDATION_ERROR' });
    }
    try {
      const places = await fetchPlacesCardForUser(req.user!.id, query);
      return res.json({ places });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Places lookup failed.',
        code: 'PLACES_FAILED',
      });
    }
  });

  app.post('/api/ai/chat', async (req: Request, res: Response) => {
    try {
      const { prompt } = req.body;
      if (!prompt || typeof prompt !== 'string') {
        return res.status(400).json({ error: 'Prompt is required.', code: 'VALIDATION_ERROR' });
      }
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        return res.status(500).json({ error: 'Gemini API key is not configured on the server.', code: 'API_KEY_MISSING' });
      }
      const { GoogleGenAI } = await import('@google/genai');
      const ai = new GoogleGenAI({ apiKey });
      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: prompt,
      });
      return res.json({ reply: response.text || 'No response generated.' });
    } catch (err) {
      logError('gemini_ai_chat_failed', { reason: err instanceof Error ? err.message : 'unknown' });
      return res.status(500).json({ error: err instanceof Error ? err.message : 'AI chat failed.', code: 'AI_CHAT_FAILED' });
    }
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API route not found.', code: 'NOT_FOUND' });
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
  app.listen(port, '0.0.0.0', () => {
    logInfo('marco_server_listening', { port, mode: isProd ? 'production' : 'development' });
  });
}

const isTestEnv = Boolean(process.env.NODE_TEST_CONTEXT) || process.env.MARCO_DISABLE_AUTO_START === '1';
if (!isTestEnv) {
  startServer().catch((err) => {
    logError('marco_server_fatal', { reason: err instanceof Error ? err.message : 'unknown' });
    process.exit(1);
  });
}
