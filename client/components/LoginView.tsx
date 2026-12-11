import React from 'react';
import type { AuthProvidersStatus, UserPublic } from '../../shared/types';
import { AuthView } from './AuthView';

interface LoginViewProps {
  onClose: () => void;
  onAuthenticated: (user: UserPublic) => void;
  providersStatus?: AuthProvidersStatus;
  needsBootstrap?: boolean;
}

const DEFAULT_PROVIDERS_STATUS: AuthProvidersStatus = {
  smsConfigured: false,
  emailOtpConfigured: false,
  googleConfigured: false,
  googleClientId: null,
  missingSmsEnv: ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER'],
  missingEmailEnv: ['RESEND_API_KEY', 'EMAIL_FROM'],
  missingGoogleEnv: ['GOOGLE_CLIENT_ID', 'VITE_GOOGLE_CLIENT_ID'],
};

export const LoginView: React.FC<LoginViewProps> = ({
  onClose,
  onAuthenticated,
  providersStatus = DEFAULT_PROVIDERS_STATUS,
  needsBootstrap = false,
}) => {
  return (
    <AuthView
      needsBootstrap={needsBootstrap}
      providersStatus={providersStatus}
      onBackToHome={onClose}
      onAuthenticated={onAuthenticated}
    />
  );
};
