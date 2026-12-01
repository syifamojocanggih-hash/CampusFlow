// Mirror dari konfigurasi terpusat di `shared/contracts/index.ts` agar aman dijalankan
// baik oleh Vite/TSC maupun `node --test` tanpa path-alias loader tambahan.
export const BURNOUT_CONSTANTS = {
  MAX_SAFE_SCREEN_HOURS: 8.0,
  SCREEN_FATIGUE_COEFFICIENT: 2.5,
  THEORY_SKS_WEIGHT: 1.0,
  PRACTICUM_SKS_WEIGHT: 1.5,
  EXAM_PROXIMITY_PENALTY: 3.0,
  SLEEP_RECOVERY_MAX_SCORE: 40.0,
  IDEAL_SLEEP_HOURS: 8.0,
  ACTIVE_BREAK_SCORE_PER_SESSION: 10.0,
  ACADEMIC_STRAIN_MULTIPLIER: 3.0,
  ACADEMIC_STRAIN_CAP: 40.0,
  BASE_SCREEN_STRAIN_PER_HOUR: 2.0,
  EXCESS_SCREEN_FATIGUE_MULTIPLIER: 1.5,
  SCREEN_STRAIN_CAP: 35.0,
  SLEEP_DEFICIT_MULTIPLIER: 6.0,
  SLEEP_DEFICIT_CAP: 35.0,
  BREAK_RELIEF_PER_SESSION: 8.0,
  BREAK_RELIEF_CAP: 32.0,
  OPTIMAL_SLEEP_BONUS_THRESHOLD: 7.5,
  OPTIMAL_SLEEP_BONUS_POINTS: 5.0,
  DEFAULT_MISSING_SLEEP_HOURS: 7.0,
  MAX_PHYSICAL_HOURS_PER_DAY: 24.0,
  MIN_BURNOUT_INDEX: 0.0,
  MAX_BURNOUT_INDEX: 100.0,
  BURNOUT_THRESHOLD_LOW: 40.0,
  BURNOUT_THRESHOLD_HIGH: 75.0,
} as const;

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

export type BurnoutRiskStatus = "LOW" | "MODERATE" | "HIGH";

export interface BurnoutCalculationResult {
  academicLoadScore: number;
  screenFatigueScore: number;
  recoveryScore: number;
  burnoutIndex: number;
  status: BurnoutRiskStatus;
}

export interface ScheduleItemInput {
  creditHours: number;
  isPracticum?: boolean;
  isExamWeek?: boolean;
}

/**
 * Menghitung Academic Load Score (AL) berdasarkan PRD v4.0.
 * AL = sum(SKS * Bobot) + Penalti Ujian
 * - Teori: 1.0 poin / SKS
 * - Praktikum: 1.5 poin / SKS
 * - Pekan Ujian (H-7): +3.0 poin ekstra
 */
export function calculateAcademicLoadScore(
  schedules: readonly (ScheduleItemInput | null | undefined)[] | null | undefined
): number {
  if (!Array.isArray(schedules) || schedules.length === 0) {
    return 0;
  }
  let total = 0;
  for (const s of schedules) {
    if (!s) continue;
    const safeCredits = toFiniteNonNegative(s.creditHours, 0);
    const weight = s.isPracticum
      ? BURNOUT_CONSTANTS.PRACTICUM_SKS_WEIGHT
      : BURNOUT_CONSTANTS.THEORY_SKS_WEIGHT;
    total += safeCredits * weight;
    if (s.isExamWeek) {
      total += BURNOUT_CONSTANTS.EXAM_PROXIMITY_PENALTY;
    }
  }
  return Number(total.toFixed(2));
}

/**
 * Menghitung Screen Time Fatigue (ST) berdasarkan PRD v4.0.
 * ST = max(0, Total Jam Layar [0..24] - 8.0) * 2.5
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
 * Menghitung Recovery Score (RS) berdasarkan PRD v4.0.
 * RS = min(40, (Jam Tidur / 8.0) * 40) + (Jumlah Active Break Terverifikasi * 10)
 */
export function calculateRecoveryScore(
  sleepHours: number | null | undefined,
  verifiedBreakCount: number | null | undefined
): number {
  const safeSleep = sanitizeDailyHours(
    sleepHours,
    BURNOUT_CONSTANTS.DEFAULT_MISSING_SLEEP_HOURS
  );
  const safeBreaks = toFiniteNonNegative(verifiedBreakCount, 0);
  const sleepScore = Math.min(
    BURNOUT_CONSTANTS.SLEEP_RECOVERY_MAX_SCORE,
    (safeSleep / BURNOUT_CONSTANTS.IDEAL_SLEEP_HOURS) *
      BURNOUT_CONSTANTS.SLEEP_RECOVERY_MAX_SCORE
  );
  const breakScore = safeBreaks * BURNOUT_CONSTANTS.ACTIVE_BREAK_SCORE_PER_SESSION;
  return Number((sleepScore + breakScore).toFixed(2));
}

/**
 * Menghitung Burnout Risk Index (0 - 100) dan klasifikasi status risiko.
 * Kategori:
 * - Hijau (Optimal / LOW): < 40
 * - Kuning (Waspada / MODERATE): 40 - 75
 * - Merah (Risiko Tinggi / HIGH): > 75
 */
export function calculateBurnoutRiskIndex(
  schedules: readonly (ScheduleItemInput | null | undefined)[] | null | undefined,
  totalScreenTimeHours: number | null | undefined,
  sleepHours: number | null | undefined,
  verifiedBreakCount: number | null | undefined
): BurnoutCalculationResult {
  const safeScreenHours = sanitizeDailyHours(totalScreenTimeHours, 0);
  const safeSleepHours = sanitizeDailyHours(
    sleepHours,
    BURNOUT_CONSTANTS.DEFAULT_MISSING_SLEEP_HOURS
  );
  const safeBreakCount = toFiniteNonNegative(verifiedBreakCount, 0);

  const academicLoadScore = calculateAcademicLoadScore(schedules);
  const screenFatigueScore = calculateScreenTimeFatigue(safeScreenHours);
  const recoveryScore = calculateRecoveryScore(safeSleepHours, safeBreakCount);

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
  const breakRelief = Math.min(
    BURNOUT_CONSTANTS.BREAK_RELIEF_CAP,
    safeBreakCount * BURNOUT_CONSTANTS.BREAK_RELIEF_PER_SESSION
  );
  const optimalSleepBonus =
    safeSleepHours >= BURNOUT_CONSTANTS.OPTIMAL_SLEEP_BONUS_THRESHOLD
      ? BURNOUT_CONSTANTS.OPTIMAL_SLEEP_BONUS_POINTS
      : 0;

  const raw =
    academicStrain + screenStrain + sleepDeficitStrain - breakRelief - optimalSleepBonus;
  const clamped = Math.max(
    BURNOUT_CONSTANTS.MIN_BURNOUT_INDEX,
    Math.min(BURNOUT_CONSTANTS.MAX_BURNOUT_INDEX, raw)
  );
  const burnoutIndex = Number((Number.isFinite(clamped) ? clamped : 0).toFixed(2));

  let status: BurnoutRiskStatus = "LOW";
  if (burnoutIndex > BURNOUT_CONSTANTS.BURNOUT_THRESHOLD_HIGH) {
    status = "HIGH";
  } else if (burnoutIndex >= BURNOUT_CONSTANTS.BURNOUT_THRESHOLD_LOW) {
    status = "MODERATE";
  }

  return {
    academicLoadScore,
    screenFatigueScore,
    recoveryScore,
    burnoutIndex,
    status,
  };
}
