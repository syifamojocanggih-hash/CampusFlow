import crypto from "node:crypto";

export interface StructuredEvent {
  ts: string;
  level: "info" | "warn" | "error";
  event: string;
  userHash?: string;
  source?: string;
  latencyMs?: number;
  queuedWaitMs?: number;
  queuePosition?: number;
  fallbackUsed?: boolean;
  cacheHit?: boolean;
  statusCode?: number;
  errorCode?: string;
}

const MAX_LATENCY_SAMPLES = 500;
const aiLatencies: number[] = [];
const krsLatencies: number[] = [];

const counters = {
  aiCallsTotal: 0,
  aiFallbackTotal: 0,
  aiCrisisBypassTotal: 0,
  aiQueueRejectedTotal: 0,
  aiRateLimitedTotal: 0,
  krsCallsTotal: 0,
  krsCacheHits: 0,
  krsCacheMisses: 0,
  krsFallbackTotal: 0,
  dashboardCacheHits: 0,
  dashboardCacheMisses: 0,
};

function pushLatency(arr: number[], ms: number): void {
  if (!Number.isFinite(ms) || ms < 0) return;
  arr.push(Math.round(ms));
  if (arr.length > MAX_LATENCY_SAMPLES) {
    arr.shift();
  }
}

function percentile(samples: number[], p: number): number {
  if (samples.length === 0) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

export function anonymizeUserId(userId?: string | null): string | undefined {
  if (!userId) return undefined;
  return crypto.createHash("sha256").update(userId).digest("hex").slice(0, 12);
}

/**
 * Mencatat event terstruktur dalam format JSON satu baris tanpa pernah menyimpan
 * teks pesan pribadi pengguna, isi PDF, atau API key.
 */
export function logStructured(
  event: string,
  fields: Omit<StructuredEvent, "ts" | "level" | "event"> & { level?: StructuredEvent["level"] } = {}
): void {
  if (process.env.STRUCTURED_LOGS === "false") return;
  const { level = "info", ...rest } = fields;
  const payload: StructuredEvent = {
    ts: new Date().toISOString(),
    level,
    event,
    ...rest,
  };
  const line = JSON.stringify(payload);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else if (process.env.NODE_ENV !== "test" || process.env.VERBOSE_METRICS_LOGS === "true") {
    console.info(line);
  }
}

export function recordAiCallMetric(opts: {
  userId?: string;
  source: string;
  latencyMs: number;
  queuedWaitMs?: number;
  queuePosition?: number;
  fallbackUsed: boolean;
  crisisBypass?: boolean;
}): void {
  counters.aiCallsTotal += 1;
  if (opts.fallbackUsed) counters.aiFallbackTotal += 1;
  if (opts.crisisBypass) counters.aiCrisisBypassTotal += 1;
  pushLatency(aiLatencies, opts.latencyMs);

  logStructured("ai_coach_request", {
    userHash: anonymizeUserId(opts.userId),
    source: opts.source,
    latencyMs: Math.round(opts.latencyMs),
    queuedWaitMs: opts.queuedWaitMs !== undefined ? Math.round(opts.queuedWaitMs) : undefined,
    queuePosition: opts.queuePosition,
    fallbackUsed: opts.fallbackUsed,
  });
}

export function recordAiQueueRejected(userId?: string): void {
  counters.aiQueueRejectedTotal += 1;
  logStructured("ai_queue_rejected", {
    level: "warn",
    userHash: anonymizeUserId(userId),
    statusCode: 503,
    errorCode: "AI_QUEUE_FULL",
  });
}

export function recordAiRateLimited(userId?: string): void {
  counters.aiRateLimitedTotal += 1;
  logStructured("ai_rate_limited", {
    level: "warn",
    userHash: anonymizeUserId(userId),
    statusCode: 429,
    errorCode: "RATE_LIMITED",
  });
}

export function recordKrsParseMetric(opts: {
  userId?: string;
  source: string;
  latencyMs: number;
  cacheHit: boolean;
  fallbackUsed: boolean;
}): void {
  counters.krsCallsTotal += 1;
  if (opts.cacheHit) counters.krsCacheHits += 1;
  else counters.krsCacheMisses += 1;
  if (opts.fallbackUsed) counters.krsFallbackTotal += 1;
  pushLatency(krsLatencies, opts.latencyMs);

  logStructured("krs_parse_request", {
    userHash: anonymizeUserId(opts.userId),
    source: opts.source,
    latencyMs: Math.round(opts.latencyMs),
    cacheHit: opts.cacheHit,
    fallbackUsed: opts.fallbackUsed,
  });
}

export function recordDashboardCacheMetric(hit: boolean): void {
  if (hit) counters.dashboardCacheHits += 1;
  else counters.dashboardCacheMisses += 1;
}

export function getOperationalMetricsSnapshot() {
  const aiNonBypass = Math.max(1, counters.aiCallsTotal - counters.aiCrisisBypassTotal);
  const krsTotal = Math.max(1, counters.krsCallsTotal);
  const dashTotal = Math.max(1, counters.dashboardCacheHits + counters.dashboardCacheMisses);

  return {
    aiCoach: {
      callsTotal: counters.aiCallsTotal,
      fallbackTotal: counters.aiFallbackTotal,
      fallbackRatio:
        counters.aiCallsTotal > 0
          ? Number((counters.aiFallbackTotal / aiNonBypass).toFixed(3))
          : 0,
      crisisBypassTotal: counters.aiCrisisBypassTotal,
      queueRejectedTotal: counters.aiQueueRejectedTotal,
      rateLimitedTotal: counters.aiRateLimitedTotal,
      p50LatencyMs: percentile(aiLatencies, 50),
      p95LatencyMs: percentile(aiLatencies, 95),
    },
    krsParser: {
      callsTotal: counters.krsCallsTotal,
      cacheHits: counters.krsCacheHits,
      cacheMisses: counters.krsCacheMisses,
      cacheHitRatio:
        counters.krsCallsTotal > 0
          ? Number((counters.krsCacheHits / krsTotal).toFixed(3))
          : 0,
      fallbackTotal: counters.krsFallbackTotal,
      p50LatencyMs: percentile(krsLatencies, 50),
      p95LatencyMs: percentile(krsLatencies, 95),
    },
    dashboardCache: {
      hits: counters.dashboardCacheHits,
      misses: counters.dashboardCacheMisses,
      hitRatio:
        counters.dashboardCacheHits + counters.dashboardCacheMisses > 0
          ? Number((counters.dashboardCacheHits / dashTotal).toFixed(3))
          : 0,
    },
  };
}

export function resetOperationalMetrics(): void {
  aiLatencies.length = 0;
  krsLatencies.length = 0;
  counters.aiCallsTotal = 0;
  counters.aiFallbackTotal = 0;
  counters.aiCrisisBypassTotal = 0;
  counters.aiQueueRejectedTotal = 0;
  counters.aiRateLimitedTotal = 0;
  counters.krsCallsTotal = 0;
  counters.krsCacheHits = 0;
  counters.krsCacheMisses = 0;
  counters.krsFallbackTotal = 0;
  counters.dashboardCacheHits = 0;
  counters.dashboardCacheMisses = 0;
}
