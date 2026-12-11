import React from 'react';
import type { LlmProviderId } from '../../shared/types';

export const ProviderLogo: React.FC<{ providerId: LlmProviderId; className?: string }> = ({
  providerId,
  className = 'w-4 h-4',
}) => {
  switch (providerId) {
    case 'openrouter':
      return (
        <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="1.8" />
          <path
            d="M7.5 14.5C9.5 10.5 14.5 9.5 17 9.5M14.5 7l2.5 2.5L14.5 12"
            stroke="#E8805A"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'groq':
      return (
        <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2" />
          <path d="M12 7v5l3.5 2" stroke="#E07A5F" strokeWidth="2" strokeLinecap="round" />
        </svg>
      );
    case 'openai':
      return (
        <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
          <path
            d="M12 3l6.5 3.75v7.5L12 18l-6.5-3.75v-7.5L12 3z"
            stroke="currentColor"
            strokeWidth="1.8"
          />
          <circle cx="12" cy="10.5" r="2.2" fill="#E07A5F" />
        </svg>
      );
    case 'anthropic':
      return (
        <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
          <path
            d="M7.5 19L12 5l4.5 14M9.5 14.5h5"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'gemini':
      return (
        <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
          <path
            d="M12 3c1.2 4.5 4.5 7.8 9 9-4.5 1.2-7.8 4.5-9 9-1.2-4.5-4.5-7.8-9-9 4.5-1.2 7.8-4.5 9-9z"
            stroke="#E07A5F"
            strokeWidth="1.8"
            fill="currentColor"
            fillOpacity="0.14"
          />
        </svg>
      );
  }
};
