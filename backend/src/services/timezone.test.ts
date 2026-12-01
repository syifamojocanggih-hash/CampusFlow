import assert from "node:assert/strict";
import type { Server } from "node:http";
import test from "node:test";
import express from "express";
import { getLocalDateKey, shiftDateKey } from "../../../shared/date/localDate.ts";
import { createApp } from "../app.ts";
import { prisma } from "../lib/prisma.ts";
import { signAuthToken } from "../middleware/auth.ts";
import { scheduleUploadLimiter } from "../middleware/rateLimit.ts";
import { computeAutoSleepRecord } from "./autoSleepService.ts";
import { calculateExamProximityPenalty } from "./burnoutScoring.ts";
import { buildUserCacheKey, userReadCache } from "./cache.ts";
import { computeConsecutiveStreakDays } from "./clinicalScoring.ts";

test("Fake timers: Check-in 00:30 WIB & 06:59 WIB terbaca checkedInToday=true di GET /wellbeing/today", async (t) => {
  const savedLogs = new Map<string, any>();
  const fakeUserId = "tz-checkin-user";
  const token = signAuthToken({ sub: fakeUserId, email: "tz@campusflow.id" });

  const orig = {
    userFindUnique: prisma.user.findUnique,
    userUpdate: prisma.user.update,
    sedentaryAgg: prisma.sedentarySession.aggregate,
    activityAgg: prisma.physicalActivity.aggregate,
    wellbeingUpsert: prisma.dailyWellbeingLog.upsert,
    wellbeingFindMany: prisma.dailyWellbeingLog.findMany,
    wellbeingFindUnique: prisma.dailyWellbeingLog.findUnique,
    fussionUpsert: prisma.dailyFussionLog.upsert,
  };

  Object.defineProperty(prisma.user, "findUnique", {
    value: async () => ({ id: fakeUserId, timezone: "Asia/Jakarta", weeklyMetsTarget: 1500 }),
    configurable: true,
  });
  Object.defineProperty(prisma.user, "update", {
    value: async () => ({ id: fakeUserId }),
    configurable: true,
  });
  Object.defineProperty(prisma.sedentarySession, "aggregate", {
    value: async () => ({ _sum: { durationMinutes: 120 } }),
    configurable: true,
  });
  Object.defineProperty(prisma.physicalActivity, "aggregate", {
    value: async () => ({ _sum: { durationMinutes: 30 } }),
    configurable: true,
  });
  Object.defineProperty(prisma.dailyWellbeingLog, "upsert", {
    value: async (args: any) => {
      const key = `${args.create.userId}:${args.create.logDate.toISOString().slice(0, 10)}`;
      const record = { id: `log-${key}`, ...args.create };
      savedLogs.set(key, record);
      return record;
    },
    configurable: true,
  });
  Object.defineProperty(prisma.dailyWellbeingLog, "findMany", {
    value: async () => Array.from(savedLogs.values()),
    configurable: true,
  });
  Object.defineProperty(prisma.dailyWellbeingLog, "findUnique", {
    value: async (args: any) => {
      const target = args.where.userId_logDate;
      const key = `${target.userId}:${target.logDate.toISOString().slice(0, 10)}`;
      return savedLogs.get(key) ?? null;
    },
    configurable: true,
  });
  Object.defineProperty(prisma.dailyFussionLog, "upsert", {
    value: async (args: any) => ({ id: "fussion-1", ...args.create }),
    configurable: true,
  });

  const app = createApp();
  let server!: Server;
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  const addr = server.address();
  const baseUrl =
    addr && typeof addr === "object" ? `http://127.0.0.1:${addr.port}/api/v1` : "";

  try {
    t.mock.timers.enable({ apis: ["Date"] });

    // 1. Pukul 00:30 WIB (17:30 UTC kemarin)
    t.mock.timers.setTime(Date.parse("2026-12-01T17:30:00.000Z"));
    const clientLogDate = getLocalDateKey(); // "2026-12-02"
    assert.equal(clientLogDate, "2026-12-02");

    const postRes = await fetch(`${baseUrl}/wellbeing/checkin`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        logDate: clientLogDate,
        sleepHours: 7.0,
        sleepQualityScore: 4,
        nonAcademicScreenHours: 3.0,
        pss4Answers: [1, 3, 2, 1],
      }),
    });
    assert.equal(postRes.status, 201);

    // 2. Masih dini hari pukul 06:59 WIB (23:59 UTC hari kemarin menurut UTC)
    t.mock.timers.setTime(Date.parse("2026-12-01T23:59:00.000Z"));
    const todayRes = await fetch(`${baseUrl}/wellbeing/today`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(todayRes.status, 200);
    const todayBody = (await todayRes.json()) as {
      data: { logDate: string; checkedInToday: boolean };
    };
    assert.equal(todayBody.data.logDate, "2026-12-02");
    assert.equal(todayBody.data.checkedInToday, true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    Object.defineProperty(prisma.user, "findUnique", { value: orig.userFindUnique, configurable: true });
    Object.defineProperty(prisma.user, "update", { value: orig.userUpdate, configurable: true });
    Object.defineProperty(prisma.sedentarySession, "aggregate", { value: orig.sedentaryAgg, configurable: true });
    Object.defineProperty(prisma.physicalActivity, "aggregate", { value: orig.activityAgg, configurable: true });
    Object.defineProperty(prisma.dailyWellbeingLog, "upsert", { value: orig.wellbeingUpsert, configurable: true });
    Object.defineProperty(prisma.dailyWellbeingLog, "findMany", { value: orig.wellbeingFindMany, configurable: true });
    Object.defineProperty(prisma.dailyWellbeingLog, "findUnique", { value: orig.wellbeingFindUnique, configurable: true });
    Object.defineProperty(prisma.dailyFussionLog, "upsert", { value: orig.fussionUpsert, configurable: true });
  }
});

test("Streak, 14 hari, H-14..H-0 ujian, tidur lintas tengah malam, dan cache key konsisten WIB", (t) => {
  t.mock.timers.enable({ apis: ["Date"] });

  // Streak lintas pergantian tahun (23:30 WIB 31 Des -> 00:30 WIB 1 Jan)
  const streakLogs = [
    new Date("2027-01-01T00:00:00.000Z"),
    new Date("2026-12-31T00:00:00.000Z"),
    new Date("2026-12-30T00:00:00.000Z"),
  ];
  t.mock.timers.setTime(Date.parse("2026-12-31T17:30:00.000Z")); // 00:30 WIB 1 Jan 2027
  assert.equal(computeConsecutiveStreakDays(streakLogs, getLocalDateKey(), "Asia/Jakarta"), 3);

  // Riwayat 14 hari melewati batas bulan
  t.mock.timers.setTime(Date.parse("2026-04-01T17:00:00.000Z")); // 00:00 WIB 2 Apr 2026
  const start14 = shiftDateKey(getLocalDateKey(), -13);
  assert.equal(start14, "2026-03-20");

  // Ujian H-1 vs H-0 tepat di batas 16:59 UTC vs 17:00 UTC
  assert.equal(
    calculateExamProximityPenalty("2026-12-15", new Date("2026-12-14T16:59:59.000Z"), "Asia/Jakarta"),
    3.0
  );
  assert.equal(
    calculateExamProximityPenalty("2026-12-15", new Date("2026-12-14T17:00:00.000Z"), "Asia/Jakarta"),
    4.0
  );

  // Tidur melewati tengah malam (23:15 -> 06:45) saat dicek pukul 00:30 WIB (2026-12-01T17:30Z)
  t.mock.timers.setTime(Date.parse("2026-12-01T17:30:00.000Z"));
  const sleepRec = computeAutoSleepRecord({
    bedTime: "23:15",
    wakeTime: "06:45",
    timeZone: "Asia/Jakarta",
  });
  assert.equal(sleepRec.logDate, "2026-12-02");
  assert.equal(sleepRec.bedTime, "23:15");
  assert.equal(sleepRec.wakeTime, "06:45");
  assert.equal(sleepRec.sleepHours, 7.3); // 7.5h - 15m latency

  // Kunci cache dashboard berubah tepat pada 17:00 UTC (00:00 WIB)
  userReadCache.clear();
  t.mock.timers.setTime(Date.parse("2026-12-01T16:59:59.000Z")); // 23:59:59 WIB
  const keyBeforeMidnight = buildUserCacheKey("u1", "triad:14");
  userReadCache.set(keyBeforeMidnight, { day: "old" }, 60_000);

  t.mock.timers.setTime(Date.parse("2026-12-01T17:00:00.000Z")); // 00:00:00 WIB
  const keyAfterMidnight = buildUserCacheKey("u1", "triad:14");
  assert.notEqual(keyBeforeMidnight, keyAfterMidnight);
  assert.equal(userReadCache.get(keyAfterMidnight), undefined);
});

test("Batas harian upload KRS (20x/hari) mengikuti tengah malam WIB & reset saat 00:00 WIB", async (t) => {
  scheduleUploadLimiter.reset();
  const app = express();
  app.use((req, _res, next) => {
    (req as any).user = { sub: "krs-limit-user" };
    next();
  });
  app.post("/upload-test", scheduleUploadLimiter, (_req, res) => {
    res.status(200).json({ ok: true });
  });

  let server!: Server;
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  const addr = server.address();
  const url = addr && typeof addr === "object" ? `http://127.0.0.1:${addr.port}/upload-test` : "";

  try {
    t.mock.timers.enable({ apis: ["Date"] });
    // Pukul 23:30 WIB (16:30 UTC) habiskan 20 upload
    t.mock.timers.setTime(Date.parse("2026-12-01T16:30:00.000Z"));
    for (let i = 0; i < 20; i++) {
      const r = await fetch(url, { method: "POST" });
      assert.equal(r.status, 200);
    }

    // Pukul 23:59 WIB (16:59 UTC) upload ke-21 harus ditolak (429)
    t.mock.timers.setTime(Date.parse("2026-12-01T16:59:00.000Z"));
    const blocked = await fetch(url, { method: "POST" });
    assert.equal(blocked.status, 429);

    // Pukul 00:00 WIB (17:00 UTC) batas harian langsung reset
    t.mock.timers.setTime(Date.parse("2026-12-01T17:00:00.000Z"));
    const resetRes = await fetch(url, { method: "POST" });
    assert.equal(resetRes.status, 200);
  } finally {
    scheduleUploadLimiter.reset();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
