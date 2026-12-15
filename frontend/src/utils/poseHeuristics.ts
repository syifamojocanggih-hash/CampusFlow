/**
 * Kinematic Posture & Pose Heuristics Engine (100% On-Device MediaPipe)
 * CampusFlow PWA — Branch feat/vision-guard
 */

import type { PostureBaseline } from "@/types";
import { getUserScopedKey } from "./userScopedStorage.ts";
import {
  ACTIVE_BREAK_STRETCH_PROTOCOLS,
  POSE_LANDMARK_INDICES,
  VISION_THRESHOLDS as SHARED_VISION_THRESHOLDS,
  calcAngleDegrees,
  calcAngleDegrees3D,
  calcDistance2D,
  getStretchProtocolMeta,
  isStretchPoseValid,
  type ActiveBreakStretchType,
  type NormalizedLandmark,
  type PostureMetrics,
  type StretchProtocolMeta,
} from "../../../shared/vision/poseHeuristics.ts";

export {
  ACTIVE_BREAK_STRETCH_PROTOCOLS,
  POSE_LANDMARK_INDICES,
  calcAngleDegrees,
  calcAngleDegrees3D,
  calcDistance2D,
  getStretchProtocolMeta,
  isStretchPoseValid,
  type ActiveBreakStretchType,
  type NormalizedLandmark,
  type PostureMetrics,
  type StretchProtocolMeta,
};

export interface PostureEvaluationResult {
  isPresent: boolean;
  armsVisible: boolean;
  isSlouching: boolean;
  isTooClose: boolean;
  isLeaningAsymmetric: boolean;
  isOverheadStretchValid: boolean;
  isNeckStretchValid: boolean;
  isChestOpenerValid: boolean;
  isSideTrunkStretchValid: boolean;
  isStandingUp: boolean;
  metrics: PostureMetrics;
  rawMetrics?: {
    torsoNeckAngleDiff: number;
    shoulderDeltaY: number;
  };
}

export const VISION_THRESHOLDS = {
  ...SHARED_VISION_THRESHOLDS,
  SLOUCH_TORSO_ANGLE_DIFF_DEG: 15.0,
  ABSENT_VISIBILITY_THRESHOLD: 0.25,
  CALIBRATION_TARGET_FRAMES: 60,
} as const;

export const POSTURE_BASELINE_STORAGE_KEY = "campusflow_posture_baseline";
const FALLBACK_BASELINE_KEY = "cf_posture_baseline";
const getScopedBaselineKey = () => getUserScopedKey(POSTURE_BASELINE_STORAGE_KEY);
const getScopedFallbackBaselineKey = () => getUserScopedKey(FALLBACK_BASELINE_KEY);

/**
 * Mengambil satu frame data untuk baseline kalibrasi jika visibility bahu > 0.6.
 */
export function extractFrameBaseline(landmarks: NormalizedLandmark[]): {
  shoulderWidth: number;
  shoulderY: number;
  neckVerticalDist: number;
  torsoNeckAngle: number;
} | null {
  const nose = landmarks[POSE_LANDMARK_INDICES.NOSE];
  const leftEar = landmarks[POSE_LANDMARK_INDICES.LEFT_EAR];
  const rightEar = landmarks[POSE_LANDMARK_INDICES.RIGHT_EAR];
  const leftSh = landmarks[POSE_LANDMARK_INDICES.LEFT_SHOULDER];
  const rightSh = landmarks[POSE_LANDMARK_INDICES.RIGHT_SHOULDER];
  const leftHip = landmarks[POSE_LANDMARK_INDICES.LEFT_HIP];
  const rightHip = landmarks[POSE_LANDMARK_INDICES.RIGHT_HIP];

  if (!leftSh || !rightSh) {
    return null;
  }

  const leftVis = leftSh.visibility ?? 1;
  const rightVis = rightSh.visibility ?? 1;
  const avgShoulderVis = (leftVis + rightVis) / 2;
  if (avgShoulderVis < VISION_THRESHOLDS.MIN_CALIBRATION_VISIBILITY) {
    return null;
  }

  const shoulderWidth = calcDistance2D(leftSh, rightSh);
  const shoulderY = (leftSh.y + rightSh.y) / 2;

  // Gunakan telinga jika terlihat, fallback ke hidung jika tertutup rambut/headset/bayangan
  const hasEars =
    leftEar &&
    rightEar &&
    (leftEar.visibility ?? 1) > 0.35 &&
    (rightEar.visibility ?? 1) > 0.35;

  const earY = hasEars ? (leftEar.y + rightEar.y) / 2 : (nose?.y ?? shoulderY - 0.15);
  const earX = hasEars ? (leftEar.x + rightEar.x) / 2 : (nose?.x ?? (leftSh.x + rightSh.x) / 2);
  const neckVerticalDist = Math.max(0.05, shoulderY - earY);

  const midEar: NormalizedLandmark = { x: earX, y: earY, z: 0 };
  const midSh: NormalizedLandmark = { x: (leftSh.x + rightSh.x) / 2, y: shoulderY, z: 0 };

  let torsoNeckAngle = 180;
  if (leftHip && rightHip && (leftHip.visibility ?? 0) > 0.25 && (rightHip.visibility ?? 0) > 0.25) {
    const midHip: NormalizedLandmark = {
      x: (leftHip.x + rightHip.x) / 2,
      y: (leftHip.y + rightHip.y) / 2,
      z: 0,
    };
    torsoNeckAngle = calcAngleDegrees(midEar, midSh, midHip);
  }

  return {
    shoulderWidth,
    shoulderY,
    neckVerticalDist,
    torsoNeckAngle,
  };
}

/**
 * Akumulator kalibrasi 5 detik (target 100 frame valid).
 */
export class BaselineCalibrator {
  private samples: Array<{
    shoulderWidth: number;
    shoulderY: number;
    neckVerticalDist: number;
    torsoNeckAngle: number;
  }> = [];

  private targetFrames: number;

  constructor(targetFrames: number = VISION_THRESHOLDS.CALIBRATION_TARGET_FRAMES) {
    this.targetFrames = targetFrames;
  }

  public addFrame(landmarks: NormalizedLandmark[]): {
    valid: boolean;
    collected: number;
    target: number;
    progress: number;
  } {
    const sample = extractFrameBaseline(landmarks);
    if (sample) {
      this.samples.push(sample);
    }
    return {
      valid: sample !== null,
      collected: this.samples.length,
      target: this.targetFrames,
      progress: Math.min(1, this.samples.length / this.targetFrames),
    };
  }

  public isComplete(): boolean {
    return this.samples.length >= this.targetFrames;
  }

  public getProgress(): number {
    return Math.min(1, this.samples.length / this.targetFrames);
  }

  public getCount(): number {
    return this.samples.length;
  }

  public finalize(): PostureBaseline | null {
    if (this.samples.length === 0) return null;

    const count = this.samples.length;
    const totals = this.samples.reduce(
      (acc, s) => ({
        shoulderWidth: acc.shoulderWidth + s.shoulderWidth,
        shoulderY: acc.shoulderY + s.shoulderY,
        neckVerticalDist: acc.neckVerticalDist + s.neckVerticalDist,
        torsoNeckAngle: acc.torsoNeckAngle + s.torsoNeckAngle,
      }),
      { shoulderWidth: 0, shoulderY: 0, neckVerticalDist: 0, torsoNeckAngle: 0 }
    );

    const baseline: PostureBaseline = {
      shoulderWidth: Number((totals.shoulderWidth / count).toFixed(4)),
      shoulderY: Number((totals.shoulderY / count).toFixed(4)),
      neckVerticalDist: Number((totals.neckVerticalDist / count).toFixed(4)),
      torsoNeckAngle: Number((totals.torsoNeckAngle / count).toFixed(2)),
      timestamp: Date.now(),
    };

    saveBaselineToStorage(baseline);
    return baseline;
  }

  public reset(): void {
    this.samples = [];
  }
}

/**
 * Simpan baseline kalibrasi ke LocalStorage.
 */
export function saveBaselineToStorage(baseline: PostureBaseline): void {
  if (typeof localStorage === "undefined") return;
  const json = JSON.stringify(baseline);
  try {
    localStorage.setItem(getScopedBaselineKey(), json);
    localStorage.setItem(getScopedFallbackBaselineKey(), json);
  } catch (err) {
    console.warn("Gagal menyimpan baseline ke localStorage:", err);
  }
}

/**
 * Muat baseline kalibrasi dari LocalStorage.
 */
export function loadBaselineFromStorage(): PostureBaseline | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw =
      localStorage.getItem(getScopedBaselineKey()) ||
      localStorage.getItem(getScopedFallbackBaselineKey());
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PostureBaseline;
    if (
      typeof parsed?.shoulderWidth === "number" &&
      typeof parsed?.shoulderY === "number" &&
      typeof parsed?.neckVerticalDist === "number"
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Hapus baseline dari LocalStorage.
 */
export function clearBaselineFromStorage(): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(getScopedBaselineKey());
    localStorage.removeItem(getScopedFallbackBaselineKey());
  } catch {
    // ignore
  }
}

/**
 * Exponential Moving Average (EMA, alpha = 0.25) untuk memperhalus noise frame kamera.
 */
export class PostureEmaSmoother {
  private readonly alpha: number;
  private state: PostureMetrics | null = null;

  constructor(alpha: number = VISION_THRESHOLDS.EMA_ALPHA) {
    this.alpha = alpha;
  }

  public smooth(sample: PostureMetrics): PostureMetrics {
    if (!this.state) {
      this.state = { ...sample };
      return this.state;
    }

    const blend = (prev: number, curr: number) =>
      this.alpha * curr + (1 - this.alpha) * prev;

    this.state = {
      neckRatio: Number(blend(this.state.neckRatio, sample.neckRatio).toFixed(2)),
      depthRatio: Number(blend(this.state.depthRatio, sample.depthRatio).toFixed(2)),
      shoulderTiltDeg: Number(blend(this.state.shoulderTiltDeg, sample.shoulderTiltDeg).toFixed(1)),
    };
    return this.state;
  }

  public getState(): PostureMetrics | null {
    return this.state;
  }

  public reset(): void {
    this.state = null;
  }
}

function isLandmarkVisible(
  lm: NormalizedLandmark | undefined,
  minVis: number = VISION_THRESHOLDS.MIN_ARM_VISIBILITY
): boolean {
  return Boolean(lm && (lm.visibility ?? 0) >= minVis);
}

/**
 * Mengevaluasi satu frame postur real-time terhadap baseline kalibrasi pengguna.
 * Mendukung optional 3D `worldLandmarks` dari MediaPipe untuk perhitungan sudut siku anti-distorsi perspektif.
 */
export function evaluatePostureFrame(
  landmarks: NormalizedLandmark[],
  baseline: PostureBaseline,
  worldLandmarks?: NormalizedLandmark[] | null
): PostureEvaluationResult {
  const nose = landmarks[POSE_LANDMARK_INDICES.NOSE];
  const leftEar = landmarks[POSE_LANDMARK_INDICES.LEFT_EAR];
  const rightEar = landmarks[POSE_LANDMARK_INDICES.RIGHT_EAR];
  const leftSh = landmarks[POSE_LANDMARK_INDICES.LEFT_SHOULDER];
  const rightSh = landmarks[POSE_LANDMARK_INDICES.RIGHT_SHOULDER];
  const leftElb = landmarks[POSE_LANDMARK_INDICES.LEFT_ELBOW];
  const rightElb = landmarks[POSE_LANDMARK_INDICES.RIGHT_ELBOW];
  const leftWrist = landmarks[POSE_LANDMARK_INDICES.LEFT_WRIST];
  const rightWrist = landmarks[POSE_LANDMARK_INDICES.RIGHT_WRIST];
  const leftHip = landmarks[POSE_LANDMARK_INDICES.LEFT_HIP];
  const rightHip = landmarks[POSE_LANDMARK_INDICES.RIGHT_HIP];

  const noseVis = nose?.visibility ?? 0;
  const leftShVis = leftSh?.visibility ?? 0;
  const rightShVis = rightSh?.visibility ?? 0;

  // Kehadiran user di depan kamera
  const isPresent =
    noseVis > VISION_THRESHOLDS.MIN_PRESENT_VISIBILITY &&
    leftShVis > VISION_THRESHOLDS.MIN_PRESENT_VISIBILITY &&
    rightShVis > VISION_THRESHOLDS.MIN_PRESENT_VISIBILITY &&
    Boolean(rightSh && leftEar && rightEar);

  // Deteksi berdiri atau meninggalkan meja
  const isStandingUpByVisibility =
    noseVis < VISION_THRESHOLDS.ABSENT_VISIBILITY_THRESHOLD &&
    leftShVis < VISION_THRESHOLDS.ABSENT_VISIBILITY_THRESHOLD;

  if (!isPresent) {
    return {
      isPresent: false,
      armsVisible: false,
      isSlouching: false,
      isTooClose: false,
      isLeaningAsymmetric: false,
      isOverheadStretchValid: false,
      isNeckStretchValid: false,
      isChestOpenerValid: false,
      isSideTrunkStretchValid: false,
      isStandingUp: true || isStandingUpByVisibility,
      metrics: { neckRatio: 1, depthRatio: 1, shoulderTiltDeg: 0 },
    };
  }

  const currShoulderWidth = calcDistance2D(leftSh, rightSh);
  const currShoulderY = (leftSh.y + rightSh.y) / 2;
  const currEarY = (leftEar.y + rightEar.y) / 2;
  const currNeckDist = currShoulderY - currEarY;

  const neckRatio = currNeckDist / baseline.neckVerticalDist;
  const depthRatio = currShoulderWidth / Math.max(0.01, baseline.shoulderWidth);
  const shoulderTiltDeg =
    (Math.atan2(Math.abs(leftSh.y - rightSh.y), Math.abs(leftSh.x - rightSh.x)) * 180) / Math.PI;

  // Cek sudut torso-leher jika hips terdeteksi
  let torsoAngleDiff = 0;
  if (leftHip && rightHip && (leftHip.visibility ?? 0) > 0.3) {
    const midEar: NormalizedLandmark = { x: (leftEar.x + rightEar.x) / 2, y: currEarY, z: 0 };
    const midSh: NormalizedLandmark = { x: (leftSh.x + rightSh.x) / 2, y: currShoulderY, z: 0 };
    const midHip: NormalizedLandmark = {
      x: (leftHip.x + rightHip.x) / 2,
      y: (leftHip.y + rightHip.y) / 2,
      z: 0,
    };
    const currTorsoAngle = calcAngleDegrees(midEar, midSh, midHip);
    torsoAngleDiff = Math.abs(currTorsoAngle - baseline.torsoNeckAngle);
  }

  const shoulderDeltaY = currShoulderY - baseline.shoulderY;

  // Evaluasi Heuristik Postur
  const isSlouching =
    neckRatio < VISION_THRESHOLDS.SLOUCH_NECK_RATIO ||
    torsoAngleDiff > VISION_THRESHOLDS.SLOUCH_TORSO_ANGLE_DIFF_DEG ||
    shoulderDeltaY > VISION_THRESHOLDS.SLOUCH_SHOULDER_DROP_Y;

  const isTooClose = depthRatio >= VISION_THRESHOLDS.TOO_CLOSE_DEPTH_RATIO;
  const isLeaningAsymmetric = shoulderTiltDeg > VISION_THRESHOLDS.ASYMMETRIC_TILT_DEG;

  // Verifikasi visibility siku & pergelangan tangan agar tidak membaca tebakan koordinat di luar frame
  const leftArmVisible = isLandmarkVisible(leftElb) && isLandmarkVisible(leftWrist);
  const rightArmVisible = isLandmarkVisible(rightElb) && isLandmarkVisible(rightWrist);
  const bothArmsVisible = leftArmVisible && rightArmVisible;

  // Gunakan worldLandmarks (3D meter) jika tersedia untuk sudut siku yang akurat dari berbagai sudut kamera
  const wLeftSh = worldLandmarks?.[POSE_LANDMARK_INDICES.LEFT_SHOULDER];
  const wRightSh = worldLandmarks?.[POSE_LANDMARK_INDICES.RIGHT_SHOULDER];
  const wLeftElb = worldLandmarks?.[POSE_LANDMARK_INDICES.LEFT_ELBOW];
  const wRightElb = worldLandmarks?.[POSE_LANDMARK_INDICES.RIGHT_ELBOW];
  const wLeftWrist = worldLandmarks?.[POSE_LANDMARK_INDICES.LEFT_WRIST];
  const wRightWrist = worldLandmarks?.[POSE_LANDMARK_INDICES.RIGHT_WRIST];

  const leftElbowAngle = leftArmVisible
    ? wLeftSh && wLeftElb && wLeftWrist
      ? calcAngleDegrees3D(wLeftSh, wLeftElb, wLeftWrist)
      : calcAngleDegrees(leftSh, leftElb, leftWrist)
    : 0;
  const rightElbowAngle = rightArmVisible
    ? wRightSh && wRightElb && wRightWrist
      ? calcAngleDegrees3D(wRightSh, wRightElb, wRightWrist)
      : calcAngleDegrees(rightSh, rightElb, rightWrist)
    : 0;

  // Active Break Pose 1: Overhead Stretch Valid
  const isOverheadStretchValid =
    bothArmsVisible &&
    (leftWrist.y < nose.y || leftWrist.y < 0.3) &&
    (rightWrist.y < nose.y || rightWrist.y < 0.3) &&
    leftWrist.y < leftSh.y &&
    rightWrist.y < rightSh.y &&
    leftElbowAngle > VISION_THRESHOLDS.OVERHEAD_ELBOW_MIN_DEG &&
    rightElbowAngle > VISION_THRESHOLDS.OVERHEAD_ELBOW_MIN_DEG;

  // Active Break Pose 2: Lateral Neck Stretch (Upper Trapezius — Tunwattanapong et al., 2016)
  const earsVisible =
    isLandmarkVisible(leftEar, 0.25) && isLandmarkVisible(rightEar, 0.25);
  const earTiltDeg =
    (Math.atan2(Math.abs(leftEar.y - rightEar.y), Math.max(0.01, Math.abs(leftEar.x - rightEar.x))) *
      180) /
    Math.PI;
  const isNeckStretchValid =
    earsVisible &&
    earTiltDeg >= VISION_THRESHOLDS.NECK_LATERAL_TILT_MIN_DEG &&
    shoulderTiltDeg <= VISION_THRESHOLDS.NECK_MAX_SHOULDER_TILT_DEG;

  // Active Break Pose 3: Chest Opener / W-Stretch (Scapular Retraction — Tunwattanapong 2016; Shariat 2018)
  const wristSpan = bothArmsVisible ? Math.abs(leftWrist.x - rightWrist.x) : 0;
  const isChestOpenerValid =
    bothArmsVisible &&
    wristSpan >= currShoulderWidth * VISION_THRESHOLDS.CHEST_OPENER_MIN_WRIST_SPAN_RATIO &&
    leftElb.y <= leftSh.y + 0.16 &&
    rightElb.y <= rightSh.y + 0.16 &&
    leftWrist.y < leftElb.y - 0.02 &&
    rightWrist.y < rightElb.y - 0.02 &&
    leftElbowAngle >= VISION_THRESHOLDS.CHEST_OPENER_ELBOW_MIN_DEG &&
    leftElbowAngle <= VISION_THRESHOLDS.CHEST_OPENER_ELBOW_MAX_DEG &&
    rightElbowAngle >= VISION_THRESHOLDS.CHEST_OPENER_ELBOW_MIN_DEG &&
    rightElbowAngle <= VISION_THRESHOLDS.CHEST_OPENER_ELBOW_MAX_DEG;

  // Active Break Pose 4: Side Trunk Bend (Lateral Torso Stretch — Tunwattanapong 2016; Radwan 2022)
  const leftArmRaised =
    leftArmVisible && leftWrist.y < nose.y && leftElbowAngle >= VISION_THRESHOLDS.SIDE_TRUNK_ELBOW_MIN_DEG;
  const rightArmRaised =
    rightArmVisible && rightWrist.y < nose.y && rightElbowAngle >= VISION_THRESHOLDS.SIDE_TRUNK_ELBOW_MIN_DEG;
  const isSideTrunkStretchValid =
    leftArmRaised !== rightArmRaised &&
    shoulderTiltDeg >= VISION_THRESHOLDS.SIDE_TRUNK_MIN_SHOULDER_TILT_DEG;

  // Active Break Option B: Standing Up
  const isStandingUp =
    currShoulderY < baseline.shoulderY - VISION_THRESHOLDS.STAND_UP_SHOULDER_DELTA_Y ||
    isStandingUpByVisibility;

  return {
    isPresent,
    armsVisible: bothArmsVisible,
    isSlouching,
    isTooClose,
    isLeaningAsymmetric,
    isOverheadStretchValid,
    isNeckStretchValid,
    isChestOpenerValid,
    isSideTrunkStretchValid,
    isStandingUp,
    metrics: {
      neckRatio: Number(neckRatio.toFixed(2)),
      depthRatio: Number(depthRatio.toFixed(2)),
      shoulderTiltDeg: Number(shoulderTiltDeg.toFixed(1)),
    },
    rawMetrics: {
      torsoNeckAngleDiff: Number(torsoAngleDiff.toFixed(1)),
      shoulderDeltaY: Number(shoulderDeltaY.toFixed(3)),
    },
  };
}

/**
 * Estimasi jarak fisik mata ke layar monitor dalam Centimeter (cm)
 * berdasarkan rasio lebar bahu aktual terhadap baseline (standar ergonomis OSHA 50-70 cm).
 */
export function estimateMonitorDistanceCm(
  depthRatio: number,
  baseDistanceCm: number = 60
): { distanceCm: number; status: "TERLALU_DEKAT" | "IDEAL" | "JAUH" } {
  const safeDepth = Math.max(0.5, Math.min(2.5, depthRatio));
  const estimatedCm = Math.round(baseDistanceCm / safeDepth);

  if (depthRatio >= VISION_THRESHOLDS.TOO_CLOSE_DEPTH_RATIO || estimatedCm < 48) {
    return { distanceCm: estimatedCm, status: "TERLALU_DEKAT" };
  }
  if (depthRatio <= 0.85 || estimatedCm > 75) {
    return { distanceCm: estimatedCm, status: "JAUH" };
  }
  return { distanceCm: estimatedCm, status: "IDEAL" };
}

/**
 * Menghitung Skor Kesehatan Postur Dinamis (0 - 100%)
 */
export function calculatePostureHealthScore(
  goodSeconds: number,
  totalSeconds: number
): { score: number; grade: "SANGAT_BAIK" | "BAIK" | "PERLU_PERBAIKAN" } {
  if (totalSeconds <= 0) {
    return { score: 100, grade: "SANGAT_BAIK" };
  }
  const ratio = Math.max(0, Math.min(1, goodSeconds / totalSeconds));
  const score = Math.round(ratio * 100);

  if (score >= 85) return { score, grade: "SANGAT_BAIK" };
  if (score >= 65) return { score, grade: "BAIK" };
  return { score, grade: "PERLU_PERBAIKAN" };
}

/**
 * Titik jangkar spasial (spatial anchor) untuk pelacakan persisten pengguna utama.
 */
export interface TrackedPersonAnchor {
  x: number;
  y: number;
  shoulderWidth: number;
}

/**
 * Memilih pose pengguna utama (Primary User) saat banyak orang masuk ke dalam frame kamera.
 * Mengeliminasi distraksi orang di latar belakang dengan memprioritaskan:
 * 1. Skala bahu & kedekatan (pengguna di depan layar berukuran lebih besar daripada orang di latar).
 * 2. Posisi sentral (pengguna meja belajar berada di dekat sumbu horizontal x ~ 0.5).
 * 3. Kontinuitas temporal spasial (mencegah perpindahan ID ke orang lain yang melintas).
 * 4. Kesesuaian baseline yang telah terkalibrasi.
 */
export function selectPrimaryUserPose(
  poses: NormalizedLandmark[][],
  lastTracked?: TrackedPersonAnchor | null,
  baseline?: PostureBaseline | null
): { primaryPose: NormalizedLandmark[]; primaryIndex: number; newAnchor: TrackedPersonAnchor } | null {
  if (!poses || poses.length === 0) return null;

  if (poses.length === 1) {
    const p = poses[0];
    const leftSh = p[POSE_LANDMARK_INDICES.LEFT_SHOULDER];
    const rightSh = p[POSE_LANDMARK_INDICES.RIGHT_SHOULDER];
    if (leftSh && rightSh) {
      const sw = calcDistance2D(leftSh, rightSh);
      const anchor: TrackedPersonAnchor = {
        x: (leftSh.x + rightSh.x) / 2,
        y: (leftSh.y + rightSh.y) / 2,
        shoulderWidth: sw,
      };
      return { primaryPose: p, primaryIndex: 0, newAnchor: anchor };
    }
    return { primaryPose: p, primaryIndex: 0, newAnchor: { x: 0.5, y: 0.5, shoulderWidth: 0.3 } };
  }

  let bestIndex = 0;
  let bestScore = -Infinity;
  let bestAnchor: TrackedPersonAnchor = { x: 0.5, y: 0.5, shoulderWidth: 0.3 };

  for (let idx = 0; idx < poses.length; idx++) {
    const pose = poses[idx];
    const leftSh = pose[POSE_LANDMARK_INDICES.LEFT_SHOULDER];
    const rightSh = pose[POSE_LANDMARK_INDICES.RIGHT_SHOULDER];

    if (!leftSh || !rightSh) continue;

    const vis = ((leftSh.visibility ?? 1) + (rightSh.visibility ?? 1)) / 2;
    if (vis < 0.25) continue; // Abaikan figur samar atau tertutup di latar belakang

    const midX = (leftSh.x + rightSh.x) / 2;
    const midY = (leftSh.y + rightSh.y) / 2;
    const sw = calcDistance2D(leftSh, rightSh);

    // 1. Ukuran/Kedekatan: Pengguna di depan monitor memiliki lebar bahu jauh lebih besar (~0.22 - 0.50 vs < 0.12)
    const sizeScore = Math.min(1.0, sw / 0.32);

    // 2. Sentrisitas: Pengguna duduk di tengah frame kamera (midX ~ 0.5)
    const distCenter = Math.abs(midX - 0.5);
    const centerScore = Math.max(0, 1.0 - distCenter * 2.2);

    // 3. Kontinuitas Temporal: Mengunci orang yang sama dengan frame sebelumnya
    let continuityScore = 0.5;
    if (lastTracked) {
      const posDist = Math.hypot(midX - lastTracked.x, midY - lastTracked.y);
      const widthDiff = Math.abs(sw - lastTracked.shoulderWidth);
      continuityScore = Math.max(0, 1.0 - posDist * 2.5 - widthDiff * 2.0);
    }

    // 4. Keselarasan Baseline: Jika sudah dikalibrasi, prioritaskan yang mirip ukuran baseline
    let baselineScore = 0.5;
    if (baseline) {
      const bWidthDiff = Math.abs(sw - baseline.shoulderWidth) / baseline.shoulderWidth;
      const bYDiff = Math.abs(midY - baseline.shoulderY);
      baselineScore = Math.max(0, 1.0 - bWidthDiff * 1.5 - bYDiff * 2.0);
    }

    const totalScore =
      sizeScore * 3.0 +
      centerScore * 1.5 +
      (lastTracked ? continuityScore * 4.0 : 0) +
      (baseline ? baselineScore * 2.5 : 0) +
      vis * 0.5;

    if (totalScore > bestScore) {
      bestScore = totalScore;
      bestIndex = idx;
      bestAnchor = { x: midX, y: midY, shoulderWidth: sw };
    }
  }

  return {
    primaryPose: poses[bestIndex],
    primaryIndex: bestIndex,
    newAnchor: bestAnchor,
  };
}

