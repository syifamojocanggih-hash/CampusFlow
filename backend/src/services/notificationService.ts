import { Prisma } from "@prisma/client";
import type webpush from "web-push";
import {
  getLocalDateKey,
  getLocalDayOfWeek,
  getZonedDateParts,
  resolveTimeZone,
  toCalendarDateOnly,
} from "../../../shared/date/localDate.ts";
import { prisma } from "../lib/prisma.ts";
import { ensureVapidConfigured, sendInterventionPush } from "./pushNotifier.ts";
import { getUserTimeZone } from "./userTimeZone.ts";

export interface DailyNotificationSeed {
  userId: string;
  category: string;
  title: string;
  message: string;
  actionTab: string | null;
  actionLabel: string | null;
  logDate: Date;
}

const SCHEDULER_INTERVAL_MS = 15 * 60 * 1000;
const INITIAL_SWEEP_DELAY_MS = 15 * 1000;
const ACTIVE_PUSH_START_HOUR = 8;
const ACTIVE_PUSH_END_HOUR = 22;
const EVENING_NUDGE_HOUR = 19;

const dailyPushSentDateByUser = new Map<string, string>();
const eveningNudgeSentDateByUser = new Map<string, string>();

let startupTimer: ReturnType<typeof setTimeout> | null = null;
let schedulerInterval: ReturnType<typeof setInterval> | null = null;

/** Menguji apakah objek JSON langganan push valid sebelum dikirim ke `web-push`. */
export function isValidPushSubscription(raw: unknown): raw is webpush.PushSubscription {
  if (!raw || typeof raw !== "object") return false;
  const sub = raw as Record<string, unknown>;
  if (typeof sub.endpoint !== "string" || !sub.endpoint.startsWith("http")) return false;
  if (!sub.keys || typeof sub.keys !== "object") return false;
  const keys = sub.keys as Record<string, unknown>;
  return typeof keys.p256dh === "string" && keys.p256dh.length > 0 && typeof keys.auth === "string" && keys.auth.length > 0;
}

/** Menghormati pilihan opt-out Web Push pada `postureBaselineJson.privacyConsent`. */
export function isUserPushConsentEnabled(postureBaselineJson: unknown): boolean {
  if (!postureBaselineJson || typeof postureBaselineJson !== "object") {
    return true;
  }
  const consent = (postureBaselineJson as { privacyConsent?: unknown }).privacyConsent;
  if (!consent || typeof consent !== "object") {
    return true;
  }
  const pushFlag = (consent as { pushNotificationsEnabled?: unknown }).pushNotificationsEnabled;
  if (typeof pushFlag === "boolean") {
    return pushFlag;
  }
  return true;
}

/** Memilih notifikasi prioritas untuk dikirim sebagai Web Push ke perangkat pengguna. */
export function selectPrimaryPushNotification(items: DailyNotificationSeed[]): {
  title: string;
  body: string;
  actionTab: string;
  url: string;
} | null {
  if (items.length === 0) return null;
  const priorityOrder = ["coach", "break", "academic", "streak"];
  let selected = items[0];
  for (const cat of priorityOrder) {
    const match = items.find((item) => item.category === cat);
    if (match) {
      selected = match;
      break;
    }
  }
  const tab = selected.actionTab || "dashboard";
  return {
    title: selected.title,
    body: selected.message,
    actionTab: tab,
    url: `/?tab=${encodeURIComponent(tab)}`,
  };
}

/** Menghasilkan daftar notifikasi kontekstual harian berdasarkan jadwal KRS, tidur, active break, & streak. */
export async function buildDailyNotificationsForUser(
  userId: string,
  todayUtc: Date,
  dayOfWeek: number
): Promise<DailyNotificationSeed[]> {
  const [todaySchedules, todayWellbeing, todayFussion, user] = await Promise.all([
    prisma.academicSchedule.findMany({ where: { userId, dayOfWeek } }),
    prisma.dailyWellbeingLog.findUnique({
      where: { userId_logDate: { userId, logDate: todayUtc } },
    }),
    prisma.dailyFussionLog.findUnique({
      where: { userId_logDate: { userId, logDate: todayUtc } },
    }),
    prisma.user.findUnique({
      where: { id: userId },
      select: { currentStreakDays: true },
    }),
  ]);

  const toCreate: DailyNotificationSeed[] = [];

  if (todaySchedules.length > 0) {
    const totalSks = todaySchedules.reduce((sum, s) => sum + s.creditHours, 0);
    const hasExam = todaySchedules.some((s) => s.isExamWeek || Boolean(s.examDate));
    toCreate.push({
      userId,
      category: "academic",
      title: hasExam ? "Pekan Ujian & Jadwal Kuliah Hari Ini" : "Jadwal Kuliah Hari Ini",
      message: `Kamu memiliki ${todaySchedules.length} mata kuliah (${totalSks} SKS) hari ini. Selipkan jeda aktif 2 menit di sela belajar agar fokus tetap optimal.`,
      actionTab: "dashboard",
      actionLabel: "Lihat Jadwal",
      logDate: todayUtc,
    });
  }

  if (!todayWellbeing) {
    toCreate.push({
      userId,
      category: "coach",
      title: "Check-in Harian Belum Diisi",
      message:
        "Luangkan 30 detik untuk mengisi check-in stres PSS-4 dan tidur agar AI Coach dapat memberi rekomendasi akurat.",
      actionTab: "activity",
      actionLabel: "Isi Check-in",
      logDate: todayUtc,
    });
  } else if (todayWellbeing.sleepHours < 6) {
    toCreate.push({
      userId,
      category: "coach",
      title: "Durasi Tidur di Bawah Target",
      message: `Tidur terdeteksimu ${todayWellbeing.sleepHours} jam. Kurangi paparan layar malam ini dan jadwalkan jeda peregangan lebih rutin.`,
      actionTab: "coach",
      actionLabel: "Tanya AI Coach",
      logDate: todayUtc,
    });
  }

  if ((todayFussion?.verifiedBreakCount ?? 0) === 0) {
    toCreate.push({
      userId,
      category: "break",
      title: "Waktunya Jeda Aktif Pertama!",
      message:
        "Lakukan 1 sesi peregangan Overhead Stretch 2 menit via Vision Guard untuk menambah +10 Recovery Score & +15 XP.",
      actionTab: "focus",
      actionLabel: "Mulai Jeda Aktif",
      logDate: todayUtc,
    });
  }

  if ((user?.currentStreakDays ?? 0) >= 3) {
    toCreate.push({
      userId,
      category: "streak",
      title: `Streak ${user!.currentStreakDays} Hari Terjaga!`,
      message:
        "Konsistensimu luar biasa! Pertahankan ritme belajar sehat dan gerak aktif hari ini agar maskot Mimi terus berkembang.",
      actionTab: "history",
      actionLabel: "Lihat Riwayat",
      logDate: todayUtc,
    });
  }

  return toCreate;
}

/**
 * Menyinkronkan notifikasi harian untuk satu user, serta opsional mengirim Web Push
 * ke perangkat jika notifikasi baru saja dihasilkan dan user telah mendaftar push.
 */
export async function syncDailyNotificationsForUser(
  userId: string,
  options: {
    now?: Date;
    timeZone?: string | null;
    sendPush?: boolean;
    pushFn?: typeof sendInterventionPush;
  } = {}
): Promise<{ createdCount: number; pushSent: boolean; pushReason?: string }> {
  const now = options.now ?? new Date();
  const tz = options.timeZone
    ? resolveTimeZone(options.timeZone)
    : await getUserTimeZone(userId);
  const todayKey = getLocalDateKey(now, tz);
  const todayUtc = toCalendarDateOnly(todayKey, tz);
  const dayOfWeek = getLocalDayOfWeek(todayKey, tz);

  const existingTodayCount = await prisma.userNotification.count({
    where: { userId, logDate: todayUtc },
  });

  if (existingTodayCount > 0) {
    return { createdCount: 0, pushSent: false, pushReason: "already_synced_today" };
  }

  const toCreate = await buildDailyNotificationsForUser(userId, todayUtc, dayOfWeek);
  if (toCreate.length === 0) {
    return { createdCount: 0, pushSent: false, pushReason: "no_notifications_needed" };
  }

  await prisma.userNotification.createMany({ data: toCreate });

  if (!options.sendPush) {
    return { createdCount: toCreate.length, pushSent: false };
  }

  if (dailyPushSentDateByUser.get(userId) === todayKey) {
    return { createdCount: toCreate.length, pushSent: false, pushReason: "already_pushed_today" };
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { pushSubscription: true, postureBaselineJson: true },
  });
  if (!isValidPushSubscription(user?.pushSubscription)) {
    return { createdCount: toCreate.length, pushSent: false, pushReason: "no_subscription" };
  }
  if (!isUserPushConsentEnabled(user.postureBaselineJson)) {
    return { createdCount: toCreate.length, pushSent: false, pushReason: "consent_disabled" };
  }

  const primary = selectPrimaryPushNotification(toCreate);
  if (!primary) {
    return { createdCount: toCreate.length, pushSent: false };
  }

  const pushFn = options.pushFn ?? sendInterventionPush;
  const pushResult = await pushFn(user.pushSubscription, {
    title: primary.title,
    body: primary.body,
    url: primary.url,
    actionTab: primary.actionTab,
    tag: `campusflow-daily-${todayKey}`,
  });

  if (pushResult.sent) {
    dailyPushSentDateByUser.set(userId, todayKey);
  } else if (pushResult.expired && typeof prisma.user.update === "function") {
    await prisma.user
      .update({
        where: { id: userId },
        data: { pushSubscription: Prisma.DbNull },
      })
      .catch(() => {});
  }

  return {
    createdCount: toCreate.length,
    pushSent: pushResult.sent,
    pushReason: pushResult.reason,
  };
}

/**
 * Menjalankan sapuan penjadwalan push latar belakang untuk seluruh pengguna aktif yang memiliki
 * `pushSubscription`. Mengirim notifikasi walau perangkat tidak sedang membuka web.
 */
export async function runScheduledPushSweep(
  options: {
    now?: Date;
    pushFn?: typeof sendInterventionPush;
  } = {}
): Promise<{ checkedUsers: number; pushedUsers: number }> {
  const pushFn = options.pushFn ?? sendInterventionPush;
  if (!options.pushFn && !ensureVapidConfigured()) {
    return { checkedUsers: 0, pushedUsers: 0 };
  }
  if (typeof prisma.user?.findMany !== "function") {
    return { checkedUsers: 0, pushedUsers: 0 };
  }

  const now = options.now ?? new Date();
  const subscribers = await prisma.user.findMany({
    where: {
      pushSubscription: { not: Prisma.DbNull },
    },
    select: {
      id: true,
      email: true,
      pushSubscription: true,
      postureBaselineJson: true,
    },
    take: 200,
  });

  let pushedUsers = 0;

  for (const user of subscribers) {
    const email = (user as { email?: string }).email ?? "";
    const isDemoAccount =
      Boolean((user as { isDemo?: boolean }).isDemo) ||
      email === "demo@campusflow.id" ||
      email.startsWith("demo+");
    if (isDemoAccount) continue;
    if (!isValidPushSubscription(user.pushSubscription)) continue;
    if (!isUserPushConsentEnabled(user.postureBaselineJson)) continue;

    const explicitTz = (user as { timezone?: string | null }).timezone;
    const tz = await getUserTimeZone(user.id, explicitTz);
    const localParts = getZonedDateParts(now, tz);
    if (localParts.hour < ACTIVE_PUSH_START_HOUR || localParts.hour >= ACTIVE_PUSH_END_HOUR) {
      continue;
    }

    const todayKey = getLocalDateKey(now, tz);
    try {
      const syncResult = await syncDailyNotificationsForUser(user.id, {
        now,
        timeZone: tz,
        sendPush: true,
        pushFn,
      });
      if (syncResult.pushSent) {
        pushedUsers += 1;
        continue;
      }

      // Jika user sempat membuka app lebih awal sehingga notif sudah dibuat (sendPush: false)
      // dan pada pukul 19:00+ belum melakukan check-in atau active break, kirim 1 pengingat sore.
      if (
        localParts.hour >= EVENING_NUDGE_HOUR &&
        dailyPushSentDateByUser.get(user.id) !== todayKey &&
        eveningNudgeSentDateByUser.get(user.id) !== todayKey
      ) {
        const todayUtc = toCalendarDateOnly(todayKey, tz);
        const [todayWellbeing, todayFussion] = await Promise.all([
          prisma.dailyWellbeingLog.findUnique({
            where: { userId_logDate: { userId: user.id, logDate: todayUtc } },
          }),
          prisma.dailyFussionLog.findUnique({
            where: { userId_logDate: { userId: user.id, logDate: todayUtc } },
          }),
        ]);

        const needsBreak = (todayFussion?.verifiedBreakCount ?? 0) === 0;
        const needsCheckin = !todayWellbeing;
        if (!needsBreak && !needsCheckin) {
          continue;
        }

        const payload = needsCheckin
          ? {
              title: "Pengingat Sore CampusFlow",
              body: "Jangan lupa luangkan 30 detik untuk check-in stres & tidur hari ini.",
              actionTab: "activity",
              url: "/?tab=activity",
              tag: `campusflow-evening-${todayKey}`,
            }
          : {
              title: "Waktunya Peregangan 2 Menit",
              body: "Kamu belum mencatat Jeda Aktif terverifikasi hari ini. Yuk lakukan peregangan singkat.",
              actionTab: "focus",
              url: "/?tab=focus",
              tag: `campusflow-evening-${todayKey}`,
            };

        const pushRes = await pushFn(user.pushSubscription, payload);
        if (pushRes.sent) {
          eveningNudgeSentDateByUser.set(user.id, todayKey);
          pushedUsers += 1;
        } else if (pushRes.expired && typeof prisma.user.update === "function") {
          await prisma.user
            .update({
              where: { id: user.id },
              data: { pushSubscription: Prisma.DbNull },
            })
            .catch(() => {});
        }
      }
    } catch {
      // Jangan menggagalkan pengguna lain bila satu akun bermasalah
    }
  }

  return { checkedUsers: subscribers.length, pushedUsers };
}

export function startNotificationScheduler(): void {
  if (schedulerInterval) return;

  if (!ensureVapidConfigured()) {
    return;
  }

  startupTimer = setTimeout(() => {
    void runScheduledPushSweep().catch(() => {});
  }, INITIAL_SWEEP_DELAY_MS);
  startupTimer.unref();

  schedulerInterval = setInterval(() => {
    void runScheduledPushSweep().catch(() => {});
  }, SCHEDULER_INTERVAL_MS);
  schedulerInterval.unref();
}

export function stopNotificationScheduler(): void {
  if (startupTimer) {
    clearTimeout(startupTimer);
    startupTimer = null;
  }
  if (schedulerInterval) {
    clearInterval(schedulerInterval);
    schedulerInterval = null;
  }
}

export function _resetNotificationSchedulerStateForTest(): void {
  dailyPushSentDateByUser.clear();
  eveningNudgeSentDateByUser.clear();
}
