import { Router, type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import {
  formatCalendarDateKey,
  getLocalDateKey,
  shiftDateKey,
  toCalendarDateOnly,
} from "../../../shared/date/localDate.ts";
import { env } from "../config/env.ts";
import { prisma } from "../lib/prisma.ts";
import { sendSuccess } from "../lib/response.ts";
import { optionalAuth, type AuthenticatedRequest } from "../middleware/auth.ts";
import { recalculateTodayBurnoutLog } from "../services/burnoutSync.ts";
import { osLockService } from "../services/osLockService.ts";
import { privacyConsentStore } from "../services/privacyConsentStore.ts";
import { getUserTimeZone } from "../services/userTimeZone.ts";

export const osLockRouter = Router();

// Throttle persistensi screen time ke MySQL per user (maksimal 1x per 30 detik kecuali berubah signifikan)
const lastDbScreenSyncByUser = new Map<string, { atMs: number; mins: number }>();

async function syncUserScreenTimeWithDb(
  userId: string,
  osActiveSeconds: number,
  timeZone?: string
): Promise<{ syncedMinutes: number; mergedSeconds: number; timeZone: string }> {
  const tz = timeZone || (await getUserTimeZone(userId));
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
    (mergedMins > dbMins &&
      (!prevSync || now - prevSync.atMs >= 30_000 || mergedMins - prevSync.mins >= 2));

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

  osLockService.setUserScreenTimeSeconds(userId, mergedSeconds, tz);

  return { syncedMinutes: mergedMins, mergedSeconds, timeZone: tz };
}

async function buildAccountScreenHistory(
  userId: string,
  days: number,
  timeZone: string
) {
  const todayKey = getLocalDateKey(new Date(), timeZone);
  const startKey = shiftDateKey(todayKey, -(days - 1));
  const startDate = toCalendarDateOnly(startKey, timeZone);
  const endDate = toCalendarDateOnly(todayKey, timeZone);

  const logs = await prisma.dailyFussionLog.findMany({
    where: {
      userId,
      logDate: { gte: startDate, lte: endDate },
    },
    select: {
      logDate: true,
      totalScreenTimeMins: true,
      sleepHours: true,
      verifiedBreakCount: true,
    },
    orderBy: { logDate: "asc" },
  });

  const byDateKey = new Map<
    string,
    { totalScreenTimeMins: number; sleepHours: number; verifiedBreakCount: number }
  >();
  for (const row of logs) {
    byDateKey.set(formatCalendarDateKey(row.logDate, timeZone), {
      totalScreenTimeMins: Number(row.totalScreenTimeMins ?? 0),
      sleepHours: Number(row.sleepHours ?? 0),
      verifiedBreakCount: Number(row.verifiedBreakCount ?? 0),
    });
  }

  const liveTodayState = osLockService.getScreenTimeStateForUser(userId, undefined, timeZone);
  const dailySummaries = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const dateKey = shiftDateKey(todayKey, -offset);
    const dbRow = byDateKey.get(dateKey);
    const dbMins = dbRow?.totalScreenTimeMins ?? 0;
    const totalActiveSeconds =
      dateKey === todayKey
        ? Math.max(dbMins * 60, liveTodayState.osActiveSeconds)
        : dbMins * 60;
    const totalActiveMinutes = Math.floor(totalActiveSeconds / 60);

    const sessions =
      totalActiveMinutes > 0
        ? [
            {
              startIso: `${dateKey}T00:00:00.000Z`,
              endIso: dateKey === todayKey ? null : `${dateKey}T23:59:59.000Z`,
              startLabel: dateKey === todayKey ? "Sesi Aktif Akun" : "Total Akun",
              endLabel: dateKey === todayKey ? "Aktif" : "Tercatat",
              durationMinutes: totalActiveMinutes,
              startSource: "Riwayat Akun Terautentikasi",
            },
          ]
        : [];

    dailySummaries.push({
      dateKey,
      totalActiveSeconds,
      totalActiveMinutes,
      sessions,
    });
  }

  const todaySummary = dailySummaries[dailySummaries.length - 1];
  return {
    supported: true,
    sourceLabel: `Riwayat Layar Akun (${days} Hari)`,
    days,
    timeZone,
    historyActiveSeconds: todaySummary?.totalActiveSeconds ?? 0,
    sessionsToday: todaySummary?.sessions ?? [],
    lastBootIso: null,
    dailySummaries,
    overnightSleepEstimate: null,
    syncedToDb: true,
  };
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

  const clientSeconds =
    req.query.clientSeconds !== undefined ? Number(req.query.clientSeconds) : undefined;

  if (req.user?.sub) {
    let tz: string = env.APP_TIMEZONE;
    try {
      tz = await getUserTimeZone(req.user.sub);
    } catch {
      tz = env.APP_TIMEZONE;
    }
    const state = osLockService.getScreenTimeStateForUser(req.user.sub, clientSeconds, tz);
    try {
      const { syncedMinutes, mergedSeconds } = await syncUserScreenTimeWithDb(
        req.user.sub,
        state.osActiveSeconds,
        tz
      );
      return sendSuccess(res, {
        ...state,
        osActiveSeconds: mergedSeconds,
        osActiveMinutes: syncedMinutes,
        osActiveHours: Number((mergedSeconds / 3600).toFixed(2)),
        persistedToDb: true,
      });
    } catch {
      return sendSuccess(res, state);
    }
  }

  sendSuccess(res, osLockService.getScreenTimeState(clientSeconds));
});

osLockRouter.get("/history", optionalAuth, async (req: AuthenticatedRequest, res: Response) => {
  const daysRaw = req.query.days !== undefined ? Number(req.query.days) : 7;
  const days = Number.isFinite(daysRaw) ? Math.max(1, Math.min(30, Math.round(daysRaw))) : 7;

  if (!req.user?.sub) {
    return sendSuccess(res, {
      supported: true,
      sourceLabel: "Riwayat Layar Per Akun (Login Diperlukan)",
      days,
      timeZone: env.APP_TIMEZONE,
      historyActiveSeconds: 0,
      sessionsToday: [],
      lastBootIso: null,
      dailySummaries: [],
      overnightSleepEstimate: null,
      syncedToDb: false,
    });
  }

  if (privacyConsentStore.isOsTrackingExplicitlyDisabled(req.user.sub)) {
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
  try {
    timeZone = await getUserTimeZone(req.user.sub);
  } catch {
    timeZone = env.APP_TIMEZONE;
  }

  try {
    const accountHistory = await buildAccountScreenHistory(req.user.sub, days, timeZone);
    return sendSuccess(res, accountHistory);
  } catch {
    const fallbackState = osLockService.getScreenTimeStateForUser(req.user.sub, undefined, timeZone);
    return sendSuccess(res, {
      supported: true,
      sourceLabel: "Riwayat Layar Akun (Cache Lokal)",
      days,
      timeZone,
      historyActiveSeconds: fallbackState.osActiveSeconds,
      sessionsToday: [],
      lastBootIso: null,
      dailySummaries: [
        {
          dateKey: fallbackState.dateKey,
          totalActiveSeconds: fallbackState.osActiveSeconds,
          totalActiveMinutes: fallbackState.osActiveMinutes,
          sessions: [],
        },
      ],
      overnightSleepEstimate: null,
      syncedToDb: false,
    });
  }
});

osLockRouter.post("/screentime/sync", optionalAuth, async (req: AuthenticatedRequest, res: Response) => {
  const clientSeconds =
    req.body && typeof req.body.clientSeconds === "number"
      ? req.body.clientSeconds
      : undefined;

  if (req.user?.sub) {
    let tz: string = env.APP_TIMEZONE;
    try {
      tz = await getUserTimeZone(req.user.sub);
    } catch {
      tz = env.APP_TIMEZONE;
    }
    const state = osLockService.getScreenTimeStateForUser(req.user.sub, clientSeconds, tz);
    try {
      const { syncedMinutes, mergedSeconds } = await syncUserScreenTimeWithDb(
        req.user.sub,
        state.osActiveSeconds,
        tz
      );
      return sendSuccess(res, {
        ...state,
        osActiveSeconds: mergedSeconds,
        osActiveMinutes: syncedMinutes,
        osActiveHours: Number((mergedSeconds / 3600).toFixed(2)),
        persistedToDb: true,
      });
    } catch {
      return sendSuccess(res, state);
    }
  }

  sendSuccess(res, osLockService.getScreenTimeState(clientSeconds));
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

