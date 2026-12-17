import type { NextFunction, Request, Response } from 'express';

interface RateLimitOptions {
  windowMs: number;
  max: number | (() => number);
  keyPrefix: string;
  keyFn?: (req: Request) => string;
}

interface Bucket {
  count: number;
  resetAt: number;
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

const MAX_RATE_LIMIT_BUCKETS = 10_000;

export function createRateLimiter(options: RateLimitOptions) {
  const store = new Map<string, Bucket>();

  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of store.entries()) {
      if (v.resetAt <= now) store.delete(k);
    }
  }, 60_000).unref();

  return (req: Request, res: Response, next: NextFunction) => {
    const maxAllowed = typeof options.max === 'function' ? options.max() : options.max;
    const subject = options.keyFn ? options.keyFn(req) : getClientIp(req);
    const key = `${options.keyPrefix}:${subject}`;
    const now = Date.now();
    const bucket = store.get(key);

    if (!bucket || bucket.resetAt <= now) {
      if (!bucket && store.size >= MAX_RATE_LIMIT_BUCKETS) {
        for (const [k, v] of store.entries()) {
          if (v.resetAt <= now) store.delete(k);
        }
        if (store.size >= MAX_RATE_LIMIT_BUCKETS) {
          const oldestKey = store.keys().next().value;
          if (oldestKey !== undefined) store.delete(oldestKey);
        }
      }
      store.set(key, { count: 1, resetAt: now + options.windowMs });
      return next();
    }

    if (bucket.count >= maxAllowed) {
      const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({
        error: `Too many requests. Please try again in ${retryAfter} seconds.`,
        code: 'RATE_LIMITED',
      });
    }

    bucket.count += 1;
    return next();
  };
}
