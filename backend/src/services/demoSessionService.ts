import crypto from "node:crypto";
import { Prisma } from "@prisma/client";
import { env } from "../config/env.ts";
import { prisma } from "../lib/prisma.ts";
import { AppError } from "../lib/response.ts";
import { invalidateUserReadCache } from "./cache.ts";

export const DEMO_TEMPLATE_EMAIL = "demo@campusflow.id";

export interface DemoUserRecord {
  id: string;
  name: string;
  nim: string;
  email: string;
  passwordHash: string;
  department: string;
  timezone?: string | null;
  weeklyMetsTarget: number;
  targetRecoveryScore?: number | null;
  currentStreakDays: number;
  xpPoints: number;
  postureBaselineJson: unknown;
  isDemo?: boolean;
  demoExpiresAt?: Date | null;
}

/**
 * Menghapus user demo sementara yang sudah kedaluwarsa (`demoExpiresAt <= now`).
 * Seed template asli `demo@campusflow.id` tidak pernah dihapus.
 */
export async function cleanupExpiredDemoUsers(now: Date = new Date()): Promise<number> {
  if (
    typeof prisma.user?.findMany !== "function" ||
    typeof prisma.user?.deleteMany !== "function"
  ) {
    return 0;
  }

  const expired = await prisma.user.findMany({
    where: {
      isDemo: true,
      email: { not: DEMO_TEMPLATE_EMAIL },
      demoExpiresAt: { lte: now },
    },
    select: { id: true },
  });

  if (expired.length === 0) return 0;

  const expiredIds = expired.map((u) => u.id);
  const result = await prisma.user.deleteMany({
    where: {
      id: { in: expiredIds },
      isDemo: true,
      email: { not: DEMO_TEMPLATE_EMAIL },
    },
  });

  for (const id of expiredIds) {
    invalidateUserReadCache(id);
  }
  return result.count;
}

/**
 * Membuat user demo sementara hasil kloning penuh (profil + data 14 hari + jadwal + tugas)
 * dari akun seed `demo@campusflow.id`, agar sesi paralel dan `DELETE /users/me/data` terisolasi
 * serta tidak pernah merusak data seed asli.
 */
export async function provisionIsolatedDemoUser(
  templateUser: DemoUserRecord,
  options: { now?: Date } = {}
): Promise<{
  user: DemoUserRecord;
  demoSessionId: string;
  isEphemeralClone: boolean;
}> {
  const now = options.now ?? new Date();
  const demoSessionId = crypto.randomUUID();

  // Kompatibel dengan unit test yang mem-stub hanya `prisma.user.findUnique`.
  if (
    typeof prisma.user?.create !== "function" ||
    typeof prisma.user?.count !== "function" ||
    typeof prisma.$transaction !== "function"
  ) {
    return { user: templateUser, demoSessionId, isEphemeralClone: false };
  }

  await cleanupExpiredDemoUsers(now).catch(() => 0);

  const activeCount = await prisma.user.count({
    where: {
      isDemo: true,
      email: { not: DEMO_TEMPLATE_EMAIL },
      OR: [{ demoExpiresAt: null }, { demoExpiresAt: { gt: now } }],
    },
  });

  if (activeCount >= env.DEMO_MAX_ACTIVE_USERS) {
    throw new AppError(
      429,
      "RATE_LIMITED",
      "Kapasitas sesi demo aktif sedang penuh. Coba lagi beberapa saat lagi."
    );
  }

  const shortToken = demoSessionId.replace(/-/g, "").slice(0, 12);
  const expiresAt = new Date(now.getTime() + env.DEMO_SESSION_TTL_MINUTES * 60_000);
  const cloneEmail = `demo+${shortToken}@campusflow.id`;
  const cloneNim = `DEMO-${shortToken}`;

  const [
    schedules,
    wellbeingLogs,
    fussionLogs,
    activeBreaks,
    activities,
    sedentarySessions,
    assessments,
    insights,
    focusTasks,
    notifications,
  ] = await Promise.all([
    prisma.academicSchedule.findMany({ where: { userId: templateUser.id } }),
    prisma.dailyWellbeingLog.findMany({ where: { userId: templateUser.id } }),
    prisma.dailyFussionLog.findMany({ where: { userId: templateUser.id } }),
    prisma.activeBreakSession.findMany({ where: { userId: templateUser.id } }),
    prisma.physicalActivity.findMany({ where: { userId: templateUser.id } }),
    prisma.sedentarySession.findMany({ where: { userId: templateUser.id } }),
    prisma.clinicalAssessment.findMany({ where: { userId: templateUser.id } }),
    prisma.aiCoachingInsight.findMany({ where: { userId: templateUser.id } }),
    prisma.focusTask.findMany({ where: { userId: templateUser.id } }),
    prisma.userNotification.findMany({ where: { userId: templateUser.id } }),
  ]);

  const clonedUser = await prisma.$transaction(
    async (tx) => {
      const createdUser = await tx.user.create({
        data: {
          name: templateUser.name,
          nim: cloneNim,
          email: cloneEmail,
          passwordHash: templateUser.passwordHash,
          department: templateUser.department,
          timezone: templateUser.timezone ?? "Asia/Jakarta",
          weeklyMetsTarget: templateUser.weeklyMetsTarget,
          targetRecoveryScore: templateUser.targetRecoveryScore ?? 40.0,
          currentStreakDays: templateUser.currentStreakDays,
          xpPoints: templateUser.xpPoints,
          postureBaselineJson:
            templateUser.postureBaselineJson === null ||
            templateUser.postureBaselineJson === undefined
              ? Prisma.DbNull
              : (templateUser.postureBaselineJson as Prisma.InputJsonValue),
          isDemo: true,
          demoExpiresAt: expiresAt,
        },
      });

      const cloneOps: Array<Promise<unknown>> = [];
      if (schedules.length > 0) {
        cloneOps.push(
          tx.academicSchedule.createMany({
            data: schedules.map(({ id: _id, userId: _uid, ...rest }) => ({
              ...rest,
              userId: createdUser.id,
            })),
          })
        );
      }
      if (wellbeingLogs.length > 0) {
        cloneOps.push(
          tx.dailyWellbeingLog.createMany({
            data: wellbeingLogs.map(({ id: _id, userId: _uid, pss4RawAnswersJson, ...rest }) => ({
              ...rest,
              pss4RawAnswersJson: pss4RawAnswersJson as Prisma.InputJsonValue,
              userId: createdUser.id,
            })),
          })
        );
      }
      if (fussionLogs.length > 0) {
        cloneOps.push(
          tx.dailyFussionLog.createMany({
            data: fussionLogs.map(({ id: _id, userId: _uid, ...rest }) => ({
              ...rest,
              userId: createdUser.id,
            })),
          })
        );
      }
      if (activeBreaks.length > 0) {
        cloneOps.push(
          tx.activeBreakSession.createMany({
            data: activeBreaks.map(({ id: _id, userId: _uid, ...rest }) => ({
              ...rest,
              userId: createdUser.id,
            })),
          })
        );
      }
      if (activities.length > 0) {
        cloneOps.push(
          tx.physicalActivity.createMany({
            data: activities.map(({ id: _id, userId: _uid, ...rest }) => ({
              ...rest,
              userId: createdUser.id,
            })),
          })
        );
      }
      if (sedentarySessions.length > 0) {
        cloneOps.push(
          tx.sedentarySession.createMany({
            data: sedentarySessions.map(({ id: _id, userId: _uid, ...rest }) => ({
              ...rest,
              userId: createdUser.id,
            })),
          })
        );
      }
      if (assessments.length > 0) {
        cloneOps.push(
          tx.clinicalAssessment.createMany({
            data: assessments.map(({ id: _id, userId: _uid, rawAnswersJson, ...rest }) => ({
              ...rest,
              rawAnswersJson: rawAnswersJson as Prisma.InputJsonValue,
              userId: createdUser.id,
            })),
          })
        );
      }
      if (insights.length > 0) {
        cloneOps.push(
          tx.aiCoachingInsight.createMany({
            data: insights.map(({ id: _id, userId: _uid, ...rest }) => ({
              ...rest,
              userId: createdUser.id,
            })),
          })
        );
      }
      if (focusTasks.length > 0) {
        cloneOps.push(
          tx.focusTask.createMany({
            data: focusTasks.map(({ id: _id, userId: _uid, ...rest }) => ({
              ...rest,
              userId: createdUser.id,
            })),
          })
        );
      }
      if (notifications.length > 0) {
        cloneOps.push(
          tx.userNotification.createMany({
            data: notifications.map(({ id: _id, userId: _uid, ...rest }) => ({
              ...rest,
              userId: createdUser.id,
            })),
          })
        );
      }

      if (cloneOps.length > 0) {
        await Promise.all(cloneOps);
      }

      return createdUser;
    },
    { maxWait: 10_000, timeout: 20_000 }
  );

  return { user: clonedUser, demoSessionId, isEphemeralClone: true };
}

let cleanupIntervalHandle: ReturnType<typeof setInterval> | null = null;

/** Memulai job pembersihan berkala untuk user demo sementara yang sudah kedaluwarsa. */
export function startDemoCleanupJob(intervalMs = 15 * 60_000): void {
  if (cleanupIntervalHandle) return;
  cleanupIntervalHandle = setInterval(() => {
    void cleanupExpiredDemoUsers().catch((err) => {
      console.warn("[Demo Cleanup Error]", err instanceof Error ? err.message : err);
    });
  }, intervalMs);
  cleanupIntervalHandle.unref();
}

/** Menghentikan job pembersihan berkala saat server shutdown atau dalam pengujian. */
export function stopDemoCleanupJob(): void {
  if (cleanupIntervalHandle) {
    clearInterval(cleanupIntervalHandle);
    cleanupIntervalHandle = null;
  }
}
