import {
  BURNOUT_CONSTANTS,
  EXAM_ESCALATION_CURVE,
  type BurnoutCalculationResult,
  type BurnoutRiskStatus,
  type ExamEscalationBand,
  type ExamEscalationTier,
} from "../contracts/index.ts";
import { formatCalendarDateKey, getLocalDateKey } from "../date/localDate.ts";
import { getStretchProtocolMeta } from "../vision/poseHeuristics.ts";

export {
  BURNOUT_CONSTANTS,
  EXAM_ESCALATION_CURVE,
  type BurnoutCalculationResult,
  type BurnoutRiskStatus,
  type ExamEscalationBand,
  type ExamEscalationTier,
};

export interface ScheduleItemInput {
  creditHours: number;
  isPracticum?: boolean;
  isExamWeek?: boolean;
  examDate?: Date | string | null;
  exam_date?: Date | string | null;
  classType?: "teori" | "praktikum" | string;
  class_type?: "teori" | "praktikum" | string;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function toFiniteNonNegative(value: number | null | undefined, fallback = 0): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, value);
}

function sanitizeDailyHours(
  value: number | null | undefined,
  missingFallback = 0
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return missingFallback;
  }
  return Math.min(BURNOUT_CONSTANTS.MAX_PHYSICAL_HOURS_PER_DAY, Math.max(0, value));
}

function dateKeyToUtcEpochMs(dateKey: string): number | null {
  const match = dateKey.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

/**
 * Menghitung selisih hari kalender dari currentDate (hari lokal pada timeZone, default Asia/Jakarta)
 * menuju examDate (kolom tanggal kalender @db.Date).
 */
export function getDaysUntilExam(
  examDate: Date | string | null | undefined,
  currentDate: Date | string = new Date(),
  timeZone?: string
): number | null {
  if (examDate == null) return null;
  const examKey = formatCalendarDateKey(examDate, timeZone);
  const currentKey =
    typeof currentDate === "string"
      ? formatCalendarDateKey(currentDate, timeZone)
      : getLocalDateKey(currentDate, timeZone);
  const examMs = dateKeyToUtcEpochMs(examKey);
  const currentMs = dateKeyToUtcEpochMs(currentKey);
  if (examMs === null || currentMs === null) return null;
  return Math.round((examMs - currentMs) / MS_PER_DAY);
}

/**
 * Menentukan tier eskalasi pra-ujian berdasarkan jarak hari ke tanggal ujian.
 */
export function getExamEscalationBand(
  examDate: Date | string | null | undefined,
  currentDate: Date | string = new Date(),
  timeZone?: string
): ExamEscalationBand | null {
  const daysUntil = getDaysUntilExam(examDate, currentDate, timeZone);
  if (daysUntil === null) return null;
  return (
    EXAM_ESCALATION_CURVE.find(
      (band) => daysUntil >= band.minDays && daysUntil <= band.maxDays
    ) ?? null
  );
}

/**
 * Menghitung penalti beban ujian berdasarkan jarak hari menuju tanggal ujian.
 */
export function calculateExamProximityPenalty(
  examDate: Date | string | null | undefined,
  currentDate: Date | string = new Date(),
  timeZone?: string
): number {
  const band = getExamEscalationBand(examDate, currentDate, timeZone);
  return band ? band.penalty : 0;
}

/**
 * Menghitung Academic Load Score (AL):
 * AL = sum(SKS * Bobot) + Penalti Ujian Dinamis.
 */
export function calculateAcademicLoadScore(
  schedules: readonly (ScheduleItemInput | null | undefined)[] | null | undefined,
  currentDate: Date | string = new Date(),
  timeZone?: string
): number {
  if (!Array.isArray(schedules) || schedules.length === 0) {
    return 0;
  }

  let total = 0;
  for (const s of schedules) {
    if (!s) continue;
    const safeCredits = toFiniteNonNegative(s.creditHours, 0);
    const isPracticum =
      s.isPracticum ??
      (s.classType === "praktikum" || s.class_type === "praktikum");
    const weight = isPracticum
      ? BURNOUT_CONSTANTS.PRACTICUM_SKS_WEIGHT
      : BURNOUT_CONSTANTS.THEORY_SKS_WEIGHT;
    total += safeCredits * weight;

    if (s.isExamWeek) {
      const resolvedExamDate = s.examDate ?? s.exam_date;
      if (resolvedExamDate != null && resolvedExamDate !== "") {
        total += calculateExamProximityPenalty(resolvedExamDate, currentDate, timeZone);
      } else {
        total += BURNOUT_CONSTANTS.EXAM_PROXIMITY_PENALTY;
      }
    }
  }
  return Number(total.toFixed(2));
}

/**
 * Menghitung Screen Time Fatigue (ST) berdasarkan PRD v4.0.
 */
export function calculateScreenTimeFatigue(
  totalScreenTimeHours: number | null | undefined
): number {
  const safeScreenHours = sanitizeDailyHours(totalScreenTimeHours, 0);
  if (safeScreenHours <= BURNOUT_CONSTANTS.MAX_SAFE_SCREEN_HOURS) {
    return 0;
  }
  const excess = safeScreenHours - BURNOUT_CONSTANTS.MAX_SAFE_SCREEN_HOURS;
  return Number((excess * BURNOUT_CONSTANTS.SCREEN_FATIGUE_COEFFICIENT).toFixed(2));
}

/**
 * Menghitung Recovery Score (RS) terukur (0-40 tidur + indeks pemulihan per jenis peregangan Active Break terverifikasi).
 */
export function calculateRecoveryScore(
  sleepHours: number | null | undefined,
  verifiedBreakCount: number | null | undefined,
  verifiedPoseTypes?: readonly (string | null | undefined)[] | null
): number {
  const safeSleep = sanitizeDailyHours(
    sleepHours,
    BURNOUT_CONSTANTS.DEFAULT_MISSING_SLEEP_HOURS
  );
  const sleepScore = Math.min(
    BURNOUT_CONSTANTS.SLEEP_RECOVERY_MAX_SCORE,
    (safeSleep / BURNOUT_CONSTANTS.IDEAL_SLEEP_HOURS) *
      BURNOUT_CONSTANTS.SLEEP_RECOVERY_MAX_SCORE
  );
  const breakScore = Array.isArray(verifiedPoseTypes)
    ? verifiedPoseTypes.reduce(
        (sum, poseType) => sum + getStretchProtocolMeta(poseType).recoveryIndexPoints,
        0
      )
    : toFiniteNonNegative(verifiedBreakCount, 0) *
      BURNOUT_CONSTANTS.ACTIVE_BREAK_SCORE_PER_SESSION;
  return Number((sleepScore + breakScore).toFixed(2));
}

/**
 * Memeriksa apakah ada jadwal ujian kritis (H-0 s/d H-2) berdasarkan `examDate`.
 */
export function hasCriticalExamWindow(
  schedules: readonly (ScheduleItemInput | null | undefined)[] | null | undefined,
  currentDate: Date | string = new Date(),
  timeZone?: string
): boolean {
  if (!Array.isArray(schedules) || schedules.length === 0) return false;
  for (const s of schedules) {
    if (!s || !s.isExamWeek) continue;
    const resolvedExamDate = s.examDate ?? s.exam_date;
    if (resolvedExamDate == null || resolvedExamDate === "") continue;
    const daysUntil = getDaysUntilExam(resolvedExamDate, currentDate, timeZone);
    if (
      daysUntil !== null &&
      daysUntil >= 0 &&
      daysUntil <= BURNOUT_CONSTANTS.CRITICAL_EXAM_MAX_DAYS
    ) {
      return true;
    }
  }
  return false;
}

function classifyStatusFromIndex(burnoutIndex: number): BurnoutRiskStatus {
  if (burnoutIndex > BURNOUT_CONSTANTS.BURNOUT_THRESHOLD_HIGH) {
    return "HIGH";
  }
  if (burnoutIndex >= BURNOUT_CONSTANTS.BURNOUT_THRESHOLD_LOW) {
    return "MODERATE";
  }
  return "LOW";
}

/**
 * Menghitung Burnout Risk Index (0 - 100) terkalibrasi + Safety Floor non-kompensatoris.
 *
 * Fitur ketahanan klinis:
 * 1. `breakRelief` diredam proporsional saat `sleepDeficitStrain` tinggi agar micro-break
 *    tidak menutupi deprivasi tidur akut secara artifisial.
 * 2. Safety Floor mencegah status "LOW" pada tidur < 4 jam atau ujian H-0..H-2,
 *    serta menetapkan zona minimal "HIGH" bila kedua kondisi terjadi bersamaan.
 */
export function calculateBurnoutRiskIndex(
  schedules: readonly (ScheduleItemInput | null | undefined)[] | null | undefined,
  totalScreenTimeHours: number | null | undefined,
  sleepHours: number | null | undefined,
  verifiedBreakCount: number | null | undefined,
  currentDate: Date | string = new Date(),
  timeZone?: string,
  verifiedPoseTypes?: readonly (string | null | undefined)[] | null
): BurnoutCalculationResult {
  const safeScreenHours = sanitizeDailyHours(totalScreenTimeHours, 0);
  const safeSleepHours = sanitizeDailyHours(
    sleepHours,
    BURNOUT_CONSTANTS.DEFAULT_MISSING_SLEEP_HOURS
  );
  const safeBreakCount = toFiniteNonNegative(verifiedBreakCount, 0);

  const academicLoadScore = calculateAcademicLoadScore(schedules, currentDate, timeZone);
  const screenFatigueScore = calculateScreenTimeFatigue(safeScreenHours);
  const recoveryScore = calculateRecoveryScore(
    safeSleepHours,
    safeBreakCount,
    verifiedPoseTypes
  );

  const academicStrain = Math.min(
    BURNOUT_CONSTANTS.ACADEMIC_STRAIN_CAP,
    academicLoadScore * BURNOUT_CONSTANTS.ACADEMIC_STRAIN_MULTIPLIER
  );
  const screenStrain = Math.min(
    BURNOUT_CONSTANTS.SCREEN_STRAIN_CAP,
    Math.min(safeScreenHours, BURNOUT_CONSTANTS.MAX_SAFE_SCREEN_HOURS) *
      BURNOUT_CONSTANTS.BASE_SCREEN_STRAIN_PER_HOUR +
      screenFatigueScore * BURNOUT_CONSTANTS.EXCESS_SCREEN_FATIGUE_MULTIPLIER
  );
  const sleepDeficitStrain = Math.min(
    BURNOUT_CONSTANTS.SLEEP_DEFICIT_CAP,
    Math.max(0, BURNOUT_CONSTANTS.IDEAL_SLEEP_HOURS - safeSleepHours) *
      BURNOUT_CONSTANTS.SLEEP_DEFICIT_MULTIPLIER
  );

  // Redam efektivitas breakRelief secara proporsional terhadap keparahan defisit tidur
  const rawBreakSum = Array.isArray(verifiedPoseTypes)
    ? verifiedPoseTypes.reduce(
        (sum, poseType) => sum + getStretchProtocolMeta(poseType).burnoutReliefPoints,
        0
      )
    : safeBreakCount * BURNOUT_CONSTANTS.BREAK_RELIEF_PER_SESSION;
  const rawBreakRelief = Math.min(BURNOUT_CONSTANTS.BREAK_RELIEF_CAP, rawBreakSum);
  const deficitRatio =
    BURNOUT_CONSTANTS.SLEEP_DEFICIT_CAP > 0
      ? sleepDeficitStrain / BURNOUT_CONSTANTS.SLEEP_DEFICIT_CAP
      : 0;
  const reliefFactor =
    1 - deficitRatio * (1 - BURNOUT_CONSTANTS.BREAK_RELIEF_MIN_FACTOR_AT_MAX_DEFICIT);
  const effectiveBreakRelief = rawBreakRelief * reliefFactor;

  const optimalSleepBonus =
    safeSleepHours >= BURNOUT_CONSTANTS.OPTIMAL_SLEEP_BONUS_THRESHOLD
      ? BURNOUT_CONSTANTS.OPTIMAL_SLEEP_BONUS_POINTS
      : 0;

  const raw =
    academicStrain +
    screenStrain +
    sleepDeficitStrain -
    effectiveBreakRelief -
    optimalSleepBonus;
  const clamped = Math.max(
    BURNOUT_CONSTANTS.MIN_BURNOUT_INDEX,
    Math.min(BURNOUT_CONSTANTS.MAX_BURNOUT_INDEX, raw)
  );
  let burnoutIndex = Number((Number.isFinite(clamped) ? clamped : 0).toFixed(2));
  let status = classifyStatusFromIndex(burnoutIndex);

  // Evaluasi aturan Safety Floor non-kompensatoris
  const isCriticalSleep = safeSleepHours < BURNOUT_CONSTANTS.CRITICAL_SLEEP_HOURS;
  const isCriticalExam = hasCriticalExamWindow(schedules, currentDate, timeZone);

  let floorApplied = false;
  let floorReason: string | null = null;

  if (isCriticalSleep && isCriticalExam) {
    if (status !== "HIGH") {
      burnoutIndex = Math.max(burnoutIndex, BURNOUT_CONSTANTS.SAFETY_FLOOR_HIGH_SCORE);
      status = "HIGH";
      floorApplied = true;
      floorReason =
        "Zona dinaikkan ke Risiko Tinggi karena tidur < 4 jam dan ujian <= H-2";
    }
  } else if (isCriticalSleep) {
    if (status === "LOW") {
      burnoutIndex = Math.max(burnoutIndex, BURNOUT_CONSTANTS.SAFETY_FLOOR_MODERATE_SCORE);
      status = "MODERATE";
      floorApplied = true;
      floorReason = "Zona dinaikkan karena tidur < 4 jam";
    }
  } else if (isCriticalExam) {
    if (status === "LOW") {
      burnoutIndex = Math.max(burnoutIndex, BURNOUT_CONSTANTS.SAFETY_FLOOR_MODERATE_SCORE);
      status = "MODERATE";
      floorApplied = true;
      floorReason = "Zona dinaikkan karena ujian mendekat (H-0 s/d H-2)";
    }
  }

  return {
    academicLoadScore,
    screenFatigueScore,
    recoveryScore,
    burnoutIndex,
    status,
    floorApplied,
    floorReason,
  };
}
