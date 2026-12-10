import { useState, type FormEvent } from 'react';
import { Eye, EyeOff, Lock, Moon, Sun } from 'lucide-react';
import {
  ApiRequestError,
  loginWithPassword,
  setupWorkspacePassword,
} from '../services/api';
import type { ThemeMode } from '../shared/types';
import { WireframeTorus } from './WireframeTorus';

interface LoginViewProps {
  requiresSetup: boolean;
  sessionNotice?: string | null;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onAuthenticated: () => void;
}

export function LoginView({
  requiresSetup,
  sessionNotice,
  theme,
  onToggleTheme,
  onAuthenticated,
}: LoginViewProps) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!password.trim()) {
      setError('Please enter your workspace password.');
      return;
    }

    if (requiresSetup && password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      if (requiresSetup) {
        await setupWorkspacePassword(password);
      } else {
        await loginWithPassword(password);
      }
      setPassword('');
      setConfirmPassword('');
      onAuthenticated();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setError(err.message);
      } else {
        setError('Unable to reach server. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF8F5] dark:bg-[#11100E] text-[#1B1815] dark:text-[#F4EFE6] relative overflow-hidden">
      {/* Top right theme toggle */}
      <div className="absolute top-4 right-4 z-20">
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          className="p-2.5 rounded-lg bg-[#FFFFFF] dark:bg-[#1E1B18] border border-[#E3DDD3] dark:border-[#2E2924] text-[#685F55] dark:text-[#A69C8E] hover:text-[#1B1815] dark:hover:text-[#F4EFE6] transition-colors"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
      </div>

      {/* Subtle ambient background glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            'radial-gradient(ellipse 65% 45% at 50% 28%, rgba(224, 122, 95, 0.14), transparent 70%)',
        }}
      />

      <main className="relative z-10 flex-1 flex items-center justify-center p-4">
        <div className="w-full max-w-md cairn-fade-in">
          <div className="text-center mb-6">
            <WireframeTorus className="w-28 h-28 mb-2" />
            <h1 className="font-serif text-3xl sm:text-4xl font-medium tracking-tight">
              Cairn
            </h1>
            <p className="mt-2 text-sm text-[#685F55] dark:text-[#A69C8E]">
              {requiresSetup
                ? 'Set a password to protect this workspace until APP_PASSWORD is configured.'
                : 'Enter the workspace password to access your models.'}
            </p>
          </div>

          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="rounded-2xl bg-[#FFFFFF] dark:bg-[#1E1B18] border border-[#E3DDD3] dark:border-[#2E2924] p-6 sm:p-7 shadow-xl space-y-4"
          >
            {sessionNotice && !error && (
              <div
                role="status"
                className="rounded-lg bg-[#E07A5F]/12 border border-[#E07A5F]/35 px-3.5 py-2.5 text-xs text-[#BA553A] dark:text-[#F2A794]"
              >
                {sessionNotice}
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-lg bg-red-500/10 border border-red-500/30 px-3.5 py-2.5 text-xs text-red-600 dark:text-red-300"
              >
                {error}
              </div>
            )}

            <div>
              <label
                htmlFor="cairn-password"
                className="block text-xs font-medium text-[#685F55] dark:text-[#A69C8E] mb-1.5"
              >
                {requiresSetup ? 'Create workspace password' : 'Workspace password'}
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[#685F55] dark:text-[#A69C8E] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="cairn-password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={requiresSetup ? 'new-password' : 'current-password'}
                  autoFocus
                  placeholder={requiresSetup ? 'Minimum 6 characters' : 'Enter APP_PASSWORD'}
                  className="w-full pl-10 pr-10 py-2.5 rounded-lg bg-[#FAF8F5] dark:bg-[#11100E] border border-[#E3DDD3] dark:border-[#2E2924] focus:outline-none focus:border-[#E07A5F] text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[#685F55] dark:text-[#A69C8E] hover:text-[#1B1815] dark:hover:text-[#F4EFE6]"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {requiresSetup && (
              <div>
                <label
                  htmlFor="cairn-confirm-password"
                  className="block text-xs font-medium text-[#685F55] dark:text-[#A69C8E] mb-1.5"
                >
                  Confirm password
                </label>
                <input
                  id="cairn-confirm-password"
                  type={showPassword ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  autoComplete="new-password"
                  placeholder="Re-enter password"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#FAF8F5] dark:bg-[#11100E] border border-[#E3DDD3] dark:border-[#2E2924] focus:outline-none focus:border-[#E07A5F] text-sm"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 rounded-lg bg-[#D2684B] hover:bg-[#BA553A] dark:bg-[#E07A5F] dark:hover:bg-[#CE674C] text-white text-sm font-semibold transition-colors disabled:opacity-60"
            >
              {submitting
                ? 'Verifying...'
                : requiresSetup
                  ? 'Initialize & Enter Workspace'
                  : 'Sign in'}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
