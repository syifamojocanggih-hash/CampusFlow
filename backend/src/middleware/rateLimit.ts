import type { NextFunction, Request, Response } from "express";

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
  message?: string;
  keyGenerator?: (req: Request) => string;
  skipSuccessfulRequests?: boolean;
  onLimitReached?: (req: Request) => void;
}

interface BucketEntry {
  count: number;
  resetAt: number;
}

export interface RateLimiterMiddleware {
  (req: Request, res: Response, next: NextFunction): void;
  reset: () => void;
}

/**
 * Middleware rate limiter in-memory sederhana tanpa dependensi eksternal.
 * Mengembalikan HTTP 429 dengan amplop error JSON standar saat batas terlampaui.
 */
export function createRateLimiter(options: RateLimiterOptions): RateLimiterMiddleware {
  const buckets = new Map<string, BucketEntry>();

  const rateLimitMiddleware = function (
    req: Request,
    res: Response,
    next: NextFunction
  ): void {
    const now = Date.now();
    const identifier = options.keyGenerator
      ? options.keyGenerator(req)
      : req.ip || req.socket.remoteAddress || "unknown";
    const key = `${options.keyPrefix}:${identifier}`;

    const attachSuccessSkip = (entry: BucketEntry) => {
      if (!options.skipSuccessfulRequests) return;
      res.once("finish", () => {
        if (res.statusCode < 400 && entry.count > 0) {
          entry.count -= 1;
        }
      });
    };

    const existing = buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      const entry = { count: 1, resetAt: now + options.windowMs };
      buckets.set(key, entry);
      attachSuccessSkip(entry);
      // Bersihkan entri kedaluwarsa secara berkala agar memori tetap ringan
      if (buckets.size > 500) {
        for (const [k, b] of buckets.entries()) {
          if (b.resetAt <= now) buckets.delete(k);
        }
      }
      next();
      return;
    }

    if (existing.count >= options.maxRequests) {
      options.onLimitReached?.(req);
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader("Retry-After", String(retryAfterSec));
      res.status(429).json({
        error: {
          code: "RATE_LIMITED",
          message:
            options.message ??
            "Terlalu banyak permintaan dalam waktu singkat. Coba lagi beberapa saat.",
          details: { retryAfterSec },
        },
      });
      return;
    }

    existing.count += 1;
    attachSuccessSkip(existing);
    next();
  };

  rateLimitMiddleware.reset = () => {
    buckets.clear();
  };

  return rateLimitMiddleware;
}

/**
 * Rate limiter terpisah untuk endpoint upload PDF jadwal perkuliahan.
 * Membatasi maksimal 20 unggahan per hari per pengguna login (atau IP).
 */
export const scheduleUploadLimiter = createRateLimiter({
  windowMs: 24 * 60 * 60 * 1000, // 24 jam / 1 hari
  maxRequests: 20,
  keyPrefix: "schedule-pdf-upload",
  keyGenerator: (req) => (req as any).user?.sub || req.ip || "anonymous",
  message: "Batas harian upload dokumen jadwal tercapai (maksimal 20 upload/hari). Coba lagi besok.",
});
