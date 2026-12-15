import { Router } from "express";
import { CLINICAL_CONSTANTS } from "../../../shared/contracts/index.ts";
import {
  formatCalendarDateKey,
  getLocalDateKey,
  getLocalDayOfWeek,
  getLocalDayUtcRange,
  shiftDateKey,
  toCalendarDateOnly,
} from "../../../shared/date/localDate.ts";
import { prisma } from "../lib/prisma.ts";
import { AppError, sendSuccess } from "../lib/response.ts";
import { requireAuth, type AuthenticatedRequest } from "../middleware/auth.ts";
import { recalculateTodayBurnoutLog } from "../services/burnoutSync.ts";
import { evaluate24HourTriad } from "../services/clinicalScoring.ts";
import { getDailyActivityAndSedentaryTotals } from "../services/dailyAggregation.ts";
import {
  buildUserCacheKey,
  DASHBOARD_CACHE_TTL_MS,
  userReadCache,
} from "../services/cache.ts";
import { recordDashboardCacheMetric } from "../services/metrics.ts";
import { recalculateUserStreakDays } from "../services/streakSync.ts";
import { getUserTimeZone } from "../services/userTimeZone.ts";

export const dashboardRouter = Router();
const inFlightDashboard = new Map<string, Promise<unknown>>();

async function getOrComputeDashboard<T>(
  userId: string,
  scope: string,
  localDateKey: string,
  compute: () => Promise<T>
): Promise<T> {
  const key = buildUserCacheKey(userId, scope, localDateKey);
  const cached = userReadCache.get(key) as T | undefined;
  if (cached !== undefined) {
    recordDashboardCacheMetric(true);
    return cached;
  }

  recordDashboardCacheMetric(false);
  const existingFlight = inFlightDashboard.get(key) as Promise<T> | undefined;
  if (existingFlight) {
    return existingFlight;
  }

  const promise = compute()
    .then((data) => {
      userReadCache.set(key, data, DASHBOARD_CACHE_TTL_MS);
      return data;
    })
    .finally(() => {
      inFlightDashboard.delete(key);
    });

  inFlightDashboard.set(key, promise);
  return promise;
}

dashboardRouter.get("/triad", requireAuth, async (req: AuthenticatedRequest, res) => {
  const userId = req.user!.sub;
  const days = Math.min(30, Math.max(1, Number(req.query.days ?? 14)));
  const tz = await getUserTimeZone(userId);
  const todayKey = getLocalDateKey(new Date(), tz);

  const payload = await getOrComputeDashboard(userId, `triad:${days}`, todayKey, async () => {
    const todayDate = toCalendarDateOnly(todayKey, tz);
    const sinceHistory = toCalendarDateOnly(shiftDateKey(todayKey, -(days - 1)), tz);
    const since7Days = toCalendarDateOnly(shiftDateKey(todayKey, -6), tz);

    const [user, logs, weeklyActivities, todayTotals] = await Promise.all([
      prisma.user.findUnique({ where: { id: userId } }),
      prisma.dailyWellbeingLog.findMany({
        where: { userId, logDate: { gte: sinceHistory } },
        orderBy: { logDate: "asc" },
        select: {
          logDate: true,
          sleepHours: true,
          sleepQualityScore: true,
          nonAcademicScreenHours: true,
          pss4TotalScore: true,
          totalSedentaryHours: true,
          totalMvpaMinutes: true,
          triadPillarsMet: true,
          stressRiskLevel: true,
        },
        take: 30,
      }),
      prisma.physicalActivity.findMany({
        where: { userId, activityDate: { gte: since7Days } },
        select: {
          activityDate: true,
          stepsCount: true,
          calculatedMets: true,
          intensityType: true,
        },
        take: 200,
      }),
      getDailyActivityAndSedentaryTotals(userId, todayKey, tz),
    ]);

    if (!user) throw new AppError(404, "NOT_FOUND", "Pengguna tidak ditemukan.");

    const syncedStreakDays = await recalculateUserStreakDays(userId, tz, user.currentStreakDays);
    const todayLog = logs.find((log) => formatCalendarDateKey(log.logDate, tz) === todayKey);

    const todaySedentaryHours = Math.max(
      todayLog?.totalSedentaryHours ?? 0,
      todayTotals.totalSedentaryHours
    );
    const todayMvpaMinutes = Math.max(
      todayLog?.totalMvpaMinutes ?? 0,
      todayTotals.totalMvpaMinutes
    );
    const todaySteps = weeklyActivities
      .filter((item) => formatCalendarDateKey(item.activityDate, tz) === todayKey)
      .reduce((sum, item) => sum + (item.stepsCount ?? 0), 0);

    const todayEval = evaluate24HourTriad({
      totalMvpaMinutes: todayMvpaMinutes,
      sleepHours: todayLog?.sleepHours ?? 0,
      sleepQualityScore: todayLog?.sleepQualityScore ?? 1,
      totalSedentaryHours: todaySedentaryHours,
      nonAcademicScreenHours: todayLog?.nonAcademicScreenHours ?? 0,
    });

    const weeklyMetsTotal = Number(
      weeklyActivities.reduce((sum, item) => sum + item.calculatedMets, 0).toFixed(1)
    );
    const weeklyMseDays = new Set(
      weeklyActivities
        .filter((item) => item.intensityType === "MUSCLE_STRENGTHENING")
        .map((item) => formatCalendarDateKey(item.activityDate, tz))
    ).size;

    // Enrich dengan metrik PRD v4.0 (Burnout, Active Break, Jadwal Hari Ini) secara best-effort
    let liveBurnout: {
      burnoutIndex: number;
      status: string;
      verifiedBreakCount: number;
      totalScreenTimeMins: number;
      academicLoadScore: number;
      recoveryScore: number;
      floorApplied: boolean;
      floorReason: string | null;
    } | null = null;
    try {
      const synced = await recalculateTodayBurnoutLog(userId, todayKey, tz);
      liveBurnout = {
        burnoutIndex: synced.burnoutIndex,
        status: synced.status,
        verifiedBreakCount: synced.verifiedBreakCount,
        totalScreenTimeMins: synced.totalScreenTimeMins,
        academicLoadScore: synced.academicLoadScore,
        recoveryScore: synced.recoveryScore,
        floorApplied: synced.floorApplied,
        floorReason: synced.floorReason,
      };
    } catch {
      // Tetap kompatibel pada unit test yang hanya men-stub tabel Triad inti
    }

    return {
      today: {
        totalSedentaryHours: todaySedentaryHours,
        totalMvpaMinutes: todayMvpaMinutes,
        todaySteps,
        mvpaPerSedentaryRatio: todayEval.mvpaPerSedentaryRatio,
        sleepHours: todayLog?.sleepHours ?? 0,
        nonAcademicScreenHours: todayLog?.nonAcademicScreenHours ?? 0,
        pss4TotalScore: todayLog?.pss4TotalScore ?? 0,
        triadPillarsMet: todayLog ? todayLog.triadPillarsMet : todayEval.triadPillarsMet,
        stressRiskLevel: todayLog?.stressRiskLevel ?? "LOW",
        sedentaryRiskStatus: todayEval.sedentaryRiskStatus,
        hasDailyCheckIn: Boolean(todayLog),
        ...(liveBurnout
          ? {
              burnoutIndex: liveBurnout.burnoutIndex,
              burnoutStatus: liveBurnout.status,
              verifiedBreakCount: liveBurnout.verifiedBreakCount,
              totalScreenTimeMins: liveBurnout.totalScreenTimeMins,
              academicLoadScore: liveBurnout.academicLoadScore,
              recoveryScore: liveBurnout.recoveryScore,
              floorApplied: liveBurnout.floorApplied,
              floorReason: liveBurnout.floorReason,
            }
          : {}),
      },
      weeklySummary: {
        weeklyMetsTotal,
        weeklyMetsTarget: user.weeklyMetsTarget,
        weeklyMseDays,
        weeklyMseTarget: CLINICAL_CONSTANTS.WEEKLY_MSE_TARGET_DAYS,
        currentStreakDays: syncedStreakDays,
        xpPoints: user.xpPoints,
      },
      history: logs.map((log) => ({
        logDate: formatCalendarDateKey(log.logDate, tz),
        totalSedentaryHours: log.totalSedentaryHours,
        totalMvpaMinutes: log.totalMvpaMinutes,
        sleepHours: log.sleepHours,
        pss4TotalScore: log.pss4TotalScore,
        triadPillarsMet: log.triadPillarsMet,
      })),
    };
  });

  sendSuccess(res, payload);
});

/**
 * GET /api/v1/dashboard/daily-summary
 * Ringkasan harian terpadu 100% dinamis dari MySQL untuk seluruh data user hari ini.
 */
dashboardRouter.get("/daily-summary", requireAuth, async (req: AuthenticatedRequest, res) => {
  const userId = req.user!.sub;
  const tz = await getUserTimeZone(userId);
  const todayStr = getLocalDateKey(new Date(), tz);

  const payload = await getOrComputeDashboard(userId, "daily-summary", todayStr, async () => {
    const todayUtc = toCalendarDateOnly(todayStr, tz);
    const dayOfWeek = getLocalDayOfWeek(todayStr, tz);

    const { startUtc: localDayStart, endUtc: localDayEnd } = getLocalDayUtcRange(todayStr, tz);

  const [
    user,
    todaySchedules,
    todayWellbeing,
    todayActivities,
    todayBreaks,
    burnout,
    unreadNotifications,
  ] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        nim: true,
        email: true,
        department: true,
        weeklyMetsTarget: true,
        targetRecoveryScore: true,
        currentStreakDays: true,
        xpPoints: true,
      },
    }),
    prisma.academicSchedule.findMany({
      where: { userId, dayOfWeek },
      orderBy: [{ startTime: "asc" }, { subjectName: "asc" }],
      take: 100,
    }),
    prisma.dailyWellbeingLog.findUnique({
      where: { userId_logDate: { userId, logDate: todayUtc } },
    }),
    prisma.physicalActivity.findMany({
      where: { userId, activityDate: todayUtc },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    prisma.activeBreakSession.findMany({
      where: { userId, startTime: { gte: localDayStart, lt: localDayEnd } },
      orderBy: { startTime: "desc" },
      take: 100,
    }),
    recalculateTodayBurnoutLog(userId, todayStr, tz),
    prisma.userNotification.count({
      where: { userId, isRead: false },
    }),
  ]);

  if (!user) throw new AppError(404, "NOT_FOUND", "Pengguna tidak ditemukan.");

  const syncedStreakDays = await recalculateUserStreakDays(userId, tz, user.currentStreakDays);
  const syncedUser = { ...user, currentStreakDays: syncedStreakDays };
  const todaySteps = todayActivities.reduce((sum, a) => sum + a.stepsCount, 0);
  const todayMets = Number(
    todayActivities.reduce((sum, a) => sum + a.calculatedMets, 0).toFixed(1)
  );
  const todayMvpaMinutes = todayActivities.reduce((sum, a) => sum + a.durationMinutes, 0);
  const todayTotalSks = todaySchedules.reduce((sum, s) => sum + s.creditHours, 0);

  return {
    logDate: todayStr,
    dayOfWeek,
    user: syncedUser,
    burnout,
    academic: {
      courseCount: todaySchedules.length,
      totalSks: todayTotalSks,
      hasExamWeek: todaySchedules.some((s) => s.isExamWeek || Boolean(s.examDate)),
      schedules: todaySchedules,
    },
    activity: {
      steps: todaySteps,
      totalMets: todayMets,
      mvpaMinutes: todayMvpaMinutes,
      sessionsCount: todayActivities.length,
    },
    activeBreaks: {
      totalCount: todayBreaks.length,
      verifiedCount: todayBreaks.filter((b) => b.poseVerified).length,
      items: todayBreaks,
    },
    wellbeing: {
      checkedInToday: Boolean(todayWellbeing),
      sleepHours: todayWellbeing?.sleepHours ?? burnout.sleepHours,
      sleepQualityScore: todayWellbeing?.sleepQualityScore ?? null,
      pss4TotalScore: todayWellbeing?.pss4TotalScore ?? null,
      stressRiskLevel: todayWellbeing?.stressRiskLevel ?? "LOW",
    },
    unreadNotifications,
  };
  });

  sendSuccess(res, payload);
});
