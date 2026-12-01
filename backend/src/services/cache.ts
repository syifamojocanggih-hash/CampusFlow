import crypto from "node:crypto";

interface CacheRecord<T> {
  value: T;
  expiresAt: number;
}

/**
 * Cache in-memory TTL pendek dengan eviksi FIFO sederhana saat melebihi maxEntries.
 */
export class BoundedTtlCache<T> {
  private readonly store = new Map<string, CacheRecord<T>>();
  private readonly maxEntries: number;

  constructor(maxEntries = 300) {
    this.maxEntries = Math.max(10, maxEntries);
  }

  get(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: string, value: T, ttlMs: number): void {
    const now = Date.now();
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      for (const [k, rec] of this.store.entries()) {
        if (rec.expiresAt <= now) this.store.delete(k);
      }
      if (this.store.size >= this.maxEntries) {
        const oldestKey = this.store.keys().next().value;
        if (oldestKey !== undefined) {
          this.store.delete(oldestKey);
        }
      }
    }
    this.store.set(key, { value, expiresAt: now + ttlMs });
  }

  invalidateByPrefix(prefix: string): number {
    let removed = 0;
    for (const key of this.store.keys()) {
      if (key.startsWith(prefix)) {
        this.store.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  clear(): void {
    this.store.clear();
  }

  size(): number {
    return this.store.size;
  }
}

export const DASHBOARD_CACHE_TTL_MS = 20_000;
export const KRS_CACHE_TTL_MS = 60 * 60_000;

export const userReadCache = new BoundedTtlCache<unknown>(500);

export interface CachedKrsParseValue {
  items: unknown[];
  source: "GEMINI_API" | "LOCAL_FALLBACK";
  rawTextPreview?: string;
}

export const krsParseCache = new BoundedTtlCache<CachedKrsParseValue>(120);

export function buildUserCacheKey(userId: string, scope: string): string {
  return `u:${userId}:${scope}`;
}

export function invalidateUserReadCache(userId: string): void {
  userReadCache.invalidateByPrefix(`u:${userId}:`);
}

export function hashBufferSha256(buffer: Buffer): string {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}
