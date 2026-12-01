import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  calculateAcademicLoadScore,
  calculateScreenTimeFatigue,
  calculateRecoveryScore,
  calculateBurnoutRiskIndex,
  calculateExamProximityPenalty,
  getExamEscalationBand,
  getDaysUntilExam,
} from "./burnoutScoring.ts";

describe("Burnout Scoring Service (PRD v4.0)", () => {
  it("menghitung Academic Load Score dengan bobot teori, praktikum, dan penalti ujian fallback (tanpa examDate)", () => {
    // 2 SKS teori (2*1 = 2) + 3 SKS praktikum (3*1.5 = 4.5) + ujian fallback (+3) = 9.5
    const schedules = [
      { creditHours: 2, isPracticum: false, isExamWeek: false },
      { creditHours: 3, isPracticum: true, isExamWeek: true },
    ];
    const score = calculateAcademicLoadScore(schedules);
    assert.equal(score, 9.5);
  });

  it("calculateExamProximityPenalty: menghitung setiap interval kurva eskalasi dan batas interval secara presisi", () => {
    const examDate = new Date("2026-12-15T00:00:00.000Z");

    // Di luar H-14 (H-15 -> 0)
    assert.equal(calculateExamProximityPenalty(examDate, new Date("2026-11-30T00:00:00.000Z")), 0);

    // Interval H-14 s/d H-8 (+0.5)
    assert.equal(calculateExamProximityPenalty(examDate, new Date("2026-12-01T00:00:00.000Z")), 0.5); // H-14
    assert.equal(calculateExamProximityPenalty(examDate, new Date("2026-12-07T00:00:00.000Z")), 0.5); // H-8 (batas bawah)

    // Batas transisi H-8 -> H-7 (+0.5 -> +1.5)
    assert.equal(calculateExamProximityPenalty(examDate, new Date("2026-12-08T00:00:00.000Z")), 1.5); // H-7 (batas atas)
    assert.equal(calculateExamProximityPenalty(examDate, new Date("2026-12-11T00:00:00.000Z")), 1.5); // H-4 (batas bawah)

    // Batas transisi H-4 -> H-3 (+1.5 -> +3.0)
    assert.equal(calculateExamProximityPenalty(examDate, new Date("2026-12-12T00:00:00.000Z")), 3.0); // H-3 (batas atas)
    assert.equal(calculateExamProximityPenalty(examDate, new Date("2026-12-14T00:00:00.000Z")), 3.0); // H-1 (batas bawah)

    // Hari ujian H-0 (+4.0)
    assert.equal(calculateExamProximityPenalty(examDate, new Date("2026-12-15T00:00:00.000Z")), 4.0); // H-0
    assert.equal(getExamEscalationBand(examDate, new Date("2026-12-15T00:00:00.000Z"))?.tier, "H_0");
  });

  it("calculateExamProximityPenalty: menangani edge case ujian sudah lewat, examDate null, dan perbedaan jam dalam hari", () => {
    const examDate = new Date("2026-12-15T00:00:00.000Z");

    // Sudah lewat (H+1 dan H+5 -> 0)
    assert.equal(getDaysUntilExam(examDate, new Date("2026-12-16T00:00:00.000Z")), -1);
    assert.equal(calculateExamProximityPenalty(examDate, new Date("2026-12-16T00:00:00.000Z")), 0);
    assert.equal(calculateExamProximityPenalty(examDate, new Date("2026-12-20T00:00:00.000Z")), 0);

    // examDate null / undefined -> 0
    assert.equal(calculateExamProximityPenalty(null, new Date("2026-12-10T00:00:00.000Z")), 0);
    assert.equal(calculateExamProximityPenalty(undefined, new Date("2026-12-10T00:00:00.000Z")), 0);

    // Perbedaan jam: 23:59:59 WIB sehari sebelum ujian (16:59:59 UTC) harus tetap H-1 (+3.0)
    assert.equal(
      calculateExamProximityPenalty("2026-12-15", new Date("2026-12-14T16:59:59.000Z"), "Asia/Jakarta"),
      3.0
    );
    // Pergantian tepat tengah malam WIB (17:00:00 UTC) memasuki H-0 (+4.0)
    assert.equal(
      calculateExamProximityPenalty("2026-12-15", new Date("2026-12-14T17:00:00.000Z"), "Asia/Jakarta"),
      4.0
    );
    // Zona waktu UTC pada 23:59:59 UTC masih H-1 (+3.0)
    assert.equal(
      calculateExamProximityPenalty("2026-12-15", new Date("2026-12-14T23:59:59.000Z"), "UTC"),
      3.0
    );
  });

  it("calculateAcademicLoadScore: mengintegrasikan kurva eskalasi dinamis dan fallback data lama tanpa examDate", () => {
    const today = new Date("2026-12-10T00:00:00.000Z");
    const schedules = [
      // 3 SKS teori + H-10 (2026-12-20) -> 3.0 + 0.5 = 3.5
      { creditHours: 3, isPracticum: false, isExamWeek: true, examDate: "2026-12-20" },
      // 2 SKS teori + H-0 (2026-12-10) -> 2.0 + 4.0 = 6.0
      { creditHours: 2, isPracticum: false, isExamWeek: true, examDate: "2026-12-10" },
      // 2 SKS teori + isExamWeek true tapi examDate null (data lama) -> 2.0 + 3.0 fallback = 5.0
      { creditHours: 2, isPracticum: false, isExamWeek: true, examDate: null },
      // 2 SKS teori + ujian sudah lewat (2026-12-05) -> 2.0 + 0 = 2.0
      { creditHours: 2, isPracticum: false, isExamWeek: true, examDate: "2026-12-05" },
    ];
    // Total = 3.5 + 6.0 + 5.0 + 2.0 = 16.5
    assert.equal(calculateAcademicLoadScore(schedules, today), 16.5);
  });

  it("menghitung Screen Time Fatigue hanya jika melewati 8 jam", () => {
    assert.equal(calculateScreenTimeFatigue(7.5), 0);
    assert.equal(calculateScreenTimeFatigue(8.0), 0);
    // 10 jam layar: kelebihan 2 jam * 2.5 = 5.0
    assert.equal(calculateScreenTimeFatigue(10.0), 5.0);
  });

  it("menghitung Recovery Score dari jam tidur dan jumlah active break terverifikasi", () => {
    // 8 jam tidur = (8/8)*40 = 40. 2 active break = 2*10 = 20. Total = 60
    assert.equal(calculateRecoveryScore(8.0, 2), 60.0);
    // 6 jam tidur = (6/8)*40 = 30. 0 active break = 0. Total = 30
    assert.equal(calculateRecoveryScore(6.0, 0), 30.0);
  });

  it("menghitung Burnout Risk Index secara terpadu dan mengklasifikasikan status LOW/MODERATE/HIGH", () => {
    // Kasus 1: Mahasiswa seimbang (3 SKS, layar 4 jam, tidur 8 jam, 2 active break)
    // Academic 9 + Screen 8 + SleepDeficit 0 - Break 16 - SleepBonus 5 = -4 -> 0 (LOW)
    const resBalanced = calculateBurnoutRiskIndex(
      [{ creditHours: 3, isPracticum: false }],
      4.0,
      8.0,
      2
    );
    assert.equal(resBalanced.burnoutIndex, 0);
    assert.equal(resBalanced.status, "LOW");

    // Kasus 2: Mahasiswa hari normal tapi kurang tidur (3.5 AL, layar 5.4 jam, tidur 6.3 jam, 0 break)
    // Academic 10.5 + Screen 10.8 + SleepDeficit 10.2 = 31.5 (LOW, responsif & tidak 0)
    const resNormal = calculateBurnoutRiskIndex(
      [
        { creditHours: 2, isPracticum: false },
        { creditHours: 1, isPracticum: true },
      ],
      5.4,
      6.3,
      0
    );
    assert.equal(resNormal.burnoutIndex, 31.5);
    assert.equal(resNormal.status, "LOW");

    // Kasus 3: Mahasiswa sibuk & kurang tidur (8 AL, layar 10 jam, tidur 5 jam, 0 break)
    // Academic 24 + Screen (16 + 7.5 = 23.5) + SleepDeficit 18 = 65.5 (MODERATE)
    const resModerate = calculateBurnoutRiskIndex(
      [
        { creditHours: 4, isPracticum: false },
        { creditHours: 2, isPracticum: true, isExamWeek: false },
        { creditHours: 1, isPracticum: false },
      ],
      10.0,
      5.0,
      0
    );
    assert.equal(resModerate.burnoutIndex, 65.5);
    assert.equal(resModerate.status, "MODERATE");

    // Kasus 4: Mahasiswa overload ekstrem di hari ujian H-0 (13 AL, layar 12 jam, tidur 3.5 jam, 0 break)
    // Academic 39 + Screen (16 + 15 = 31) + SleepDeficit 27 = 97 (HIGH)
    const examToday = new Date("2026-12-15T00:00:00.000Z");
    const resHigh = calculateBurnoutRiskIndex(
      [{ creditHours: 6, isPracticum: true, isExamWeek: true, examDate: examToday }], // 6*1.5 + 4 = 13
      12.0, // (12-8)*2.5 = 10 -> screenStrain = 16 + 15 = 31
      3.5, // (8-3.5)*6 = 27
      0,
      examToday
    );
    assert.equal(resHigh.academicLoadScore, 13);
    assert.equal(resHigh.burnoutIndex, 97);
    assert.equal(resHigh.status, "HIGH");
  });

  it("Edge cases: clamp 0-100 ketat, tidur 0 jam, dan data hilang/NaN/Infinity/negatif aman", () => {
    const today = new Date("2026-12-15T00:00:00.000Z");

    // 1. Raw negatif -> wajib clamp ke 0 (bukan negatif)
    const clampedZero = calculateBurnoutRiskIndex(
      [{ creditHours: 2, isPracticum: false }], // Academic 6
      2.0, // Screen 4
      8.5, // SleepDeficit 0, OptimalBonus -5
      4, // BreakRelief -32 -> raw = 6 + 4 - 32 - 5 = -27 -> clamp 0
      today
    );
    assert.equal(clampedZero.burnoutIndex, 0);
    assert.equal(clampedZero.status, "LOW");

    // 2. Raw > 100 (40 + 35 + 35 = 110) -> wajib clamp ke 100
    const clampedHundred = calculateBurnoutRiskIndex(
      [
        { creditHours: 4, isPracticum: true, isExamWeek: true, examDate: today },
        { creditHours: 4, isPracticum: true, isExamWeek: true, examDate: today },
      ], // AL = 20 -> Academic cap 40
      15.0, // ST = 17.5 -> Screen cap 35
      0.0, // Tidur eksplisit 0 jam -> SleepDeficit cap 35
      0,
      today
    );
    assert.equal(clampedHundred.recoveryScore, 0);
    assert.equal(clampedHundred.burnoutIndex, 100);
    assert.equal(clampedHundred.status, "HIGH");

    // 3. Tidur eksplisit 0 jam TIDAK boleh diimputasi jadi 7.0 jam
    assert.equal(calculateRecoveryScore(0, 0), 0);

    // 4. Data hilang (null/undefined), NaN, Infinity, atau nilai negatif tidak boleh menyebarkan NaN
    const corrupted = calculateBurnoutRiskIndex(
      [
        null,
        { creditHours: -5, isPracticum: false },
        { creditHours: Number.NaN, isPracticum: true },
        { creditHours: Number.POSITIVE_INFINITY, isPracticum: false },
      ],
      Number.NaN,
      null, // missing sleep -> fallback 7.0 jam -> SleepDeficit = 6, Recovery = 35
      -3,
      today
    );
    assert.equal(Number.isFinite(corrupted.burnoutIndex), true);
    assert.equal(corrupted.academicLoadScore, 0);
    assert.equal(corrupted.screenFatigueScore, 0);
    assert.equal(corrupted.recoveryScore, 35); // (7/8)*40 = 35
    assert.equal(corrupted.burnoutIndex, 6); // (8 - 7) * 6 = 6
    assert.equal(corrupted.status, "LOW");

    // 5. Schedules null/undefined + jam fisik > 24 jam dibatasi aman ke [0, 24]
    assert.equal(calculateAcademicLoadScore(null), 0);
    assert.equal(calculateAcademicLoadScore(undefined), 0);
    // screenTime 30 jam disanitasi ke 24 jam -> (24 - 8) * 2.5 = 40.0
    assert.equal(calculateScreenTimeFatigue(30), 40);
    assert.equal(calculateScreenTimeFatigue(-10), 0);
    assert.equal(calculateScreenTimeFatigue(Number.POSITIVE_INFINITY), 0);
  });
});
