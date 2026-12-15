import {
  formatCalendarDateKey,
  getLocalDateKey,
  shiftDateKey,
} from "../../../shared/date/localDate.ts";
import { prisma } from "../lib/prisma.ts";

/**
 * Menghitung streak hari aktif berturut-turut untuk satu user dari seluruh log kesehatan nyata
 * (Check-in Wellbeing/Tidur, Active Break terverifikasi, dan Aktivitas Fisik)
 * agar angka streak pada Dashboard/Riwayat dan Mimi Pet selalu sinkron.
 */
export async function recalculateUserStreakDays(
  userId: string,
  timeZone: string,
  fallbackStreak = 0
): Promise<number> {
  try {
    const [wellbeingRows, breakRows, activityRows] = await Promise.all([
      prisma.dailyWellbeingLog
        .findMany({
          where: { userId },
          select: { logDate: true },
          orderBy: { logDate: "desc" },
          take: 60,
        })
        .catch(() => []),
      prisma.activeBreakSession
        .findMany({
          where: { userId, poseVerified: true },
          select: { startTime: true },
          orderBy: { startTime: "desc" },
          take: 120,
        })
        .catch(() => []),
      prisma.physicalActivity
        .findMany({
          where: { userId },
          select: { activityDate: true },
          orderBy: { activityDate: "desc" },
          take: 120,
        })
        .catch(() => []),
    ]);

    const activeDateKeys = new Set<string>();
    for (const row of wellbeingRows) {
      if (row?.logDate) activeDateKeys.add(formatCalendarDateKey(row.logDate, timeZone));
    }
    for (const row of breakRows) {
      if (row?.startTime) activeDateKeys.add(getLocalDateKey(row.startTime, timeZone));
    }
    for (const row of activityRows) {
      if (row?.activityDate) activeDateKeys.add(formatCalendarDateKey(row.activityDate, timeZone));
    }

    const todayKey = getLocalDateKey(new Date(), timeZone);
    const yesterdayKey = shiftDateKey(todayKey, -1);

    let cursorKey: string | null = activeDateKeys.has(todayKey)
      ? todayKey
      : activeDateKeys.has(yesterdayKey)
      ? yesterdayKey
      : null;

    let streak = 0;
    while (cursorKey && activeDateKeys.has(cursorKey)) {
      streak += 1;
      cursorKey = shiftDateKey(cursorKey, -1);
    }

    if (streak !== fallbackStreak) {
      await prisma.user
        .update({
          where: { id: userId },
          data: { currentStreakDays: streak },
        })
        .catch(() => {});
    }

    return streak;
  } catch {
    return fallbackStreak;
  }
}
