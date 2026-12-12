import 'dotenv/config';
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
import { type AuthenticatedRequest, getUserBillingStatus, incrementUserDailyUsage, requireAuth } from './server/auth';
import { createAuthRouter } from './server/authRoutes';
import {
  getCentralAiPublicConfig,
  getCentralProviderSummary,
  resolveCentralGateway,
} from './server/centralAiService';
import { getMarcoDb } from './server/db';
import { logError, logInfo } from './server/logger';
import { createRateLimiter, getClientIp } from './server/rateLimit';
import {
  fetchPlacesCardStateless,
  fetchWeatherCardStateless,
  runWebSearchStateless,
} from './server/webSearch';
import { createWorkspaceRouter } from './server/workspaceRoutes';
import { createVideoRouter } from './server/videoRoutes';
import { getProvidersStatus, handleApiChat } from './server/providerService.js';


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
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Requested-With, Authorization');
      res.setHeader('Vary', 'Origin');
    } else if (origin && req.path.startsWith('/api/')) {
      return res.status(403).json({ error: 'Origin not allowed.', code: 'CORS_FORBIDDEN' });
    }
    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    return next();
  });

  // Strict 10 MB body limit; zero request body logging
  app.use(express.json({ limit: '10mb' }));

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

  app.get('/api/providers/status', async (_req: Request, res: Response) => {
    try {
      const providers = await getProvidersStatus();
      return res.json({ providers });
    } catch {
      return res.status(500).json({ error: 'Could not fetch provider statuses.' });
    }
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, centralAiConfigured: resolveCentralGateway().configured });
  });

  /* --------------------- Authentication & Workspace API -------------------- */

  app.use('/api/auth', createAuthRouter());
  app.use('/api', createWorkspaceRouter());
  app.use('/api/video', createVideoRouter());

  /* --------------------- Protected Provider Discovery ---------------------- */

  app.get('/api/models', requireAuth, async (_req: AuthenticatedRequest, res: Response) => {
    const start = Date.now();
    try {
      const centralAi = getCentralAiPublicConfig();
      const centralProvider = getCentralProviderSummary();
      const { providers: envProviders, envKeys } = await getEnvProvidersOverview();
      const providers = [centralProvider, ...envProviders];
      logInfo('proxy_models_overview', {
        statusCode: 200,
        provider: centralAi.configured ? centralAi.gateway : 'all',
        latencyMs: Date.now() - start,
      });
      return res.json({
        centralAi,
        providers,
        envKeys,
        config: getStatelessWorkspaceConfig(),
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
      logInfo('proxy_discover', {
        statusCode,
        provider: providerId,
        latencyMs: Date.now() - start,
        errorType,
      });
      return res.status(statusCode).json({ error: msg, code: errorType });
    }
  });

  /* ------------------------ Protected SSE Chat Proxy ----------------------- */

  app.post('/api/chat', async (req: Request, res: Response) => {
    await handleApiChat(req.body, res);
  });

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

    try {
      const generated = await generateStatelessImage(parsed.data);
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
      logInfo('proxy_image', {
        statusCode,
        provider: parsed.data.providerId || 'image',
        latencyMs: Date.now() - start,
        errorType,
      });
      return res.status(statusCode).json({ error: msg, code: errorType });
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
      const weather = await fetchWeatherCardStateless(parsed.data.city, parsed.data.apiKey);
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
      const places = await fetchPlacesCardStateless(parsed.data.query, parsed.data.apiKey);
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
    logInfo('marco_proxy_listening', {
      statusCode: 200,
      provider: 'server',
      latencyMs: 0,
      mode: isProd ? 'production' : 'development',
      port,
    });
  });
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
