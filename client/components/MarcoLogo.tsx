import React, { useEffect, useId, useState } from 'react';

interface MarcoLogoProps {
  variant?: 'compact' | 'full';
  size?: number;
  className?: string;
  priority?: boolean;
  heroGlow?: boolean;
}

/**
 * Brand mark for MARCO AI: renders a crisp geometric faceted "M" emblem
 * in warm copper (#E8805A) and gold (#F4BE88), or a custom uploaded logo
 * stored in localStorage (`marco_logo`).
 */
export const MarcoLogo: React.FC<MarcoLogoProps> = ({
  variant = 'compact',
  size = 28,
  className = '',
  heroGlow = false,
}) => {
  const gradId = useId();
  const [customLogoSrc, setCustomLogoSrc] = useState<string | null>(() => {
    try {
      return localStorage.getItem('marco_logo');
    } catch {
      return null;
    }
  });

  useEffect(() => {
    const syncLogo = () => {
      try {
        setCustomLogoSrc(localStorage.getItem('marco_logo'));
      } catch {
        setCustomLogoSrc(null);
      }
    };
    window.addEventListener('marco-logo-updated', syncLogo);
    window.addEventListener('storage', syncLogo);
    return () => {
      window.removeEventListener('marco-logo-updated', syncLogo);
      window.removeEventListener('storage', syncLogo);
    };
  }, []);

  if (customLogoSrc) {
    if (variant === 'full') {
      return (
        <span className={`relative inline-flex items-center justify-center ${className}`}>
          {heroGlow && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -inset-5 rounded-full bg-[radial-gradient(circle,rgba(232,128,90,0.28)_0%,rgba(139,92,246,0.16)_45%,transparent_72%)] blur-xl"
            />
          )}
          <img
            src={customLogoSrc}
            alt="MARCO AI"
            className="relative w-full h-auto max-w-[200px] rounded-2xl object-contain select-none"
          />
        </span>
      );
    }

    return (
      <span
        className={`inline-flex items-center justify-center shrink-0 overflow-hidden rounded-xl border border-slate-200/80 dark:border-white/10 ${className}`}
        style={className ? undefined : { width: size, height: size }}
      >
        <img
          src={customLogoSrc}
          alt="MARCO AI"
          className="w-full h-full object-cover select-none"
        />
      </span>
    );
  }

  const EmblemMark = ({ markClass = 'w-full h-full' }: { markClass?: string }) => (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={markClass}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${gradId}-bg`} x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#161822" />
          <stop offset="100%" stopColor="#090A0F" />
        </linearGradient>
        <linearGradient id={`${gradId}-copper`} x1="10" y1="10" x2="54" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F6C492" />
          <stop offset="50%" stopColor="#E8805A" />
          <stop offset="100%" stopColor="#C4563B" />
        </linearGradient>
        <linearGradient id={`${gradId}-accent`} x1="16" y1="18" x2="48" y2="46" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFE4C2" />
          <stop offset="55%" stopColor="#F29F7D" />
          <stop offset="100%" stopColor="#E8805A" />
        </linearGradient>
      </defs>
      <rect
        x="2"
        y="2"
        width="60"
        height="60"
        rx="18"
        fill={`url(#${gradId}-bg)`}
        stroke={`url(#${gradId}-copper)`}
        strokeWidth="2"
      />
      <path
        d="M32 9L52 20.5V43.5L32 55L12 43.5V20.5L32 9Z"
        stroke={`url(#${gradId}-copper)`}
        strokeOpacity="0.34"
        strokeWidth="1.4"
      />
      <path
        d="M17.5 44V21.5L32 34.5L46.5 21.5V44"
        stroke={`url(#${gradId}-accent)`}
        strokeWidth="4.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M32 16L35.2 21.5L32 27L28.8 21.5L32 16Z"
        fill={`url(#${gradId}-accent)`}
      />
    </svg>
  );

  if (variant === 'full') {
    return (
      <span
        className={`relative inline-flex flex-col items-center justify-center gap-3 select-none ${className}`}
        aria-label="MARCO AI"
      >
        {/* Glowing Logo Orb & Halo */}
        <span className="relative inline-flex items-center justify-center">
          {heroGlow && (
            <>
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -inset-6 rounded-full bg-[radial-gradient(circle,rgba(232,128,90,0.34)_0%,rgba(139,92,246,0.18)_48%,rgba(91,141,239,0.08)_72%,transparent_80%)] blur-xl"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -inset-2 rounded-full border border-[#E8805A]/25 dark:border-white/15 bg-white/40 dark:bg-white/[0.03] backdrop-blur-md"
              />
            </>
          )}
          <span className="relative w-16 h-16 sm:w-[74px] sm:h-[74px] inline-flex items-center justify-center rounded-2xl shadow-[0_12px_36px_-10px_rgba(232,128,90,0.45)]">
            <EmblemMark />
          </span>
        </span>

        <span className="flex flex-col items-center leading-none">
          <span className="inline-flex items-baseline gap-1.5 font-serif-display text-xl sm:text-2xl font-semibold tracking-tight">
            <span className="text-slate-900 dark:text-[#F5F6FA]">MARCO</span>
            <span className="bg-gradient-to-r from-[#F4BE88] via-[#E8805A] to-[#D1603D] bg-clip-text text-transparent">
              AI
            </span>
          </span>
          <span className="mt-1.5 text-[10px] font-medium tracking-[0.24em] uppercase text-slate-500 dark:text-[#909BB3]">
            Multi-Model Studio
          </span>
        </span>
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center justify-center shrink-0 select-none ${className}`}
      style={className ? undefined : { width: size, height: size }}
      aria-label="MARCO AI"
    >
      <EmblemMark />
    </span>
  );
};
