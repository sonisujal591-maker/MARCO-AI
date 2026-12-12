import React from 'react';
import { Logo } from './Logo';

interface MarcoLogoProps {
  variant?: 'compact' | 'full';
  size?: number;
  className?: string;
  priority?: boolean;
  heroGlow?: boolean;
}

/**
 * Centralized brand logo configuration for MARCO AI:
 * Uses the official inline SVG Logo component across the entire website.
 */
export const MarcoLogo: React.FC<MarcoLogoProps> = ({
  variant = 'compact',
  size = 28,
  className = '',
}) => {
  const logoVariant = variant === 'full' ? 'full' : 'symbol';
  const height = variant === 'full' ? 40 : size;
  return <Logo variant={logoVariant} height={height} className={className} />;
};
