import { Router, type Response, type NextFunction } from "express";
import { z } from "zod";
import { getStretchProtocolMeta } from "../../../shared/vision/poseHeuristics.ts";
import {
  getLocalDateKey,
  getLocalDayUtcRange,
  shiftDateKey,
} from "../../../shared/date/localDate.ts";
import { prisma } from "../lib/prisma.ts";
import { sendSuccess } from "../lib/response.ts";
import { requireAuth, type AuthenticatedRequest } from "../middleware/auth.ts";
import { recalculateTodayBurnoutLog } from "../services/burnoutSync.ts";
import { invalidateUserReadCache } from "../services/cache.ts";
import { osLockService } from "../services/osLockService.ts";
import { recalculateUserStreakDays } from "../services/streakSync.ts";
import { getUserTimeZone } from "../services/userTimeZone.ts";

export const activeBreakRouter = Router();

activeBreakRouter.use(requireAuth);

const activeBreakPayloadSchema = z.object({
  durationMins: z.coerce.number().positive().default(2.0),
  poseVerified: z.boolean().default(true),
  poseType: z.string().min(1).max(50).default("OVERHEAD_STRETCH"),
  startTime: z.string().datetime().optional(),
  // ID sesi lock dari frontend. Dipakai agar retry / dua tab / history lama
  // tidak membuat baris Active Break dan bonus XP ganda.
  clientSessionId: z.string().trim().min(1).max(100).optional(),
});

/**
 * POST /api/v1/active-break/verify
 * Menyimpan sesi Active Break yang berhasil divalidasi oleh MediaPipe (2 menit),
 * memberi bonus +15 XP, dan otomatis menyinkronkan Recovery Score & Burnout Index hari ini.
 */
activeBreakRouter.post(
  "/verify",
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const userId = req.user!.sub;
      const parsed = activeBreakPayloadSchema.parse(req.body);
      const startDateTime = parsed.startTime ? new Date(parsed.startTime) : new Date();

      const findExistingSession = async () => {
        if (!parsed.clientSessionId) return null;
        return prisma.activeBreakSession.findUnique({
          where: {
            userId_clientSessionId: {
              userId,
              clientSessionId: parsed.clientSessionId,
            },
          },
        });
      };

      const sendAlreadyVerified = (
        existing: NonNullable<Awaited<ReturnType<typeof findExistingSession>>>
      ) => {
        const stretchMeta = getStretchProtocolMeta(existing.poseType);
        return sendSuccess(
          res,
          {
            ...existing,
            xpAwarded: 0,
            recoveryPointsAdded: 0,
            burnoutReliefPointsAdded: 0,
            stretchMeta,
            alreadyVerified: true,
          },
          200
        );
      };

      // Idempotensi: satu sesi lock hanya boleh menghasilkan satu sesi Active Break.
      const existingSession = await findExistingSession();
      if (existingSession) {
        return sendAlreadyVerified(existingSession);
      }

      let session;
      try {
        session = await prisma.activeBreakSession.create({
          data: {
            userId,
            clientSessionId: parsed.clientSessionId ?? null,
            durationMins: parsed.durationMins,
            poseVerified: parsed.poseVerified,
            poseType: parsed.poseType,
            startTime: startDateTime,
          },
        });
      } catch (error: unknown) {
        // Dua request paralel dengan clientSessionId sama: unique constraint
        // menentukan pemenang, request kedua mengembalikan sesi yang sudah ada.
        if (
          typeof error === "object" &&
          error !== null &&
          (error as { code?: string }).code === "P2002"
        ) {
          const racedSession = await findExistingSession();
          if (racedSession) {
            return sendAlreadyVerified(racedSession);
          }
        }
        throw error;
      }

      // Beri bonus XP (15 XP) untuk pengguna yang berhasil menyelesaikan Active Break terverifikasi
      if (parsed.poseVerified) {
        osLockService.unlockScreen("ACTIVE_BREAK_API");
        await prisma.user.update({
          where: { id: userId },
          data: {
            xpPoints: { increment: 15 },
          },
        });
      }

      // Sinkronkan DailyFussionLog & streak hari terkait agar Recovery Score dan Streak selalu selaras
      const tz = await getUserTimeZone(userId);
      const updatedBurnout = await recalculateTodayBurnoutLog(userId, startDateTime, tz);
      if (parsed.poseVerified) {
        await recalculateUserStreakDays(userId, tz);
      }
      const stretchMeta = getStretchProtocolMeta(parsed.poseType);
      invalidateUserReadCache(userId);

      sendSuccess(
        res,
        {
          ...session,
          xpAwarded: parsed.poseVerified ? 15 : 0,
          recoveryPointsAdded: parsed.poseVerified ? stretchMeta.recoveryIndexPoints : 0,
          burnoutReliefPointsAdded: parsed.poseVerified ? stretchMeta.burnoutReliefPoints : 0,
          stretchMeta,
          updatedBurnout,
          alreadyVerified: false,
        },
        201
      );
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/active-break/today
 * Mengambil seluruh sesi Active Break hari ini beserta akumulasi poin pemulihan.
 */
activeBreakRouter.get(
  "/today",
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const userId = req.user!.sub;
      const tz = await getUserTimeZone(userId);
      const { dateKey: localDateKey, startUtc: today, endUtc: tomorrow } = getLocalDayUtcRange(
        new Date(),
        tz
      );

      const sessions = await prisma.activeBreakSession.findMany({
        where: {
          userId,
          startTime: { gte: today, lt: tomorrow },
        },
        orderBy: { startTime: "desc" },
      });

      const verifiedSessions = sessions.filter((s) => s.poseVerified);
      const verifiedCount = verifiedSessions.length;
      const totalRecoveryPoints = verifiedSessions.reduce(
        (sum, s) => sum + getStretchProtocolMeta(s.poseType).recoveryIndexPoints,
        0
      );
      const totalDurationMins = Number(
        sessions.reduce((sum, s) => sum + s.durationMins, 0).toFixed(2)
      );

      sendSuccess(res, {
        logDate: localDateKey,
        totalSessions: sessions.length,
        verifiedCount,
        totalDurationMins,
        totalRecoveryPoints,
        items: sessions,
      });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/active-break/history?days=14
 * Mengambil riwayat sesi Active Break mahasiswa selama N hari terakhir.
 */
activeBreakRouter.get(
  "/history",
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const userId = req.user!.sub;
      const tz = await getUserTimeZone(userId);
      const rawDays = Number(req.query.days ?? 14);
      const days = Number.isFinite(rawDays) ? Math.min(90, Math.max(1, Math.floor(rawDays))) : 14;

      const startKey = shiftDateKey(getLocalDateKey(new Date(), tz), -(days - 1));
      const { startUtc: startDate } = getLocalDayUtcRange(startKey, tz);

      const sessions = await prisma.activeBreakSession.findMany({
        where: {
          userId,
          startTime: { gte: startDate },
        },
        orderBy: { startTime: "desc" },
      });

      const verifiedSessions = sessions.filter((s) => s.poseVerified);
      const verifiedCount = verifiedSessions.length;
      const totalRecoveryPoints = verifiedSessions.reduce(
        (sum, s) => sum + getStretchProtocolMeta(s.poseType).recoveryIndexPoints,
        0
      );

      sendSuccess(res, {
        days,
        totalSessions: sessions.length,
        verifiedCount,
        totalRecoveryPoints,
        items: sessions,
      });
    } catch (error) {
      next(error);
    }
  }
);
