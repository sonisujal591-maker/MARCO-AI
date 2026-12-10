import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import {
  clearSessionCookie,
  getSessionFromRequest,
  issueSessionCookie,
  requireAuth,
  requiresInitialSetup,
  setupInitialPassword,
  verifyMutationOrigin,
  verifyPassword,
} from './src/server/auth';
import {
  executeStreamingChat,
  getProvidersStatus,
  ProviderChatError,
} from './src/server/providers';
import { createRateLimiter } from './src/server/rateLimit';
import { getServerSettings, updateServerSettings } from './src/server/settingsStore';
import { validateChatRequest, validateSettingsPayload } from './src/shared/validation';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const isProd = process.env.NODE_ENV === 'production';

  // Trust Render / reverse proxy headers for accurate rate-limit IPs and HTTPS detection
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '512kb' }));

  // Handle oversized payloads cleanly
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    const bodyErr = err as { type?: string; status?: number };
    if (bodyErr?.type === 'entity.too.large' || bodyErr?.status === 413) {
      return res.status(413).json({
        error: 'Request payload exceeds the 512 KB server limit.',
        code: 'PAYLOAD_TOO_LARGE',
      });
    }
    return next(err);
  });

  // Rate limiters: strict limiter on login/setup, general limiter on /api
  const loginLimiter = createRateLimiter({
    windowMs: 15 * 60_000,
    max: 10,
    keyPrefix: 'login',
  });
  const apiLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 120,
    keyPrefix: 'api',
  });

  app.use('/api', apiLimiter);

  /* ----------------------------- Public Routes ----------------------------- */

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  app.get('/api/auth/status', (req: Request, res: Response) => {
    const session = getSessionFromRequest(req);
    res.json({
      authenticated: Boolean(session),
      requiresSetup: requiresInitialSetup(),
      expiresAt: session ? new Date(session.exp).toISOString() : null,
    });
  });

  app.post('/api/auth/setup', loginLimiter, (req: Request, res: Response) => {
    if (!verifyMutationOrigin(req)) {
      return res.status(403).json({ error: 'Invalid request origin.', code: 'INVALID_ORIGIN' });
    }
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const result = setupInitialPassword(password);
    if (!result.ok) {
      return res.status(400).json({ error: result.error, code: 'SETUP_FAILED' });
    }
    const { expiresAt } = issueSessionCookie(req, res);
    return res.status(201).json({
      authenticated: true,
      requiresSetup: false,
      expiresAt,
    });
  });

  app.post('/api/auth/login', loginLimiter, (req: Request, res: Response) => {
    if (!verifyMutationOrigin(req)) {
      return res.status(403).json({ error: 'Invalid request origin.', code: 'INVALID_ORIGIN' });
    }
    if (requiresInitialSetup()) {
      return res.status(409).json({
        error: 'Set your initial workspace password first.',
        code: 'SETUP_REQUIRED',
      });
    }
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!password || !verifyPassword(password)) {
      return res.status(401).json({
        error: 'Incorrect password. Please try again.',
        code: 'INVALID_PASSWORD',
      });
    }

    const { expiresAt } = issueSessionCookie(req, res);
    return res.json({
      authenticated: true,
      requiresSetup: false,
      expiresAt,
    });
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    if (!verifyMutationOrigin(req)) {
      return res.status(403).json({ error: 'Invalid request origin.', code: 'INVALID_ORIGIN' });
    }
    clearSessionCookie(req, res);
    return res.json({ ok: true });
  });

  /* --------------------------- Protected Routes ---------------------------- */

  // Every route below requires a valid, unexpired httpOnly session cookie
  app.use('/api', requireAuth);

  app.get('/api/models', async (_req: Request, res: Response) => {
    try {
      const providers = await getProvidersStatus();
      const settings = getServerSettings();
      res.json({ providers, settings });
    } catch {
      res.status(500).json({
        error: 'Unable to load available AI providers.',
        code: 'MODELS_LOAD_FAILED',
      });
    }
  });

  app.get('/api/settings', async (_req: Request, res: Response) => {
    const providers = await getProvidersStatus();
    const settings = getServerSettings();
    res.json({ settings, providers });
  });

  app.put('/api/settings', (req: Request, res: Response) => {
    const current = getServerSettings();
    const validation = validateSettingsPayload(req.body, current);
    if (!validation.valid || !validation.sanitized) {
      return res.status(400).json({
        error: validation.error || 'Invalid settings payload.',
        code: 'VALIDATION_ERROR',
      });
    }
    const updated = updateServerSettings(validation.sanitized);
    return res.json({ settings: updated });
  });

  app.post('/api/chat', async (req: Request, res: Response) => {
    const validation = validateChatRequest(req.body);
    if (!validation.valid || !validation.sanitized) {
      return res.status(400).json({
        error: validation.error || 'Invalid chat request.',
        code: 'VALIDATION_ERROR',
      });
    }

    const { providerId, modelId, messages, temperature, maxTokens } = validation.sanitized;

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
    req.on('close', () => {
      if (!res.writableEnded) {
        controller.abort();
      }
    });

    try {
      const result = await executeStreamingChat({
        providerId,
        modelId,
        messages,
        temperature,
        maxTokens,
        signal: controller.signal,
        onChunk: (text) => sendEvent('chunk', { text }),
      });

      sendEvent('done', {
        providerId,
        modelId,
        usedNonStreamingFallback: result.usedNonStreamingFallback,
      });
      return res.end();
    } catch (err) {
      if (controller.signal.aborted) {
        return res.end();
      }
      if (err instanceof ProviderChatError) {
        sendEvent('error', {
          error: err.message,
          code: err.code,
          providerId: err.providerId,
          providerName: err.providerName,
        });
      } else {
        sendEvent('error', {
          error: 'An unexpected error occurred while generating a response.',
          code: 'CHAT_ERROR',
        });
      }
      return res.end();
    }
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API route not found.', code: 'NOT_FOUND' });
  });

  /* ----------------------- Frontend Static / Vite Dev ---------------------- */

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
    console.log(`Cairn running on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Cairn server:', err);
  process.exit(1);
});
