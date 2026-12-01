import assert from "node:assert/strict";
import {
  BURNOUT_CONSTANTS,
  calculateAcademicLoadScore,
  calculateBurnoutRiskIndex,
  calculateScreenTimeFatigue,
  type BurnoutRiskStatus,
  type ScheduleItemInput,
} from "../../shared/burnout/burnoutEngine.ts";

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Rekonstruksi model lama (pra-safety-floor & pra-redaman breakRelief) untuk perbandingan adil pada dataset sintetis yang sama. */
function calculateLegacyBurnoutModel(
  schedules: ScheduleItemInput[],
  screenHours: number,
  sleepHours: number,
  breaks: number,
  todayKey: string
): { burnoutIndex: number; status: BurnoutRiskStatus } {
  const al = calculateAcademicLoadScore(schedules, todayKey);
  const st = calculateScreenTimeFatigue(screenHours);
  const academicStrain = Math.min(40, al * 3.0);
  const screenStrain = Math.min(35, Math.min(screenHours, 8.0) * 2.0 + st * 1.5);
  const sleepDeficitStrain = Math.min(35, Math.max(0, 8.0 - sleepHours) * 6.0);
  const breakRelief = Math.min(32, breaks * 8.0);
  const bonus = sleepHours >= 7.5 ? 5.0 : 0;
  const raw = academicStrain + screenStrain + sleepDeficitStrain - breakRelief - bonus;
  const clamped = Math.max(0, Math.min(100, raw));
  const burnoutIndex = Number(clamped.toFixed(2));
  let status: BurnoutRiskStatus = "LOW";
  if (burnoutIndex > 75) status = "HIGH";
  else if (burnoutIndex >= 40) status = "MODERATE";
  return { burnoutIndex, status };
}

function summarize(values: number[]) {
  const n = values.length;
  const mean = values.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(values.reduce((a, x) => a + (x - mean) ** 2, 0) / n);
  return { mean: Number(mean.toFixed(2)), sd: Number(sd.toFixed(2)) };
}

const TODAY = "2026-12-15";
const rand = mulberry32(20261202);
const N = 600;

interface SimProfile {
  schedules: ScheduleItemInput[];
  hasH0: boolean;
  hasCriticalExam: boolean;
  screenHours: number;
  sleepHours: number;
  breaks: number;
}

const profiles: SimProfile[] = [];
for (let i = 0; i < N; i++) {
  const courseCount = 1 + Math.floor(rand() * 5); // 1-5 matkul
  const schedules: ScheduleItemInput[] = [];
  let hasH0 = false;
  let hasCriticalExam = false;

  for (let c = 0; c < courseCount; c++) {
    const creditHours = 1 + Math.floor(rand() * 4); // 1-4 SKS
    const isPracticum = rand() < 0.3;
    const isExamWeek = rand() < 0.35;
    let examDate: string | null = null;
    if (isExamWeek) {
      const daysUntil = Math.floor(rand() * 15); // H-0..H-14
      if (daysUntil === 0) hasH0 = true;
      if (daysUntil <= BURNOUT_CONSTANTS.CRITICAL_EXAM_MAX_DAYS) hasCriticalExam = true;
      const d = new Date(Date.UTC(2026, 11, 15 + daysUntil));
      examDate = d.toISOString().slice(0, 10);
    }
    schedules.push({ creditHours, isPracticum, isExamWeek, examDate });
  }

  const screenHours = Number((1.0 + rand() * 15.0).toFixed(1)); // 1.0 - 16.0j
  const sleepHours = Number((rand() * 10.0).toFixed(1)); // 0.0 - 10.0j
  const breaks = Math.floor(rand() * 7); // 0 - 6 sesi

  profiles.push({ schedules, hasH0, hasCriticalExam, screenHours, sleepHours, breaks });
}

const beforeCounts: Record<BurnoutRiskStatus, number> = { LOW: 0, MODERATE: 0, HIGH: 0 };
const afterCounts: Record<BurnoutRiskStatus, number> = { LOW: 0, MODERATE: 0, HIGH: 0 };
const beforeScores: number[] = [];
const afterScores: number[] = [];

let beforeSleepLt4InLow = 0;
let afterSleepLt4InLow = 0;
let beforeH0InLow = 0;
let afterH0InLow = 0;
let beforeCombinedNotHigh = 0;
let afterCombinedNotHigh = 0;
let floorAppliedCount = 0;

for (const p of profiles) {
  const before = calculateLegacyBurnoutModel(
    p.schedules,
    p.screenHours,
    p.sleepHours,
    p.breaks,
    TODAY
  );
  const after = calculateBurnoutRiskIndex(
    p.schedules,
    p.screenHours,
    p.sleepHours,
    p.breaks,
    TODAY
  );

  beforeCounts[before.status] += 1;
  afterCounts[after.status] += 1;
  beforeScores.push(before.burnoutIndex);
  afterScores.push(after.burnoutIndex);

  if (after.floorApplied) floorAppliedCount += 1;
  if (p.sleepHours < 4.0) {
    if (before.status === "LOW") beforeSleepLt4InLow += 1;
    if (after.status === "LOW") afterSleepLt4InLow += 1;
  }
  if (p.hasH0) {
    if (before.status === "LOW") beforeH0InLow += 1;
    if (after.status === "LOW") afterH0InLow += 1;
  }
  if (p.sleepHours < 4.0 && p.hasCriticalExam) {
    if (before.status !== "HIGH") beforeCombinedNotHigh += 1;
    if (after.status !== "HIGH") afterCombinedNotHigh += 1;
  }
}

const beforeStats = summarize(beforeScores);
const afterStats = summarize(afterScores);

console.log("=== SIMULASI SENSITIVITAS MODEL (N = 600 PROFIL SINTETIS) ===");
console.log("SEBELUM (Legacy):", {
  counts: beforeCounts,
  mean: beforeStats.mean,
  sd: beforeStats.sd,
  sleepLt4InLow: beforeSleepLt4InLow,
  examH0InLow: beforeH0InLow,
  combinedNotHigh: beforeCombinedNotHigh,
});
console.log("SESUDAH (Redaman Break + Safety Floor):", {
  counts: afterCounts,
  mean: afterStats.mean,
  sd: afterStats.sd,
  floorAppliedCount,
  sleepLt4InLow: afterSleepLt4InLow,
  examH0InLow: afterH0InLow,
  combinedNotHigh: afterCombinedNotHigh,
});

assert.equal(afterSleepLt4InLow, 0, "Tidak boleh ada profil tidur < 4 jam di zona LOW");
assert.equal(afterH0InLow, 0, "Tidak boleh ada profil ujian H-0 di zona LOW");
assert.equal(afterCombinedNotHigh, 0, "Kombinasi tidur < 4 jam + ujian <= H-2 wajib zona HIGH");
