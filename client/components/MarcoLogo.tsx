import React, { useEffect, useState } from 'react';

interface MarcoLogoProps {
  variant?: 'compact' | 'full';
  size?: number;
  className?: string;
  priority?: boolean;
  heroGlow?: boolean;
}

export const MarcoLogo: React.FC<MarcoLogoProps> = ({
  variant = 'compact',
  size = 28,
  className = '',
  priority = false,
  heroGlow = false,
}) => {
  const [logoSrc, setLogoSrc] = useState<string>('/logo.png');

  useEffect(() => {
    try {
      const customLogo = localStorage.getItem('marco_logo');
      if (customLogo) {
        setLogoSrc(customLogo);
      }
    } catch {}
  }, []);

  if (variant === 'full') {
    return (
      <span
        className={`inline-flex items-center justify-center rounded-2xl border border-stone-200/90 bg-white/95 p-1.5 shadow-xs dark:border-transparent dark:bg-transparent dark:p-0 dark:shadow-none ${
          heroGlow ? 'drop-shadow-[0_12px_28px_rgba(224,122,95,0.20)]' : ''
        } ${className}`}
      >
        <img
          src={logoSrc}
          alt="MARCO AI"
          width={512}
          height={512}
          loading={priority ? 'eager' : undefined}
          decoding={priority ? 'sync' : 'async'}
          className="w-full h-auto max-w-[220px] rounded-xl object-contain dark:mix-blend-lighten select-none"
        />
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center justify-center shrink-0 rounded-2xl border border-stone-200/90 bg-white/95 p-0.5 shadow-xs dark:rounded-lg dark:border-transparent dark:bg-transparent dark:p-0 dark:shadow-none ${className}`}
      style={className ? undefined : { width: size, height: size }}
    >
      <span className="block w-full h-full overflow-hidden rounded-xl dark:rounded-lg bg-black">
        <img
          src={logoSrc}
          alt="MARCO AI"
          width={512}
          height={512}
          loading={priority ? 'eager' : undefined}
          decoding={priority ? 'sync' : 'async'}
          className="w-full h-full object-cover object-top scale-[1.85] origin-[50%_35%] select-none"
        />
      </span>
    </span>
  );
};
