import crypto from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { env } from "../config/env.ts";
import { prisma } from "../lib/prisma.ts";
import { AppError, sendSuccess } from "../lib/response.ts";
import { createRateLimiter } from "../middleware/rateLimit.ts";
import { aiInferenceQueue } from "../services/aiQueue.ts";
import { getOperationalMetricsSnapshot } from "../services/metrics.ts";
import {
  geminiCircuitBreaker,
  hfAiCircuitBreaker,
  isLocalUrl,
} from "../services/resilience.ts";

export const healthRouter = Router();

export const healthDepsLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 15,
  keyPrefix: "health-deps",
  message: "Terlalu banyak pengecekan dependensi. Coba lagi dalam 1 menit.",
});

/**
 * Melindungi endpoint operasional sensitif (/health/dependencies, /health/metrics):
 * jika ADMIN_METRICS_TOKEN diset di env, request wajib menyertakan `x-admin-token`
 * atau `Authorization: Bearer <token>` yang cocok secara timing-safe.
 */
export function requireOpsAccess(req: Request, _res: Response, next: NextFunction): void {
  const configured = env.ADMIN_METRICS_TOKEN.trim();
  if (!configured) {
    next();
    return;
  }

  const bearer = req.headers.authorization?.startsWith("Bearer ")
    ? req.headers.authorization.slice(7).trim()
    : "";
  const headerToken =
    typeof req.headers["x-admin-token"] === "string"
      ? req.headers["x-admin-token"].trim()
      : "";
  const supplied = headerToken || bearer;

  const expectedBuf = Buffer.from(configured, "utf8");
  const suppliedBuf = Buffer.from(supplied, "utf8");
  if (
    suppliedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(suppliedBuf, expectedBuf)
  ) {
    throw new AppError(401, "UNAUTHORIZED", "Token admin operasional diperlukan.");
  }
  next();
}

/** Endpoint health publik minimal (bebas bocoran versi runtime/token/URL internal). */
healthRouter.get("/", async (_req, res) => {
  let database: "connected" | "disconnected" = "connected";
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    database = "disconnected";
  }

  sendSuccess(res, {
    status: database === "connected" ? "healthy" : "degraded",
    ok: database === "connected",
    database,
  });
});

healthRouter.get("/dependencies", requireOpsAccess, healthDepsLimiter, async (_req, res) => {
  const dbStart = Date.now();
  let databaseStatus: "connected" | "disconnected" = "connected";
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    databaseStatus = "disconnected";
  }
  const dbLatencyMs = Date.now() - dbStart;

  const aiBaseUrl = env.OLLAMA_BASE_URL.replace(/\/+$/, "");
  const isHf = aiBaseUrl.includes(".hf.space");
  const isLocal = isLocalUrl(aiBaseUrl);
  const aiBreaker = hfAiCircuitBreaker.getSnapshot();

  let aiStatus: "up" | "down" | "circuit_open" | "disabled" = "down";
  let aiLatencyMs: number | null = null;
  if (isLocal && env.OLLAMA_ENABLED !== "true") {
    aiStatus = "disabled";
  } else if (aiBreaker.state === "OPEN") {
    aiStatus = "circuit_open";
  } else {
    const aiStart = Date.now();
    try {
      const headers: Record<string, string> = {};
      if (isHf && env.HF_TOKEN) {
        headers.Authorization = `Bearer ${env.HF_TOKEN}`;
      }
      let r = await fetch(`${aiBaseUrl}/api/tags`, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(4000),
      });
      if (isHf && r.status === 404) {
        r = await fetch(`${aiBaseUrl}/gradio_api/info`, {
          method: "GET",
          headers,
          signal: AbortSignal.timeout(4000),
        });
      }
      aiLatencyMs = Date.now() - aiStart;
      aiStatus = r.ok ? "up" : "down";
    } catch {
      aiLatencyMs = Date.now() - aiStart;
      aiStatus = "down";
    }
  }

  const hasGeminiKey = Boolean(env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim().length > 0);
  const gemBreaker = geminiCircuitBreaker.getSnapshot();
  let geminiStatus: "up" | "down" | "circuit_open" | "unconfigured" = "unconfigured";
  let geminiLatencyMs: number | null = null;

  if (hasGeminiKey) {
    if (gemBreaker.state === "OPEN") {
      geminiStatus = "circuit_open";
    } else {
      const gemStart = Date.now();
      try {
        const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", {
          method: "GET",
          headers: { "x-goog-api-key": env.GEMINI_API_KEY.trim() },
          signal: AbortSignal.timeout(4000),
        });
        geminiLatencyMs = Date.now() - gemStart;
        geminiStatus = r.ok ? "up" : "down";
      } catch {
        geminiLatencyMs = Date.now() - gemStart;
        geminiStatus = "down";
      }
    }
  }

  const overall =
    databaseStatus === "connected" && (aiStatus === "up" || geminiStatus === "up")
      ? "healthy"
      : databaseStatus === "connected"
      ? "degraded"
      : "down";

  sendSuccess(res, {
    status: overall,
    queue: aiInferenceQueue.getSnapshot(),
    metrics: getOperationalMetricsSnapshot(),
    dependencies: {
      database: {
        status: databaseStatus,
        latencyMs: dbLatencyMs,
      },
      aiCoach: {
        provider: isHf ? "huggingface_zerogpu" : "ollama_local",
        status: aiStatus,
        latencyMs: aiLatencyMs,
        circuitState: aiBreaker.state,
        hfTokenConfigured: Boolean(env.HF_TOKEN),
      },
      geminiKrs: {
        configured: hasGeminiKey,
        status: geminiStatus,
        latencyMs: geminiLatencyMs,
        circuitState: gemBreaker.state,
      },
    },
  });
});

healthRouter.get("/metrics", requireOpsAccess, healthDepsLimiter, (_req, res) => {
  sendSuccess(res, {
    queue: aiInferenceQueue.getSnapshot(),
    metrics: getOperationalMetricsSnapshot(),
  });
});
