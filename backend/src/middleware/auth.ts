import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env.ts";
import { prisma } from "../lib/prisma.ts";
import { AppError } from "../lib/response.ts";

export interface AuthJwtPayload {
  sub: string;
  email: string;
  isDemo?: boolean;
  demoSessionId?: string;
  purpose?: "auth" | "password_reset";
}

export interface AuthenticatedRequest extends Request {
  user?: AuthJwtPayload;
}

export function signAuthToken(payload: AuthJwtPayload): string {
  return jwt.sign(payload, env.JWT_SECRET, { expiresIn: "7d" });
}

export async function requireAuth(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
): Promise<void> {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    throw new AppError(401, "UNAUTHORIZED", "Token autentikasi Bearer diperlukan.");
  }

  const token = header.slice(7).trim();
  try {
    const decoded = jwt.verify(token, env.JWT_SECRET) as AuthJwtPayload;
    if (!decoded?.sub || decoded.purpose === "password_reset") {
      throw new AppError(401, "UNAUTHORIZED", "Payload token tidak valid.");
    }
    if (typeof prisma.user?.findUnique === "function") {
      const existingUser = await prisma.user.findUnique({
        where: { id: decoded.sub },
        select: { id: true },
      });
      if (!existingUser) {
        throw new AppError(
          401,
          "UNAUTHORIZED",
          "Sesi akun tidak ditemukan atau sudah kedaluwarsa. Silakan login ulang."
        );
      }
    }
    req.user = decoded;
    next();
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(401, "UNAUTHORIZED", "Token tidak valid atau sudah kedaluwarsa.");
  }
}

/**
 * Middleware opsional: mengisi req.user jika header Bearer JWT valid,
 * namun tetap melanjutkan request jika tidak ada token.
 */
export async function optionalAuth(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
): Promise<void> {
  const header = req.headers.authorization;
  if (header?.startsWith("Bearer ")) {
    const token = header.slice(7).trim();
    try {
      const decoded = jwt.verify(token, env.JWT_SECRET) as AuthJwtPayload;
      if (decoded?.sub && decoded.purpose !== "password_reset") {
        if (typeof prisma.user?.findUnique === "function") {
          const existingUser = await prisma.user.findUnique({
            where: { id: decoded.sub },
            select: { id: true },
          });
          if (existingUser) {
            req.user = decoded;
          }
        } else {
          req.user = decoded;
        }
      }
    } catch {
      // Abaikan token tidak valid untuk rute opsional
    }
  }
  next();
}

