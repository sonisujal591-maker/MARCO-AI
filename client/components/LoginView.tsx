import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Lock, Mail, ShieldCheck, User, X } from 'lucide-react';
import type { UserPublic } from '../../shared/types';
import { signInLocalAccount, signUpLocalAccount } from '../services/localDb';
import { MarcoLogo } from './MarcoLogo';

interface LoginViewProps {
  onClose: () => void;
  onAuthenticated: (user: UserPublic) => void;
}

type AuthMode = 'login' | 'signup';

export const LoginView: React.FC<LoginViewProps> = ({ onClose, onAuthenticated }) => {
  const [mode, setMode] = useState<AuthMode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setPassword('');
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setError('Email and password are required.');
      return;
    }

    if (mode === 'signup' && password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    setLoading(true);
    try {
      const user =
        mode === 'signup'
          ? await signUpLocalAccount(name, cleanEmail, password)
          : await signInLocalAccount(cleanEmail, password);
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="marco-signin-title"
    >
      <div
        className="relative w-full max-w-md rounded-[22px] border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0D0F16] shadow-2xl p-6 sm:p-7 overflow-hidden animate-marco-fade"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="pointer-events-none -top-16 left-1/2 -translate-x-1/2 absolute w-72 h-36 rounded-full bg-gradient-to-r from-[#5B8DEF]/20 via-[#E8805A]/22 to-[#8B5CF6]/20 blur-2xl"
          aria-hidden="true"
        />

        <button
          type="button"
          onClick={onClose}
          aria-label="Close sign in dialog"
          className="absolute right-4 top-4 z-10 p-1.5 rounded-full text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="relative z-10">
          <div className="flex flex-col items-center text-center mb-5">
            <MarcoLogo variant="full" heroGlow className="w-36 mb-2" />
            <p id="marco-signin-title" className="text-xs text-slate-500 dark:text-[#909BB3]">
              Local-device workspace profiles (stored only in your browser)
            </p>
          </div>

          <div className="mb-5">
            <h2 className="text-base font-bold text-slate-900 dark:text-[#F5F6FA]">
              {mode === 'signup' ? 'Create local profile' : 'Sign in to MARCO AI'}
            </h2>
            <p className="text-xs text-slate-600 dark:text-[#909BB3] mt-1 leading-relaxed">
              {mode === 'signup'
                ? 'Organize separate chats, projects, and AES-GCM encrypted API keys on this device.'
                : 'Sign in with a local workspace profile or continue using the default workspace.'}
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {mode === 'signup' && (
              <div>
                <label
                  htmlFor="marco-name"
                  className="block text-[11px] font-medium text-slate-600 dark:text-[#909BB3] mb-1"
                >
                  Name
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="marco-name"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Your name"
                    required
                    className="w-full rounded-xl border border-slate-300 dark:border-white/10 bg-slate-50 dark:bg-[#050507] pl-10 pr-4 py-2 text-sm text-slate-900 dark:text-[#F5F6FA] placeholder:text-slate-400 focus:outline-none focus:border-[#E8805A] focus:ring-2 focus:ring-[#E8805A]/20"
                  />
                </div>
              </div>
            )}

            <div>
              <label
                htmlFor="marco-email"
                className="block text-[11px] font-medium text-slate-600 dark:text-[#909BB3] mb-1"
              >
                Email
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="marco-email"
                  name="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  autoComplete="email"
                  autoFocus
                  required
                  className="w-full rounded-xl border border-slate-300 dark:border-white/10 bg-slate-50 dark:bg-[#050507] pl-10 pr-4 py-2 text-sm text-slate-900 dark:text-[#F5F6FA] placeholder:text-slate-400 focus:outline-none focus:border-[#E8805A] focus:ring-2 focus:ring-[#E8805A]/20"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="marco-password"
                className="block text-[11px] font-medium text-slate-600 dark:text-[#909BB3] mb-1"
              >
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="marco-password"
                  name={mode === 'signup' ? 'new-password' : 'password'}
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'signup' ? 'Minimum 6 characters' : 'Enter password'}
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  required
                  className="w-full rounded-xl border border-slate-300 dark:border-white/10 bg-slate-50 dark:bg-[#050507] pl-10 pr-10 py-2 text-sm text-slate-900 dark:text-[#F5F6FA] placeholder:text-slate-400 focus:outline-none focus:border-[#E8805A] focus:ring-2 focus:ring-[#E8805A]/20"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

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
              disabled={loading || !email.trim() || !password || (mode === 'signup' && !name.trim())}
              className="w-full rounded-full marco-cta-gradient disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold text-sm py-2.5 px-4 transition-all shadow-[0_8px_24px_-6px_rgba(232,128,90,0.6)] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E8805A]"
            >
              {loading
                ? 'Please wait...'
                : mode === 'signup'
                ? 'Create profile'
                : 'Sign in'}
            </button>
          </form>

          <div className="mt-3.5 text-center">
            {mode === 'login' ? (
              <button
                type="button"
                onClick={() => switchMode('signup')}
                className="text-xs font-medium text-[#E8805A] hover:underline cursor-pointer"
              >
                New here? Create a local profile
              </button>
            ) : (
              <button
                type="button"
                onClick={() => switchMode('login')}
                className="text-xs font-medium text-[#E8805A] hover:underline cursor-pointer"
              >
                Back to Sign in
              </button>
            )}
          </div>

          <div className="mt-4 pt-3.5 border-t border-slate-200 dark:border-white/[0.08] flex items-center gap-2 text-[11px] text-slate-500 dark:text-[#909BB3]">
            <ShieldCheck className="w-3.5 h-3.5 text-[#E8805A] shrink-0" />
            <span>Your profiles, encrypted keys, and chats never leave this browser.</span>
          </div>
        </div>
      </div>
    </div>
  );
};
