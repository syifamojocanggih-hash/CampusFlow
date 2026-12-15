import dotenv from "dotenv";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load environment variables from possible locations
const candidatePaths = [
  path.resolve(process.cwd(), ".env"),
  path.resolve(process.cwd(), "backend/.env"),
  path.resolve(__dirname, "../../.env"),
  path.resolve(__dirname, "../.env"),
];

for (const p of candidatePaths) {
  if (fs.existsSync(p)) {
    dotenv.config({ path: p, override: false });
  }
}

import { z } from "zod";

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4100),
  APP_TIMEZONE: z.string().min(1).default("Asia/Jakarta"),
  DATABASE_URL: z.string().min(1).default("mysql://root:password@localhost:3306/campusflow"),
  JWT_SECRET: z.string().min(8).default("campusflow_dev_secret_key_change_in_prod"),
  OLLAMA_ENABLED: z
    .enum(["true", "false"])
    .optional()
    .default(process.env.NODE_ENV === "production" ? "false" : "true"),
  OLLAMA_BASE_URL: z.string().url().default("http://localhost:11434"),
  OLLAMA_MODEL: z.string().min(1).default("campusflow-coach"),
  OLLAMA_TIMEOUT_MS: z.coerce.number().int().positive().default(60000),
  HF_TOKEN: z.string().optional().default(""),
  GEMINI_API_KEY: z.string().optional().default(""),
  GEMINI_MODEL: z.string().default("gemini-3.6-flash"),
  GEMINI_TIMEOUT_MS: z.coerce.number().int().positive().default(20000),
  AI_RATE_LIMIT_PER_HOUR: z.coerce.number().int().positive().default(20),
  DEMO_AI_RATE_LIMIT_PER_HOUR: z.coerce.number().int().positive().default(120),
  AI_IP_RATE_LIMIT_PER_HOUR: z.coerce.number().int().positive().default(120),
  DEMO_AUTH_RATE_LIMIT_PER_HOUR: z.coerce.number().int().positive().default(150),
  DEMO_MAX_ACTIVE_USERS: z.coerce.number().int().positive().default(50),
  DEMO_SESSION_TTL_MINUTES: z.coerce.number().int().positive().default(120),
  KRS_UPLOAD_PER_DAY: z.coerce.number().int().positive().default(20),
  DEMO_KRS_UPLOAD_PER_DAY: z.coerce.number().int().positive().default(100),
  CACHE_ENABLED: z.enum(["true", "false"]).default("true"),
  ADMIN_METRICS_TOKEN: z.string().optional().default(""),
  VAPID_PUBLIC_KEY: z.string().optional().default(""),
  VAPID_PRIVATE_KEY: z.string().optional().default(""),
  VAPID_SUBJECT: z.string().default("mailto:admin@campusflow.id"),
  FRONTEND_URL: z
    .string()
    .optional()
    .default(process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : ""),
  CORS_ORIGIN: z
    .string()
    .default(
      "http://localhost:5180,https://localhost:5180,http://127.0.0.1:5180,http://localhost:5174,https://localhost:5174"
    ),
});

export const env = envSchema.parse(process.env);

function isLocalOrigin(origin: string): boolean {
  try {
    const host = new URL(origin).hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  } catch {
    return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin.trim());
  }
}

export function validateProductionEnv(targetEnv: {
  NODE_ENV?: string;
  JWT_SECRET: string;
  DATABASE_URL: string;
  CORS_ORIGIN: string;
  FRONTEND_URL?: string;
  OLLAMA_BASE_URL: string;
  OLLAMA_ENABLED: string;
}): void {
  if (targetEnv.NODE_ENV !== "production") return;

  const missingOrWeak: string[] = [];
  if (
    !targetEnv.JWT_SECRET ||
    targetEnv.JWT_SECRET === "campusflow_dev_secret_key_change_in_prod" ||
    targetEnv.JWT_SECRET.length < 32
  ) {
    missingOrWeak.push("JWT_SECRET (min. 32 karakter acak)");
  }
  if (
    !targetEnv.DATABASE_URL ||
    targetEnv.DATABASE_URL === "mysql://root:password@localhost:3306/campusflow" ||
    targetEnv.DATABASE_URL.includes("localhost")
  ) {
    missingOrWeak.push("DATABASE_URL (database cloud non-localhost)");
  }

  const configuredOrigins = [
    ...targetEnv.CORS_ORIGIN.split(","),
    ...(targetEnv.FRONTEND_URL ? targetEnv.FRONTEND_URL.split(",") : []),
  ]
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (configuredOrigins.length === 0 || configuredOrigins.every(isLocalOrigin)) {
    missingOrWeak.push("CORS_ORIGIN / FRONTEND_URL (origin frontend deploy non-localhost)");
  }
  if (targetEnv.OLLAMA_ENABLED !== "true" && !targetEnv.OLLAMA_BASE_URL.includes(".hf.space")) {
    missingOrWeak.push("OLLAMA_BASE_URL (URL Hugging Face Space saat produksi)");
  }

  if (missingOrWeak.length > 0) {
    throw new Error(
      `[CampusFlow Security] Env production wajib belum valid: ${missingOrWeak.join(", ")}`
    );
  }
}

validateProductionEnv({
  NODE_ENV: process.env.NODE_ENV,
  JWT_SECRET: env.JWT_SECRET,
  DATABASE_URL: env.DATABASE_URL,
  CORS_ORIGIN: env.CORS_ORIGIN,
  FRONTEND_URL: env.FRONTEND_URL,
  OLLAMA_BASE_URL: env.OLLAMA_BASE_URL,
  OLLAMA_ENABLED: env.OLLAMA_ENABLED,
});

export const allowedCorsOrigins = Array.from(
  new Set(
    [...env.CORS_ORIGIN.split(","), ...(env.FRONTEND_URL ? [env.FRONTEND_URL] : [])]
      .map((origin) => origin.trim())
      .filter(Boolean)
  )
);
