import { Router, type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import { getLocalDateKey, toCalendarDateOnly } from "../../../shared/date/localDate.ts";
import { env } from "../config/env.ts";
import { prisma } from "../lib/prisma.ts";
import { sendSuccess } from "../lib/response.ts";
import { optionalAuth, type AuthenticatedRequest } from "../middleware/auth.ts";
import { recalculateTodayBurnoutLog } from "../services/burnoutSync.ts";
import type { OsBootHistoryRangeSummary } from "../services/osEventLogParser.ts";
import { osLockService } from "../services/osLockService.ts";
import { privacyConsentStore } from "../services/privacyConsentStore.ts";
import { getUserTimeZone } from "../services/userTimeZone.ts";

export const osLockRouter = Router();

// Throttle persistensi screen time ke MySQL per user (maksimal 1x per 30 detik kecuali berubah signifikan)
const lastDbScreenSyncByUser = new Map<string, { atMs: number; mins: number }>();

async function syncUserScreenTimeWithDb(
  userId: string,
  osActiveSeconds: number
): Promise<{ syncedMinutes: number; mergedSeconds: number }> {
  const tz = await getUserTimeZone(userId);
  const todayKey = getLocalDateKey(new Date(), tz);
  const today = toCalendarDateOnly(todayKey, tz);
  const osMins = Math.floor(osActiveSeconds / 60);

  const existing = await prisma.dailyFussionLog.findUnique({
    where: { userId_logDate: { userId, logDate: today } },
    select: { totalScreenTimeMins: true },
  });

  const dbMins = existing?.totalScreenTimeMins ?? 0;
  const mergedMins = Math.max(dbMins, osMins);
  const mergedSeconds = Math.max(osActiveSeconds, mergedMins * 60);

  const now = Date.now();
  const prevSync = lastDbScreenSyncByUser.get(userId);
  const shouldPersist =
    !existing ||
    mergedMins > dbMins && (!prevSync || now - prevSync.atMs >= 30_000 || mergedMins - prevSync.mins >= 2);

  if (shouldPersist) {
    lastDbScreenSyncByUser.set(userId, { atMs: now, mins: mergedMins });
    await prisma.dailyFussionLog.upsert({
      where: { userId_logDate: { userId, logDate: today } },
      update: { totalScreenTimeMins: mergedMins },
      create: {
        userId,
        logDate: today,
        totalScreenTimeMins: mergedMins,
        sleepHours: 7.0,
        academicLoadScore: 0,
        screenFatigueScore: 0,
        recoveryScore: 0,
        verifiedBreakCount: 0,
        burnoutIndex: 0,
        status: "LOW",
      },
    });
    await recalculateTodayBurnoutLog(userId, todayKey, tz);
  }

  return { syncedMinutes: mergedMins, mergedSeconds };
}

const lastHistoryDbSyncByUser = new Map<string, number>();

async function syncBootHistoryRangeWithDb(
  userId: string,
  range: OsBootHistoryRangeSummary,
  timeZone: string
): Promise<boolean> {
  const now = Date.now();
  const prevSync = lastHistoryDbSyncByUser.get(userId) ?? 0;
  if (now - prevSync < 60_000) {
    return false;
  }
  lastHistoryDbSyncByUser.set(userId, now);

  let syncedAny = false;
  for (const day of range.dailySummaries) {
    if (day.totalActiveMinutes <= 0) continue;
    const logDate = toCalendarDateOnly(day.dateKey, timeZone);
    const existing = await prisma.dailyFussionLog.findUnique({
      where: { userId_logDate: { userId, logDate } },
      select: { totalScreenTimeMins: true, sleepHours: true },
    });

    const dbMins = existing?.totalScreenTimeMins ?? 0;
    const mergedMins = Math.max(dbMins, day.totalActiveMinutes);
    const isToday = range.overnightSleepEstimate?.dateKey === day.dateKey;
    const estimatedSleep =
      isToday && range.overnightSleepEstimate
        ? range.overnightSleepEstimate.estimatedSleepHours
        : 7.0;

    if (!existing || mergedMins > dbMins) {
      await prisma.dailyFussionLog.upsert({
        where: { userId_logDate: { userId, logDate } },
        update: { totalScreenTimeMins: mergedMins },
        create: {
          userId,
          logDate,
          totalScreenTimeMins: mergedMins,
          sleepHours: estimatedSleep,
          academicLoadScore: 0,
          screenFatigueScore: 0,
          recoveryScore: 0,
          verifiedBreakCount: 0,
          burnoutIndex: 0,
          status: "LOW",
        },
      });
      await recalculateTodayBurnoutLog(userId, day.dateKey, timeZone);
      syncedAny = true;
    }
  }
  return syncedAny;
}

const armPayloadSchema = z.object({
  durationSeconds: z.coerce.number().int().min(1).max(86400).default(15),
  reason: z.string().min(1).max(200).optional(),
  targetUrl: z.string().max(300).optional(),
  preferredBrowser: z.string().max(100).optional(),
});

const lockPayloadSchema = z.object({
  reason: z.string().min(1).max(200).optional(),
  targetUrl: z.string().max(300).optional(),
  preferredBrowser: z.string().max(100).optional(),
});

const unlockPayloadSchema = z.object({
  verificationSource: z.string().min(1).max(100).default("POSE_CAMERA_AI"),
});

function isMobileUserAgent(req: Request): boolean {
  const ua = (req.headers["user-agent"] || "").toLowerCase();
  return /android|iphone|ipad|ipod|mobile|iemobile|blackberry|opera mini/.test(ua);
}

function inferBrowserFromRequest(req: Request, explicit?: string): string | undefined {
  if (explicit) return explicit;
  const ua = req.headers["user-agent"] || "";
  if (ua.includes("SamsungBrowser/")) return "Samsung Internet";
  if (ua.includes("Edg/") || ua.includes("EdgiOS/") || ua.includes("EdgA/")) return "Microsoft Edge";
  if (ua.includes("OPR/") || ua.includes("Opera/")) return "Opera";
  if (ua.includes("Firefox/") || ua.includes("FxiOS/")) return "Firefox";
  if (ua.includes("CriOS/")) return "Google Chrome (iOS)";
  if (ua.includes("Vivaldi/")) return "Vivaldi";
  if (ua.includes("Safari/") && !ua.includes("Chrome/") && !ua.includes("Chromium/")) {
    return "Safari";
  }
  if (ua.includes("Chrome/")) return "Google Chrome";
  return undefined;
}

osLockRouter.get("/status", (_req: Request, res: Response) => {
  sendSuccess(res, osLockService.getStatus());
});

osLockRouter.get("/screentime", optionalAuth, async (req: AuthenticatedRequest, res: Response) => {
  if (req.user?.sub && privacyConsentStore.isOsTrackingExplicitlyDisabled(req.user.sub)) {
    return sendSuccess(res, {
      dateKey: getLocalDateKey(new Date(), env.APP_TIMEZONE),
      osActiveSeconds: 0,
      osActiveMinutes: 0,
      osActiveHours: 0,
      osIdleSeconds: 0,
      isOsActive: false,
      idleThresholdSeconds: 180,
      trackingMode: "OS_LEVEL",
      platform: process.platform,
      trackingDisabledByConsent: true,
      bootHistory: {
        supported: false,
        sourceLabel: "Dinonaktifkan oleh preferensi privasi pengguna",
        historyActiveSeconds: 0,
        sessionsToday: [],
        lastBootIso: null,
      },
      overnightSleepEstimate: null,
    });
  }

  if (req.query.refreshHistory === "1" || req.query.refreshHistory === "true") {
    await osLockService.refreshBootHistory(true);
  }
  const clientSeconds =
    req.query.clientSeconds !== undefined ? Number(req.query.clientSeconds) : undefined;
  const state = osLockService.getScreenTimeState(clientSeconds);

  if (req.user?.sub) {
    try {
      const { syncedMinutes, mergedSeconds } = await syncUserScreenTimeWithDb(
        req.user.sub,
        state.osActiveSeconds
      );
      return sendSuccess(res, {
        ...state,
        osActiveSeconds: mergedSeconds,
        osActiveMinutes: syncedMinutes,
        osActiveHours: Number((mergedSeconds / 3600).toFixed(2)),
        persistedToDb: true,
      });
    } catch {
      // Fallback ke state sensor lokal jika DB sedang tidak tersedia
    }
  }

  sendSuccess(res, state);
});

osLockRouter.get("/history", optionalAuth, async (req: AuthenticatedRequest, res: Response) => {
  const daysRaw = req.query.days !== undefined ? Number(req.query.days) : 7;
  const days = Number.isFinite(daysRaw) ? Math.max(1, Math.min(30, Math.round(daysRaw))) : 7;
  const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
  const autoSync = req.query.autoSync !== "false";

  if (req.user?.sub && privacyConsentStore.isOsTrackingExplicitlyDisabled(req.user.sub)) {
    return sendSuccess(res, {
      supported: false,
      sourceLabel: "Dinonaktifkan oleh preferensi privasi pengguna",
      days,
      timeZone: env.APP_TIMEZONE,
      historyActiveSeconds: 0,
      sessionsToday: [],
      lastBootIso: null,
      dailySummaries: [],
      overnightSleepEstimate: null,
      syncedToDb: false,
      trackingDisabledByConsent: true,
    });
  }

  let timeZone: string = env.APP_TIMEZONE;
  if (req.user?.sub) {
    try {
      timeZone = await getUserTimeZone(req.user.sub);
    } catch {
      timeZone = env.APP_TIMEZONE;
    }
  }

  const history = await osLockService.refreshBootHistoryRange(days, timeZone, forceRefresh);
  let syncedToDb = false;

  if (req.user?.sub && autoSync && history.supported && history.dailySummaries.length > 0) {
    try {
      syncedToDb = await syncBootHistoryRangeWithDb(req.user.sub, history, timeZone);
    } catch {
      // Fallback ke data OS Event Log lokal jika DB sedang offline
    }
  }

  sendSuccess(res, {
    ...history,
    syncedToDb,
  });
});

osLockRouter.post("/screentime/sync", optionalAuth, async (req: AuthenticatedRequest, res: Response) => {
  const clientSeconds =
    req.body && typeof req.body.clientSeconds === "number"
      ? req.body.clientSeconds
      : undefined;
  const state = osLockService.getScreenTimeState(clientSeconds);

  if (req.user?.sub) {
    try {
      const { syncedMinutes, mergedSeconds } = await syncUserScreenTimeWithDb(
        req.user.sub,
        state.osActiveSeconds
      );
      return sendSuccess(res, {
        ...state,
        osActiveSeconds: mergedSeconds,
        osActiveMinutes: syncedMinutes,
        osActiveHours: Number((mergedSeconds / 3600).toFixed(2)),
        persistedToDb: true,
      });
    } catch {
      // Fallback ke state sensor lokal
    }
  }

  sendSuccess(res, state);
});

osLockRouter.post("/arm", (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = armPayloadSchema.parse(req.body ?? {});
    const isMobile = isMobileUserAgent(req);
    const state = osLockService.armTimer({
      durationSeconds: parsed.durationSeconds,
      reason: parsed.reason,
      targetUrl: parsed.targetUrl || req.headers.origin,
      preferredBrowser: inferBrowserFromRequest(req, parsed.preferredBrowser),
      isMobileClient: isMobile,
    });
    sendSuccess(res, { ...state, clientPlatform: isMobile ? "mobile" : "desktop" });
  } catch (err) {
    next(err);
  }
});

osLockRouter.post("/disarm", (_req: Request, res: Response) => {
  sendSuccess(res, osLockService.disarmTimer());
});

osLockRouter.post("/lock", (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = lockPayloadSchema.parse(req.body ?? {});
    const isMobile = isMobileUserAgent(req);
    const state = osLockService.lockScreen({
      reason: parsed.reason,
      targetUrl: parsed.targetUrl || req.headers.origin,
      preferredBrowser: inferBrowserFromRequest(req, parsed.preferredBrowser),
      isMobileClient: isMobile,
    });
    sendSuccess(res, { ...state, clientPlatform: isMobile ? "mobile" : "desktop" });
  } catch (err) {
    next(err);
  }
});

osLockRouter.post("/unlock", (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = unlockPayloadSchema.parse(req.body ?? {});
    const state = osLockService.unlockScreen(parsed.verificationSource);
    sendSuccess(res, state);
  } catch (err) {
    next(err);
  }
});

