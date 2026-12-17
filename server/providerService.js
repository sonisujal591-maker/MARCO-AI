import { getDbCredentialRow, resolveDecryptedProviderKey } from './providerRegistry';

export async function getProvidersStatus(userId) {
  const providerIds = ['gemini', 'groq', 'openai', 'anthropic'];
  const results = [];

  for (const provider of providerIds) {
    const row = userId ? getDbCredentialRow(userId, provider) : undefined;

    if (!row) {
      results.push({
        provider,
        configured: false,
        ok: false,
        error: null,
      });
      continue;
    }

    if (row.status === 'connected') {
      results.push({
        provider,
        configured: true,
        ok: true,
        error: null,
      });
    } else if (row.status === 'disconnected') {
      results.push({
        provider,
        configured: false,
        ok: false,
        error: 'Disconnected',
      });
    } else {
      results.push({
        provider,
        configured: true,
        ok: false,
        error: row.last_error || 'Verification failed',
      });
    }
  }

  return results;
}
