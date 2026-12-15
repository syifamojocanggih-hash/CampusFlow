import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ACTIVITY_PROFILES,
  convertAndValidateActivity,
  inferActivityModeFromStepText,
} from "./activityConversion.ts";

describe("Activity Conversion & Biomechanical Validation", () => {
  it("membedakan konversi Naik Tangga, Bersepeda, Jogging, dan Jalan Kaki secara akurat", () => {
    const walk = convertAndValidateActivity({ mode: "WALKING", rawUnits: 100, cadenceSpm: 95 });
    const stairs = convertAndValidateActivity({ mode: "STAIR_CLIMBING", rawUnits: 100, cadenceSpm: 68 });
    const bike = convertAndValidateActivity({ mode: "CYCLING", rawUnits: 100, cadenceSpm: 75 });
    const jog = convertAndValidateActivity({ mode: "JOGGING", rawUnits: 100, cadenceSpm: 155 });

    // Langkah setara tidak sama dengan jalan kaki datar
    assert.equal(walk.equivalentWalkingSteps, 100);
    assert.equal(stairs.equivalentWalkingSteps, 180);
    assert.equal(bike.equivalentWalkingSteps, 150);
    assert.equal(jog.equivalentWalkingSteps, 160);

    // Kalori & elevasi spesifik aktivitas
    assert.equal(walk.caloriesKcal, 4);
    assert.equal(stairs.caloriesKcal, 11);
    assert.equal(stairs.elevationMeters, 17);
    assert.equal(bike.caloriesKcal, 9.5);
    assert.equal(bike.distanceKm, 0.42);
    assert.equal(jog.distanceKm, 0.11);
    assert.equal(stairs.isValidMotion, true);
  });

  it("menolak gerakan tidak wajar (kocokan HP / cadence melebihi batas biomekanik)", () => {
    const fakeShake = convertAndValidateActivity({
      mode: "STAIR_CLIMBING",
      rawUnits: 50,
      cadenceSpm: 185,
      lastNetAcc: 5,
    });
    assert.equal(fakeShake.isValidMotion, false);
    assert.match(fakeShake.validationMessage, /melebihi batas wajar/i);

    const extremeSpike = convertAndValidateActivity({
      mode: "CYCLING",
      rawUnits: 20,
      cadenceSpm: 70,
      lastNetAcc: 24,
    });
    assert.equal(extremeSpike.isValidMotion, false);
    assert.match(extremeSpike.validationMessage, /Guncangan terlalu ekstrem/i);
  });

  it("mendeteksi mode aktivitas dari teks langkah arahan AI Coach", () => {
    assert.equal(
      inferActivityModeFromStepText("Gunakan tangga terdekat menaiki 2 lantai"),
      "STAIR_CLIMBING"
    );
    assert.equal(
      inferActivityModeFromStepText("Bersepeda santai keliling kampus 15 menit"),
      "CYCLING"
    );
    assert.equal(
      inferActivityModeFromStepText("Lakukan jogging ringan 10 menit"),
      "JOGGING"
    );
    assert.equal(
      inferActivityModeFromStepText("Jalan cepat menuju kantin"),
      "WALKING"
    );
    assert.ok(ACTIVITY_PROFILES.STAIR_CLIMBING.mets > ACTIVITY_PROFILES.WALKING.mets);
  });
});
