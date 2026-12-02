import "dotenv/config";
import {
  formatCalendarDateKey,
  getLocalDateKey,
  shiftDateKey,
  toCalendarDateOnly,
} from "../../shared/date/localDate.ts";
import { prisma } from "../src/lib/prisma.ts";
import { computeConsecutiveStreakDays } from "../src/services/clinicalScoring.ts";
import { DEMO_TEMPLATE_EMAIL } from "../src/services/demoSessionService.ts";

interface CorrectionReport {
  mode: "DRY_RUN" | "APPLY";
  checkedUsers: number;
  utcEarlyMorningShiftsFound: number;
  utcEarlyMorningShiftsFixed: number;
  streakMismatchesFound: number;
  streakMismatchesFixed: number;
  demoSeedOutdated: boolean;
  demoDetails: {
    email: string;
    wellbeingCount: number;
    wellbeingRange: string | null;
    fussionCount: number;
    fussionRange: string | null;
    expectedTodayWib: string;
    currentStreakDays: number;
  } | null;
  details: string[];
}

const applyFixes = process.argv.includes("--apply");

async function main() {
  const report: CorrectionReport = {
    mode: applyFixes ? "APPLY" : "DRY_RUN",
    checkedUsers: 0,
    utcEarlyMorningShiftsFound: 0,
    utcEarlyMorningShiftsFixed: 0,
    streakMismatchesFound: 0,
    streakMismatchesFixed: 0,
    demoSeedOutdated: false,
    demoDetails: null,
    details: [],
  };

  const users = await prisma.user.findMany({
    where: { isDemo: false },
    select: {
      id: true,
      email: true,
      timezone: true,
      currentStreakDays: true,
    },
  });

  report.checkedUsers = users.length;
  const now = new Date();
  const todayWib = getLocalDateKey(now, "Asia/Jakarta");

  for (const user of users) {
    const tz = user.timezone || "Asia/Jakarta";
    const isDemoTemplate = user.email === DEMO_TEMPLATE_EMAIL;

    // 1. Periksa apakah ada log non-seed yang dibuat pada jam 00:00-06:59 waktu lokal (17:00-23:59 UTC kemarin),
    //    di mana logDate tersimpan sebagai tanggal UTC (mundur 1 hari dari hari lokal user).
    const wellbeingLogs = await prisma.dailyWellbeingLog.findMany({
      where: { userId: user.id },
      orderBy: { logDate: "asc" },
    });

    if (!isDemoTemplate) {
      for (const log of wellbeingLogs) {
        const storedKey = formatCalendarDateKey(log.logDate, tz);
        const createdLocalKey = getLocalDateKey(log.createdAt, tz);
        const createdUtcKey = log.createdAt.toISOString().slice(0, 10);

        if (
          createdUtcKey !== createdLocalKey &&
          storedKey === createdUtcKey &&
          shiftDateKey(storedKey, 1) === createdLocalKey
        ) {
          report.utcEarlyMorningShiftsFound += 1;
          report.details.push(
            `[SHIFT_WELLBEING] user=${user.email} id=${log.id} stored=${storedKey} -> expectedLocal=${createdLocalKey} (createdAt=${log.createdAt.toISOString()})`
          );
          if (applyFixes) {
            const targetDate = toCalendarDateOnly(createdLocalKey, tz);
            const collision = await prisma.dailyWellbeingLog.findUnique({
              where: { userId_logDate: { userId: user.id, logDate: targetDate } },
              select: { id: true },
            });
            if (!collision) {
              await prisma.dailyWellbeingLog.update({
                where: { id: log.id },
                data: { logDate: targetDate },
              });
              report.utcEarlyMorningShiftsFixed += 1;
            }
          }
        }
      }

      const fussionLogs = await prisma.dailyFussionLog.findMany({
        where: { userId: user.id },
        orderBy: { logDate: "asc" },
      });
      for (const flog of fussionLogs) {
        const storedKey = formatCalendarDateKey(flog.logDate, tz);
        const createdLocalKey = getLocalDateKey(flog.createdAt, tz);
        const createdUtcKey = flog.createdAt.toISOString().slice(0, 10);

        if (
          createdUtcKey !== createdLocalKey &&
          storedKey === createdUtcKey &&
          shiftDateKey(storedKey, 1) === createdLocalKey
        ) {
          report.utcEarlyMorningShiftsFound += 1;
          report.details.push(
            `[SHIFT_FUSSION] user=${user.email} id=${flog.id} stored=${storedKey} -> expectedLocal=${createdLocalKey}`
          );
          if (applyFixes) {
            const targetDate = toCalendarDateOnly(createdLocalKey, tz);
            const collision = await prisma.dailyFussionLog.findUnique({
              where: { userId_logDate: { userId: user.id, logDate: targetDate } },
              select: { id: true },
            });
            if (!collision) {
              await prisma.dailyFussionLog.update({
                where: { id: flog.id },
                data: { logDate: targetDate },
              });
              report.utcEarlyMorningShiftsFixed += 1;
            }
          }
        }
      }
    }

    // 2. Verifikasi streak terhadap tanggal kalender lokal
    const refreshedWellbeing = await prisma.dailyWellbeingLog.findMany({
      where: { userId: user.id },
      orderBy: { logDate: "asc" },
      select: { logDate: true },
    });
    const computedStreak = computeConsecutiveStreakDays(
      refreshedWellbeing.map((l) => l.logDate),
      now,
      tz
    );
    if (computedStreak !== user.currentStreakDays && !isDemoTemplate) {
      report.streakMismatchesFound += 1;
      report.details.push(
        `[STREAK] user=${user.email} stored=${user.currentStreakDays} -> computed=${computedStreak}`
      );
      if (applyFixes) {
        await prisma.user.update({
          where: { id: user.id },
          data: { currentStreakDays: computedStreak },
        });
        report.streakMismatchesFixed += 1;
      }
    }

    // 3. Audit khusus seed template demo@campusflow.id
    if (isDemoTemplate) {
      const fussions = await prisma.dailyFussionLog.findMany({
        where: { userId: user.id },
        orderBy: { logDate: "asc" },
        select: { logDate: true },
      });
      const firstW = refreshedWellbeing[0]
        ? formatCalendarDateKey(refreshedWellbeing[0].logDate, tz)
        : null;
      const lastW = refreshedWellbeing.at(-1)
        ? formatCalendarDateKey(refreshedWellbeing.at(-1)!.logDate, tz)
        : null;
      const firstF = fussions[0] ? formatCalendarDateKey(fussions[0].logDate, tz) : null;
      const lastF = fussions.at(-1) ? formatCalendarDateKey(fussions.at(-1)!.logDate, tz) : null;

      report.demoDetails = {
        email: user.email,
        wellbeingCount: refreshedWellbeing.length,
        wellbeingRange: firstW && lastW ? `${firstW}..${lastW}` : null,
        fussionCount: fussions.length,
        fussionRange: firstF && lastF ? `${firstF}..${lastF}` : null,
        expectedTodayWib: todayWib,
        currentStreakDays: user.currentStreakDays,
      };

      if (lastW !== todayWib || lastF !== todayWib || user.currentStreakDays !== computedStreak) {
        report.demoSeedOutdated = true;
        report.details.push(
          `[DEMO_SEED] Riwayat demo (${lastW ?? "kosong"}) atau streak (${user.currentStreakDays} vs ${computedStreak}) tertinggal dari hari ini WIB (${todayWib}). Jalankan \`npm --prefix backend run prisma:seed\` untuk menyegarkan 14 hari terbaru.`
        );
      }
    }
  }

  console.log(JSON.stringify(report, null, 2));
}

main()
  .catch((err) => {
    console.error("[verify-fix-logdate] Gagal:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
