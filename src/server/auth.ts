import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const COOKIE_NAME = 'cairn_session';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

// Use env SESSION_SECRET if provided, otherwise generate an ephemeral 256-bit secret per boot
const SESSION_SIGNING_KEY =
  (process.env.SESSION_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');

interface SessionPayload {
  jti: string;
  iat: number;
  exp: number;
}

interface ClaimedPasswordRecord {
  salt: string;
  hashHex: string;
}

// Fallback in-memory credential ONLY when APP_PASSWORD env var is unset
let claimedSetupPassword: ClaimedPasswordRecord | null = null;
// Revoked token IDs so logout invalidates active cookies immediately
const revokedTokenIds = new Set<string>();

export function getConfiguredAppPassword(): string {
  return (process.env.APP_PASSWORD || '').trim();
}

export function requiresInitialSetup(): boolean {
  return !getConfiguredAppPassword() && !claimedSetupPassword;
}

function sha256Buffer(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

export function verifyPassword(candidate: string): boolean {
  const trimmed = candidate;
  if (!trimmed) return false;

  const envPassword = getConfiguredAppPassword();
  if (envPassword) {
    return crypto.timingSafeEqual(sha256Buffer(trimmed), sha256Buffer(envPassword));
  }

  if (!claimedSetupPassword) return false;
  const derived = crypto.scryptSync(trimmed, claimedSetupPassword.salt, 64);
  const expected = Buffer.from(claimedSetupPassword.hashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function setupInitialPassword(password: string): { ok: boolean; error?: string } {
  if (getConfiguredAppPassword()) {
    return { ok: false, error: 'Workspace password is already configured via APP_PASSWORD.' };
  }
  if (claimedSetupPassword) {
    return { ok: false, error: 'Workspace password has already been initialized.' };
  }
  if (password.length < 6 || password.length > 256) {
    return { ok: false, error: 'Password must be between 6 and 256 characters.' };
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const hashHex = crypto.scryptSync(password, salt, 64).toString('hex');
  claimedSetupPassword = { salt, hashHex };
  return { ok: true };
}

function signSessionPayload(payload: SessionPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  if (!token || !token.includes('.')) return null;
  const [encoded, providedSig] = token.split('.', 2);
  if (!encoded || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(encoded)
    .digest('base64url');

  const bufA = Buffer.from(providedSig, 'utf8');
  const bufB = Buffer.from(expectedSig, 'utf8');
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (
      !parsed ||
      typeof parsed.jti !== 'string' ||
      typeof parsed.exp !== 'number' ||
      typeof parsed.iat !== 'number'
    ) {
      return null;
    }
    if (Date.now() >= parsed.exp) return null;
    if (revokedTokenIds.has(parsed.jti)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const result: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

function isHttpsRequest(req: Request): boolean {
  const forwarded = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return req.secure || forwarded.includes('https') || process.env.NODE_ENV === 'production';
}

export function issueSessionCookie(req: Request, res: Response): { expiresAt: string } {
  const now = Date.now();
  const exp = now + SESSION_TTL_MS;
  const payload: SessionPayload = {
    jti: crypto.randomBytes(16).toString('hex'),
    iat: now,
    exp,
  };
  const token = signSessionPayload(payload);
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const https = isHttpsRequest(req);

  const attrs = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSec}`,
    ...(https ? ['Secure', 'SameSite=None', 'Partitioned'] : ['SameSite=Lax']),
  ];

  res.setHeader('Set-Cookie', attrs.join('; '));
  return { expiresAt: new Date(exp).toISOString() };
}

export function clearSessionCookie(req: Request, res: Response): void {
  const cookies = parseCookies(req);
  const rawToken = cookies[COOKIE_NAME];
  if (rawToken) {
    const payload = verifySessionToken(rawToken);
    if (payload?.jti) {
      revokedTokenIds.add(payload.jti);
    }
  }

  const https = isHttpsRequest(req);
  const attrs = [
    `${COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    ...(https ? ['Secure', 'SameSite=None', 'Partitioned'] : ['SameSite=Lax']),
  ];
  res.setHeader('Set-Cookie', attrs.join('; '));
}

export function getSessionFromRequest(req: Request): SessionPayload | null {
  const cookies = parseCookies(req);
  const token = cookies[COOKIE_NAME];
  if (!token) return null;
  return verifySessionToken(token);
}

/**
 * Verifies Origin / Host match or custom X-Requested-With header on state-changing
 * cookie-authenticated requests to prevent cross-site request forgery.
 */
export function verifyMutationOrigin(req: Request): boolean {
  if (req.headers['x-requested-with'] === 'cairn-app') {
    return true;
  }
  const origin = req.headers.origin;
  const expectedHost = (req.headers['x-forwarded-host'] || req.headers.host || '')
    .toString()
    .split(',')[0]
    .trim();
  if (!origin || !expectedHost) return false;
  try {
    return new URL(origin).host === expectedHost;
  } catch {
    return false;
  }
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const session = getSessionFromRequest(req);
  if (!session) {
    return res.status(401).json({
      error: 'Your session has expired or is invalid. Please sign in again.',
      code: 'SESSION_EXPIRED',
    });
  }

  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
    if (!verifyMutationOrigin(req)) {
      return res.status(403).json({
        error: 'Request origin verification failed.',
        code: 'INVALID_ORIGIN',
      });
    }
  }

  return next();
}
