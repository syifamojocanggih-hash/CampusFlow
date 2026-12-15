/**
 * Kontrak data dan konstanta klinis bersama CampusFlow.
 * Dikelola di branch `main` (Ibra @flyingdutchman) dan diturunkan ke `backend` & `frontend`.
 * Sumber kebenaran: docs/universal/INTERFACES.md
 */

export const CLINICAL_CONSTANTS = {
  MAX_SAFE_SEDENTARY_HOURS: 9.0,
  TARGET_MVPA_PER_SEDENTARY_HOUR: 25,
  ISOTEMPORAL_WORK_BOUT_MINS: 50,
  ISOTEMPORAL_BREAK_MINS: 10,
  DEMO_MODE_WORK_BOUT_SECS: 15,
  TRIAD_PILLAR_1_MVPA_MINS: 30,
  TRIAD_PILLAR_2_SLEEP_MIN_HOURS: 7.0,
  TRIAD_PILLAR_2_SLEEP_MAX_HOURS: 9.0,
  TRIAD_PILLAR_2_MIN_QUALITY_SCORE: 3,
  TRIAD_PILLAR_3_MAX_SCREENTIME: 8.0,
  WEEKLY_MSE_TARGET_DAYS: 2,
  WEEKLY_TOTAL_METS_TARGET: 1500,
  ACUTE_RELIEF_AEROBIC_MINS: 15,
  SLEEP_MEDIATION_WEIGHT: 0.41,
} as const;

export type ActivityIntensity =
  | "WALKING"
  | "MODERATE"
  | "VIGOROUS"
  | "MUSCLE_STRENGTHENING"
  | "ACUTE_AEROBIC_RELIEF";

export type DataSource = "WEB_SENSOR_API" | "POSE_CAMERA_AI" | "MANUAL_LOG";

export type StressSeverity = "LOW" | "MODERATE" | "HIGH" | "SEVERE";

export type DominantMediator =
  | "SEDENTARY_OVERLOAD"
  | "SLEEP_MEDIATION_DEFICIT"
  | "LOW_MVPA_VOLUME"
  | "EXAM_ACUTE_STRESS"
  | "OPTIMAL_BALANCE";

export const MET_COEFFICIENTS: Record<ActivityIntensity, number> = {
  WALKING: 3.3,
  MODERATE: 4.0,
  VIGOROUS: 8.0,
  MUSCLE_STRENGTHENING: 5.0,
  ACUTE_AEROBIC_RELIEF: 5.0,
};

/** Indeks 0-based yang wajib di-reverse score (4 - x) pada PSS-4 dan PSS-10. */
export const PSS4_REVERSE_INDICES = [1, 2] as const; // Q2 & Q3
export const PSS10_REVERSE_INDICES = [3, 4, 6, 7] as const; // Item 4, 5, 7, 8

export interface PostureBaseline {
  shoulderWidth: number;
  shoulderY: number;
  neckVerticalDist: number;
  torsoNeckAngle: number;
  timestamp: number;
}

export interface ApiMeta {
  timestamp: string;
  version: string;
}

export interface ApiSuccessEnvelope<T> {
  data: T;
  meta: ApiMeta;
}

export interface ApiErrorEnvelope {
  error: {
    code:
    | "VALIDATION_ERROR"
    | "UNAUTHORIZED"
    | "NOT_FOUND"
    | "RATE_LIMITED"
    | "AI_QUEUE_FULL"
    | "AI_COACH_FALLBACK"
    | "INTERNAL_ERROR";
    message: string;
    details?: Record<string, unknown>;
  };
}

export const PRIVACY_POLICY_VERSION = "2026-12-15";

export interface PrivacyConsentPreferences {
  policyVersion: string;
  coreAccepted: boolean;
  osScreenTimeAndSleepEnabled: boolean;
  motionSensorEnabled: boolean;
  pushNotificationsEnabled: boolean;
  mode: "custom" | "basic_only";
  updatedAt: string;
}

export interface UserProfileDTO {
  id: string;
  name: string;
  nim: string;
  email: string;
  department: string;
  timezone?: string;
  weeklyMetsTarget: number;
  currentStreakDays: number;
  xpPoints: number;
  postureBaselineJson: PostureBaseline | null;
  privacyConsent?: PrivacyConsentPreferences | null;
}

export interface SedentarySessionPayload {
  startTime: string;
  endTime: string;
  durationMinutes: number;
  slouchCount: number;
  tooCloseCount: number;
  avgNeckRatio: number;
  breakCompleted: boolean;
  breakDurationMins: number;
  verificationSource: DataSource;
}

export interface PhysicalActivityPayload {
  activityDate: string;
  intensityType: ActivityIntensity;
  durationMinutes: number;
  stepsCount?: number;
  avgCadenceSpm?: number;
  source: DataSource;
  notes?: string;
}

export interface PedometerSampleResult {
  totalSteps: number;
  cadenceSpm: number;
  intensityType: "IDLE" | "WALKING" | "MODERATE" | "VIGOROUS";
  metMultiplier: number;
}

export interface DailyWellbeingPayload {
  logDate: string;
  sleepHours: number;
  sleepQualityScore: number;
  nonAcademicScreenHours: number;
  pss4Answers: [number, number, number, number];
}

export interface Pss10AssessmentPayload {
  rawAnswers: number[];
  notes?: string;
}

export interface TriadDailySummaryDTO {
  totalSedentaryHours: number;
  totalMvpaMinutes: number;
  mvpaPerSedentaryRatio: number;
  sleepHours: number;
  nonAcademicScreenHours: number;
  pss4TotalScore: number;
  triadPillarsMet: number;
  stressRiskLevel: StressSeverity;
  sedentaryRiskStatus: "OPTIMAL" | "WASPADA" | "HIGH_SEDENTARY_RISK";
  verifiedBreakCount?: number;
  todaySteps?: number;
  hasDailyCheckIn?: boolean;
}

export interface TriadHistoryPointDTO {
  logDate: string;
  totalSedentaryHours: number;
  totalMvpaMinutes: number;
  sleepHours: number;
  pss4TotalScore: number;
  triadPillarsMet: number;
}

export interface TriadDashboardDTO {
  today: TriadDailySummaryDTO;
  weeklySummary: {
    weeklyMetsTotal: number;
    weeklyMetsTarget: number;
    weeklyMseDays: number;
    weeklyMseTarget: number;
    currentStreakDays: number;
    xpPoints: number;
  };
  history: TriadHistoryPointDTO[];
}

export interface ClarificationOptionDTO {
  id: "1" | "2" | "3" | "4" | "A" | "B" | "C" | "D";
  label: string;
}

export interface ClarificationDTO {
  question: string;
  options: ClarificationOptionDTO[];
}

export interface AiCoachingInsightDTO {
  id?: string;
  createdAt?: string;
  dominantMediator?: DominantMediator;
  diagnosisSummary?: string;
  isotemporalActionPlan?: string;
  recommendedMetsToday?: number;
  scientificCitationNote?: string;
  isCompleted?: boolean;
  clarification?: ClarificationDTO;
  guidance?: string[];
  movementOptions?: string[];
  movementOptionsShown?: string[];
  generationSource?: string;
  escalationFlag?: boolean;
  model?: string;
}

// ==============================================================================
// PRD Versi 4.0 — Academic Strava & Burnout Risk Index Contracts
// Konfigurasi terpusat tunggal untuk bobot, konstanta kalibrasi, kurva eskalasi
// ujian, batas domain fisik, dan ambang zona Burnout Risk Index (0-100).
// ==============================================================================

export const BURNOUT_CONSTANTS = {
  // Parameter komponen utama (PRD v4.0)
  MAX_SAFE_SCREEN_HOURS: 8.0,
  SCREEN_FATIGUE_COEFFICIENT: 2.5,
  THEORY_SKS_WEIGHT: 1.0,
  PRACTICUM_SKS_WEIGHT: 1.5,
  EXAM_PROXIMITY_PENALTY: 3.0, // Fallback jika isExamWeek=true tanpa examDate
  SLEEP_RECOVERY_MAX_SCORE: 40.0,
  IDEAL_SLEEP_HOURS: 8.0,
  ACTIVE_BREAK_SCORE_PER_SESSION: 10.0,

  // Parameter kalibrasi terstandardisasi pada kalkulasi Burnout Risk Index (0-100)
  ACADEMIC_STRAIN_MULTIPLIER: 3.0,
  ACADEMIC_STRAIN_CAP: 40.0,
  BASE_SCREEN_STRAIN_PER_HOUR: 2.0,
  EXCESS_SCREEN_FATIGUE_MULTIPLIER: 1.5,
  SCREEN_STRAIN_CAP: 35.0,
  SLEEP_DEFICIT_MULTIPLIER: 6.0,
  SLEEP_DEFICIT_CAP: 35.0,
  BREAK_RELIEF_PER_SESSION: 8.0,
  BREAK_RELIEF_CAP: 32.0,
  BREAK_RELIEF_MIN_FACTOR_AT_MAX_DEFICIT: 0.25,
  OPTIMAL_SLEEP_BONUS_THRESHOLD: 7.5,
  OPTIMAL_SLEEP_BONUS_POINTS: 5.0,

  // Aturan Safety Floor non-kompensatoris (cegah status "aman" pada kondisi kritis)
  CRITICAL_SLEEP_HOURS: 4.0,
  CRITICAL_EXAM_MAX_DAYS: 2,
  SAFETY_FLOOR_MODERATE_SCORE: 40.0,
  SAFETY_FLOOR_HIGH_SCORE: 76.0,

  // Penanganan edge case & batas domain
  DEFAULT_MISSING_SLEEP_HOURS: 7.0,
  MAX_PHYSICAL_HOURS_PER_DAY: 24.0,
  MIN_BURNOUT_INDEX: 0.0,
  MAX_BURNOUT_INDEX: 100.0,

  // Ambang zona risiko
  BURNOUT_THRESHOLD_LOW: 40.0,
  BURNOUT_THRESHOLD_HIGH: 75.0,
} as const;

export type ExamEscalationTier = "NONE" | "H_14_TO_8" | "H_7_TO_4" | "H_3_TO_1" | "H_0";

export interface ExamEscalationBand {
  readonly tier: Exclude<ExamEscalationTier, "NONE">;
  readonly minDays: number;
  readonly maxDays: number;
  readonly penalty: number;
  readonly label: string;
}

/**
 * Kurva eskalasi kedekatan ujian (H-14 s/d H-0) yang terpusat.
 * Disusun dari tingkat kedekatan paling kritis ke paling dini.
 */
export const EXAM_ESCALATION_CURVE: readonly ExamEscalationBand[] = [
  { tier: "H_0", minDays: 0, maxDays: 0, penalty: 4.0, label: "Hari Ujian (H-0)" },
  { tier: "H_3_TO_1", minDays: 1, maxDays: 3, penalty: 3.0, label: "Kritis Pra-Ujian (H-3 s/d H-1)" },
  { tier: "H_7_TO_4", minDays: 4, maxDays: 7, penalty: 1.5, label: "Persiapan Intensif (H-7 s/d H-4)" },
  { tier: "H_14_TO_8", minDays: 8, maxDays: 14, penalty: 0.5, label: "Peringatan Dini (H-14 s/d H-8)" },
] as const;

export type BurnoutRiskStatus = "LOW" | "MODERATE" | "HIGH";

export interface AcademicScheduleDTO {
  id?: string;
  userId?: string;
  dayOfWeek: number; // 1 = Senin, 2 = Selasa, ... 7 = Minggu
  subjectName: string;
  creditHours: number;
  isPracticum?: boolean;
  isExamWeek?: boolean;
  examDate?: string | null; // Format YYYY-MM-DD (nullable untuk backward compatibility)
  classType?: string;
  startTime?: string | null;
  endTime?: string | null;
  createdAt?: string;
}

export interface DailyFussionLogDTO {
  id?: string;
  userId?: string;
  logDate: string;
  totalScreenTimeMins: number;
  sleepHours: number;
  academicLoadScore: number;
  screenFatigueScore: number;
  recoveryScore: number;
  verifiedBreakCount: number;
  burnoutIndex: number;
  status: BurnoutRiskStatus;
  floorApplied?: boolean;
  floorReason?: string | null;
}

export interface ActiveBreakSessionDTO {
  id?: string;
  userId?: string;
  startTime: string;
  durationMins: number;
  poseVerified: boolean;
  poseType: string;
}

export interface BurnoutCalculationResult {
  academicLoadScore: number;
  screenFatigueScore: number;
  recoveryScore: number;
  burnoutIndex: number;
  status: BurnoutRiskStatus;
  floorApplied: boolean;
  floorReason: string | null;
}

export type SleepDetectionSource =
  | "OS_POWER_MONITOR"
  | "OVERNIGHT_INACTIVITY"
  | "WEARABLE_SYNC"
  | "AI_NLP_CHAT"
  | "MANUAL_OVERRIDE"
  | "SMART_BASELINE";

export type SleepClinicalStatus =
  | "OPTIMAL"
  | "DEFICIT_WARNING"
  | "CRITICAL_DEFICIT"
  | "OVERSLEEP";

export interface AutoSleepRecordDTO {
  logDate: string; // YYYY-MM-DD
  sleepHours: number; // Durasi tidur bersih (jam, 1 desimal)
  sleepQualityScore: number; // 1 - 5
  bedTime: string; // HH:mm
  wakeTime: string; // HH:mm
  lastActiveTimestamp: number; // Epoch ms
  firstWakeTimestamp: number; // Epoch ms
  rawInactiveHours: number; // Selisih waktu inaktivitas mentah (jam)
  sleepLatencyMins: number; // Estimasi waktu pengantar tidur (menit)
  source: SleepDetectionSource;
  confidence: "HIGH" | "MEDIUM" | "MANUAL";
  isConfirmed: boolean;
  recoveryPoints: number; // 0 - 40 poin
  clinicalStatus: SleepClinicalStatus;
}



