import crypto from 'node:crypto';
import type { AuthProvidersStatus } from '../shared/types';
import { getMarcoDb } from './db';

const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
const OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
const OTP_MAX_ATTEMPTS = 5;
const ACTION_TOKEN_TTL_MS = 15 * 60 * 1000; // 15 minutes

// Ephemeral in-memory fallback key if AUTH_SECRET / OTP_SECRET is unset
const EPHEMERAL_OTP_SECRET = crypto.randomBytes(32).toString('hex');

function getOtpHmacSecret(): string {
  return process.env.OTP_SECRET || process.env.AUTH_SECRET || EPHEMERAL_OTP_SECRET;
}

function hashOtpCode(channel: string, purpose: string, target: string, code: string): string {
  return crypto
    .createHmac('sha256', getOtpHmacSecret())
    .update(`${channel}:${purpose}:${target}:${code}`)
    .digest('hex');
}

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export function getAuthProvidersStatus(): AuthProvidersStatus {
  const missingSmsEnv: string[] = [];
  if (!process.env.TWILIO_ACCOUNT_SID?.trim()) missingSmsEnv.push('TWILIO_ACCOUNT_SID');
  if (!process.env.TWILIO_AUTH_TOKEN?.trim()) missingSmsEnv.push('TWILIO_AUTH_TOKEN');
  if (!process.env.TWILIO_FROM_NUMBER?.trim()) missingSmsEnv.push('TWILIO_FROM_NUMBER');

  const missingEmailEnv: string[] = [];
  if (!process.env.RESEND_API_KEY?.trim()) missingEmailEnv.push('RESEND_API_KEY');
  if (!process.env.EMAIL_FROM?.trim()) missingEmailEnv.push('EMAIL_FROM');

  const googleClientId =
    process.env.GOOGLE_CLIENT_ID?.trim() || process.env.VITE_GOOGLE_CLIENT_ID?.trim() || null;
  const missingGoogleEnv: string[] = [];
  if (!googleClientId) {
    missingGoogleEnv.push('GOOGLE_CLIENT_ID', 'VITE_GOOGLE_CLIENT_ID');
  }

  return {
    smsConfigured: missingSmsEnv.length === 0,
    emailOtpConfigured: missingEmailEnv.length === 0,
    googleConfigured: Boolean(googleClientId),
    googleClientId,
    missingSmsEnv,
    missingEmailEnv,
    missingGoogleEnv,
  };
}

export class OtpServiceError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly missingEnv?: string[];
  readonly retryAfterSeconds?: number;

  constructor(
    message: string,
    opts: {
      statusCode: number;
      code: string;
      missingEnv?: string[];
      retryAfterSeconds?: number;
    }
  ) {
    super(message);
    this.name = 'OtpServiceError';
    this.statusCode = opts.statusCode;
    this.code = opts.code;
    this.missingEnv = opts.missingEnv;
    this.retryAfterSeconds = opts.retryAfterSeconds;
  }
}

async function deliverTwilioSms(toE164: string, code: string): Promise<void> {
  const sid = process.env.TWILIO_ACCOUNT_SID!.trim();
  const token = process.env.TWILIO_AUTH_TOKEN!.trim();
  const from = process.env.TWILIO_FROM_NUMBER!.trim();

  const body = new URLSearchParams({
    To: toE164,
    From: from,
    Body: `Your MARCO AI verification code is ${code}. It expires in 10 minutes.`,
  });

  const authHeader = Buffer.from(`${sid}:${token}`).toString('base64');
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${authHeader}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });

  if (!res.ok) {
    throw new OtpServiceError('SMS provider rejected delivery. Verify Twilio configuration.', {
      statusCode: 502,
      code: 'SMS_DELIVERY_FAILED',
    });
  }
}

async function deliverResendEmail(toEmail: string, code: string, purpose: string): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY!.trim();
  const from = process.env.EMAIL_FROM!.trim();

  const subject =
    purpose === 'reset_password'
      ? 'MARCO AI Password Reset Code'
      : 'MARCO AI Verification Code';

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [toEmail],
      subject,
      text: `Your MARCO AI verification code is ${code}. This code expires in 10 minutes. If you did not request this, ignore this message.`,
    }),
  });

  if (!res.ok) {
    throw new OtpServiceError('Email provider rejected delivery. Verify Resend configuration.', {
      statusCode: 502,
      code: 'EMAIL_DELIVERY_FAILED',
    });
  }
}

export async function sendRealOtpChallenge(opts: {
  channel: 'sms' | 'email';
  purpose: 'signup' | 'login' | 'reset_password' | 'verify_phone';
  target: string;
}): Promise<{ expiresInSeconds: number; cooldownSeconds: number }> {
  const status = getAuthProvidersStatus();
  if (opts.channel === 'sms' && !status.smsConfigured) {
    throw new OtpServiceError(
      `SMS OTP is not configured on this server. Set ${status.missingSmsEnv.join(', ')} in environment variables.`,
      {
        statusCode: 503,
        code: 'OTP_PROVIDER_NOT_CONFIGURED',
        missingEnv: status.missingSmsEnv,
      }
    );
  }
  if (opts.channel === 'email' && !status.emailOtpConfigured) {
    throw new OtpServiceError(
      `Email OTP is not configured on this server. Set ${status.missingEmailEnv.join(', ')} in environment variables.`,
      {
        statusCode: 503,
        code: 'OTP_PROVIDER_NOT_CONFIGURED',
        missingEnv: status.missingEmailEnv,
      }
    );
  }

  const db = getMarcoDb();
  const now = Date.now();

  const latest = db
    .prepare(
      `SELECT id, last_sent_at FROM otp_challenges
       WHERE channel = ? AND purpose = ? AND target = ?
       ORDER BY last_sent_at DESC LIMIT 1`
    )
    .get(opts.channel, opts.purpose, opts.target) as
    | { id: string; last_sent_at: number }
    | undefined;

  if (latest && now - latest.last_sent_at < OTP_RESEND_COOLDOWN_MS) {
    const retryAfterSeconds = Math.ceil((OTP_RESEND_COOLDOWN_MS - (now - latest.last_sent_at)) / 1000);
    throw new OtpServiceError(
      `Please wait ${retryAfterSeconds}s before requesting another verification code.`,
      {
        statusCode: 429,
        code: 'OTP_COOLDOWN',
        retryAfterSeconds,
      }
    );
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const codeHash = hashOtpCode(opts.channel, opts.purpose, opts.target, code);
  const id = `otp-${crypto.randomUUID()}`;
  const createdAt = new Date(now).toISOString();

  // Deliver via configured provider before persisting challenge
  if (opts.channel === 'sms') {
    await deliverTwilioSms(opts.target, code);
  } else {
    await deliverResendEmail(opts.target, code, opts.purpose);
  }

  db.prepare(
    `INSERT INTO otp_challenges (
      id, channel, purpose, target, code_hash, expires_at, attempts, max_attempts, last_sent_at, consumed_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, NULL, ?)`
  ).run(
    id,
    opts.channel,
    opts.purpose,
    opts.target,
    codeHash,
    now + OTP_TTL_MS,
    OTP_MAX_ATTEMPTS,
    now,
    createdAt
  );

  return {
    expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
    cooldownSeconds: Math.floor(OTP_RESEND_COOLDOWN_MS / 1000),
  };
}

export function verifyOtpChallengeAndIssueToken(opts: {
  channel: 'sms' | 'email';
  purpose: 'signup' | 'login' | 'reset_password' | 'verify_phone';
  target: string;
  code: string;
  userId?: string | null;
}): string {
  const db = getMarcoDb();
  const now = Date.now();

  const row = db
    .prepare(
      `SELECT id, code_hash, expires_at, attempts, max_attempts, consumed_at
       FROM otp_challenges
       WHERE channel = ? AND purpose = ? AND target = ? AND consumed_at IS NULL
       ORDER BY last_sent_at DESC LIMIT 1`
    )
    .get(opts.channel, opts.purpose, opts.target) as
    | {
        id: string;
        code_hash: string;
        expires_at: number;
        attempts: number;
        max_attempts: number;
        consumed_at: number | null;
      }
    | undefined;

  if (!row) {
    throw new OtpServiceError('No active verification code found. Request a new code.', {
      statusCode: 400,
      code: 'OTP_NOT_FOUND',
    });
  }

  if (now > row.expires_at) {
    db.prepare('UPDATE otp_challenges SET consumed_at = ? WHERE id = ?').run(now, row.id);
    throw new OtpServiceError('Verification code expired. Request a new code.', {
      statusCode: 400,
      code: 'OTP_EXPIRED',
    });
  }

  if (row.attempts >= row.max_attempts) {
    db.prepare('UPDATE otp_challenges SET consumed_at = ? WHERE id = ?').run(now, row.id);
    throw new OtpServiceError('Too many failed verification attempts. Request a new code.', {
      statusCode: 429,
      code: 'OTP_ATTEMPTS_EXCEEDED',
    });
  }

  const candidateHash = hashOtpCode(opts.channel, opts.purpose, opts.target, opts.code);
  const match = crypto.timingSafeEqual(
    Buffer.from(candidateHash, 'hex'),
    Buffer.from(row.code_hash, 'hex')
  );

  if (!match) {
    const nextAttempts = row.attempts + 1;
    db.prepare('UPDATE otp_challenges SET attempts = ? WHERE id = ?').run(nextAttempts, row.id);
    const remaining = Math.max(0, row.max_attempts - nextAttempts);
    throw new OtpServiceError(
      remaining > 0
        ? `Incorrect verification code. ${remaining} attempt(s) remaining.`
        : 'Too many failed verification attempts. Request a new code.',
      {
        statusCode: remaining > 0 ? 401 : 429,
        code: remaining > 0 ? 'OTP_INVALID' : 'OTP_ATTEMPTS_EXCEEDED',
      }
    );
  }

  db.prepare('UPDATE otp_challenges SET consumed_at = ? WHERE id = ?').run(now, row.id);

  const rawToken = crypto.randomBytes(32).toString('hex');
  db.prepare(
    `INSERT INTO otp_action_tokens (
      token_hash, channel, purpose, target, user_id, expires_at, consumed_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`
  ).run(
    hashToken(rawToken),
    opts.channel,
    opts.purpose,
    opts.target,
    opts.userId || null,
    now + ACTION_TOKEN_TTL_MS,
    new Date(now).toISOString()
  );

  return rawToken;
}

export function consumeOtpActionToken(opts: {
  rawToken: string;
  expectedPurpose?: string;
}): { channel: 'sms' | 'email'; purpose: string; target: string; userId: string | null } {
  const db = getMarcoDb();
  const now = Date.now();
  const tokenHash = hashToken(opts.rawToken);

  const row = db
    .prepare(
      `SELECT token_hash, channel, purpose, target, user_id, expires_at, consumed_at
       FROM otp_action_tokens
       WHERE token_hash = ?`
    )
    .get(tokenHash) as
    | {
        token_hash: string;
        channel: 'sms' | 'email';
        purpose: string;
        target: string;
        user_id: string | null;
        expires_at: number;
        consumed_at: number | null;
      }
    | undefined;

  if (!row || row.consumed_at !== null || now > row.expires_at) {
    throw new OtpServiceError('Verification token is invalid or expired. Verify again.', {
      statusCode: 400,
      code: 'ACTION_TOKEN_INVALID',
    });
  }

  if (opts.expectedPurpose && row.purpose !== opts.expectedPurpose) {
    throw new OtpServiceError('Verification token purpose mismatch.', {
      statusCode: 400,
      code: 'ACTION_TOKEN_MISMATCH',
    });
  }

  db.prepare('UPDATE otp_action_tokens SET consumed_at = ? WHERE token_hash = ?').run(now, tokenHash);
  return {
    channel: row.channel,
    purpose: row.purpose,
    target: row.target,
    userId: row.user_id,
  };
}

export async function verifyGoogleIdToken(credential: string): Promise<{
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string;
}> {
  const status = getAuthProvidersStatus();
  if (!status.googleConfigured || !status.googleClientId) {
    throw new OtpServiceError(
      'Google Sign-In is not configured on this server. Set GOOGLE_CLIENT_ID and VITE_GOOGLE_CLIENT_ID.',
      {
        statusCode: 503,
        code: 'GOOGLE_NOT_CONFIGURED',
        missingEnv: status.missingGoogleEnv,
      }
    );
  }

  const endpoint = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`;
  const res = await fetch(endpoint);
  if (!res.ok) {
    throw new OtpServiceError('Google credential could not be verified.', {
      statusCode: 401,
      code: 'GOOGLE_INVALID_TOKEN',
    });
  }

  const info = (await res.json()) as {
    aud?: string;
    sub?: string;
    email?: string;
    email_verified?: string | boolean;
    name?: string;
    exp?: string;
  };

  if (info.aud !== status.googleClientId || !info.sub || !info.email) {
    throw new OtpServiceError('Google credential audience or identity mismatch.', {
      statusCode: 401,
      code: 'GOOGLE_INVALID_AUDIENCE',
    });
  }

  const expMs = Number(info.exp || 0) * 1000;
  if (expMs > 0 && Date.now() > expMs) {
    throw new OtpServiceError('Google sign-in token expired.', {
      statusCode: 401,
      code: 'GOOGLE_TOKEN_EXPIRED',
    });
  }

  return {
    sub: info.sub,
    email: info.email.toLowerCase(),
    emailVerified: info.email_verified === true || info.email_verified === 'true',
    name: info.name?.trim() || info.email.split('@')[0],
  };
}
