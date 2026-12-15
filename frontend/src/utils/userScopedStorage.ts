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

/**
 * Menyelaraskan nilai streak antara backend (HistoryView) dan bonus misi harian Mimi Pet
 * sehingga keduanya selalu menampilkan angka yang sama persis.
 */
export function resolveEffectiveStreakDays(
  backendStreak: number,
  todayDateKey: string,
  explicitUserId?: string | null
): number {
  const safeBackend = Math.max(0, Math.floor(Number(backendStreak) || 0));
  if (typeof localStorage === "undefined") return safeBackend;
  try {
    const raw = localStorage.getItem(
      getUserScopedKey("campusflow_mimi_pet_state", explicitUserId)
    );
    if (!raw) return safeBackend;
    const parsed = JSON.parse(raw) as {
      streak?: number;
      streakBoostDate?: string | null;
      todayCountedInBackend?: boolean;
      questsDone?: unknown[];
    };
    const allQuestsDone =
      Array.isArray(parsed?.questsDone) &&
      parsed.questsDone.length === 3 &&
      parsed.questsDone.every(Boolean);
    if (
      !parsed?.todayCountedInBackend &&
      parsed?.streakBoostDate === todayDateKey &&
      allQuestsDone
    ) {
      return safeBackend + 1;
    }
  } catch {
    // Abaikan storage rusak
  }
  return safeBackend;
}
