import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { AppError, sendError } from "../lib/response.ts";

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof AppError) {
    sendError(res, err.statusCode, err.code, err.message, err.details);
    return;
  }

  if (err instanceof ZodError) {
    sendError(res, 400, "VALIDATION_ERROR", "Data input tidak memenuhi format yang diharapkan.", {
      issues: err.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    });
    return;
  }

  // Multer upload errors (e.g. LIMIT_FILE_SIZE)
  if (
    typeof err === "object" &&
    err !== null &&
    "name" in err &&
    (err as { name?: string }).name === "MulterError"
  ) {
    const multerErr = err as { code?: string; message?: string };
    const msg =
      multerErr.code === "LIMIT_FILE_SIZE"
        ? "Ukuran file dokumen melebihi batas maksimal (10 MB)."
        : `Kesalahan unggah dokumen: ${multerErr.message || "File tidak valid"}`;
    sendError(res, 400, "VALIDATION_ERROR", msg);
    return;
  }

  // Prisma unique constraint violation (P2002)
  if (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: string }).code === "P2002"
  ) {
    sendError(res, 400, "VALIDATION_ERROR", "Data unik (email atau NIM) sudah terdaftar.");
    return;
  }

  // Express / body-parser JSON size limit (e.g. PayloadTooLargeError 413)
  if (
    typeof err === "object" &&
    err !== null &&
    ((err as { type?: string }).type === "entity.too.large" ||
      (err as { status?: number }).status === 413 ||
      (err as { statusCode?: number }).statusCode === 413)
  ) {
    sendError(res, 413, "VALIDATION_ERROR", "Ukuran payload JSON melebihi batas maksimal server.");
    return;
  }

  console.error("[CampusFlow API Error]", err);
  sendError(res, 500, "INTERNAL_ERROR", "Terjadi kesalahan pada server internal.");
}

