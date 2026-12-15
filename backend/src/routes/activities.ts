import { Router } from "express";
import { z } from "zod";
import { CLINICAL_CONSTANTS } from "../../../shared/contracts/index.ts";
import {
  formatCalendarDateKey,
  getLocalDateKey,
  shiftDateKey,
  toCalendarDateOnly,
} from "../../../shared/date/localDate.ts";
import { prisma } from "../lib/prisma.ts";
import { AppError, sendSuccess } from "../lib/response.ts";
import { requireAuth, type AuthenticatedRequest } from "../middleware/auth.ts";
import { calculateActivityMets } from "../services/clinicalScoring.ts";
import { invalidateUserReadCache } from "../services/cache.ts";
import { syncDailyWellbeingAggregates } from "../services/dailyAggregation.ts";
import { recalculateUserStreakDays } from "../services/streakSync.ts";
import { getUserTimeZone } from "../services/userTimeZone.ts";

export const activitiesRouter = Router();

const createActivitySchema = z.object({
  activityDate: z.string().min(10),
  intensityType: z.enum([
    "WALKING",
    "MODERATE",
    "VIGOROUS",
    "MUSCLE_STRENGTHENING",
    "ACUTE_AEROBIC_RELIEF",
  ]),
  durationMinutes: z.number().int().min(1).max(600),
  stepsCount: z.number().int().min(0).default(0),
  avgCadenceSpm: z.number().int().min(0).max(300).default(0),
  source: z.enum(["WEB_SENSOR_API", "POSE_CAMERA_AI", "MANUAL_LOG"]).default("WEB_SENSOR_API"),
  notes: z.string().max(255).optional(),
});

const MODE_METS_RATES: Record<string, { mets: number; maxEquivalentPerMin: number; maxCadence: number }> = {
  WALKING: { mets: 3.3, maxEquivalentPerMin: 160, maxCadence: 145 },
  STAIR_CLIMBING: { mets: 8.0, maxEquivalentPerMin: 240, maxCadence: 130 },
  CYCLING: { mets: 6.8, maxEquivalentPerMin: 220, maxCadence: 140 },
  JOGGING: { mets: 8.0, maxEquivalentPerMin: 340, maxCadence: 225 },
  ACTIVE_WORKOUT: { mets: 5.0, maxEquivalentPerMin: 180, maxCadence: 120 },
};

activitiesRouter.post("/", requireAuth, async (req: AuthenticatedRequest, res) => {
  const body = createActivitySchema.parse(req.body);
  const modeMatch = body.notes?.match(/\[MODE:([A-Z_]+)\]/);
  const activityMode = modeMatch?.[1];
  const modeRule = activityMode ? MODE_METS_RATES[activityMode] : undefined;

  // Validasi biomekanik per mode aktivitas (mencegah spike kocokan / konversi tidak masuk akal)
  if (modeRule && body.source === "WEB_SENSOR_API") {
    if (body.avgCadenceSpm > modeRule.maxCadence) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        `Ritme ${body.avgCadenceSpm}/mnt melebihi batas wajar untuk aktivitas ${activityMode}.`
      );
    }
    const maxAllowedSteps = Math.max(150, body.durationMinutes * modeRule.maxEquivalentPerMin);
    if (body.stepsCount > maxAllowedSteps) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        `Jumlah langkah konversi (${body.stepsCount}) tidak sesuai dengan durasi ${body.durationMinutes} menit pada mode ${activityMode}.`
      );
    }
  }

  const userId = req.user!.sub;
  const tz = await getUserTimeZone(userId);
  const activityDateKey = formatCalendarDateKey(body.activityDate, tz);
  const activityDate = toCalendarDateOnly(activityDateKey, tz);
  const calculatedMets = modeRule
    ? Number((modeRule.mets * body.durationMinutes).toFixed(1))
    : calculateActivityMets(body.intensityType, body.durationMinutes);

  const activity = await prisma.physicalActivity.create({
    data: {
      userId,
      activityDate,
      intensityType: body.intensityType,
      durationMinutes: body.durationMinutes,
      stepsCount: body.stepsCount,
      avgCadenceSpm: body.avgCadenceSpm,
      calculatedMets,
      source: body.source,
      notes: body.notes,
    },
  });

  await prisma.user.update({
    where: { id: userId },
    data: { xpPoints: { increment: 20 } },
  });

  await syncDailyWellbeingAggregates(userId, activityDateKey, tz);
  await recalculateUserStreakDays(userId, tz);
  invalidateUserReadCache(userId);
  sendSuccess(res, activity, 201);
});

activitiesRouter.get("/", requireAuth, async (req: AuthenticatedRequest, res) => {
  const userId = req.user!.sub;
  const tz = await getUserTimeZone(userId);
  const rawDays = Number(req.query.days ?? 7);
  const days = Number.isFinite(rawDays) ? Math.min(30, Math.max(1, Math.floor(rawDays))) : 7;
  const rawLimit = Number(req.query.limit ?? 150);
  const limit = Number.isFinite(rawLimit) ? Math.min(200, Math.max(1, Math.floor(rawLimit))) : 150;
  const sinceKey = shiftDateKey(getLocalDateKey(new Date(), tz), -(days - 1));
  const since = toCalendarDateOnly(sinceKey, tz);

  const [activities, user] = await Promise.all([
    prisma.physicalActivity.findMany({
      where: { userId, activityDate: { gte: since } },
      orderBy: [{ activityDate: "desc" }, { createdAt: "desc" }],
      take: limit,
    }),
    prisma.user.findUnique({
      where: { id: userId },
      select: { weeklyMetsTarget: true },
    }),
  ]);

  const totalMets = Number(
    activities.reduce((sum, item) => sum + item.calculatedMets, 0).toFixed(1)
  );
  const totalSteps = activities.reduce((sum, item) => sum + item.stepsCount, 0);
  const mseDaysSet = new Set(
    activities
      .filter((item) => item.intensityType === "MUSCLE_STRENGTHENING")
      .map((item) => formatCalendarDateKey(item.activityDate, tz))
  );

  sendSuccess(res, {
    items: activities,
    summary: {
      totalMets,
      totalSteps,
      weeklyMetsTarget: user?.weeklyMetsTarget ?? CLINICAL_CONSTANTS.WEEKLY_TOTAL_METS_TARGET,
      mseDaysCount: mseDaysSet.size,
      weeklyMseTarget: CLINICAL_CONSTANTS.WEEKLY_MSE_TARGET_DAYS,
    },
  });
});

