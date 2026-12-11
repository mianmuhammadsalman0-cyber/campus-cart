/**
 * Small resilience helpers used around network calls (Stripe, Supabase) and
 * other operations that can be slow or fail transiently.
 */

export class TimeoutError extends Error {
  constructor(message = "Operation timed out.") {
    super(message);
    this.name = "TimeoutError";
  }
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Reject if `operation` does not settle within `timeoutMs`. Timers are always
 * cleared so a resolved operation never leaves a dangling timer behind.
 */
export async function withTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
  message = "Operation timed out.",
): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return operation;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(message)), timeoutMs);
  });
  try {
    return await Promise.race([operation, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export type RetryOptions = {
  /** Total attempts including the first one. Defaults to 3. */
  attempts?: number;
  /** Base delay in milliseconds. Defaults to 250. */
  delayMs?: number;
  /** Exponential backoff factor. Defaults to 2. */
  factor?: number;
  /** Upper bound for a single delay. Defaults to 2,000 ms. */
  maxDelayMs?: number;
  shouldRetry?: (error: unknown, attempt: number) => boolean;
  onRetry?: (error: unknown, attempt: number, delayMs: number) => void;
  sleep?: (ms: number) => Promise<void>;
};

/**
 * Run `operation` with exponential backoff. `operation` receives the current
 * 1-based attempt number so callers can log or vary behaviour.
 */
export async function withRetry<T>(
  operation: (attempt: number) => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const attempts = Math.max(1, Math.floor(options.attempts ?? 3));
  const baseDelay = Math.max(0, options.delayMs ?? 250);
  const factor = options.factor ?? 2;
  const maxDelay = Math.max(0, options.maxDelayMs ?? 2_000);
  const sleep = options.sleep ?? defaultSleep;
  const shouldRetry = options.shouldRetry ?? (() => true);

  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await operation(attempt);
    } catch (error) {
      lastError = error;
      if (attempt >= attempts || !shouldRetry(error, attempt)) break;
      const delay = Math.min(maxDelay, baseDelay * factor ** (attempt - 1));
      options.onRetry?.(error, attempt, delay);
      if (delay > 0) await sleep(delay);
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Operation failed after retries.");
}

/** Combine a per-attempt timeout with retry behaviour. */
export function withRetryTimeout<T>(
  operation: () => Promise<T>,
  timeoutMs: number,
  options: RetryOptions = {},
): Promise<T> {
  return withRetry(() => withTimeout(operation(), timeoutMs), options);
}
