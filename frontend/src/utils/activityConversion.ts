import type { ActivityIntensity } from "../../../shared/contracts/index.ts";

export type ActivityMode =
  | "WALKING"
  | "STAIR_CLIMBING"
  | "CYCLING"
  | "JOGGING"
  | "ACTIVE_WORKOUT";

export interface ActivityProfile {
  mode: ActivityMode;
  label: string;
  shortLabel: string;
  unitLabel: string;
  mets: number;
  backendIntensity: ActivityIntensity;
  /** Factor konversi unit aktivitas ini ke langkah jalan kaki setara */
  walkingEquivalentFactor: number;
  /** Estimasi kalori terbakar (kkal) per 1 unit gerakan nyata (bb ~65 kg) */
  kcalPerRawUnit: number;
  /** Jarak horizontal (meter) per 1 unit gerakan */
  metersPerRawUnit: number;
  /** Kenaikan elevasi vertikal (meter) per 1 unit (khusus naik tangga) */
  elevationMetersPerUnit: number;
  /** Batas sensor & validasi biomekanik per jenis aktivitas */
  sensor: {
    accelerationThreshold: number; // m/s^2 net
    minStepIntervalMs: number;
    minValidCadence: number;
    maxValidCadence: number;
    maxPlausibleNetAcc: number;
    defaultCadence: number;
  };
}

/**
 * Profil konversi aktivitas fisik berbasis Compendium of Physical Activities (Ainsworth et al., 2011)
 * & IPAQ-SF agar naik tangga, bersepeda, jogging, dan olahraga tidak disamakan dengan jalan kaki datar.
 */
export const ACTIVITY_PROFILES: Record<ActivityMode, ActivityProfile> = {
  WALKING: {
    mode: "WALKING",
    label: "Jalan Kaki",
    shortLabel: "Jalan",
    unitLabel: "langkah",
    mets: 3.3,
    backendIntensity: "WALKING",
    walkingEquivalentFactor: 1.0,
    kcalPerRawUnit: 0.04,
    metersPerRawUnit: 0.75,
    elevationMetersPerUnit: 0,
    sensor: {
      accelerationThreshold: 1.35,
      minStepIntervalMs: 250,
      minValidCadence: 40,
      maxValidCadence: 140,
      maxPlausibleNetAcc: 18,
      defaultCadence: 95,
    },
  },
  STAIR_CLIMBING: {
    mode: "STAIR_CLIMBING",
    label: "Naik Tangga",
    shortLabel: "Tangga",
    unitLabel: "anak tangga",
    mets: 8.0, // Compendium 17134: Climbing stairs, vigorous
    backendIntensity: "VIGOROUS",
    walkingEquivalentFactor: 1.8, // 1 anak tangga setara 1.8 langkah jalan datar
    kcalPerRawUnit: 0.11, // ~2.75x kalori jalan datar per langkah karena beban vertikal gravitasi
    metersPerRawUnit: 0.3, // kedalaman pijakan horizontal per anak tangga
    elevationMetersPerUnit: 0.17, // standar tinggi anak tangga kampus 17 cm
    sensor: {
      accelerationThreshold: 1.65, // dorongan vertikal lebih tinggi dari jalan datar
      minStepIntervalMs: 320, // maks ~187 anak tangga/menit
      minValidCadence: 30,
      maxValidCadence: 125,
      maxPlausibleNetAcc: 22,
      defaultCadence: 68,
    },
  },
  CYCLING: {
    mode: "CYCLING",
    label: "Bersepeda",
    shortLabel: "Sepeda",
    unitLabel: "kayuhan",
    mets: 6.8, // Compendium 01015: Bicycling moderate effort
    backendIntensity: "MODERATE",
    walkingEquivalentFactor: 1.5, // 1 kayuhan pedal setara ~1.5 langkah jalan kaki
    kcalPerRawUnit: 0.095,
    metersPerRawUnit: 4.2, // ~4.2 m per putaran pedal penuh
    elevationMetersPerUnit: 0,
    sensor: {
      accelerationThreshold: 1.05, // ayunan pedal lebih halus tanpa heel-strike
      minStepIntervalMs: 280,
      minValidCadence: 35,
      maxValidCadence: 135, // RPM bersepeda wajar
      maxPlausibleNetAcc: 16,
      defaultCadence: 75,
    },
  },
  JOGGING: {
    mode: "JOGGING",
    label: "Lari / Jogging",
    shortLabel: "Jogging",
    unitLabel: "langkah lari",
    mets: 8.0, // IPAQ-SF Vigorous
    backendIntensity: "VIGOROUS",
    walkingEquivalentFactor: 1.6,
    kcalPerRawUnit: 0.075,
    metersPerRawUnit: 1.1, // stride lari lebih panjang dari jalan kaki
    elevationMetersPerUnit: 0,
    sensor: {
      accelerationThreshold: 2.05, // hentakan kaki lari lebih besar
      minStepIntervalMs: 200, // hingga 300 SPM saat sprint ringan
      minValidCadence: 100,
      maxValidCadence: 220,
      maxPlausibleNetAcc: 30,
      defaultCadence: 155,
    },
  },
  ACTIVE_WORKOUT: {
    mode: "ACTIVE_WORKOUT",
    label: "Olahraga / Peregangan",
    shortLabel: "Olahraga",
    unitLabel: "gerakan",
    mets: 5.0, // Compendium Resistance / Active Calisthenics
    backendIntensity: "MUSCLE_STRENGTHENING",
    walkingEquivalentFactor: 1.4,
    kcalPerRawUnit: 0.065,
    metersPerRawUnit: 0,
    elevationMetersPerUnit: 0,
    sensor: {
      accelerationThreshold: 1.25,
      minStepIntervalMs: 350,
      minValidCadence: 15,
      maxValidCadence: 110,
      maxPlausibleNetAcc: 20,
      defaultCadence: 55,
    },
  },
};

export interface ActivityConversionResult {
  mode: ActivityMode;
  rawUnits: number;
  unitLabel: string;
  equivalentWalkingSteps: number;
  caloriesKcal: number;
  distanceKm: number;
  elevationMeters: number;
  effectiveMetsRate: number;
  metMinutes: number;
  isValidMotion: boolean;
  validationMessage: string;
}

/**
 * Memvalidasi sinyal sensor/cadence untuk mode aktivitas tertentu dan menghitung
 * konversi kalori, jarak, elevasi, MET-menit, serta langkah setara secara akurat.
 */
export function convertAndValidateActivity(input: {
  mode: ActivityMode;
  rawUnits: number;
  cadenceSpm?: number;
  lastNetAcc?: number;
  elapsedMinutes?: number;
}): ActivityConversionResult {
  const profile = ACTIVITY_PROFILES[input.mode] ?? ACTIVITY_PROFILES.WALKING;
  const cleanUnits = Math.max(0, Math.round(input.rawUnits));
  const cadence = Math.max(0, Math.round(input.cadenceSpm ?? 0));
  const netAcc = Math.abs(input.lastNetAcc ?? 0);

  let isValidMotion = true;
  let validationMessage = `Tervalidasi: ${profile.label} (${profile.mets} MET)`;

  if (netAcc > profile.sensor.maxPlausibleNetAcc) {
    isValidMotion = false;
    validationMessage = `Guncangan terlalu ekstrem (${netAcc.toFixed(1)} m/s²) untuk ${profile.label} — tidak dihitung.`;
  } else if (cadence > 0 && cadence > profile.sensor.maxValidCadence) {
    isValidMotion = false;
    validationMessage = `Ritme ${cadence}/mnt melebihi batas wajar ${profile.label} (maks ${profile.sensor.maxValidCadence}/mnt).`;
  } else if (
    cleanUnits >= 5 &&
    cadence > 0 &&
    input.mode === "JOGGING" &&
    cadence < profile.sensor.minValidCadence
  ) {
    validationMessage = `Ritme ${cadence}/mnt masih setara jalan kaki — tingkatkan tempo untuk mode ${profile.label}.`;
  }

  const equivalentWalkingSteps = Math.round(cleanUnits * profile.walkingEquivalentFactor);
  const caloriesKcal = Number((cleanUnits * profile.kcalPerRawUnit).toFixed(1));
  const distanceKm = Number(((cleanUnits * profile.metersPerRawUnit) / 1000).toFixed(2));
  const elevationMeters = Number((cleanUnits * profile.elevationMetersPerUnit).toFixed(1));

  const estimatedMins =
    input.elapsedMinutes && input.elapsedMinutes > 0
      ? input.elapsedMinutes
      : cleanUnits / Math.max(1, profile.sensor.defaultCadence);
  const metMinutes = Number((profile.mets * estimatedMins).toFixed(1));

  return {
    mode: profile.mode,
    rawUnits: cleanUnits,
    unitLabel: profile.unitLabel,
    equivalentWalkingSteps,
    caloriesKcal,
    distanceKm,
    elevationMeters,
    effectiveMetsRate: profile.mets,
    metMinutes,
    isValidMotion,
    validationMessage,
  };
}

/**
 * Mendeteksi jenis aktivitas dari kalimat arahan AI Coach agar validator bar
 * menggunakan target langkah setara & konversi yang sesuai.
 */
export function inferActivityModeFromStepText(stepText: string): ActivityMode {
  const lower = stepText.toLowerCase();
  if (/tangga|naik[\s-]turun/.test(lower)) return "STAIR_CLIMBING";
  if (/sepeda|gowes|cycling/.test(lower)) return "CYCLING";
  if (/lari|jogging|sprint/.test(lower)) return "JOGGING";
  if (/peregangan|regang|otot|futsal|badminton|olahraga/.test(lower)) return "ACTIVE_WORKOUT";
  return "WALKING";
}
