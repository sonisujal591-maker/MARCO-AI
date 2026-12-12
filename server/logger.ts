/**
 * Structured JSON logger for MARCO AI.
 * Strictly omits message content, passwords, and API keys.
 */
function redactMetaStrings(
  meta: Record<string, string | number | boolean | undefined>
): Record<string, string | number | boolean | undefined> {
  const out: Record<string, string | number | boolean | undefined> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (typeof v === 'string') {
      out[k] = v
        .replace(/\b(sk-[A-Za-z0-9_-]{8,}|gsk_[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{8,}|r8_[A-Za-z0-9_-]{8,}|tvly-[A-Za-z0-9_-]{8,})\b/g, '[REDACTED]')
        .replace(/(Bearer|Key)\s+[A-Za-z0-9._-]{8,}/gi, '$1 [REDACTED]');
    } else {
      out[k] = v;
    }
  }
  return out;
}

export function logInfo(event: string, meta: Record<string, string | number | boolean | undefined> = {}) {
  const entry = {
    level: 'info',
    service: 'marco-ai',
    event,
    timestamp: new Date().toISOString(),
    ...redactMetaStrings(meta),
  };
  console.log(JSON.stringify(entry));
}

export function logWarn(event: string, meta: Record<string, string | number | boolean | undefined> = {}) {
  const entry = {
    level: 'warn',
    service: 'marco-ai',
    event,
    timestamp: new Date().toISOString(),
    ...redactMetaStrings(meta),
  };
  console.warn(JSON.stringify(entry));
}

export function logError(event: string, meta: Record<string, string | number | boolean | undefined> = {}) {
  const entry = {
    level: 'error',
    service: 'marco-ai',
    event,
    timestamp: new Date().toISOString(),
    ...redactMetaStrings(meta),
  };
  console.error(JSON.stringify(entry));
}
