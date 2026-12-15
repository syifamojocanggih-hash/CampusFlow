/**
 * Utilitas penyimpanan localStorage yang selalu di-scope per akun pengguna (`userId`),
 * sehingga data akun A tidak pernah terbaca atau tercampur ke akun B di perangkat yang sama.
 */

export function getStoredActiveUserId(): string | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem("cf_user_profile");
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { id?: string };
    return typeof parsed?.id === "string" && parsed.id.trim() ? parsed.id.trim() : null;
  } catch {
    return null;
  }
}

export function getUserScopedKey(baseKey: string, explicitUserId?: string | null): string {
  const cleanId =
    explicitUserId !== undefined
      ? explicitUserId?.trim() || null
      : getStoredActiveUserId();
  return cleanId ? `${baseKey}_${cleanId}` : baseKey;
}
