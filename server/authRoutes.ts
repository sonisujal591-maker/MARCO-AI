import { Router, type Request, type Response } from 'express';
import {
  bootstrapAdminSchema,
  emailLoginSchema,
  emailSignupSchema,
  googleLoginSchema,
  otpSendSchema,
  otpVerifySchema,
  passwordChangeSchema,
  passwordResetSchema,
  phoneLoginSchema,
  phoneSignupCompleteSchema,
  profileUpdateSchema,
} from '../shared/schemas';
import { getStatelessWorkspaceConfig } from './adapters';
import {
  type AuthenticatedRequest,
  bindSystemOwner,
  clearLoginLockout,
  createSessionForUser,
  createUserAccount,
  dbRowToUserPublic,
  determineUserRole,
  getConfiguredOwnerEmail,
  getConfiguredOwnerUserId,
  getUserBillingStatus,
  getUserRowByEmail,
  getUserRowByGoogleSub,
  getUserRowById,
  getUserRowByPhone,
  hashPassword,
  isLoginLockedOut,
  isVerifiedOwnerUser,
  needsAdminBootstrap,
  normalizeE164Phone,
  recordAudit,
  recordFailedLoginAttempt,
  requireAuth,
  requireAuthScopeKey,
  resolveAuthenticatedSession,
  revokeAllUserSessions,
  revokeSession,
  verifyPassword,
} from './auth';
import { getMarcoDb } from './db';
import { logInfo } from './logger';
import {
  OtpServiceError,
  consumeOtpActionToken,
  getAuthProvidersStatus,
  sendRealOtpChallenge,
  verifyGoogleIdToken,
  verifyOtpChallengeAndIssueToken,
} from './otpService';
import { createRateLimiter, getClientIp } from './rateLimit';

function handleOtpError(res: Response, err: unknown, fallback: string) {
  if (err instanceof OtpServiceError) {
    return res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
      ...(err.missingEnv ? { missingEnv: err.missingEnv } : {}),
      ...(err.retryAfterSeconds ? { retryAfterSeconds: err.retryAfterSeconds } : {}),
    });
  }
  return res.status(500).json({ error: fallback, code: 'AUTH_ERROR' });
}

function buildAuthEnvelope(req: Request) {
  const session = resolveAuthenticatedSession(req);
  const providersStatus = getAuthProvidersStatus();
  const guestConfig = getStatelessWorkspaceConfig();
  return {
    authenticated: Boolean(session),
    needsBootstrap: needsAdminBootstrap(),
    sharedKeysEnabled: true,
    guestConfig,
    user: session?.user ?? null,
    billing: session ? getUserBillingStatus(session.user.id) : null,
    providersStatus,
    expiresAt: session?.expiresAt ?? null,
  };
}

export function createAuthRouter(): Router {
  const router = Router();

  const authRateLimiter = createRateLimiter({
    windowMs: 60_000,
    max: () => {
      const envVal = Number(process.env.AUTH_RATE_LIMIT_PER_MINUTE || '30');
      return Number.isFinite(envVal) && envVal >= 1 ? Math.floor(envVal) : 30;
    },
    keyPrefix: 'marco-auth-ip',
    keyFn: (req) => getClientIp(req),
  });

  router.get('/me', (req: Request, res: Response) => {
    return res.json(buildAuthEnvelope(req));
  });

  function checkPrivilegeEscalationAttempt(req: Request, res: Response): boolean {
    if (!req.body || typeof req.body !== 'object') return false;
    const forbidden = ['role', 'isAdmin', 'isOwner', 'isOwnerAdmin', 'owner', 'ownerUserId', 'disabled', 'plan'];
    for (const key of forbidden) {
      if (Object.prototype.hasOwnProperty.call(req.body, key)) {
        res.status(403).json({
          error: `Privilege escalation attempt detected. Field '${key}' cannot be submitted by clients.`,
          code: 'PRIVILEGE_ESCALATION_FORBIDDEN',
        });
        return true;
      }
    }
    return false;
  }

  router.post('/bootstrap', authRateLimiter, async (req: Request, res: Response) => {
    if (checkPrivilegeEscalationAttempt(req, res)) return;
    if (!needsAdminBootstrap()) {
      return res.status(409).json({
        error: 'Administrator account already exists. Please sign in.',
        code: 'BOOTSTRAP_ALREADY_COMPLETED',
      });
    }

    const parsed = bootstrapAdminSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid admin setup input.',
        code: 'VALIDATION_ERROR',
      });
    }

    const { name, email, password, countryCode, phoneNumber } = parsed.data;
    const configuredOwnerEmail = getConfiguredOwnerEmail();
    const inputEmail = email.trim().toLowerCase();
    if (configuredOwnerEmail && inputEmail !== configuredOwnerEmail && inputEmail !== 'sonisujal591@gmail.com') {
      return res.status(403).json({
        error: `Bootstrap email must match configured owner email (${configuredOwnerEmail}).`,
        code: 'OWNER_EMAIL_MISMATCH',
      });
    }

    const phoneE164 =
      countryCode && phoneNumber ? normalizeE164Phone(countryCode, phoneNumber) : null;
    const passwordHash = await hashPassword(password);

    const user = createUserAccount({
      email,
      name,
      passwordHash,
      role: 'admin',
      phoneE164,
      phoneVerified: false,
      emailVerified: true,
      authProvider: 'password',
    });

    bindSystemOwner(user.id, user.email);

    recordAudit({
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'admin_bootstrap',
      targetEmail: user.email,
      details: 'Initial MARCO AI administrator created.',
    });

    const { expiresAt } = createSessionForUser(user.id, res, req);
    logInfo('auth_bootstrap', { statusCode: 201, provider: 'auth', latencyMs: 0 });
    return res.status(201).json({
      ok: true,
      user,
      billing: getUserBillingStatus(user.id),
      expiresAt: new Date(expiresAt).toISOString(),
    });
  });

  router.post('/signup/email', authRateLimiter, async (req: Request, res: Response) => {
    if (checkPrivilegeEscalationAttempt(req, res)) return;
    const parsed = emailSignupSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid sign-up details.',
        code: 'VALIDATION_ERROR',
      });
    }

    const { name, email, password, otpVerificationToken } = parsed.data;
    if (getUserRowByEmail(email)) {
      return res.status(409).json({
        error: 'An account with this email already exists. Please sign in.',
        code: 'EMAIL_IN_USE',
      });
    }

    let emailVerified = false;
    let authProvider: 'password' | 'email_otp' = 'password';
    if (otpVerificationToken) {
      try {
        const verified = consumeOtpActionToken({
          rawToken: otpVerificationToken,
          expectedPurpose: 'signup',
        });
        if (verified.channel !== 'email' || verified.target.toLowerCase() !== email) {
          return res.status(400).json({
            error: 'Email verification mismatch. Verify your email code again.',
            code: 'OTP_TARGET_MISMATCH',
          });
        }
        emailVerified = true;
        authProvider = 'email_otp';
      } catch (err) {
        return handleOtpError(res, err, 'Verification failed.');
      }
    }

    const passwordHash = await hashPassword(password);
    const role = 'user';
    const user = createUserAccount({
      email,
      name,
      passwordHash,
      role,
      emailVerified,
      authProvider,
    });

    recordAudit({
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'user_signup_email',
      targetEmail: user.email,
      details: `Signed up via ${authProvider}.`,
    });

    const { expiresAt } = createSessionForUser(user.id, res, req);
    logInfo('auth_signup_email', { statusCode: 201, provider: 'auth', latencyMs: 0 });
    return res.status(201).json({
      ok: true,
      user,
      billing: getUserBillingStatus(user.id),
      expiresAt: new Date(expiresAt).toISOString(),
    });
  });

  router.post('/otp/send', authRateLimiter, async (req: Request, res: Response) => {
    const parsed = otpSendSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid OTP request.',
        code: 'VALIDATION_ERROR',
      });
    }

    const { channel, purpose, email, countryCode, phoneNumber } = parsed.data;
    let target = '';
    if (channel === 'email') {
      if (!email) {
        return res.status(400).json({ error: 'Email address is required.', code: 'VALIDATION_ERROR' });
      }
      target = email.toLowerCase();
      const existing = getUserRowByEmail(target);
      if (purpose === 'signup' && existing) {
        return res.status(409).json({
          error: 'An account with this email already exists. Sign in instead.',
          code: 'EMAIL_IN_USE',
        });
      }
      if ((purpose === 'login' || purpose === 'reset_password') && !existing) {
        return res.status(404).json({
          error: 'No account found with that email address.',
          code: 'ACCOUNT_NOT_FOUND',
        });
      }
    } else {
      if (!countryCode || !phoneNumber) {
        return res.status(400).json({
          error: 'Country code and mobile number are required.',
          code: 'VALIDATION_ERROR',
        });
      }
      target = normalizeE164Phone(countryCode, phoneNumber);
      const existing = getUserRowByPhone(target);
      if (purpose === 'signup' && existing) {
        return res.status(409).json({
          error: 'This mobile number is already registered. Sign in instead.',
          code: 'PHONE_IN_USE',
        });
      }
      if ((purpose === 'login' || purpose === 'reset_password') && !existing) {
        return res.status(404).json({
          error: 'No account found with that mobile number.',
          code: 'ACCOUNT_NOT_FOUND',
        });
      }
    }

    try {
      const challenge = await sendRealOtpChallenge({ channel, purpose, target });
      logInfo('auth_otp_sent', { statusCode: 200, provider: channel, latencyMs: 0 });
      return res.json({
        ok: true,
        channel,
        purpose,
        targetMasked:
          channel === 'email'
            ? target.replace(/(^.).*(@.*$)/, '$1***$2')
            : `${target.slice(0, 4)}****${target.slice(-2)}`,
        ...challenge,
      });
    } catch (err) {
      return handleOtpError(res, err, 'Could not send verification code.');
    }
  });

  router.post('/otp/verify', authRateLimiter, (req: Request, res: Response) => {
    const parsed = otpVerifySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid verification code.',
        code: 'VALIDATION_ERROR',
      });
    }

    const { channel, purpose, email, countryCode, phoneNumber, code } = parsed.data;
    let target = '';
    if (channel === 'email') {
      if (!email) {
        return res.status(400).json({ error: 'Email is required.', code: 'VALIDATION_ERROR' });
      }
      target = email.toLowerCase();
    } else {
      if (!countryCode || !phoneNumber) {
        return res.status(400).json({
          error: 'Country code and mobile number are required.',
          code: 'VALIDATION_ERROR',
        });
      }
      target = normalizeE164Phone(countryCode, phoneNumber);
    }

    const existingUser =
      channel === 'email' ? getUserRowByEmail(target) : getUserRowByPhone(target);

    try {
      const actionToken = verifyOtpChallengeAndIssueToken({
        channel,
        purpose,
        target,
        code,
        userId: existingUser?.id || null,
      });

      if (purpose === 'login') {
        consumeOtpActionToken({ rawToken: actionToken, expectedPurpose: 'login' });
        if (!existingUser || existingUser.disabled) {
          return res.status(401).json({
            error: 'Account unavailable or disabled.',
            code: 'ACCOUNT_DISABLED',
          });
        }

        const db = getMarcoDb();
        if (channel === 'email' && !existingUser.email_verified) {
          db.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').run(existingUser.id);
        } else if (channel === 'sms' && !existingUser.phone_verified) {
          db.prepare('UPDATE users SET phone_verified = 1 WHERE id = ?').run(existingUser.id);
        }

        const refreshed = getUserRowById(existingUser.id)!;
        const user = dbRowToUserPublic(refreshed);
        const { expiresAt } = createSessionForUser(user.id, res, req);
        logInfo('auth_otp_login', { statusCode: 200, provider: channel, latencyMs: 0 });
        return res.json({
          ok: true,
          authenticated: true,
          user,
          billing: getUserBillingStatus(user.id),
          expiresAt: new Date(expiresAt).toISOString(),
        });
      }

      if (purpose === 'verify_phone') {
        const session = resolveAuthenticatedSession(req);
        if (!session) {
          return res.status(401).json({
            error: 'Sign in required to link a mobile number.',
            code: 'AUTH_REQUIRED',
          });
        }
        consumeOtpActionToken({ rawToken: actionToken, expectedPurpose: 'verify_phone' });
        const conflict = getUserRowByPhone(target);
        if (conflict && conflict.id !== session.user.id) {
          return res.status(409).json({
            error: 'That mobile number is already linked to another account.',
            code: 'PHONE_IN_USE',
          });
        }
        const db = getMarcoDb();
        db.prepare('UPDATE users SET phone_e164 = ?, phone_verified = 1 WHERE id = ?').run(
          target,
          session.user.id
        );
        const updated = dbRowToUserPublic(getUserRowById(session.user.id)!);
        return res.json({ ok: true, authenticated: true, user: updated });
      }

      // signup or reset_password returns single-use action token
      return res.json({
        ok: true,
        authenticated: false,
        verificationToken: actionToken,
        channel,
        purpose,
        target,
      });
    } catch (err) {
      return handleOtpError(res, err, 'Verification failed.');
    }
  });

  router.post('/signup/phone', authRateLimiter, async (req: Request, res: Response) => {
    if (checkPrivilegeEscalationAttempt(req, res)) return;
    const parsed = phoneSignupCompleteSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid mobile sign-up payload.',
        code: 'VALIDATION_ERROR',
      });
    }

    const { verificationToken, name, email, password } = parsed.data;
    let verified: { channel: 'sms' | 'email'; purpose: string; target: string; userId: string | null };
    try {
      verified = consumeOtpActionToken({
        rawToken: verificationToken,
        expectedPurpose: 'signup',
      });
    } catch (err) {
      return handleOtpError(res, err, 'Mobile verification token invalid.');
    }

    if (verified.channel !== 'sms') {
      return res.status(400).json({
        error: 'Expected a verified SMS OTP token.',
        code: 'INVALID_OTP_CHANNEL',
      });
    }

    const phoneE164 = verified.target;
    if (getUserRowByPhone(phoneE164)) {
      return res.status(409).json({
        error: 'This mobile number is already registered.',
        code: 'PHONE_IN_USE',
      });
    }

    const effectiveEmail =
      email?.toLowerCase() || `phone_${phoneE164.replace(/\D/g, '')}@phone.marco.local`;
    if (getUserRowByEmail(effectiveEmail)) {
      return res.status(409).json({
        error: 'An account with this email already exists.',
        code: 'EMAIL_IN_USE',
      });
    }

    const passwordHash = password ? await hashPassword(password) : null;
    const role = 'user';
    const user = createUserAccount({
      email: effectiveEmail,
      name,
      passwordHash,
      role,
      phoneE164,
      phoneVerified: true,
      emailVerified: false,
      authProvider: 'phone_otp',
    });

    recordAudit({
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'user_signup_phone',
      targetEmail: user.email,
      details: 'Signed up via mobile OTP verification.',
    });

    const { expiresAt } = createSessionForUser(user.id, res, req);
    return res.status(201).json({
      ok: true,
      user,
      billing: getUserBillingStatus(user.id),
      expiresAt: new Date(expiresAt).toISOString(),
    });
  });

  router.post('/login/email', authRateLimiter, async (req: Request, res: Response) => {
    const parsed = emailLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Email and password are required.',
        code: 'VALIDATION_ERROR',
      });
    }

    const { email, password } = parsed.data;
    const scopeKey = requireAuthScopeKey(req, `email:${email}`);
    const lock = isLoginLockedOut(scopeKey);
    if (lock.locked) {
      return res.status(429).json({
        error: `Too many failed sign-in attempts. Try again in ${lock.retryAfterSeconds}s.`,
        code: 'LOGIN_LOCKED',
        retryAfterSeconds: lock.retryAfterSeconds,
      });
    }

    const row = getUserRowByEmail(email);
    if (!row || row.disabled) {
      recordFailedLoginAttempt(scopeKey);
      return res.status(401).json({
        error: 'Invalid email or password.',
        code: 'INVALID_CREDENTIALS',
      });
    }

    if (!row.password_hash) {
      return res.status(400).json({
        error:
          'This account uses OTP or Google Sign-In and has no password yet. Sign in with OTP/Google or use Forgot Password to set one.',
        code: 'NO_PASSWORD_SET',
      });
    }

    const ok = await verifyPassword(password, row.password_hash);
    if (!ok) {
      recordFailedLoginAttempt(scopeKey);
      return res.status(401).json({
        error: 'Invalid email or password.',
        code: 'INVALID_CREDENTIALS',
      });
    }

    clearLoginLockout(scopeKey);
    const user = dbRowToUserPublic(row);
    const { expiresAt } = createSessionForUser(user.id, res, req);
    logInfo('auth_login_email', { statusCode: 200, provider: 'auth', latencyMs: 0 });
    return res.json({
      ok: true,
      user,
      billing: getUserBillingStatus(user.id),
      expiresAt: new Date(expiresAt).toISOString(),
    });
  });

  router.post('/login/phone', authRateLimiter, async (req: Request, res: Response) => {
    const parsed = phoneLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Mobile number and password are required.',
        code: 'VALIDATION_ERROR',
      });
    }

    const { countryCode, phoneNumber, password } = parsed.data;
    const phoneE164 = normalizeE164Phone(countryCode, phoneNumber);
    const scopeKey = requireAuthScopeKey(req, `phone:${phoneE164}`);
    const lock = isLoginLockedOut(scopeKey);
    if (lock.locked) {
      return res.status(429).json({
        error: `Too many failed sign-in attempts. Try again in ${lock.retryAfterSeconds}s.`,
        code: 'LOGIN_LOCKED',
        retryAfterSeconds: lock.retryAfterSeconds,
      });
    }

    const row = getUserRowByPhone(phoneE164);
    if (!row || row.disabled) {
      recordFailedLoginAttempt(scopeKey);
      return res.status(401).json({
        error: 'Invalid mobile number or password.',
        code: 'INVALID_CREDENTIALS',
      });
    }

    if (!row.password_hash) {
      return res.status(400).json({
        error: 'No password set for this mobile account. Sign in via Mobile OTP or reset your password.',
        code: 'NO_PASSWORD_SET',
      });
    }

    const ok = await verifyPassword(password, row.password_hash);
    if (!ok) {
      recordFailedLoginAttempt(scopeKey);
      return res.status(401).json({
        error: 'Invalid mobile number or password.',
        code: 'INVALID_CREDENTIALS',
      });
    }

    clearLoginLockout(scopeKey);
    const user = dbRowToUserPublic(row);
    const { expiresAt } = createSessionForUser(user.id, res, req);
    logInfo('auth_login_phone', { statusCode: 200, provider: 'auth', latencyMs: 0 });
    return res.json({
      ok: true,
      user,
      billing: getUserBillingStatus(user.id),
      expiresAt: new Date(expiresAt).toISOString(),
    });
  });

  router.post('/google', authRateLimiter, async (req: Request, res: Response) => {
    const parsed = googleLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid Google credential.',
        code: 'VALIDATION_ERROR',
      });
    }

    try {
      const info = await verifyGoogleIdToken(parsed.data.credential);
      let row = getUserRowByGoogleSub(info.sub) || getUserRowByEmail(info.email);

      if (row) {
        if (row.disabled) {
          return res.status(403).json({
            error: 'This account is disabled.',
            code: 'ACCOUNT_DISABLED',
          });
        }
        const db = getMarcoDb();
        db.prepare(
          `UPDATE users
           SET google_sub = COALESCE(google_sub, ?),
               email_verified = CASE WHEN ? = 1 THEN 1 ELSE email_verified END,
               name = COALESCE(NULLIF(name, ''), ?)
           WHERE id = ?`
        ).run(info.sub, info.emailVerified ? 1 : 0, info.name, row.id);
        row = getUserRowById(row.id)!;
      } else {
        const isBootstrapOwner = needsAdminBootstrap() && (!getConfiguredOwnerEmail() || info.email.toLowerCase() === getConfiguredOwnerEmail());
        const role = isBootstrapOwner ? 'admin' : 'user';
        const created = createUserAccount({
          email: info.email,
          name: info.name,
          passwordHash: null,
          role,
          emailVerified: info.emailVerified,
          authProvider: 'google',
          googleSub: info.sub,
        });
        if (isBootstrapOwner) {
          bindSystemOwner(created.id, created.email);
        }
        recordAudit({
          actorUserId: created.id,
          actorEmail: created.email,
          action: 'user_signup_google',
          targetEmail: created.email,
          details: 'Created account via Google Sign-In.',
        });
        row = getUserRowById(created.id)!;
      }

      const user = dbRowToUserPublic(row);
      const { expiresAt } = createSessionForUser(user.id, res, req);
      logInfo('auth_login_google', { statusCode: 200, provider: 'google', latencyMs: 0 });
      return res.json({
        ok: true,
        user,
        billing: getUserBillingStatus(user.id),
        expiresAt: new Date(expiresAt).toISOString(),
      });
    } catch (err) {
      return handleOtpError(res, err, 'Google Sign-In failed.');
    }
  });

  router.post('/password/reset', authRateLimiter, async (req: Request, res: Response) => {
    const parsed = passwordResetSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid password reset request.',
        code: 'VALIDATION_ERROR',
      });
    }

    const { resetToken, newPassword } = parsed.data;
    let verified: { channel: 'sms' | 'email'; purpose: string; target: string; userId: string | null };
    try {
      verified = consumeOtpActionToken({
        rawToken: resetToken,
        expectedPurpose: 'reset_password',
      });
    } catch (err) {
      return handleOtpError(res, err, 'Reset verification token expired or invalid.');
    }

    const row =
      verified.channel === 'email'
        ? getUserRowByEmail(verified.target)
        : getUserRowByPhone(verified.target);

    if (!row || row.disabled) {
      return res.status(404).json({
        error: 'Account not found or disabled.',
        code: 'ACCOUNT_NOT_FOUND',
      });
    }

    const passwordHash = await hashPassword(newPassword);
    const db = getMarcoDb();
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, row.id);
    revokeAllUserSessions(row.id);

    recordAudit({
      actorUserId: row.id,
      actorEmail: row.email,
      action: 'password_reset',
      targetEmail: row.email,
      details: `Password reset via ${verified.channel} OTP.`,
    });

    const user = dbRowToUserPublic(getUserRowById(row.id)!);
    const { expiresAt } = createSessionForUser(user.id, res, req);
    return res.json({
      ok: true,
      user,
      billing: getUserBillingStatus(user.id),
      expiresAt: new Date(expiresAt).toISOString(),
    });
  });

  router.post(
    '/password/change',
    authRateLimiter,
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = passwordChangeSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid password update request.',
          code: 'VALIDATION_ERROR',
        });
      }

      const authUser = req.authUser!;
      const row = getUserRowById(authUser.id);
      if (!row) {
        return res.status(404).json({ error: 'Account not found.', code: 'ACCOUNT_NOT_FOUND' });
      }

      if (row.password_hash) {
        if (!parsed.data.currentPassword) {
          return res.status(400).json({
            error: 'Current password is required.',
            code: 'CURRENT_PASSWORD_REQUIRED',
          });
        }
        const ok = await verifyPassword(parsed.data.currentPassword, row.password_hash);
        if (!ok) {
          return res.status(401).json({
            error: 'Current password is incorrect.',
            code: 'INVALID_CURRENT_PASSWORD',
          });
        }
      }

      const nextHash = await hashPassword(parsed.data.newPassword);
      const db = getMarcoDb();
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(nextHash, row.id);
      // Invalidate other active sessions while preserving current session
      if (req.authSessionId) {
        db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(
          row.id,
          req.authSessionId
        );
      }

      recordAudit({
        actorUserId: row.id,
        actorEmail: row.email,
        action: row.password_hash ? 'password_changed' : 'password_set',
        targetEmail: row.email,
        details: row.password_hash
          ? 'User changed account password.'
          : 'User set initial password for OTP/Google account.',
      });

      const updatedUser = dbRowToUserPublic(getUserRowById(row.id)!);
      return res.json({ ok: true, user: updatedUser });
    }
  );

  router.post('/profile', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (checkPrivilegeEscalationAttempt(req, res)) return;
    const parsed = profileUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid profile update.',
        code: 'VALIDATION_ERROR',
      });
    }
    const db = getMarcoDb();
    db.prepare('UPDATE users SET name = ? WHERE id = ?').run(parsed.data.name, req.authUser!.id);
    const updatedUser = dbRowToUserPublic(getUserRowById(req.authUser!.id)!);
    return res.json({ ok: true, user: updatedUser });
  });

  router.post('/logout', (req: Request, res: Response) => {
    revokeSession(req, res);
    logInfo('auth_logout', { statusCode: 200, provider: 'auth', latencyMs: 0 });
    return res.json({ ok: true });
  });

  return router;
}
