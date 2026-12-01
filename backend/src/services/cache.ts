import crypto from "node:crypto";
import { getLocalDateKey } from "../../../shared/date/localDate.ts";
import { env } from "../config/env.ts";

interface CacheRecord<T> {
  value: T;
  expiresAt: number;
}

/**
 * Cache in-memory TTL pendek dengan eviksi FIFO sederhana saat melebihi maxEntries.
 *
 * Catatan Arsitektur Single-Instance:
 * - State cache (dan aiInferenceQueue) disimpan per-proses Node.js agar berlatensi < 0.1 ms tanpa Redis.
 * - Aman untuk deployment 1 instance; TIDAK berbagi state jika di-scale ke >1 replika.
 * - Dapat dinonaktifkan seketika via env `CACHE_ENABLED="false"`.
 */
export class BoundedTtlCache<T> {
  private readonly store = new Map<string, CacheRecord<T>>();
  private readonly maxEntries: number;
  private readonly shouldBypass?: () => boolean;

  constructor(maxEntries = 300, shouldBypass?: () => boolean) {
    this.maxEntries = Math.max(10, maxEntries);
    this.shouldBypass = shouldBypass;
  }

  get(key: string): T | undefined {
    if (this.shouldBypass?.()) return undefined;
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: string, value: T, ttlMs: number): void {
    if (this.shouldBypass?.()) return;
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

export const userReadCache = new BoundedTtlCache<unknown>(500, () => env.CACHE_ENABLED === "false");

export interface CachedKrsParseValue {
  items: unknown[];
  source: "GEMINI_API" | "LOCAL_FALLBACK";
  rawTextPreview?: string;
}

export const krsParseCache = new BoundedTtlCache<CachedKrsParseValue>(
  120,
  () => env.CACHE_ENABLED === "false"
);

export function buildUserCacheKey(
  userId: string,
  scope: string,
  localDateKey: string = getLocalDateKey()
): string {
  const cleanUserId = userId.trim();
  if (!cleanUserId) {
    throw new Error("buildUserCacheKey requires a non-empty userId for tenant isolation");
  }
  return `u:${cleanUserId}:${localDateKey}:${scope}`;
}

export function invalidateUserReadCache(userId: string): void {
  userReadCache.invalidateByPrefix(`u:${userId}:`);
}

export function hashBufferSha256(buffer: Buffer): string {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}
