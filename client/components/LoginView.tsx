import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, Lock, Mail, ShieldCheck, X } from 'lucide-react';
import type { AuthStatus } from '../../shared/types';
import {
  ApiClientError,
  bootstrapInitialAdmin,
  loginWorkspace,
  setupAccountPassword,
} from '../services/api';
import { MarcoLogo } from './MarcoLogo';
import { WireframeTorus } from './WireframeTorus';

interface LoginViewProps {
  needsBootstrap: boolean;
  onClose: () => void;
  onAuthenticated: (status: AuthStatus) => void;
}

type AuthMode = 'login' | 'setup' | 'bootstrap';

export const LoginView: React.FC<LoginViewProps> = ({
  needsBootstrap,
  onClose,
  onAuthenticated,
}) => {
  const [mode, setMode] = useState<AuthMode>(needsBootstrap ? 'bootstrap' : 'login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setMode(needsBootstrap ? 'bootstrap' : 'login');
  }, [needsBootstrap]);

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const isCreatingPassword = mode === 'setup' || mode === 'bootstrap';

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setPassword('');
    setConfirmPassword('');
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setError('Invalid email or password.');
      return;
    }

    if (isCreatingPassword) {
      if (password.length < 10) {
        setError('Password must be at least 10 characters.');
        return;
      }
      if (password.toLowerCase() === cleanEmail) {
        setError('Password must not equal your email address.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    setLoading(true);
    try {
      const status =
        mode === 'bootstrap'
          ? await bootstrapInitialAdmin(cleanEmail, password, confirmPassword)
          : mode === 'setup'
          ? await setupAccountPassword(cleanEmail, password, confirmPassword)
          : await loginWorkspace(cleanEmail, password);
      onAuthenticated(status);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError('Invalid email or password.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="marco-signin-title"
    >
      <div
        className="relative w-full max-w-md rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#181613] shadow-2xl p-6 sm:p-7 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Subtle decorative torus accent */}
        <div
          className="pointer-events-none -top-14 -right-14 absolute opacity-15 dark:opacity-15"
          aria-hidden="true"
        >
          <WireframeTorus size={170} />
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close sign in dialog"
          className="absolute right-4 top-4 z-10 p-1.5 rounded-lg text-stone-400 hover:text-stone-900 dark:hover:text-white hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="relative z-10">
          <div className="flex items-center gap-3 mb-5">
            <MarcoLogo size={36} />
            <div>
              <h1
                id="marco-signin-title"
                className="font-serif-display text-xl font-medium tracking-tight text-stone-900 dark:text-[#F5EFE6]"
              >
                MARCO AI
              </h1>
              <p className="text-xs text-stone-500 dark:text-[#A3927D]">
                Save chats, keys, and projects across devices
              </p>
            </div>
          </div>

          <div className="mb-5">
            <h2 className="text-base font-semibold text-stone-900 dark:text-[#F5EFE6]">
              {mode === 'bootstrap'
                ? 'Initialize admin account'
                : mode === 'setup'
                ? 'Create your password'
                : 'Sign in to MARCO AI'}
            </h2>
            <p className="text-xs text-stone-600 dark:text-stone-400 mt-1 leading-relaxed">
              {mode === 'bootstrap'
                ? 'No users exist yet. Enter the administrator email and create a password (min 10 characters).'
                : mode === 'setup'
                ? 'Enter your allowlisted email address and choose a password (min 10 characters, not equal to your email).'
                : 'Sign in with your email and password, or continue chatting as a guest.'}
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div>
              <label
                htmlFor="marco-email"
                className="block text-[11px] font-medium uppercase tracking-wider text-stone-600 dark:text-stone-400 mb-1"
              >
                Email
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="marco-email"
                  name="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@company.com"
                  autoComplete="email"
                  autoFocus
                  required
                  className="w-full rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-[#11100E] pl-10 pr-4 py-2 text-sm text-stone-900 dark:text-[#F5EFE6] placeholder:text-stone-400 focus:outline-none focus:border-[#E07A5F] focus:ring-2 focus:ring-[#E07A5F]/20"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="marco-password"
                className="block text-[11px] font-medium uppercase tracking-wider text-stone-600 dark:text-stone-400 mb-1"
              >
                {isCreatingPassword ? 'New password' : 'Password'}
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="marco-password"
                  name={isCreatingPassword ? 'new-password' : 'password'}
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={
                    isCreatingPassword ? 'Minimum 10 characters (≠ email)' : 'Enter password'
                  }
                  autoComplete={isCreatingPassword ? 'new-password' : 'current-password'}
                  required
                  className="w-full rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-[#11100E] pl-10 pr-10 py-2 text-sm text-stone-900 dark:text-[#F5EFE6] placeholder:text-stone-400 focus:outline-none focus:border-[#E07A5F] focus:ring-2 focus:ring-[#E07A5F]/20"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 p-1"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {isCreatingPassword && (
              <div>
                <label
                  htmlFor="marco-password-confirm"
                  className="block text-[11px] font-medium uppercase tracking-wider text-stone-600 dark:text-stone-400 mb-1"
                >
                  Confirm password
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="marco-password-confirm"
                    name="confirm-password"
                    type={showPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    autoComplete="new-password"
                    required
                    className="w-full rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-[#11100E] pl-10 pr-4 py-2 text-sm text-stone-900 dark:text-[#F5EFE6] placeholder:text-stone-400 focus:outline-none focus:border-[#E07A5F] focus:ring-2 focus:ring-[#E07A5F]/20"
                  />
                </div>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2 text-xs text-red-700 dark:text-red-300"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={
                loading ||
                !email.trim() ||
                !password ||
                (isCreatingPassword && !confirmPassword)
              }
              className="w-full rounded-xl bg-[#E07A5F] hover:bg-[#cf6a4f] disabled:opacity-50 disabled:cursor-not-allowed text-white font-medium text-sm py-2.5 px-4 transition-colors shadow-sm cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E07A5F]"
            >
              {loading
                ? 'Authenticating...'
                : mode === 'bootstrap'
                ? 'Create admin & sign in'
                : mode === 'setup'
                ? 'Create password & sign in'
                : 'Sign in'}
            </button>
          </form>

          {!needsBootstrap && (
            <div className="mt-3.5 text-center">
              {mode === 'login' ? (
                <button
                  type="button"
                  onClick={() => switchMode('setup')}
                  className="text-xs font-medium text-[#E07A5F] hover:underline cursor-pointer"
                >
                  First-time sign in or password reset? Create your password
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="text-xs font-medium text-[#E07A5F] hover:underline cursor-pointer"
                >
                  Back to Sign in
                </button>
              )}
            </div>
          )}

          <div className="mt-4 pt-3.5 border-t border-stone-200 dark:border-stone-800 flex items-center gap-2 text-[11px] text-stone-500 dark:text-stone-400">
            <ShieldCheck className="w-3.5 h-3.5 text-[#E07A5F] shrink-0" />
            <span>Encrypted per-account keys & saved history across devices.</span>
          </div>
        </div>
      </div>
    </div>
  );
};
