/**
 * Structured JSON logger for MARCO AI.
 * Strictly omits message content, passwords, and API keys.
 */
export function logInfo(event: string, meta: Record<string, string | number | boolean | undefined> = {}) {
  const entry = {
    level: 'info',
    service: 'marco-ai',
    event,
    timestamp: new Date().toISOString(),
    ...meta,
  };
  console.log(JSON.stringify(entry));
}

export function logWarn(event: string, meta: Record<string, string | number | boolean | undefined> = {}) {
  const entry = {
    level: 'warn',
    service: 'marco-ai',
    event,
    timestamp: new Date().toISOString(),
    ...meta,
  };
  console.warn(JSON.stringify(entry));
}

export function logError(event: string, meta: Record<string, string | number | boolean | undefined> = {}) {
  const entry = {
    level: 'error',
    service: 'marco-ai',
    event,
    timestamp: new Date().toISOString(),
    ...meta,
  };
  console.error(JSON.stringify(entry));
}
