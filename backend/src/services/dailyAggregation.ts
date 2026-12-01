import {
  formatCalendarDateKey,
  getLocalDateKey,
  getLocalDayUtcRange,
  toCalendarDateOnly,
} from "../../../shared/date/localDate.ts";
import { prisma } from "../lib/prisma.ts";
import { evaluate24HourTriad } from "./clinicalScoring.ts";
import { getDefaultAppTimeZone, getUserTimeZone } from "./userTimeZone.ts";

/** Mengonversi tanggal/instant menjadi Date midnight kalender lokal untuk kolom MySQL `@db.Date`. */
export function toUtcDateOnly(
  input: string | Date,
  timeZone: string = getDefaultAppTimeZone()
): Date {
  return toCalendarDateOnly(input, timeZone);
}

/** Mengambil total durasi duduk (jam) dan MVPA (menit) untuk tanggal kalender lokal user tertentu. */
export async function getDailyActivityAndSedentaryTotals(
  userId: string,
  dateInput: string | Date,
  explicitTimeZone?: string
): Promise<{ dayStart: Date; dateKey: string; totalSedentaryHours: number; totalMvpaMinutes: number }> {
  const tz = await getUserTimeZone(userId, explicitTimeZone);
  const dateKey =
    typeof dateInput === "string" ? formatCalendarDateKey(dateInput, tz) : getLocalDateKey(dateInput, tz);
  const dayStart = toCalendarDateOnly(dateKey, tz);
  const { startUtc, endUtc } = getLocalDayUtcRange(dateKey, tz);

  const [sedentaryAgg, activityAgg] = await Promise.all([
    prisma.sedentarySession.aggregate({
      where: { userId, startTime: { gte: startUtc, lt: endUtc } },
      _sum: { durationMinutes: true },
    }),
    prisma.physicalActivity.aggregate({
      where: { userId, activityDate: dayStart },
      _sum: { durationMinutes: true },
    }),
  ]);

  return {
    dayStart,
    dateKey,
    totalSedentaryHours: Number(((sedentaryAgg._sum.durationMinutes ?? 0) / 60).toFixed(2)),
    totalMvpaMinutes: activityAgg._sum.durationMinutes ?? 0,
  };
}

/** Mengagregasi ulang total sedentary, MVPA, rasio, dan skor Triad pada log harian terkait. */
export async function syncDailyWellbeingAggregates(
  userId: string,
  dateInput: string | Date,
  explicitTimeZone?: string
) {
  const { dayStart, totalSedentaryHours, totalMvpaMinutes } =
    await getDailyActivityAndSedentaryTotals(userId, dateInput, explicitTimeZone);

  const existingLog = await prisma.dailyWellbeingLog.findUnique({
    where: { userId_logDate: { userId, logDate: dayStart } },
  });

  if (!existingLog) {
    return null;
  }

  const triad = evaluate24HourTriad({
    totalMvpaMinutes,
    sleepHours: existingLog.sleepHours,
    sleepQualityScore: existingLog.sleepQualityScore,
    totalSedentaryHours,
    nonAcademicScreenHours: existingLog.nonAcademicScreenHours,
  });

  return prisma.dailyWellbeingLog.update({
    where: { id: existingLog.id },
    data: {
      totalSedentaryHours,
      totalMvpaMinutes,
      mvpaPerSedentaryRatio: triad.mvpaPerSedentaryRatio,
      triadPillarsMet: triad.triadPillarsMet,
    },
  });
}
