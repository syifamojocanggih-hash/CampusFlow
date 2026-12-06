/**
 * Modul Heuristik Kinematika & Vision AI CampusFlow (100% On-Device).
 * Dikelola di branch `main` (Ibra @flyingdutchman) dan diturunkan ke `frontend`.
 * Referensi spesifikasi: docs/vision/VISION_SPEC.md
 */
import type { PostureBaseline } from "../contracts/index.ts";

export interface NormalizedLandmark {
  x: number;
  y: number;
  z: number;
  visibility?: number;
}

export interface PostureMetrics {
  neckRatio: number;
  depthRatio: number;
  shoulderTiltDeg: number;
}

export type ActiveBreakStretchType =
  | "OVERHEAD_STRETCH"
  | "NECK_LATERAL_STRETCH"
  | "CHEST_OPENER_W_STRETCH"
  | "SIDE_TRUNK_STRETCH";

export interface StretchProtocolMeta {
  id: ActiveBreakStretchType;
  label: string;
  shortLabel: string;
  targetArea: string;
  instruction: string;
  holdingCue: string;
  /** Kontribusi poin Recovery Score CampusFlow (+poin/sesi) yang diturunkan dari efek klinis jurnal. */
  recoveryIndexPoints: number;
  /** Reduksi beban Burnout CampusFlow (-poin/sesi sebelum redaman defisit tidur). */
  burnoutReliefPoints: number;
  /** Ringkasan metrik kuantitatif terverifikasi dari jurnal acuan. */
  journalMetricSummary: string;
  citation: string;
  doi: string;
}

/**
 * Protokol peregangan tubuh bagian atas berbasis studi RCT, systematic review & meta-analisis terverifikasi
 * (Tunwattanapong et al. 2016; Shariat et al. 2018; Radwan et al. 2022; Albulescu et al. 2022).
 * Tiap gerakan memiliki bobot indeks pemulihan sendiri sesuai area target & besaran efek di jurnal.
 */
export const ACTIVE_BREAK_STRETCH_PROTOCOLS: readonly StretchProtocolMeta[] = [
  {
    id: "OVERHEAD_STRETCH",
    label: "Overhead Arm Stretch",
    shortLabel: "Tangan ke Atas",
    targetArea: "Punggung atas, bahu, & dekompresi tulang belakang",
    instruction: "Angkat kedua tangan lurus ke atas kepala sejajar telinga",
    holdingCue: "Bagus! Tahan kedua tangan lurus di atas...",
    recoveryIndexPoints: 10,
    burnoutReliefPoints: 8.0,
    journalMetricSummary:
      "Meta-analisis active micro-breaks (N=2.335): peningkatan vigor d = 0,36 & penurunan fatigue d = 0,35 (p < 0,001)",
    citation: "Albulescu et al. (2022), PLOS ONE; Shariat et al. (2018)",
    doi: "10.1371/journal.pone.0272460",
  },
  {
    id: "NECK_LATERAL_STRETCH",
    label: "Lateral Neck Stretch",
    shortLabel: "Leher Samping",
    targetArea: "Otot upper trapezius & ketegangan leher-kepala akibat layar",
    instruction: "Miringkan kepala perlahan ke kiri atau kanan sambil jaga bahu tetap rileks sejajar",
    holdingCue: "Bagus! Tahan miring kepala & leher perlahan tanpa mengangkat bahu...",
    recoveryIndexPoints: 11,
    burnoutReliefPoints: 9.0,
    journalMetricSummary:
      "Penurunan nyeri leher VAS -1,4, disabilitas NPQ -4,8, skor CMDQ leher -10,55, & kualitas fisik SF-36 +14,0",
    citation: "Tunwattanapong et al. (2016), Clin. Rehabil.; Shariat et al. (2018)",
    doi: "10.1177/0269215515575747",
  },
  {
    id: "CHEST_OPENER_W_STRETCH",
    label: "Chest Opener (W-Stretch)",
    shortLabel: "Buka Dada & Bahu",
    targetArea: "Otot dada (pektoralis) & retraksi bahu anti-membungkuk",
    instruction: "Buka kedua lengan lebar ke samping membentuk huruf W (siku sejajar bahu, tangan terangkat)",
    holdingCue: "Bagus! Rasakan dada terbuka & tulang belikat tertarik ke belakang...",
    recoveryIndexPoints: 12,
    burnoutReliefPoints: 10.0,
    journalMetricSummary:
      "Penurunan skor nyeri bahu tertinggi di RCT CMDQ: -12,17 (kanan) & -11,10 (kiri) dibanding kelompok kontrol",
    citation: "Shariat et al. (2018), Braz. J. Phys. Ther.; Tunwattanapong et al. (2016)",
    doi: "10.1016/j.bjpt.2017.09.003",
  },
  {
    id: "SIDE_TRUNK_STRETCH",
    label: "Side Trunk Bend",
    shortLabel: "Samping Tubuh",
    targetArea: "Sisi punggung atas, punggung bawah, latissimus, & kelenturan torso",
    instruction: "Angkat satu tangan lurus ke atas kepala lalu miringkan tubuh perlahan ke sisi berlawanan",
    holdingCue: "Bagus! Tahan regangan sisi tubuh dengan napas teratur...",
    recoveryIndexPoints: 9,
    burnoutReliefPoints: 7.0,
    journalMetricSummary:
      "Penurunan skor nyeri punggung bawah CMDQ -7,80 & meredakan kekakuan statis duduk dalam jeda aktif 2–3 menit",
    citation: "Shariat et al. (2018); Radwan et al. (2022), Cogent Eng.",
    doi: "10.1080/23311916.2022.2026206",
  },
] as const;

export function getStretchProtocolMeta(poseType?: string | null): StretchProtocolMeta {
  return (
    ACTIVE_BREAK_STRETCH_PROTOCOLS.find((p) => p.id === poseType) ??
    ACTIVE_BREAK_STRETCH_PROTOCOLS[0]
  );
}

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
}

export const POSE_LANDMARK_INDICES = {
  NOSE: 0,
  LEFT_EAR: 7,
  RIGHT_EAR: 8,
  LEFT_SHOULDER: 11,
  RIGHT_SHOULDER: 12,
  LEFT_ELBOW: 13,
  RIGHT_ELBOW: 14,
  LEFT_WRIST: 15,
  RIGHT_WRIST: 16,
  LEFT_HIP: 23,
  RIGHT_HIP: 24,
} as const;

export const FACE_EYE_CONTOUR_INDICES = [33, 160, 158, 133, 153, 144] as const;

export const VISION_THRESHOLDS = {
  MIN_CALIBRATION_VISIBILITY: 0.35,
  MIN_PRESENT_VISIBILITY: 0.3,
  MIN_ARM_VISIBILITY: 0.4,
  SLOUCH_NECK_RATIO: 0.78,
  SLOUCH_SHOULDER_DROP_Y: 0.08,
  TOO_CLOSE_DEPTH_RATIO: 1.28,
  ASYMMETRIC_TILT_DEG: 12.0,
  OVERHEAD_ELBOW_MIN_DEG: 120,
  NECK_LATERAL_TILT_MIN_DEG: 15.0,
  NECK_MAX_SHOULDER_TILT_DEG: 14.0,
  CHEST_OPENER_MIN_WRIST_SPAN_RATIO: 1.35,
  CHEST_OPENER_ELBOW_MIN_DEG: 55,
  CHEST_OPENER_ELBOW_MAX_DEG: 145,
  SIDE_TRUNK_MIN_SHOULDER_TILT_DEG: 8.0,
  SIDE_TRUNK_ELBOW_MIN_DEG: 115,
  STAND_UP_SHOULDER_DELTA_Y: 0.2,
  EMA_ALPHA: 0.25,
  EAR_BLINK_THRESHOLD: 0.21,
} as const;

/** Menghitung jarak Euclidean 2D antara dua titik landmark ternormalisasi. */
export function calcDistance2D(a: NormalizedLandmark, b: NormalizedLandmark): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Menghitung sudut (derajat) 2D pada titik tengah B yang dibentuk segmen A-B dan C-B. */
export function calcAngleDegrees(
  a: NormalizedLandmark,
  b: NormalizedLandmark,
  c: NormalizedLandmark
): number {
  const v1 = { x: a.x - b.x, y: a.y - b.y };
  const v2 = { x: c.x - b.x, y: c.y - b.y };
  const dot = v1.x * v2.x + v1.y * v2.y;
  const mag1 = Math.hypot(v1.x, v1.y);
  const mag2 = Math.hypot(v2.x, v2.y);
  if (mag1 === 0 || mag2 === 0) return 180;
  const cosTheta = Math.max(-1, Math.min(1, dot / (mag1 * mag2)));
  return (Math.acos(cosTheta) * 180) / Math.PI;
}

/** Menghitung sudut (derajat) 3D pada titik tengah B menggunakan koordinat (x, y, z) worldLandmarks. */
export function calcAngleDegrees3D(
  a: NormalizedLandmark,
  b: NormalizedLandmark,
  c: NormalizedLandmark
): number {
  const v1 = { x: a.x - b.x, y: a.y - b.y, z: (a.z ?? 0) - (b.z ?? 0) };
  const v2 = { x: c.x - b.x, y: c.y - b.y, z: (c.z ?? 0) - (b.z ?? 0) };
  const dot = v1.x * v2.x + v1.y * v2.y + v1.z * v2.z;
  const mag1 = Math.hypot(v1.x, v1.y, v1.z);
  const mag2 = Math.hypot(v2.x, v2.y, v2.z);
  if (mag1 === 0 || mag2 === 0) return 180;
  const cosTheta = Math.max(-1, Math.min(1, dot / (mag1 * mag2)));
  return (Math.acos(cosTheta) * 180) / Math.PI;
}

function isLandmarkVisible(
  lm: NormalizedLandmark | undefined,
  minVis: number = VISION_THRESHOLDS.MIN_ARM_VISIBILITY
): boolean {
  return Boolean(lm && (lm.visibility ?? 0) >= minVis);
}

/** Menghitung baseline duduk tegak dari 33 landmark Pose MediaPipe. */
export function computePostureBaseline(landmarks: NormalizedLandmark[]): PostureBaseline | null {
  const leftEar = landmarks[POSE_LANDMARK_INDICES.LEFT_EAR];
  const rightEar = landmarks[POSE_LANDMARK_INDICES.RIGHT_EAR];
  const leftSh = landmarks[POSE_LANDMARK_INDICES.LEFT_SHOULDER];
  const rightSh = landmarks[POSE_LANDMARK_INDICES.RIGHT_SHOULDER];
  const leftHip = landmarks[POSE_LANDMARK_INDICES.LEFT_HIP];
  const rightHip = landmarks[POSE_LANDMARK_INDICES.RIGHT_HIP];

  if (!leftEar || !rightEar || !leftSh || !rightSh || !leftHip || !rightHip) {
    return null;
  }
  if (
    (leftSh.visibility ?? 0) < VISION_THRESHOLDS.MIN_CALIBRATION_VISIBILITY ||
    (rightSh.visibility ?? 0) < VISION_THRESHOLDS.MIN_CALIBRATION_VISIBILITY
  ) {
    return null;
  }

  const shoulderWidth = calcDistance2D(leftSh, rightSh);
  const shoulderY = (leftSh.y + rightSh.y) / 2;
  const earY = (leftEar.y + rightEar.y) / 2;
  const neckVerticalDist = Math.max(0.05, shoulderY - earY);

  const midEar: NormalizedLandmark = { x: (leftEar.x + rightEar.x) / 2, y: earY, z: 0 };
  const midSh: NormalizedLandmark = { x: (leftSh.x + rightSh.x) / 2, y: shoulderY, z: 0 };
  const midHip: NormalizedLandmark = {
    x: (leftHip.x + rightHip.x) / 2,
    y: (leftHip.y + rightHip.y) / 2,
    z: 0,
  };
  const torsoNeckAngle = calcAngleDegrees(midEar, midSh, midHip);

  return {
    shoulderWidth,
    shoulderY,
    neckVerticalDist,
    torsoNeckAngle,
    timestamp: Date.now(),
  };
}

/** Mengevaluasi satu frame postur real-time terhadap baseline kalibrasi pengguna. */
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

  const isPresent =
    (nose?.visibility ?? 0) > VISION_THRESHOLDS.MIN_PRESENT_VISIBILITY &&
    (leftSh?.visibility ?? 0) > VISION_THRESHOLDS.MIN_PRESENT_VISIBILITY &&
    (rightSh?.visibility ?? 0) > VISION_THRESHOLDS.MIN_PRESENT_VISIBILITY &&
    Boolean(rightSh && leftEar && rightEar);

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
      isStandingUp: true,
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

  const isSlouching =
    neckRatio < VISION_THRESHOLDS.SLOUCH_NECK_RATIO ||
    currShoulderY - baseline.shoulderY > VISION_THRESHOLDS.SLOUCH_SHOULDER_DROP_Y;
  const isTooClose = depthRatio >= VISION_THRESHOLDS.TOO_CLOSE_DEPTH_RATIO;
  const isLeaningAsymmetric = shoulderTiltDeg > VISION_THRESHOLDS.ASYMMETRIC_TILT_DEG;

  const leftArmVisible = isLandmarkVisible(leftElb) && isLandmarkVisible(leftWrist);
  const rightArmVisible = isLandmarkVisible(rightElb) && isLandmarkVisible(rightWrist);
  const bothArmsVisible = leftArmVisible && rightArmVisible;

  // Gunakan worldLandmarks (3D meter) jika tersedia agar sudut siku tetap akurat meski kamera miring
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

  const isOverheadStretchValid =
    bothArmsVisible &&
    (leftWrist.y < nose.y || leftWrist.y < 0.3) &&
    (rightWrist.y < nose.y || rightWrist.y < 0.3) &&
    leftWrist.y < leftSh.y &&
    rightWrist.y < rightSh.y &&
    leftElbowAngle > VISION_THRESHOLDS.OVERHEAD_ELBOW_MIN_DEG &&
    rightElbowAngle > VISION_THRESHOLDS.OVERHEAD_ELBOW_MIN_DEG;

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

  const leftArmRaised =
    leftArmVisible && leftWrist.y < nose.y && leftElbowAngle >= VISION_THRESHOLDS.SIDE_TRUNK_ELBOW_MIN_DEG;
  const rightArmRaised =
    rightArmVisible && rightWrist.y < nose.y && rightElbowAngle >= VISION_THRESHOLDS.SIDE_TRUNK_ELBOW_MIN_DEG;
  const isSideTrunkStretchValid =
    leftArmRaised !== rightArmRaised &&
    shoulderTiltDeg >= VISION_THRESHOLDS.SIDE_TRUNK_MIN_SHOULDER_TILT_DEG;

  const isStandingUp =
    currShoulderY < baseline.shoulderY - VISION_THRESHOLDS.STAND_UP_SHOULDER_DELTA_Y;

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
  };
}

/** Mengecek apakah pose pada frame saat ini memenuhi prosedur peregangan tertentu. */
export function isStretchPoseValid(
  evalResult: PostureEvaluationResult | null | undefined,
  stretchType: ActiveBreakStretchType
): boolean {
  if (!evalResult || !evalResult.isPresent) return false;
  switch (stretchType) {
    case "OVERHEAD_STRETCH":
      return evalResult.isOverheadStretchValid;
    case "NECK_LATERAL_STRETCH":
      return evalResult.isNeckStretchValid;
    case "CHEST_OPENER_W_STRETCH":
      return evalResult.isChestOpenerValid;
    case "SIDE_TRUNK_STRETCH":
      return evalResult.isSideTrunkStretchValid;
  }
}

/** Menghitung Eye Aspect Ratio (EAR) dari 478 FaceMesh landmarks untuk deteksi kelelahan mata. */
export function calcEyeAspectRatio(faceLandmarks: NormalizedLandmark[]): number | null {
  const [p1Idx, p2Idx, p3Idx, p4Idx, p5Idx, p6Idx] = FACE_EYE_CONTOUR_INDICES;
  const p1 = faceLandmarks[p1Idx];
  const p2 = faceLandmarks[p2Idx];
  const p3 = faceLandmarks[p3Idx];
  const p4 = faceLandmarks[p4Idx];
  const p5 = faceLandmarks[p5Idx];
  const p6 = faceLandmarks[p6Idx];

  if (!p1 || !p2 || !p3 || !p4 || !p5 || !p6) return null;

  const verticalA = calcDistance2D(p2, p6);
  const verticalB = calcDistance2D(p3, p5);
  const horizontal = calcDistance2D(p1, p4);
  if (horizontal === 0) return null;

  return Number(((verticalA + verticalB) / (2 * horizontal)).toFixed(3));
}

/**
 * Exponential Moving Average (EMA) untuk menstabilkan metrik 2 Hz agar tahan noise kamera.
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

  public reset(): void {
    this.state = null;
  }
}

