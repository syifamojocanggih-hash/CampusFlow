import { AppError } from "../lib/response.ts";

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

function isPdfMagic(buf: Buffer): boolean {
  return buf.length >= 5 && buf.subarray(0, 5).toString("ascii") === "%PDF-";
}

function isPngMagic(buf: Buffer): boolean {
  return (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  );
}

function isJpegMagic(buf: Buffer): boolean {
  return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

function isWebpMagic(buf: Buffer): boolean {
  return (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  );
}

function isPlainTextBuffer(buf: Buffer): boolean {
  const sample = buf.subarray(0, Math.min(buf.length, 4096));
  for (let i = 0; i < sample.length; i++) {
    if (sample[i] === 0x00) return false; // Null byte indicates binary payload
  }
  return true;
}

/**
 * Validasi magic bytes & ukuran file upload KRS agar spoofing MIME/ekstensi ditolak sebelum diproses.
 */
export function validateUploadedFileMagicBytes(
  buffer: Buffer,
  options: { mimeType?: string; filename?: string; allowImages?: boolean } = {}
): void {
  if (!buffer || buffer.length === 0) {
    throw new AppError(400, "VALIDATION_ERROR", "File upload kosong atau tidak valid.");
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    throw new AppError(400, "VALIDATION_ERROR", "Ukuran file melebihi batas maksimal 10 MB.");
  }

  const mime = (options.mimeType || "").toLowerCase();
  const name = (options.filename || "").toLowerCase();
  const allowImages = Boolean(options.allowImages);

  const expectsPdf = mime === "application/pdf" || name.endsWith(".pdf");
  const expectsImage =
    allowImages &&
    (mime.startsWith("image/") ||
      name.endsWith(".png") ||
      name.endsWith(".jpg") ||
      name.endsWith(".jpeg") ||
      name.endsWith(".webp"));
  const expectsText = mime.startsWith("text/") || name.endsWith(".txt") || name.endsWith(".csv");

  if (expectsPdf) {
    if (!isPdfMagic(buffer)) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Header file tidak sesuai format PDF yang valid (%PDF-)."
      );
    }
    return;
  }

  if (expectsImage) {
    if (!isPngMagic(buffer) && !isJpegMagic(buffer) && !isWebpMagic(buffer)) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Header gambar tidak valid (hanya mendukung PNG, JPEG, atau WEBP)."
      );
    }
    return;
  }

  if (expectsText) {
    if (!isPlainTextBuffer(buffer)) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "File teks terdeteksi mengandung data biner yang tidak valid."
      );
    }
    return;
  }

  // Fallback untuk application/octet-stream: tetap wajib cocok salah satu magic bytes yang diizinkan
  const validAny =
    isPdfMagic(buffer) ||
    (allowImages && (isPngMagic(buffer) || isJpegMagic(buffer) || isWebpMagic(buffer)));
  if (!validAny) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      "Format biner file tidak dikenali atau tidak diizinkan."
    );
  }
}

/**
 * Sanitasi teks dokumen sebelum dimasukkan ke prompt LLM untuk mencegah prompt injection & control chars.
 */
export function sanitizeDocumentTextForPrompt(rawText: string, maxChars = 5000): string {
  return (rawText || "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, " ")
    .replace(/<\/?krs_document_data>/gi, "")
    .slice(0, maxChars)
    .trim();
}

/**
 * Membungkus proses async (mis. pdf-parse) dengan timeout agar PDF rusak tidak menggantung server.
 */
export async function withParseTimeout<T>(
  promise: Promise<T>,
  timeoutMs = 10_000,
  timeoutMessage = "Proses pembacaan PDF melebihi batas waktu."
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Lazy-load `pdf-parse` dengan polyfill minimal DOMMatrix/ImageData/Path2D agar
 * runtime serverless (mis. Vercel tanpa `@napi-rs/canvas`) tidak crash saat startup.
 */
export async function loadPdfParse(): Promise<typeof import("pdf-parse").PDFParse> {
  const g = globalThis as Record<string, unknown>;
  if (typeof g.DOMMatrix === "undefined") {
    g.DOMMatrix = class DOMMatrixPolyfill {
      a = 1;
      b = 0;
      c = 0;
      d = 1;
      e = 0;
      f = 0;
      is2D = true;
      isIdentity = true;
      constructor(_init?: string | number[]) {}
    };
  }
  if (typeof g.ImageData === "undefined") {
    g.ImageData = class ImageDataPolyfill {};
  }
  if (typeof g.Path2D === "undefined") {
    g.Path2D = class Path2DPolyfill {};
  }
  const mod = await import("pdf-parse");
  return mod.PDFParse;
}
