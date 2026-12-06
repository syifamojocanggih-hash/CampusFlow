import { Router, type Response, type NextFunction } from "express";
import { z } from "zod";
import {
  formatCalendarDateKey,
  getLocalDateKey,
  getLocalDayOfWeek,
  getLocalDayUtcRange,
  shiftDateKey,
  toCalendarDateOnly,
} from "../../../shared/date/localDate.ts";
import { prisma } from "../lib/prisma.ts";
import { sendSuccess } from "../lib/response.ts";
import { requireAuth, type AuthenticatedRequest } from "../middleware/auth.ts";
import { calculateBurnoutRiskIndex } from "../services/burnoutScoring.ts";
import { recalculateTodayBurnoutLog } from "../services/burnoutSync.ts";
import {
  buildUserCacheKey,
  DASHBOARD_CACHE_TTL_MS,
  invalidateUserReadCache,
  userReadCache,
} from "../services/cache.ts";
import { getUserTimeZone } from "../services/userTimeZone.ts";

export const burnoutRouter = Router();

burnoutRouter.use(requireAuth);

const calculateBurnoutPayloadSchema = z.object({
  logDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  totalScreenTimeMins: z.coerce.number().min(0).default(0),
  sleepHours: z.coerce.number().min(0).default(7.0),
});

/**
 * GET /api/v1/burnout/today
 * Mengambil ringkasan Burnout Risk Index hari ini secara dinamis & segar dari database
 * (otomatis menyinkronkan jadwal kuliah hari ini, active break, jam tidur, dan screen time).
 */
burnoutRouter.get("/today", async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const userId = req.user!.sub;
    const tz = await getUserTimeZone(userId);
    const todayKey = getLocalDateKey(new Date(), tz);
    const today = toCalendarDateOnly(todayKey, tz);

    const [recalculated, todayWellbeing] = await Promise.all([
      recalculateTodayBurnoutLog(userId, todayKey, tz),
      prisma.dailyWellbeingLog.findUnique({
        where: {
          userId_logDate: {
            userId,
            logDate: today,
          },
        },
      }),
    ]);

    return sendSuccess(res, {
      id: recalculated.fussionLogId,
      logDate: recalculated.logDate,
      totalScreenTimeMins: recalculated.totalScreenTimeMins,
      sleepHours: recalculated.sleepHours,
      academicLoadScore: recalculated.academicLoadScore,
      screenFatigueScore: recalculated.screenFatigueScore,
      recoveryScore: recalculated.recoveryScore,
      verifiedBreakCount: recalculated.verifiedBreakCount,
      burnoutIndex: recalculated.burnoutIndex,
      status: recalculated.status,
      floorApplied: recalculated.floorApplied,
      floorReason: recalculated.floorReason,
      isEstimated: !todayWellbeing,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * Handler bersama untuk menghitung dan menyimpan fusi harian (DailyFussionLog).
 */
async function handleCalculateBurnout(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const userId = req.user!.sub;
    const tz = await getUserTimeZone(userId);
    const parsed = calculateBurnoutPayloadSchema.parse(req.body);

    const dateStr = parsed.logDate
      ? formatCalendarDateKey(parsed.logDate, tz)
      : getLocalDateKey(new Date(), tz);
    const targetDate = toCalendarDateOnly(dateStr, tz);

    const dayOfWeek = getLocalDayOfWeek(dateStr, tz);
    const schedules = await prisma.academicSchedule.findMany({
      where: { userId, dayOfWeek },
    });

    const { startUtc: localDayStart, endUtc: localDayEnd } = getLocalDayUtcRange(dateStr, tz);

    const verifiedBreaks = await prisma.activeBreakSession.findMany({
      where: {
        userId,
        startTime: { gte: localDayStart, lt: localDayEnd },
        poseVerified: true,
      },
      select: { poseType: true },
    });
    const verifiedBreakCount = verifiedBreaks.length;
    const verifiedPoseTypes = verifiedBreaks.map((b) => b.poseType);

    const totalScreenHours = parsed.totalScreenTimeMins / 60.0;
    const calc = calculateBurnoutRiskIndex(
      schedules.map((s) => ({
        creditHours: s.creditHours,
        isPracticum: s.isPracticum,
        classType: s.classType,
        isExamWeek: s.isExamWeek,
        examDate: s.examDate,
      })),
      totalScreenHours,
      parsed.sleepHours,
      verifiedBreakCount,
      dateStr,
      tz,
      verifiedPoseTypes
    );

    const log = await prisma.dailyFussionLog.upsert({
      where: {
        userId_logDate: {
          userId,
          logDate: targetDate,
        },
      },
      update: {
        totalScreenTimeMins: parsed.totalScreenTimeMins,
        sleepHours: parsed.sleepHours,
        academicLoadScore: calc.academicLoadScore,
        screenFatigueScore: calc.screenFatigueScore,
        recoveryScore: calc.recoveryScore,
        verifiedBreakCount,
        burnoutIndex: calc.burnoutIndex,
        status: calc.status,
      },
      create: {
        userId,
        logDate: targetDate,
        totalScreenTimeMins: parsed.totalScreenTimeMins,
        sleepHours: parsed.sleepHours,
        academicLoadScore: calc.academicLoadScore,
        screenFatigueScore: calc.screenFatigueScore,
        recoveryScore: calc.recoveryScore,
        verifiedBreakCount,
        burnoutIndex: calc.burnoutIndex,
        status: calc.status,
      },
    });

    invalidateUserReadCache(userId);
    sendSuccess(res, {
      ...log,
      floorApplied: calc.floorApplied,
      floorReason: calc.floorReason,
    });
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/v1/burnout/calculate
 * Menghitung dan menyimpan fusi harian (DailyFussionLog).
 */
burnoutRouter.post("/calculate", handleCalculateBurnout);

/**
 * POST /api/v1/burnout/calculate-today
 * Alias kompatibel untuk menghitung dan menyimpan fusi harian.
 */
burnoutRouter.post("/calculate-today", handleCalculateBurnout);

/**
 * GET /api/v1/burnout/history?days=14
 * Mengambil riwayat tren Burnout Risk Index (DailyFussionLog) dalam rentang hari terakhir.
 */
burnoutRouter.get("/history", async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const userId = req.user!.sub;
    const tz = await getUserTimeZone(userId);
    const rawDays = Number(req.query.days ?? 14);
    const days = Number.isFinite(rawDays) ? Math.min(90, Math.max(1, Math.floor(rawDays))) : 14;
    const todayKey = getLocalDateKey(new Date(), tz);

    const cacheKey = buildUserCacheKey(userId, `burnout-history:${days}`, todayKey);
    const cached = userReadCache.get(cacheKey);
    if (cached) {
      return sendSuccess(res, cached);
    }

    const startDate = toCalendarDateOnly(shiftDateKey(todayKey, -(days - 1)), tz);

    const logs = await prisma.dailyFussionLog.findMany({
      where: {
        userId,
        logDate: { gte: startDate },
      },
      orderBy: { logDate: "asc" },
    });

    const items = logs.map((log) => ({
      id: log.id,
      logDate: formatCalendarDateKey(log.logDate, tz),
      totalScreenTimeMins: log.totalScreenTimeMins,
      sleepHours: log.sleepHours,
      academicLoadScore: log.academicLoadScore,
      screenFatigueScore: log.screenFatigueScore,
      recoveryScore: log.recoveryScore,
      verifiedBreakCount: log.verifiedBreakCount,
      burnoutIndex: log.burnoutIndex,
      status: log.status,
    }));

    const averageBurnoutIndex =
      items.length > 0
        ? Number(
            (items.reduce((sum, item) => sum + item.burnoutIndex, 0) / items.length).toFixed(2)
          )
        : 0;

    const peakBurnoutDay =
      items.length > 0
        ? items.reduce((max, item) => (item.burnoutIndex > max.burnoutIndex ? item : max), items[0])
        : null;

    const highRiskDaysCount = items.filter((item) => item.status === "HIGH").length;
    const totalVerifiedBreaks = items.reduce((sum, item) => sum + item.verifiedBreakCount, 0);

    const responsePayload = {
      days,
      count: items.length,
      summary: {
        averageBurnoutIndex,
        peakBurnoutDay: peakBurnoutDay
          ? {
              logDate: peakBurnoutDay.logDate,
              burnoutIndex: peakBurnoutDay.burnoutIndex,
              status: peakBurnoutDay.status,
            }
          : null,
        highRiskDaysCount,
        totalVerifiedBreaks,
      },
      items,
    };

    userReadCache.set(cacheKey, responsePayload, DASHBOARD_CACHE_TTL_MS);
    sendSuccess(res, responsePayload);
  } catch (error) {
    next(error);
  }
});
