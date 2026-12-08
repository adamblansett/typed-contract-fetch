export interface RetryPolicy {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitter?: 'full' | 'none';
  retryOnStatuses?: number[];
  retryNonIdempotent?: boolean;
  random?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export const DEFAULT_RETRY_STATUSES = [408, 429, 500, 502, 503, 504];

export const IDEMPOTENT_METHODS = new Set(['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE']);

export function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function parseRetryAfterMs(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1000);
  }
  const parsedDate = Date.parse(trimmed);
  if (!Number.isNaN(parsedDate)) {
    return Math.max(0, parsedDate - Date.now());
  }
  return null;
}

export function computeBackoffDelayMs(
  attempt: number,
  policy: RetryPolicy = {},
): number {
  const base = policy.baseDelayMs ?? 150;
  const cap = policy.maxDelayMs ?? 5_000;
  const exponential = Math.min(cap, base * Math.pow(2, attempt));

  if ((policy.jitter ?? 'full') === 'none') {
    return Math.round(exponential);
  }

  const rand = (policy.random ?? Math.random)();
  const boundedRand = Math.min(1, Math.max(0, rand));
  return Math.round(exponential * (0.5 + 0.5 * boundedRand));
}
