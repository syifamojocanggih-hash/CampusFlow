import { resolveTimeZone } from "../../../shared/date/localDate.ts";
import { env } from "../config/env.ts";
import { prisma } from "../lib/prisma.ts";

/** Mengembalikan zona waktu default server dari env (`APP_TIMEZONE`, default `Asia/Jakarta`). */
export function getDefaultAppTimeZone(): string {
  return resolveTimeZone(env.APP_TIMEZONE);
}

/**
 * Membaca preferensi zona waktu dari profil user jika tersedia,
 * dengan fallback aman ke `APP_TIMEZONE` agar tetap kompatibel di unit test terisolasi.
 */
export async function getUserTimeZone(
  userId?: string,
  explicitTimeZone?: string | null
): Promise<string> {
  if (explicitTimeZone && explicitTimeZone.trim()) {
    return resolveTimeZone(explicitTimeZone);
  }
  const fallback = getDefaultAppTimeZone();
  if (!userId || typeof prisma.user?.findUnique !== "function") {
    return fallback;
  }
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { timezone: true },
    });
    return resolveTimeZone(user?.timezone ?? fallback);
  } catch {
    return fallback;
  }
}
