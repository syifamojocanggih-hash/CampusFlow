export type CircuitState = "CLOSED" | "OPEN" | "HALF_OPEN";

export interface CircuitSnapshot {
  name: string;
  state: CircuitState;
  consecutiveFailures: number;
  openedAt: number | null;
  lastError: string | null;
}

export class CircuitBreaker {
  private state: CircuitState = "CLOSED";
  private consecutiveFailures = 0;
  private openedAt: number | null = null;
  private lastError: string | null = null;
  private readonly name: string;
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;

  constructor(options: { name: string; failureThreshold?: number; cooldownMs?: number }) {
    this.name = options.name;
    this.failureThreshold = options.failureThreshold ?? 3;
    this.cooldownMs = options.cooldownMs ?? 30_000;
  }

  canExecute(now = Date.now()): boolean {
    if (this.state === "CLOSED") return true;
    if (this.state === "OPEN") {
      if (this.openedAt !== null && now - this.openedAt >= this.cooldownMs) {
        this.state = "HALF_OPEN";
        return true;
      }
      return false;
    }
    return true; // HALF_OPEN
  }

  recordSuccess(): void {
    this.state = "CLOSED";
    this.consecutiveFailures = 0;
    this.openedAt = null;
    this.lastError = null;
  }

  recordFailure(err?: unknown): void {
    const msg = err instanceof Error ? err.message : String(err ?? "Unknown error");
    this.lastError = msg.slice(0, 180);
    if (this.state === "HALF_OPEN") {
      this.state = "OPEN";
      this.openedAt = Date.now();
      this.consecutiveFailures = this.failureThreshold;
      return;
    }
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.failureThreshold) {
      this.state = "OPEN";
      this.openedAt = Date.now();
    }
  }

  reset(): void {
    this.state = "CLOSED";
    this.consecutiveFailures = 0;
    this.openedAt = null;
    this.lastError = null;
  }

  getSnapshot(now = Date.now()): CircuitSnapshot {
    // Update state passively if cooldown elapsed
    if (this.state === "OPEN" && this.openedAt !== null && now - this.openedAt >= this.cooldownMs) {
      this.state = "HALF_OPEN";
    }
    return {
      name: this.name,
      state: this.state,
      consecutiveFailures: this.consecutiveFailures,
      openedAt: this.openedAt,
      lastError: this.lastError,
    };
  }
}

export const hfAiCircuitBreaker = new CircuitBreaker({
  name: "huggingface_ai_coach",
  failureThreshold: 3,
  cooldownMs: 30_000,
});

export const geminiCircuitBreaker = new CircuitBreaker({
  name: "google_gemini_krs",
  failureThreshold: 3,
  cooldownMs: 30_000,
});

export function isLocalUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}

export function isTransientHttpStatus(status: number): boolean {
  return status === 408 || status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

export function isTransientError(err: unknown): boolean {
  if (!(err instanceof Error)) return true;
  if (err.name === "TimeoutError" || err.name === "AbortError") return true;
  const msg = err.message.toLowerCase();
  if (msg.includes("circuit breaker open")) return false;
  if (msg.includes("400") || msg.includes("401") || msg.includes("403") || msg.includes("404")) {
    return false;
  }
  return true;
}

/**
 * Menjalankan operasi async (API call eksternal) dengan Circuit Breaker dan bounded exponential backoff retry.
 */
export async function executeWithRetryAndBreaker<T>(
  breaker: CircuitBreaker | null,
  operation: (attempt: number) => Promise<T>,
  options: {
    maxRetries?: number;
    baseDelayMs?: number;
    shouldRetry?: (err: unknown) => boolean;
  } = {}
): Promise<T> {
  if (breaker && !breaker.canExecute()) {
    throw new Error(`Circuit breaker open for ${breaker.getSnapshot().name}`);
  }

  const maxRetries = Math.max(0, Math.min(3, options.maxRetries ?? 2));
  const baseDelayMs = options.baseDelayMs ?? (process.env.NODE_ENV === "test" ? 5 : 400);
  const shouldRetry = options.shouldRetry ?? isTransientError;

  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const result = await operation(attempt);
      breaker?.recordSuccess();
      return result;
    } catch (err) {
      lastErr = err;
      const canRetry = attempt < maxRetries && shouldRetry(err);
      if (!canRetry) {
        breaker?.recordFailure(err);
        throw err;
      }
      const jitter = Math.floor(Math.random() * Math.max(1, Math.round(baseDelayMs * 0.25)));
      const delay = baseDelayMs * Math.pow(2, attempt) + jitter;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  breaker?.recordFailure(lastErr);
  throw lastErr;
}
