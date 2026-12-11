import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  Phone,
  ShieldCheck,
  Sparkles,
  User,
} from 'lucide-react';
import type { AuthProvidersStatus, UserPublic } from '../../shared/types';
import {
  bootstrapAdminAccount,
  completePhoneSignUp,
  resetPasswordWithOtp,
  sendOtpChallenge,
  signInWithEmail,
  signInWithGoogleCredential,
  signInWithPhone,
  signUpWithEmail,
  verifyOtpChallenge,
} from '../services/api';
import { MarcoLogo } from './MarcoLogo';

interface AuthViewProps {
  initialMode?: 'login' | 'signup';
  needsBootstrap: boolean;
  providersStatus: AuthProvidersStatus;
  onBackToHome: () => void;
  onAuthenticated: (user: UserPublic) => Promise<void> | void;
}

const COUNTRY_CODES = [
  { code: '+91', label: 'India (+91)' },
  { code: '+1', label: 'US / Canada (+1)' },
  { code: '+44', label: 'UK (+44)' },
  { code: '+971', label: 'UAE (+971)' },
  { code: '+65', label: 'Singapore (+65)' },
  { code: '+61', label: 'Australia (+61)' },
  { code: '+49', label: 'Germany (+49)' },
  { code: '+33', label: 'France (+33)' },
  { code: '+81', label: 'Japan (+81)' },
];

type AuthTab = 'login' | 'signup' | 'forgot';
type LoginMethod = 'email_password' | 'email_otp' | 'phone_password' | 'phone_otp';
type SignupMethod = 'email' | 'phone_otp';
type ResetMethod = 'email' | 'sms';

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (cfg: {
            client_id: string;
            callback: (res: { credential?: string }) => void;
          }) => void;
          renderButton: (el: HTMLElement, opts: Record<string, unknown>) => void;
        };
      };
    };
  }
}

export const AuthView: React.FC<AuthViewProps> = ({
  initialMode = 'login',
  needsBootstrap,
  providersStatus,
  onBackToHome,
  onAuthenticated,
}) => {
  const [tab, setTab] = useState<AuthTab>(initialMode);
  const [loginMethod, setLoginMethod] = useState<LoginMethod>('email_password');
  const [signupMethod, setSignupMethod] = useState<SignupMethod>('email');
  const [resetMethod, setResetMethod] = useState<ResetMethod>('email');

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [countryCode, setCountryCode] = useState('+91');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // OTP & Multi-step state
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [cooldownSec, setCooldownSec] = useState(0);
  const [verifiedToken, setVerifiedToken] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);

  const googleBtnRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const t = window.setTimeout(() => setCooldownSec((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [cooldownSec]);

  useEffect(() => {
    setError(null);
    setInfoNotice(null);
    setOtpCode('');
    setOtpSent(false);
    setVerifiedToken(null);
  }, [tab, loginMethod, signupMethod, resetMethod]);

  // Load Google Identity Services button only when GOOGLE_CLIENT_ID is configured
  useEffect(() => {
    const clientId = providersStatus.googleClientId;
    if (!providersStatus.googleConfigured || !clientId || needsBootstrap) return;

    let cancelled = false;
    const renderGoogleBtn = () => {
      if (cancelled || !googleBtnRef.current || !window.google?.accounts?.id) return;
      googleBtnRef.current.innerHTML = '';
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: async (res) => {
          if (!res.credential) return;
          setError(null);
          setLoading(true);
          try {
            const out = await signInWithGoogleCredential(res.credential);
            await onAuthenticated(out.user);
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Google sign-in failed.');
          } finally {
            setLoading(false);
          }
        },
      });
      window.google.accounts.id.renderButton(googleBtnRef.current, {
        theme: 'filled_black',
        size: 'large',
        shape: 'pill',
        width: 320,
      });
    };

    if (window.google?.accounts?.id) {
      renderGoogleBtn();
      return;
    }

    const existingScript = document.querySelector('script[data-marco-gis="1"]');
    if (!existingScript) {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.dataset.marcoGis = '1';
      script.onload = renderGoogleBtn;
      document.head.appendChild(script);
    } else {
      existingScript.addEventListener('load', renderGoogleBtn, { once: true });
    }

    return () => {
      cancelled = true;
    };
  }, [providersStatus.googleConfigured, providersStatus.googleClientId, needsBootstrap, onAuthenticated]);

  const handleBootstrapSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const res = await bootstrapAdminAccount({
        name: name.trim(),
        email: email.trim().toLowerCase(),
        password,
        confirmPassword,
        ...(phoneNumber.trim() ? { countryCode, phoneNumber: phoneNumber.replace(/\D/g, '') } : {}),
      });
      await onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Admin setup failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleSendOtp = async (channel: 'sms' | 'email', purpose: 'signup' | 'login' | 'reset_password') => {
    setError(null);
    setInfoNotice(null);
    setLoading(true);
    try {
      const out = await sendOtpChallenge({
        channel,
        purpose,
        ...(channel === 'email'
          ? { email: email.trim().toLowerCase() }
          : { countryCode, phoneNumber: phoneNumber.replace(/\D/g, '') }),
      });
      setOtpSent(true);
      setCooldownSec(out.cooldownSeconds || 60);
      setInfoNotice(`Verification code sent to ${out.targetMasked}. Expires in 10 minutes.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send verification code.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (
    channel: 'sms' | 'email',
    purpose: 'signup' | 'login' | 'reset_password'
  ) => {
    setError(null);
    setLoading(true);
    try {
      const out = await verifyOtpChallenge({
        channel,
        purpose,
        code: otpCode.trim(),
        ...(channel === 'email'
          ? { email: email.trim().toLowerCase() }
          : { countryCode, phoneNumber: phoneNumber.replace(/\D/g, '') }),
      });
      if (out.authenticated && out.user) {
        await onAuthenticated(out.user);
        return;
      }
      if (out.verificationToken) {
        setVerifiedToken(out.verificationToken);
        setInfoNotice('Verified! Complete your account details below.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (loginMethod === 'email_otp') {
      await handleVerifyOtp('email', 'login');
      return;
    }
    if (loginMethod === 'phone_otp') {
      await handleVerifyOtp('sms', 'login');
      return;
    }

    setLoading(true);
    try {
      if (loginMethod === 'email_password') {
        const res = await signInWithEmail({
          email: email.trim().toLowerCase(),
          password,
        });
        await onAuthenticated(res.user);
      } else {
        const res = await signInWithPhone({
          countryCode,
          phoneNumber: phoneNumber.replace(/\D/g, ''),
          password,
        });
        await onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleSignupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (signupMethod === 'email') {
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
      setLoading(true);
      try {
        const res = await signUpWithEmail({
          name: name.trim(),
          email: email.trim().toLowerCase(),
          password,
          confirmPassword,
          ...(verifiedToken ? { otpVerificationToken: verifiedToken } : {}),
        });
        await onAuthenticated(res.user);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not create account.');
      } finally {
        setLoading(false);
      }
      return;
    }

    // Mobile OTP Sign Up Step 2
    if (!verifiedToken) {
      setError('Please verify your mobile OTP code first.');
      return;
    }
    if (password && password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const res = await completePhoneSignUp({
        verificationToken: verifiedToken,
        name: name.trim(),
        ...(email.trim() ? { email: email.trim().toLowerCase() } : {}),
        ...(password ? { password, confirmPassword } : {}),
      });
      await onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not complete mobile registration.');
    } finally {
      setLoading(false);
    }
  };

  const handleResetPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!verifiedToken) {
      await handleVerifyOtp(resetMethod, 'reset_password');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const res = await resetPasswordWithOtp({
        resetToken: verifiedToken,
        newPassword: password,
        confirmPassword,
      });
      await onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password reset failed.');
    } finally {
      setLoading(false);
    }
  };

  const renderProviderWarning = (channel: 'sms' | 'email') => {
    if (channel === 'sms' && !providersStatus.smsConfigured) {
      return (
        <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-[11px] text-amber-200 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold">SMS OTP provider is not configured</div>
            <div className="text-amber-200/80 mt-0.5">
              Set <code className="font-mono-code">{providersStatus.missingSmsEnv.join(', ')}</code> on
              the server to enable real SMS verification codes.
            </div>
          </div>
        </div>
      );
    }
    if (channel === 'email' && !providersStatus.emailOtpConfigured) {
      return (
        <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-[11px] text-amber-200 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold">Email OTP provider is not configured</div>
            <div className="text-amber-200/80 mt-0.5">
              Set <code className="font-mono-code">{providersStatus.missingEmailEnv.join(', ')}</code> on
              the server to send real Email OTP codes.
            </div>
          </div>
        </div>
      );
    }
    return null;
  };

  const renderPhoneInputs = () => (
    <div className="grid grid-cols-12 gap-2">
      <div className="col-span-5">
        <label className="block text-[11px] font-medium text-[#909BB3] mb-1">Country</label>
        <select
          value={countryCode}
          onChange={(e) => setCountryCode(e.target.value)}
          className="w-full rounded-xl border border-white/10 bg-[#050507] px-2.5 py-2.5 text-xs text-[#F5F6FA] focus:outline-none focus:border-[#E8805A]"
        >
          {COUNTRY_CODES.map((c) => (
            <option key={`${c.code}-${c.label}`} value={c.code}>
              {c.label}
            </option>
          ))}
        </select>
      </div>
      <div className="col-span-7">
        <label className="block text-[11px] font-medium text-[#909BB3] mb-1">Mobile Number</label>
        <div className="relative">
          <Phone className="w-3.5 h-3.5 text-[#7E89A3] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="tel"
            value={phoneNumber}
            onChange={(e) => setPhoneNumber(e.target.value)}
            placeholder="9876543210"
            required
            className="w-full rounded-xl border border-white/10 bg-[#050507] pl-9 pr-3 py-2.5 text-xs text-[#F5F6FA] placeholder:text-[#5B657C] focus:outline-none focus:border-[#E8805A]"
          />
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen w-full overflow-y-auto bg-[#050507] text-[#F5F6FA] relative flex flex-col justify-between p-4 sm:p-8">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden"
      >
        <div className="marco-starfield absolute inset-0 opacity-45" />
        <div className="marco-hero-beams absolute -inset-x-12 -top-12 h-[540px] blur-2xl opacity-75" />
      </div>

      <div className="relative z-10 max-w-5xl w-full mx-auto flex items-center justify-between">
        <button
          type="button"
          onClick={onBackToHome}
          className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-[#0D0F16]/80 px-4 py-2 text-xs font-medium text-[#D5DCEA] hover:border-[#E8805A]/60 transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Home</span>
        </button>

        <div className="inline-flex items-center gap-2">
          <MarcoLogo variant="compact" size={26} />
          <span className="font-serif-display text-sm font-semibold text-white">MARCO AI</span>
        </div>
      </div>

      <div className="relative z-10 my-8 w-full max-w-md mx-auto">
        <div className="marco-cosmoq-card rounded-[26px] p-6 sm:p-8 space-y-5 relative overflow-hidden">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-20 left-1/2 -translate-x-1/2 w-80 h-36 rounded-full bg-gradient-to-r from-[#E8805A]/25 via-[#F4BE88]/15 to-[#2563EB]/25 blur-2xl"
          />

          <div className="relative z-10 text-center space-y-2">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-[10px] font-semibold tracking-[0.2em] uppercase text-[#F4BE88]">
              <Sparkles className="w-3 h-3 text-[#E8805A]" />
              <span>{needsBootstrap ? 'Initial Workspace Setup' : 'Authenticated Studio Access'}</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
              {needsBootstrap
                ? 'Create Admin Account'
                : tab === 'login'
                ? 'Sign in to MARCO AI'
                : tab === 'signup'
                ? 'Create Your Account'
                : 'Reset Your Password'}
            </h1>
            <p className="text-xs text-[#909BB3]">
              {needsBootstrap
                ? 'Set up the primary administrator account to unlock your protected MARCO AI workspace.'
                : 'Sign in required to access multi-model chat, image generation, web search, and workspace storage.'}
            </p>
          </div>

          {needsBootstrap ? (
            <form onSubmit={handleBootstrapSubmit} className="relative z-10 space-y-3.5">
              <div>
                <label className="block text-[11px] font-medium text-[#909BB3] mb-1">Full Name</label>
                <div className="relative">
                  <User className="w-4 h-4 text-[#7E89A3] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Sujal Soni"
                    required
                    className="w-full rounded-xl border border-white/10 bg-[#050507] pl-9 pr-3 py-2.5 text-xs text-white focus:outline-none focus:border-[#E8805A]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-[#909BB3] mb-1">Admin Email</label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-[#7E89A3] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="admin@yourdomain.com"
                    required
                    className="w-full rounded-xl border border-white/10 bg-[#050507] pl-9 pr-3 py-2.5 text-xs text-white focus:outline-none focus:border-[#E8805A]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-[#909BB3] mb-1">
                  Password (min 8 chars)
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#7E89A3] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Strong password"
                    required
                    minLength={8}
                    className="w-full rounded-xl border border-white/10 bg-[#050507] pl-9 pr-9 py-2.5 text-xs text-white focus:outline-none focus:border-[#E8805A]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#7E89A3] hover:text-white p-1 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-[#909BB3] mb-1">Confirm Password</label>
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  required
                  minLength={8}
                  className="w-full rounded-xl border border-white/10 bg-[#050507] px-3 py-2.5 text-xs text-white focus:outline-none focus:border-[#E8805A]"
                />
              </div>

              {error && (
                <div role="alert" className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs text-red-300">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-full marco-cta-gradient py-2.5 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                {loading ? 'Creating Administrator...' : 'Create Admin & Enter Studio'}
              </button>
            </form>
          ) : (
            <div className="relative z-10 space-y-4">
              {/* Primary Auth Tabs */}
              <div className="grid grid-cols-2 rounded-full border border-white/10 bg-[#050507] p-1 text-xs">
                <button
                  type="button"
                  onClick={() => setTab('login')}
                  className={`rounded-full py-2 font-semibold transition-colors cursor-pointer ${
                    tab === 'login' ? 'marco-cta-gradient text-white' : 'text-[#909BB3] hover:text-white'
                  }`}
                >
                  Login
                </button>
                <button
                  type="button"
                  onClick={() => setTab('signup')}
                  className={`rounded-full py-2 font-semibold transition-colors cursor-pointer ${
                    tab === 'signup' ? 'marco-cta-gradient text-white' : 'text-[#909BB3] hover:text-white'
                  }`}
                >
                  Sign Up
                </button>
              </div>

              {/* LOGIN FLOW */}
              {tab === 'login' && (
                <form onSubmit={handleLoginSubmit} className="space-y-3.5">
                  <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                    {(
                      [
                        ['email_password', 'Email + Password'],
                        ['email_otp', 'Email + OTP'],
                        ['phone_password', 'Mobile + Password'],
                        ['phone_otp', 'Mobile + OTP'],
                      ] as const
                    ).map(([m, label]) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setLoginMethod(m)}
                        className={`rounded-xl border py-1.5 px-2 font-medium transition-colors cursor-pointer ${
                          loginMethod === m
                            ? 'border-[#E8805A] bg-[#E8805A]/15 text-[#F4BE88]'
                            : 'border-white/10 bg-[#07080D] text-[#909BB3] hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {(loginMethod === 'email_password' || loginMethod === 'email_otp') && (
                    <div>
                      <label className="block text-[11px] font-medium text-[#909BB3] mb-1">Email</label>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-[#7E89A3] absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="you@example.com"
                          autoComplete="email"
                          required
                          className="w-full rounded-xl border border-white/10 bg-[#050507] pl-9 pr-3 py-2.5 text-xs text-white focus:outline-none focus:border-[#E8805A]"
                        />
                      </div>
                    </div>
                  )}

                  {(loginMethod === 'phone_password' || loginMethod === 'phone_otp') && renderPhoneInputs()}

                  {loginMethod === 'email_otp' && renderProviderWarning('email')}
                  {loginMethod === 'phone_otp' && renderProviderWarning('sms')}

                  {(loginMethod === 'email_password' || loginMethod === 'phone_password') && (
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-medium text-[#909BB3]">Password</label>
                        <button
                          type="button"
                          onClick={() => setTab('forgot')}
                          className="text-[11px] text-[#E8805A] hover:underline cursor-pointer"
                        >
                          Forgot password?
                        </button>
                      </div>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-[#7E89A3] absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type={showPassword ? 'text' : 'password'}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Enter password"
                          autoComplete="current-password"
                          required
                          className="w-full rounded-xl border border-white/10 bg-[#050507] pl-9 pr-9 py-2.5 text-xs text-white focus:outline-none focus:border-[#E8805A]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#7E89A3] hover:text-white p-1 cursor-pointer"
                        >
                          {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                  )}

                  {(loginMethod === 'email_otp' || loginMethod === 'phone_otp') && (
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={
                            loading ||
                            cooldownSec > 0 ||
                            (loginMethod === 'email_otp' ? !providersStatus.emailOtpConfigured : !providersStatus.smsConfigured)
                          }
                          onClick={() =>
                            handleSendOtp(loginMethod === 'email_otp' ? 'email' : 'sms', 'login')
                          }
                          className="flex-1 rounded-xl border border-white/15 bg-white/[0.04] hover:border-[#E8805A] py-2 text-xs font-medium text-white disabled:opacity-45 cursor-pointer"
                        >
                          {cooldownSec > 0
                            ? `Resend in ${cooldownSec}s`
                            : otpSent
                            ? 'Resend OTP'
                            : 'Send 6-Digit OTP'}
                        </button>
                      </div>
                      {otpSent && (
                        <div>
                          <label className="block text-[11px] font-medium text-[#909BB3] mb-1">
                            6-Digit Verification Code
                          </label>
                          <input
                            type="text"
                            inputMode="numeric"
                            maxLength={6}
                            value={otpCode}
                            onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                            placeholder="123456"
                            required
                            className="w-full rounded-xl border border-white/10 bg-[#050507] px-3 py-2.5 text-xs font-mono-code tracking-widest text-center text-white focus:outline-none focus:border-[#E8805A]"
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {error && (
                    <div role="alert" className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs text-red-300">
                      {error}
                    </div>
                  )}
                  {infoNotice && (
                    <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs text-emerald-300 flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>{infoNotice}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={
                      loading ||
                      ((loginMethod === 'email_otp' || loginMethod === 'phone_otp') && (!otpSent || otpCode.length !== 6))
                    }
                    className="w-full rounded-full marco-cta-gradient py-2.5 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                  >
                    {loading
                      ? 'Authenticating...'
                      : loginMethod === 'email_otp' || loginMethod === 'phone_otp'
                      ? 'Verify OTP & Sign In'
                      : 'Sign In'}
                  </button>
                </form>
              )}

              {/* SIGNUP FLOW */}
              {tab === 'signup' && (
                <form onSubmit={handleSignupSubmit} className="space-y-3.5">
                  <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setSignupMethod('email')}
                      className={`rounded-xl border py-1.5 px-2 font-medium transition-colors cursor-pointer ${
                        signupMethod === 'email'
                          ? 'border-[#E8805A] bg-[#E8805A]/15 text-[#F4BE88]'
                          : 'border-white/10 bg-[#07080D] text-[#909BB3] hover:text-white'
                      }`}
                    >
                      Email + Password
                    </button>
                    <button
                      type="button"
                      onClick={() => setSignupMethod('phone_otp')}
                      className={`rounded-xl border py-1.5 px-2 font-medium transition-colors cursor-pointer ${
                        signupMethod === 'phone_otp'
                          ? 'border-[#E8805A] bg-[#E8805A]/15 text-[#F4BE88]'
                          : 'border-white/10 bg-[#07080D] text-[#909BB3] hover:text-white'
                      }`}
                    >
                      Mobile + OTP
                    </button>
                  </div>

                  {signupMethod === 'email' ? (
                    <>
                      <div>
                        <label className="block text-[11px] font-medium text-[#909BB3] mb-1">Full Name</label>
                        <input
                          type="text"
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder="Your full name"
                          required
                          className="w-full rounded-xl border border-white/10 bg-[#050507] px-3 py-2.5 text-xs text-white focus:outline-none focus:border-[#E8805A]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-[#909BB3] mb-1">Email</label>
                        <input
                          type="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="you@example.com"
                          autoComplete="email"
                          required
                          className="w-full rounded-xl border border-white/10 bg-[#050507] px-3 py-2.5 text-xs text-white focus:outline-none focus:border-[#E8805A]"
                        />
                      </div>
                      {providersStatus.emailOtpConfigured && !verifiedToken && (
                        <div className="rounded-xl border border-white/10 bg-[#07080D] p-3 space-y-2">
                          <div className="flex items-center justify-between text-[11px] text-[#909BB3]">
                            <span>Optional Email OTP Verification</span>
                            <button
                              type="button"
                              disabled={loading || cooldownSec > 0 || !email.trim()}
                              onClick={() => handleSendOtp('email', 'signup')}
                              className="text-[#E8805A] font-semibold hover:underline disabled:opacity-45 cursor-pointer"
                            >
                              {cooldownSec > 0 ? `${cooldownSec}s` : otpSent ? 'Resend' : 'Send Code'}
                            </button>
                          </div>
                          {otpSent && (
                            <div className="flex gap-2">
                              <input
                                type="text"
                                inputMode="numeric"
                                maxLength={6}
                                value={otpCode}
                                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                                placeholder="6-digit code"
                                className="flex-1 rounded-lg border border-white/10 bg-[#050507] px-2.5 py-1.5 text-xs font-mono-code text-white"
                              />
                              <button
                                type="button"
                                disabled={otpCode.length !== 6 || loading}
                                onClick={() => handleVerifyOtp('email', 'signup')}
                                className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-white cursor-pointer disabled:opacity-40"
                              >
                                Verify
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                      <div>
                        <label className="block text-[11px] font-medium text-[#909BB3] mb-1">
                          Password (min 8 characters)
                        </label>
                        <input
                          type={showPassword ? 'text' : 'password'}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Create a strong password"
                          autoComplete="new-password"
                          required
                          minLength={8}
                          className="w-full rounded-xl border border-white/10 bg-[#050507] px-3 py-2.5 text-xs text-white focus:outline-none focus:border-[#E8805A]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-[#909BB3] mb-1">
                          Confirm Password
                        </label>
                        <input
                          type={showPassword ? 'text' : 'password'}
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          placeholder="Confirm password"
                          autoComplete="new-password"
                          required
                          minLength={8}
                          className="w-full rounded-xl border border-white/10 bg-[#050507] px-3 py-2.5 text-xs text-white focus:outline-none focus:border-[#E8805A]"
                        />
                      </div>
                    </>
                  ) : (
                    <>
                      {renderProviderWarning('sms')}
                      {!verifiedToken ? (
                        <>
                          {renderPhoneInputs()}
                          <button
                            type="button"
                            disabled={
                              loading ||
                              cooldownSec > 0 ||
                              !providersStatus.smsConfigured ||
                              !phoneNumber.trim()
                            }
                            onClick={() => handleSendOtp('sms', 'signup')}
                            className="w-full rounded-xl border border-white/15 bg-white/[0.04] hover:border-[#E8805A] py-2 text-xs font-medium text-white disabled:opacity-45 cursor-pointer"
                          >
                            {cooldownSec > 0
                              ? `Resend OTP in ${cooldownSec}s`
                              : otpSent
                              ? 'Resend SMS OTP'
                              : 'Send SMS Verification Code'}
                          </button>
                          {otpSent && (
                            <div className="flex gap-2">
                              <input
                                type="text"
                                inputMode="numeric"
                                maxLength={6}
                                value={otpCode}
                                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                                placeholder="6-digit SMS code"
                                className="flex-1 rounded-xl border border-white/10 bg-[#050507] px-3 py-2 text-xs font-mono-code text-center text-white"
                              />
                              <button
                                type="button"
                                disabled={otpCode.length !== 6 || loading}
                                onClick={() => handleVerifyOtp('sms', 'signup')}
                                className="rounded-xl marco-cta-gradient px-4 py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-45"
                              >
                                Verify
                              </button>
                            </div>
                          )}
                        </>
                      ) : (
                        <>
                          <div>
                            <label className="block text-[11px] font-medium text-[#909BB3] mb-1">Full Name</label>
                            <input
                              type="text"
                              value={name}
                              onChange={(e) => setName(e.target.value)}
                              placeholder="Your full name"
                              required
                              className="w-full rounded-xl border border-white/10 bg-[#050507] px-3 py-2.5 text-xs text-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-[#909BB3] mb-1">
                              Email (Optional)
                            </label>
                            <input
                              type="email"
                              value={email}
                              onChange={(e) => setEmail(e.target.value)}
                              placeholder="you@example.com"
                              className="w-full rounded-xl border border-white/10 bg-[#050507] px-3 py-2.5 text-xs text-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-[#909BB3] mb-1">
                              Set Password (Optional, min 8 chars)
                            </label>
                            <input
                              type="password"
                              value={password}
                              onChange={(e) => setPassword(e.target.value)}
                              placeholder="Optional password for quick login"
                              className="w-full rounded-xl border border-white/10 bg-[#050507] px-3 py-2.5 text-xs text-white"
                            />
                          </div>
                          {password && (
                            <div>
                              <label className="block text-[11px] font-medium text-[#909BB3] mb-1">
                                Confirm Password
                              </label>
                              <input
                                type="password"
                                value={confirmPassword}
                                onChange={(e) => setConfirmPassword(e.target.value)}
                                placeholder="Confirm password"
                                required
                                className="w-full rounded-xl border border-white/10 bg-[#050507] px-3 py-2.5 text-xs text-white"
                              />
                            </div>
                          )}
                        </>
                      )}
                    </>
                  )}

                  {error && (
                    <div role="alert" className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs text-red-300">
                      {error}
                    </div>
                  )}
                  {infoNotice && (
                    <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs text-emerald-300">
                      {infoNotice}
                    </div>
                  )}

                  {(signupMethod === 'email' || verifiedToken) && (
                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full rounded-full marco-cta-gradient py-2.5 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                    >
                      {loading ? 'Creating Account...' : 'Create Account'}
                    </button>
                  )}
                </form>
              )}

              {/* FORGOT / RESET PASSWORD FLOW */}
              {tab === 'forgot' && (
                <form onSubmit={handleResetPasswordSubmit} className="space-y-3.5">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#F4BE88]">
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>Password Recovery</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setTab('login')}
                      className="text-[11px] text-[#909BB3] hover:text-white cursor-pointer"
                    >
                      Back to Login
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setResetMethod('email')}
                      className={`rounded-xl border py-1.5 font-medium cursor-pointer ${
                        resetMethod === 'email'
                          ? 'border-[#E8805A] bg-[#E8805A]/15 text-[#F4BE88]'
                          : 'border-white/10 text-[#909BB3]'
                      }`}
                    >
                      Via Email OTP
                    </button>
                    <button
                      type="button"
                      onClick={() => setResetMethod('sms')}
                      className={`rounded-xl border py-1.5 font-medium cursor-pointer ${
                        resetMethod === 'sms'
                          ? 'border-[#E8805A] bg-[#E8805A]/15 text-[#F4BE88]'
                          : 'border-white/10 text-[#909BB3]'
                      }`}
                    >
                      Via SMS OTP
                    </button>
                  </div>

                  {resetMethod === 'email' ? (
                    <>
                      {renderProviderWarning('email')}
                      <input
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="Registered email address"
                        required
                        className="w-full rounded-xl border border-white/10 bg-[#050507] px-3 py-2.5 text-xs text-white"
                      />
                    </>
                  ) : (
                    <>
                      {renderProviderWarning('sms')}
                      {renderPhoneInputs()}
                    </>
                  )}

                  {!verifiedToken ? (
                    <>
                      <button
                        type="button"
                        disabled={
                          loading ||
                          cooldownSec > 0 ||
                          (resetMethod === 'email'
                            ? !providersStatus.emailOtpConfigured
                            : !providersStatus.smsConfigured)
                        }
                        onClick={() => handleSendOtp(resetMethod, 'reset_password')}
                        className="w-full rounded-xl border border-white/15 bg-white/[0.04] py-2 text-xs font-medium text-white disabled:opacity-45 cursor-pointer"
                      >
                        {cooldownSec > 0 ? `Resend in ${cooldownSec}s` : 'Send Reset OTP'}
                      </button>
                      {otpSent && (
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={6}
                          value={otpCode}
                          onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                          placeholder="Enter 6-digit reset OTP"
                          required
                          className="w-full rounded-xl border border-white/10 bg-[#050507] px-3 py-2.5 text-xs font-mono-code text-center text-white"
                        />
                      )}
                    </>
                  ) : (
                    <>
                      <input
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="New password (min 8 chars)"
                        required
                        minLength={8}
                        className="w-full rounded-xl border border-white/10 bg-[#050507] px-3 py-2.5 text-xs text-white"
                      />
                      <input
                        type="password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Confirm new password"
                        required
                        minLength={8}
                        className="w-full rounded-xl border border-white/10 bg-[#050507] px-3 py-2.5 text-xs text-white"
                      />
                    </>
                  )}

                  {error && (
                    <div role="alert" className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs text-red-300">
                      {error}
                    </div>
                  )}
                  {infoNotice && (
                    <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs text-emerald-300">
                      {infoNotice}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={loading || (!verifiedToken && (!otpSent || otpCode.length !== 6))}
                    className="w-full rounded-full marco-cta-gradient py-2.5 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                  >
                    {loading
                      ? 'Please wait...'
                      : verifiedToken
                      ? 'Update Password & Sign In'
                      : 'Verify Reset Code'}
                  </button>
                </form>
              )}

              {/* Google Sign-In Section */}
              <div className="pt-3 border-t border-white/[0.08] space-y-2.5">
                {providersStatus.googleConfigured ? (
                  <div className="flex flex-col items-center">
                    <div ref={googleBtnRef} className="min-h-[40px] flex items-center justify-center" />
                  </div>
                ) : (
                  <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2.5 text-[11px] text-[#8E99B2]">
                    Google Sign-In unavailable until{' '}
                    <code className="font-mono-code text-[#CBD4E6]">GOOGLE_CLIENT_ID</code> and{' '}
                    <code className="font-mono-code text-[#CBD4E6]">VITE_GOOGLE_CLIENT_ID</code> are set.
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="relative z-10 pt-3 border-t border-white/[0.07] flex items-center gap-2 text-[11px] text-[#7E89A3]">
            <ShieldCheck className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
            <span>Protected by HttpOnly server sessions &amp; bcrypt hashing.</span>
          </div>
        </div>
      </div>

      <div className="relative z-10 text-center text-[11px] text-[#647087]">
        MARCO AI · Created by Sujal Soni
      </div>
    </div>
  );
};
