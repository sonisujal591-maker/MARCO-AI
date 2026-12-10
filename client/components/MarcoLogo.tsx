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
 * in warm copper (#E07A5F) and gold (#F2B880), or a custom uploaded logo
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
        <span
          className={`inline-flex items-center justify-center rounded-2xl ${
            heroGlow ? 'drop-shadow-[0_14px_30px_rgba(224,122,95,0.22)]' : ''
          } ${className}`}
        >
          <img
            src={customLogoSrc}
            alt="MARCO AI"
            className="w-full h-auto max-w-[220px] rounded-xl object-contain select-none"
          />
        </span>
      );
    }

    return (
      <span
        className={`inline-flex items-center justify-center shrink-0 overflow-hidden rounded-xl border border-stone-200/80 dark:border-stone-800 ${className}`}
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
          <stop offset="0%" stopColor="#1E1916" />
          <stop offset="100%" stopColor="#120F0D" />
        </linearGradient>
        <linearGradient id={`${gradId}-copper`} x1="12" y1="14" x2="52" y2="50" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F4BE88" />
          <stop offset="50%" stopColor="#E07A5F" />
          <stop offset="100%" stopColor="#C4563B" />
        </linearGradient>
        <linearGradient id={`${gradId}-accent`} x1="16" y1="18" x2="48" y2="46" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFE1B8" />
          <stop offset="100%" stopColor="#E07A5F" />
        </linearGradient>
      </defs>
      {/* Rounded geometric studio tile */}
      <rect
        x="2"
        y="2"
        width="60"
        height="60"
        rx="16"
        fill={`url(#${gradId}-bg)`}
        stroke={`url(#${gradId}-copper)`}
        strokeWidth="2.2"
      />
      {/* Architectural hexagonal frame */}
      <path
        d="M32 9L52 20.5V43.5L32 55L12 43.5V20.5L32 9Z"
        stroke={`url(#${gradId}-copper)`}
        strokeOpacity="0.32"
        strokeWidth="1.5"
      />
      {/* Interlocking geometric M */}
      <path
        d="M17.5 44V21.5L32 34.5L46.5 21.5V44"
        stroke={`url(#${gradId}-accent)`}
        strokeWidth="4.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Center apex diamond spark */}
      <path
        d="M32 16L35.2 21.5L32 27L28.8 21.5L32 16Z"
        fill={`url(#${gradId}-accent)`}
      />
    </svg>
  );

  if (variant === 'full') {
    return (
      <span
        className={`inline-flex flex-col items-center justify-center gap-2.5 select-none ${
          heroGlow ? 'drop-shadow-[0_14px_32px_rgba(224,122,95,0.22)]' : ''
        } ${className}`}
        aria-label="MARCO AI"
      >
        <span className="w-16 h-16 sm:w-[74px] sm:h-[74px] inline-flex items-center justify-center">
          <EmblemMark />
        </span>
        <span className="flex flex-col items-center leading-none">
          <span className="inline-flex items-baseline gap-1.5 font-serif-display text-xl sm:text-2xl font-semibold tracking-tight">
            <span className="text-stone-900 dark:text-[#F5EFE6]">MARCO</span>
            <span className="text-[#E07A5F]">AI</span>
          </span>
          <span className="mt-1 text-[9px] sm:text-[10px] font-medium uppercase tracking-[0.28em] text-stone-500 dark:text-[#A3927D]">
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
