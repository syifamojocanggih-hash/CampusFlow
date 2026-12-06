import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { calculateBurnoutRiskIndex as calcBackend } from "../../backend/src/services/burnoutScoring.ts";
import { calculateBurnoutRiskIndex as calcFrontend } from "../../frontend/src/utils/burnoutCalculator.ts";
import { BURNOUT_CONSTANTS } from "../contracts/index.ts";
import { calculateBurnoutRiskIndex, type ScheduleItemInput } from "./burnoutEngine.ts";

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

describe("Safety Floor & Parity Engine (shared/burnout/burnoutEngine.ts)", () => {
  const today = "2026-12-15";

  it("Aturan Tidur < 4.0 jam: batas persis 3.9 vs 4.0 jam & redaman proporsional breakRelief", () => {
    // 1. Tidur 0 jam + beban ringan + 4 break (sebelumnya: 9 + 12 + 35 - 32 = 24 LOW!)
    // Dengan redaman 0.25x: effectiveBreakRelief = 8 -> 9 + 12 + 35 - 8 = 48 (MODERATE alami)
    const zeroSleepFourBreaks = calculateBurnoutRiskIndex(
      [{ creditHours: 3, isPracticum: false }],
      6.0,
      0.0,
      4,
      today
    );
    assert.equal(zeroSleepFourBreaks.burnoutIndex, 48);
    assert.equal(zeroSleepFourBreaks.status, "MODERATE");

    // 2. Kasus super-ringan: tidur 3.9 jam (< 4.0) + 1 SKS + 1j layar + 4 break
    // Raw aritmetik < 40, tetapi Safety Floor menaikkan paksa ke >= 40 (MODERATE)
    const sleep39 = calculateBurnoutRiskIndex(
      [{ creditHours: 1, isPracticum: false }],
      1.0,
      3.9,
      4,
      today
    );
    assert.equal(sleep39.status, "MODERATE");
    assert.equal(sleep39.burnoutIndex, BURNOUT_CONSTANTS.SAFETY_FLOOR_MODERATE_SCORE);
    assert.equal(sleep39.floorApplied, true);
    assert.match(sleep39.floorReason ?? "", /tidur < 4 jam/i);

    // 3. Tepat batas aman 4.0 jam pada kondisi ringan yang sama -> TIDAK memicu floor tidur < 4 jam
    const sleep40 = calculateBurnoutRiskIndex(
      [{ creditHours: 1, isPracticum: false }],
      1.0,
      4.0,
      4,
      today
    );
    assert.equal(sleep40.floorApplied, false);
    assert.equal(sleep40.floorReason, null);
    assert.equal(sleep40.status, "LOW");
  });

  it("Aturan Ujian H-0..H-2: batas persis H-2 vs H-3 mencegah zona LOW di hari kritis ujian", () => {
    // Beban ujian + tidur ideal 8j + 4 active break -> aritmetika mentah < 40!
    // H-2 (2026-12-17 terhadap 2026-12-15) -> wajib dinaikkan ke minimal MODERATE (>= 40)
    const examH2 = calculateBurnoutRiskIndex(
      [{ creditHours: 3, isPracticum: true, isExamWeek: true, examDate: "2026-12-17" }],
      6.0,
      8.0,
      4,
      today
    );
    assert.equal(examH2.status, "MODERATE");
    assert.equal(examH2.burnoutIndex, BURNOUT_CONSTANTS.SAFETY_FLOOR_MODERATE_SCORE);
    assert.equal(examH2.floorApplied, true);
    assert.match(examH2.floorReason ?? "", /H-0 s\/d H-2/);

    // H-0 (hari H ujian, 2026-12-15) juga tidak boleh LOW
    const examH0 = calculateBurnoutRiskIndex(
      [{ creditHours: 2, isPracticum: false, isExamWeek: true, examDate: "2026-12-15" }],
      2.0,
      8.5,
      4,
      today
    );
    assert.equal(examH0.status, "MODERATE");
    assert.equal(examH0.floorApplied, true);

    // H-3 (2026-12-18) berada di luar jendela H-0..H-2 -> bila skor aritmetika < 40, tetap LOW
    const examH3 = calculateBurnoutRiskIndex(
      [{ creditHours: 3, isPracticum: true, isExamWeek: true, examDate: "2026-12-18" }],
      6.0,
      8.0,
      4,
      today
    );
    assert.equal(examH3.floorApplied, false);
    assert.equal(examH3.floorReason, null);
    assert.equal(examH3.status, "LOW");
  });

  it("Kombinasi tidur < 4 jam DAN ujian <= H-2 menaikkan ke zona minimal RED (HIGH >= 76)", () => {
    const combo = calculateBurnoutRiskIndex(
      [{ creditHours: 2, isPracticum: false, isExamWeek: true, examDate: "2026-12-17" }],
      2.0,
      3.9,
      4,
      today
    );
    assert.equal(combo.status, "HIGH");
    assert.equal(combo.burnoutIndex, BURNOUT_CONSTANTS.SAFETY_FLOOR_HIGH_SCORE);
    assert.equal(combo.floorApplied, true);
    assert.match(combo.floorReason ?? "", /Risiko Tinggi.*tidur < 4 jam.*<= H-2/i);

    // Tidur tepat 4.0 jam + ujian H-2 hanya MODERATE, tidak naik ke HIGH
    const sleep40Combo = calculateBurnoutRiskIndex(
      [{ creditHours: 2, isPracticum: false, isExamWeek: true, examDate: "2026-12-17" }],
      2.0,
      4.0,
      4,
      today
    );
    assert.equal(sleep40Combo.status, "MODERATE");
    assert.equal(sleep40Combo.floorApplied, true);

    // Tidur 3.9 jam + ujian H-3 hanya MODERATE, tidak naik ke HIGH
    const h3Combo = calculateBurnoutRiskIndex(
      [{ creditHours: 2, isPracticum: false, isExamWeek: true, examDate: "2026-12-18" }],
      2.0,
      3.9,
      4,
      today
    );
    assert.equal(h3Combo.status, "MODERATE");
  });

  it("Redaman proporsional breakRelief saat sleepDeficitStrain tinggi", () => {
    // Dengan 0 defisit tidur (8.0j): 2 break mengurangi 16 poin (22 + 12 - 16 - 5 = 13)
    const noDeficitZeroBreak = calculateBurnoutRiskIndex(
      [{ creditHours: 6, isPracticum: false }],
      6.0,
      8.0,
      0,
      today
    );
    const noDeficitTwoBreak = calculateBurnoutRiskIndex(
      [{ creditHours: 6, isPracticum: false }],
      6.0,
      8.0,
      2,
      today
    );
    const reliefAtHealthySleep = noDeficitZeroBreak.burnoutIndex - noDeficitTwoBreak.burnoutIndex;
    assert.equal(reliefAtHealthySleep, 16);

    // Saat tidur 0 jam (sleepDeficit = max 35 -> efektif break = 25%): 2 break hanya mengurangi 4 poin!
    const maxDeficitZeroBreak = calculateBurnoutRiskIndex(
      [{ creditHours: 6, isPracticum: false }],
      6.0,
      0.0,
      0,
      today
    );
    const maxDeficitTwoBreak = calculateBurnoutRiskIndex(
      [{ creditHours: 6, isPracticum: false }],
      6.0,
      0.0,
      2,
      today
    );
    const reliefAtZeroSleep = maxDeficitZeroBreak.burnoutIndex - maxDeficitTwoBreak.burnoutIndex;
    assert.equal(reliefAtZeroSleep, 4);
    assert.ok(reliefAtZeroSleep < reliefAtHealthySleep);
  });

  it("PARITAS Backend (burnoutScoring) === Frontend (burnoutCalculator) pada 300 profil acak + ekstrem", () => {
    const rand = mulberry32(998877);

    // 300 kasus acak deterministic
    for (let i = 0; i < 300; i++) {
      const n = 1 + Math.floor(rand() * 5);
      const schedules: ScheduleItemInput[] = [];
      for (let j = 0; j < n; j++) {
        const isExamWeek = rand() < 0.4;
        const offset = Math.floor(rand() * 16) - 1; // H+1 s/d H-14
        const d = new Date(Date.UTC(2026, 11, 15 + offset));
        schedules.push({
          creditHours: 1 + Math.floor(rand() * 4),
          isPracticum: rand() < 0.35,
          isExamWeek,
          examDate: isExamWeek ? d.toISOString().slice(0, 10) : null,
        });
      }
      const screenHours = Number((rand() * 18).toFixed(1));
      const sleepHours = rand() < 0.05 ? null : Number((rand() * 11).toFixed(1));
      const breaks = Math.floor(rand() * 7);

      const be = calcBackend(schedules, screenHours, sleepHours, breaks, today);
      const fe = calcFrontend(schedules, screenHours, sleepHours, breaks, today);
      assert.deepStrictEqual(be, fe, `Mismatch pada iterasi acak #${i}`);
    }

    // Kasus ekstrem
    const extremes: Array<[any, any, any, any]> = [
      [[], 0, 0, 4],
      [null, Number.NaN, undefined, -5],
      [[{ creditHours: 2, isExamWeek: true, examDate: "2026-12-15" }], 2, 3.9, 6],
      [[{ creditHours: 4, isPracticum: true, isExamWeek: true, examDate: "2026-12-17" }], 16, 0, 0],
      [[{ creditHours: 1, isExamWeek: true, examDate: "2026-12-18" }], 1, 4.0, 4],
    ];
    for (const [sch, scr, slp, brk] of extremes) {
      assert.deepStrictEqual(
        calcBackend(sch, scr, slp, brk, today),
        calcFrontend(sch, scr, slp, brk, today)
      );
    }
  });

  it("Setiap variasi peregangan memakai nilai indeks Recovery & Burnout Relief masing-masing sesuai jurnal", () => {
    const chestRes = calculateBurnoutRiskIndex(
      [{ creditHours: 6, isPracticum: false }],
      6.0,
      8.0,
      1,
      today,
      undefined,
      ["CHEST_OPENER_W_STRETCH"]
    );
    const neckRes = calculateBurnoutRiskIndex(
      [{ creditHours: 6, isPracticum: false }],
      6.0,
      8.0,
      1,
      today,
      undefined,
      ["NECK_LATERAL_STRETCH"]
    );
    const overheadRes = calculateBurnoutRiskIndex(
      [{ creditHours: 6, isPracticum: false }],
      6.0,
      8.0,
      1,
      today,
      undefined,
      ["OVERHEAD_STRETCH"]
    );
    const sideRes = calculateBurnoutRiskIndex(
      [{ creditHours: 6, isPracticum: false }],
      6.0,
      8.0,
      1,
      today,
      undefined,
      ["SIDE_TRUNK_STRETCH"]
    );

    // Tidur 8.0j = 40 recovery base; masing-masing gerakan menambahkan indeks unik (+12, +11, +10, +9)
    assert.equal(chestRes.recoveryScore, 52);
    assert.equal(neckRes.recoveryScore, 51);
    assert.equal(overheadRes.recoveryScore, 50);
    assert.equal(sideRes.recoveryScore, 49);

    // Strain 18 (6 SKS * 3.0) + 12 (6j layar * 2.0) - 5 (bonus tidur) = 25; dikurangi relief per gerakan (10, 9, 8, 7)
    assert.equal(chestRes.burnoutIndex, 15);
    assert.equal(neckRes.burnoutIndex, 16);
    assert.equal(overheadRes.burnoutIndex, 17);
    assert.equal(sideRes.burnoutIndex, 18);
  });
});
