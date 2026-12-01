import type { NextFunction, Request, Response } from "express";
import { getLocalDateKey, getNextLocalMidnightMs } from "../../../shared/date/localDate.ts";
import { env } from "../config/env.ts";
import type { AuthenticatedRequest } from "./auth.ts";

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  maxRequestsResolver?: (req: Request) => number;
  keyPrefix: string;
  message?: string;
  keyGenerator?: (req: Request) => string;
  resetAtResolver?: (now: number, req: Request) => number;
  skipSuccessfulRequests?: boolean;
  onLimitReached?: (req: Request) => void;
}

export function isDemoRequest(req: Request): boolean {
  const user = (req as AuthenticatedRequest).user;
  return Boolean(user?.isDemo || user?.email === "demo@campusflow.id");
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
      const resetAt = options.resetAtResolver
        ? options.resetAtResolver(now, req)
        : now + options.windowMs;
      const entry = { count: 1, resetAt };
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

    const maxAllowed = Math.max(
      1,
      options.maxRequestsResolver ? options.maxRequestsResolver(req) : options.maxRequests
    );

    if (existing.count >= maxAllowed) {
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
 * Membatasi maksimal `KRS_UPLOAD_PER_DAY` (default 20) untuk akun reguler dan
 * `DEMO_KRS_UPLOAD_PER_DAY` (default 100) terisolasi per sesi demo per hari kalender lokal.
 */
export const scheduleUploadLimiter = createRateLimiter({
  windowMs: 24 * 60 * 60 * 1000, // Fallback durasi bila tanpa resetAtResolver
  maxRequests: 20,
  maxRequestsResolver: (req) =>
    isDemoRequest(req) ? env.DEMO_KRS_UPLOAD_PER_DAY : env.KRS_UPLOAD_PER_DAY,
  keyPrefix: "schedule-pdf-upload",
  keyGenerator: (req) => {
    const user = (req as AuthenticatedRequest).user;
    const dateKey = getLocalDateKey();
    if (isDemoRequest(req)) {
      const sessionScope = user?.demoSessionId || req.ip || "demo-anon";
      return `demo:${sessionScope}:${dateKey}`;
    }
    const actor = user?.sub || req.ip || "anonymous";
    return `${actor}:${dateKey}`;
  },
  resetAtResolver: (now) => getNextLocalMidnightMs(now),
  message: "Batas harian upload dokumen jadwal tercapai. Coba lagi besok.",
});
