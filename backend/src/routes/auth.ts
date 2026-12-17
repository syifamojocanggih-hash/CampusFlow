import bcrypt from "bcryptjs";
import { Router } from "express";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { env } from "../config/env.ts";
import { prisma } from "../lib/prisma.ts";
import { AppError, sendSuccess } from "../lib/response.ts";
import { signAuthToken } from "../middleware/auth.ts";
import { createRateLimiter } from "../middleware/rateLimit.ts";
import { provisionIsolatedDemoUser } from "../services/demoSessionService.ts";
import { privacyConsentStore } from "../services/privacyConsentStore.ts";

export const authRouter = Router();

export const demoAuthLimiter = createRateLimiter({
  windowMs: 60 * 60_000,
  maxRequests: 150,
  maxRequestsResolver: () => env.DEMO_AUTH_RATE_LIMIT_PER_HOUR,
  keyPrefix: "auth-demo-ip",
  keyGenerator: (req) => req.ip || req.socket.remoteAddress || "unknown",
  message:
    "Terlalu banyak permintaan membuat sesi demo dari jaringan ini. Coba lagi dalam beberapa saat.",
});

export const authLoginLimiter = createRateLimiter({
  windowMs: 15 * 60_000,
  maxRequests: 10,
  keyPrefix: "auth-login",
  skipSuccessfulRequests: true,
  keyGenerator: (req) => {
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const email =
      typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    return `${ip}:${email}`;
  },
  message: "Terlalu banyak percobaan login gagal. Coba lagi dalam 15 menit.",
});

export const authRegisterLimiter = createRateLimiter({
  windowMs: 15 * 60_000,
  maxRequests: 10,
  keyPrefix: "auth-register",
  message: "Terlalu banyak percobaan registrasi. Coba lagi dalam 15 menit.",
});

export const authResetLimiter = createRateLimiter({
  windowMs: 15 * 60_000,
  maxRequests: 10,
  keyPrefix: "auth-reset",
  keyGenerator: (req) => {
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const email =
      typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    return `${ip}:${email}`;
  },
  message: "Terlalu banyak percobaan reset password. Coba lagi dalam 15 menit.",
});

const forgotVerifySchema = z.object({
  email: z.string().email("Format email tidak valid."),
  nim: z.string().min(4, "NIM wajib diisi.").max(40),
});

const resetPasswordSchema = z.object({
  resetToken: z.string().min(10, "Token reset tidak valid."),
  newPassword: z.string().min(6, "Password baru minimal 6 karakter.").max(100),
});

const registerSchema = z.object({
  name: z.string().min(2).max(100),
  nim: z.string().min(2).max(40),
  email: z.string().email().max(120),
  password: z.string().min(4).max(100),
  department: z.string().min(2).max(100).optional(),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  name: z.string().optional(),
  nim: z.string().optional(),
  department: z.string().optional(),
});

function sanitizeUser(user: {
  id: string;
  name: string;
  nim: string;
  email: string;
  department: string;
  timezone?: string | null;
  weeklyMetsTarget: number;
  targetRecoveryScore?: number | null;
  currentStreakDays: number;
  xpPoints: number;
  postureBaselineJson: unknown;
}) {
  return {
    id: user.id,
    name: user.name,
    nim: user.nim,
    email: user.email,
    department: user.department,
    timezone: user.timezone ?? "Asia/Jakarta",
    weeklyMetsTarget: user.weeklyMetsTarget,
    targetRecoveryScore: user.targetRecoveryScore ?? 40,
    currentStreakDays: user.currentStreakDays,
    xpPoints: user.xpPoints,
    postureBaselineJson: user.postureBaselineJson,
    privacyConsent: privacyConsentStore.get(user.id),
  };
}

authRouter.post("/register", authRegisterLimiter, async (req, res) => {
  const body = registerSchema.parse(req.body);
  const normalizedEmail = body.email.trim().toLowerCase();
  const passwordHash = await bcrypt.hash(body.password, 10);

  // Tolak registrasi jika email sudah terdaftar agar akun existing tidak dapat ditimpa
  const existingByEmail = await prisma.user.findUnique({
    where: { email: normalizedEmail },
  });

  if (existingByEmail) {
    throw new AppError(
      409,
      "VALIDATION_ERROR",
      "Email sudah terdaftar. Silakan masuk menggunakan kata sandi Anda."
    );
  }

  // Tolak registrasi jika NIM sudah terdaftar agar NIM tersimpan selalu sama
  // dengan yang diinput user (verifikasi lupa password mencocokkan NIM asli).
  const trimmedNim = body.nim.trim();
  const existingByNim = await prisma.user.findUnique({
    where: { nim: trimmedNim },
  });
  if (existingByNim) {
    throw new AppError(
      409,
      "VALIDATION_ERROR",
      "NIM sudah terdaftar. Silakan masuk atau gunakan NIM lain."
    );
  }

  const user = await prisma.user.create({
    data: {
      name: body.name,
      nim: trimmedNim,
      email: normalizedEmail,
      passwordHash,
      department: body.department ?? "Teknik Informatika",
    },
  });

  const token = signAuthToken({ sub: user.id, email: user.email });
  sendSuccess(res, { token, user: sanitizeUser(user) }, 201);
});

authRouter.post("/login", authLoginLimiter, async (req, res) => {
  const body = loginSchema.parse(req.body);
  const normalizedEmail = body.email.trim().toLowerCase();
  const user = await prisma.user.findUnique({
    where: { email: normalizedEmail },
  });

  if (!user) {
    throw new AppError(401, "UNAUTHORIZED", "Email atau kata sandi salah.");
  }

  const isPasswordValid = await bcrypt.compare(body.password, user.passwordHash);
  if (!isPasswordValid) {
    throw new AppError(401, "UNAUTHORIZED", "Email atau kata sandi salah.");
  }

  const token = signAuthToken({ sub: user.id, email: user.email });
  sendSuccess(res, { token, user: sanitizeUser(user) });
});

authRouter.post("/demo", demoAuthLimiter, async (_req, res) => {
  const demoTemplate = await prisma.user.findUnique({
    where: { email: "demo@campusflow.id" },
  });
  if (!demoTemplate) {
    throw new AppError(
      404,
      "NOT_FOUND",
      "Akun demo belum tersedia. Jalankan `npm run prisma:seed` terlebih dahulu."
    );
  }

  const { user, demoSessionId } = await provisionIsolatedDemoUser(demoTemplate);
  const token = signAuthToken({
    sub: user.id,
    email: user.email,
    isDemo: true,
    demoSessionId,
  });
  sendSuccess(res, { token, user: sanitizeUser(user) });
});

authRouter.post("/forgot-password/verify", authResetLimiter, async (req, res) => {
  const body = forgotVerifySchema.parse(req.body);
  const normalizedEmail = body.email.trim().toLowerCase();
  const normalizedNim = body.nim.trim().toLowerCase();

  const user = await prisma.user.findUnique({
    where: { email: normalizedEmail },
  });

  if (user && (user.isDemo || normalizedEmail === "demo@campusflow.id")) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      "Akun demo tidak dapat direset password-nya. Gunakan tombol Masuk Cepat."
    );
  }

  if (!user || user.nim.trim().toLowerCase() !== normalizedNim) {
    throw new AppError(
      401,
      "UNAUTHORIZED",
      "Email dan NIM tidak cocok atau akun tidak ditemukan."
    );
  }

  const resetToken = jwt.sign(
    { sub: user.id, email: user.email, purpose: "password_reset" },
    env.JWT_SECRET,
    { expiresIn: "10m" }
  );

  sendSuccess(res, {
    verified: true,
    resetToken,
    email: user.email,
  });
});

authRouter.post("/reset-password", authResetLimiter, async (req, res) => {
  const body = resetPasswordSchema.parse(req.body);
  let decoded: { sub?: string; email?: string; purpose?: string };
  try {
    decoded = jwt.verify(body.resetToken, env.JWT_SECRET) as {
      sub?: string;
      email?: string;
      purpose?: string;
    };
  } catch {
    throw new AppError(
      401,
      "UNAUTHORIZED",
      "Sesi reset password tidak valid atau sudah kedaluwarsa. Ulangi verifikasi."
    );
  }

  if (!decoded?.sub || decoded.purpose !== "password_reset") {
    throw new AppError(401, "UNAUTHORIZED", "Token reset password tidak valid.");
  }

  const user = await prisma.user.findUnique({
    where: { id: decoded.sub },
    select: { id: true, isDemo: true, email: true },
  });
  if (!user || user.isDemo || user.email === "demo@campusflow.id") {
    throw new AppError(404, "NOT_FOUND", "Akun tidak ditemukan.");
  }

  const passwordHash = await bcrypt.hash(body.newPassword, 10);
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash },
  });

  sendSuccess(res, {
    reset: true,
    message: "Password berhasil diperbarui. Silakan masuk dengan password baru.",
  });
});

