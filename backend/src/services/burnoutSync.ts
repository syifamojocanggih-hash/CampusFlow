import { BURNOUT_CONSTANTS } from "../../../shared/contracts/index.ts";
import {
  formatCalendarDateKey,
  getLocalDayOfWeek,
  getLocalDayUtcRange,
  toCalendarDateOnly,
} from "../../../shared/date/localDate.ts";
import { prisma } from "../lib/prisma.ts";
import { calculateBurnoutRiskIndex } from "./burnoutScoring.ts";
import { getDefaultAppTimeZone, getUserTimeZone } from "./userTimeZone.ts";

export interface RecalculatedBurnoutSummary {
  fussionLogId: string;
  logDate: string;
  dayOfWeek: number;
  totalScreenTimeMins: number;
  sleepHours: number;
  academicLoadScore: number;
  screenFatigueScore: number;
  recoveryScore: number;
  verifiedBreakCount: number;
  burnoutIndex: number;
  status: "LOW" | "MODERATE" | "HIGH";
  floorApplied: boolean;
  floorReason: string | null;
}

/**
 * Mengonversi tanggal atau instant ke UTC midnight kalender lokal user (00:00:00.000Z)
 * untuk penyimpanan di kolom MySQL `@db.Date` agar bebas bug UTC vs server-local TZ.
 */
export function toUtcDateOnly(
  input?: Date | string,
  timeZone: string = getDefaultAppTimeZone()
): Date {
  return toCalendarDateOnly(input, timeZone);
}

/**
 * Menghitung ulang dan menyinkronkan DailyFussionLog hari ini secara otomatis.
 * Dipanggil ketika jadwal kuliah (AcademicSchedule) berubah atau sesi Active Break baru terverifikasi.
 */
export async function recalculateTodayBurnoutLog(
  userId: string,
  referenceDate: Date | string = new Date(),
  explicitTimeZone?: string
): Promise<RecalculatedBurnoutSummary> {
  const tz = await getUserTimeZone(userId, explicitTimeZone);
  const targetDate = toCalendarDateOnly(referenceDate, tz);
  const dateStr = formatCalendarDateKey(targetDate, tz);

  // Rentang waktu sesi Active Break dalam hari kalender lokal user (UTC instant)
  const { startUtc: localDayStart, endUtc: localDayEnd } = getLocalDayUtcRange(dateStr, tz);

  const dayOfWeek = getLocalDayOfWeek(dateStr, tz);

  const [todaySchedules, verifiedBreaks, existingLog, wellbeingLog] = await Promise.all([
    prisma.academicSchedule.findMany({
      where: { userId, dayOfWeek },
    }),
    prisma.activeBreakSession.findMany({
      where: {
        userId,
        startTime: { gte: localDayStart, lt: localDayEnd },
        poseVerified: true,
      },
      select: { poseType: true },
    }),
    prisma.dailyFussionLog.findUnique({
      where: {
        userId_logDate: {
          userId,
          logDate: targetDate,
        },
      },
    }),
    prisma.dailyWellbeingLog.findUnique({
      where: {
        userId_logDate: {
          userId,
          logDate: targetDate,
        },
      },
    }),
  ]);

  const verifiedBreakCount = verifiedBreaks.length;
  const verifiedPoseTypes = verifiedBreaks.map((b) => b.poseType);

  const totalScreenTimeMins = existingLog?.totalScreenTimeMins ?? 0;
  const totalScreenHours = totalScreenTimeMins / 60.0;
  const sleepHours =
    wellbeingLog?.sleepHours ??
    existingLog?.sleepHours ??
    BURNOUT_CONSTANTS.DEFAULT_MISSING_SLEEP_HOURS;

  const calc = calculateBurnoutRiskIndex(
    todaySchedules.map((s) => ({
      creditHours: s.creditHours,
      isPracticum: s.isPracticum,
      classType: s.classType,
      isExamWeek: s.isExamWeek,
      examDate: s.examDate,
    })),
    totalScreenHours,
    sleepHours,
    verifiedBreakCount,
    dateStr,
    tz,
    verifiedPoseTypes
  );

  let updatedLog;
  try {
    updatedLog = await prisma.dailyFussionLog.upsert({
      where: {
        userId_logDate: {
          userId,
          logDate: targetDate,
        },
      },
      update: {
        sleepHours,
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
        totalScreenTimeMins,
        sleepHours,
        academicLoadScore: calc.academicLoadScore,
        screenFatigueScore: calc.screenFatigueScore,
        recoveryScore: calc.recoveryScore,
        verifiedBreakCount,
        burnoutIndex: calc.burnoutIndex,
        status: calc.status,
      },
    });
  } catch (err: any) {
    // Handle race condition P2002 saat request paralel membuat baris hari yang sama bersamaan
    if (err?.code === "P2002") {
      updatedLog = await prisma.dailyFussionLog.update({
        where: {
          userId_logDate: {
            userId,
            logDate: targetDate,
          },
        },
        data: {
          sleepHours,
          academicLoadScore: calc.academicLoadScore,
          screenFatigueScore: calc.screenFatigueScore,
          recoveryScore: calc.recoveryScore,
          verifiedBreakCount,
          burnoutIndex: calc.burnoutIndex,
          status: calc.status,
        },
      });
    } else {
      throw err;
    }
  }

  return {
    fussionLogId: updatedLog.id,
    logDate: dateStr,
    dayOfWeek,
    totalScreenTimeMins,
    sleepHours,
    academicLoadScore: calc.academicLoadScore,
    screenFatigueScore: calc.screenFatigueScore,
    recoveryScore: calc.recoveryScore,
    verifiedBreakCount,
    burnoutIndex: calc.burnoutIndex,
    status: calc.status,
    floorApplied: calc.floorApplied,
    floorReason: calc.floorReason,
  };
}
