/**
 * Lightweight fixed-window rate limiter.
 *
 * This is intentionally dependency-free and in-memory. On a single Node
 * process it protects against accidental double-submits and simple abuse. For
 * multi-instance/serverless deployments, swap the Map for a shared store
 * (Upstash Redis, Supabase table, etc.). The pure `checkRateLimit` function is
 * clock-injectable so it can be unit tested deterministically.
 */

export type RateLimitOptions = {
  key: string;
  limit: number;
  windowMs: number;
  now?: number;
};

export type RateLimitResult = {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterMs: number;
};

type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();

export function checkRateLimit({ key, limit, windowMs, now = Date.now() }: RateLimitOptions): RateLimitResult {
  if (!Number.isFinite(limit) || limit <= 0 || !Number.isFinite(windowMs) || windowMs <= 0) {
    return { allowed: true, limit: Math.max(0, limit), remaining: Math.max(0, limit), retryAfterMs: 0 };
  }

  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, limit, remaining: Math.max(0, limit - 1), retryAfterMs: 0 };
  }

  if (bucket.count >= limit) {
    return { allowed: false, limit, remaining: 0, retryAfterMs: Math.max(0, bucket.resetAt - now) };
  }

  bucket.count += 1;
  return { allowed: true, limit, remaining: Math.max(0, limit - bucket.count), retryAfterMs: 0 };
}

export function resetRateLimits() {
  buckets.clear();
}

export function rateLimitKey(scope: string, identifier: string) {
  return `${scope}:${identifier}`;
}

export function describeRateLimit(result: RateLimitResult) {
  const seconds = Math.max(1, Math.ceil(result.retryAfterMs / 1000));
  return `Too many attempts. Please try again in ${seconds} second${seconds === 1 ? "" : "s"}.`;
}

/**
 * Derive a best-effort client identifier from common proxy headers. Falls back
 * to a shared "local" key when running without a proxy (e.g. `next dev`).
 */
export function clientIdentifierFromHeaders(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return headers.get("x-real-ip") ?? headers.get("cf-connecting-ip") ?? "local";
}

/** Server-action helper: throws a friendly error when the quota is exhausted. */
export async function enforceActionRateLimit(scope: string, limit = 10, windowMs = 60_000) {
  const { headers } = await import("next/headers");
  const requestHeaders = await headers();
  const result = checkRateLimit({
    key: rateLimitKey(scope, clientIdentifierFromHeaders(requestHeaders)),
    limit,
    windowMs,
  });
  if (!result.allowed) throw new Error(describeRateLimit(result));
  return result;
}
