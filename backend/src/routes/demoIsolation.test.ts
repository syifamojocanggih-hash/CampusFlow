import assert from "node:assert/strict";
import crypto from "node:crypto";
import type { Server } from "node:http";
import test, { after, before, beforeEach, describe } from "node:test";
import {
  getLocalDateKey,
  shiftDateKey,
  toCalendarDateOnly,
} from "../../../shared/date/localDate.ts";
import { createApp } from "../app.ts";
import { env } from "../config/env.ts";
import { prisma } from "../lib/prisma.ts";
import { userReadCache } from "../services/cache.ts";
import { cleanupExpiredDemoUsers } from "../services/demoSessionService.ts";
import { aiGenerateLimiter, aiIpLimiter } from "./aiCoach.ts";
import { demoAuthLimiter } from "./auth.ts";

describe("Isolasi Sesi Demo, Pembersihan Berkala, & Anti-Abuse IP", () => {
  let server: Server;
  let baseUrl: string;

  const SEED_ID = "seed-demo-template-id";
  const db = {
    users: new Map<string, any>(),
    schedules: new Map<string, any>(),
    wellbeingLogs: new Map<string, any>(),
    fussionLogs: new Map<string, any>(),
    activeBreaks: new Map<string, any>(),
    activities: new Map<string, any>(),
    sedentary: new Map<string, any>(),
    assessments: new Map<string, any>(),
    insights: new Map<string, any>(),
    focusTasks: new Map<string, any>(),
    notifications: new Map<string, any>(),
  };

  function seedInMemoryTemplate() {
    db.users.clear();
    db.schedules.clear();
    db.wellbeingLogs.clear();
    db.fussionLogs.clear();
    db.activeBreaks.clear();
    db.activities.clear();
    db.sedentary.clear();
    db.assessments.clear();
    db.insights.clear();
    db.focusTasks.clear();
    db.notifications.clear();

    db.users.set(SEED_ID, {
      id: SEED_ID,
      name: "Mahasiswa Demo CampusFlow",
      nim: "4.33.24.0.01",
      email: "demo@campusflow.id",
      passwordHash: "hashed",
      department: "Teknik Informatika",
      timezone: "Asia/Jakarta",
      weeklyMetsTarget: 1500,
      targetRecoveryScore: 40,
      currentStreakDays: 14,
      xpPoints: 420,
      postureBaselineJson: null,
      pushSubscription: null,
      isDemo: false,
      demoExpiresAt: null,
      createdAt: new Date("2026-11-19T00:00:00.000Z"),
    });

    db.schedules.set("sch-seed-1", {
      id: "sch-seed-1",
      userId: SEED_ID,
      dayOfWeek: 1,
      subjectName: "Algoritma & Struktur Data",
      creditHours: 3,
      isPracticum: false,
      isExamWeek: false,
      examDate: null,
      classType: "teori",
      startTime: "08:00",
      endTime: "10:30",
      createdAt: new Date("2026-11-19T00:00:00.000Z"),
    });

    const todayKey = getLocalDateKey(new Date(), "Asia/Jakarta");
    for (let i = 13; i >= 0; i--) {
      const logDate = toCalendarDateOnly(shiftDateKey(todayKey, -i), "Asia/Jakarta");
      db.wellbeingLogs.set(`wb-${i}`, {
        id: `wb-${i}`,
        userId: SEED_ID,
        logDate,
        sleepHours: 7.5,
        sleepQualityScore: 4,
        nonAcademicScreenHours: 4.0,
        pss4RawAnswersJson: [1, 3, 3, 1],
        pss4TotalScore: 4,
        totalSedentaryHours: 5.5,
        totalMvpaMinutes: 35,
        mvpaPerSedentaryRatio: 6.36,
        triadPillarsMet: 3,
        stressRiskLevel: "LOW",
        createdAt: logDate,
      });
      db.fussionLogs.set(`fus-${i}`, {
        id: `fus-${i}`,
        userId: SEED_ID,
        logDate,
        totalScreenTimeMins: 360,
        sleepHours: 7.5,
        academicLoadScore: 3,
        screenFatigueScore: 0,
        recoveryScore: 47.5,
        verifiedBreakCount: 1,
        burnoutIndex: 13.0,
        status: "LOW",
        createdAt: logDate,
      });
    }

    db.focusTasks.set("task-seed-1", {
      id: "task-seed-1",
      userId: SEED_ID,
      text: "Review Materi Seed",
      tag: "Kuliah",
      isCompleted: false,
      createdAt: new Date("2026-11-19T00:00:00.000Z"),
      updatedAt: new Date("2026-11-19T00:00:00.000Z"),
    });
  }

  function makeDelegate(store: Map<string, any>) {
    return {
      findMany: async (args?: any) => {
        const rows = Array.from(store.values());
        if (!args?.where) return rows;
        return rows.filter((r) => {
          if (args.where.userId && r.userId !== args.where.userId) return false;
          if (args.where.id?.in && !args.where.id.in.includes(r.id)) return false;
          if (args.where.isDemo !== undefined && r.isDemo !== args.where.isDemo) return false;
          if (args.where.email?.not && r.email === args.where.email.not) return false;
          if (args.where.demoExpiresAt?.lte && !(r.demoExpiresAt && r.demoExpiresAt <= args.where.demoExpiresAt.lte)) {
            return false;
          }
          if (args.where.logDate?.gte && new Date(r.logDate) < new Date(args.where.logDate.gte)) {
            return false;
          }
          if (args.where.isRead !== undefined && r.isRead !== args.where.isRead) return false;
          return true;
        });
      },
      findUnique: async (args: any) => {
        if (args.where?.id) return store.get(args.where.id) ?? null;
        if (args.where?.email) {
          return Array.from(store.values()).find((r) => r.email === args.where.email) ?? null;
        }
        if (args.where?.userId_logDate) {
          const { userId, logDate } = args.where.userId_logDate;
          const keyTime = new Date(logDate).getTime();
          return (
            Array.from(store.values()).find(
              (r) => r.userId === userId && new Date(r.logDate).getTime() === keyTime
            ) ?? null
          );
        }
        return null;
      },
      findFirst: async (args?: any) => {
        const list = Array.from(store.values()).filter((r) => {
          if (args?.where?.userId && r.userId !== args.where.userId) return false;
          if (args?.where?.id && r.id !== args.where.id) return false;
          return true;
        });
        return list[0] ?? null;
      },
      count: async (args?: any) => {
        return Array.from(store.values()).filter((r) => {
          if (args?.where?.isDemo !== undefined && r.isDemo !== args.where.isDemo) return false;
          if (args?.where?.email?.not && r.email === args.where.email.not) return false;
          if (args?.where?.OR) {
            const matchesOr = args.where.OR.some((cond: any) => {
              if ("demoExpiresAt" in cond && cond.demoExpiresAt === null) return r.demoExpiresAt === null;
              if (cond.demoExpiresAt?.gt) return Boolean(r.demoExpiresAt && r.demoExpiresAt > cond.demoExpiresAt.gt);
              return false;
            });
            if (!matchesOr) return false;
          }
          return true;
        }).length;
      },
      create: async (args: any) => {
        const id = args.data.id || crypto.randomUUID();
        const row = { id, createdAt: new Date(), updatedAt: new Date(), ...args.data };
        store.set(id, row);
        return row;
      },
      createMany: async (args: any) => {
        let count = 0;
        for (const item of args.data) {
          const id = item.id || crypto.randomUUID();
          store.set(id, { id, createdAt: new Date(), updatedAt: new Date(), ...item });
          count += 1;
        }
        return { count };
      },
      upsert: async (args: any) => {
        const { userId, logDate } = args.where.userId_logDate;
        const keyTime = new Date(logDate).getTime();
        const existing = Array.from(store.values()).find(
          (r) => r.userId === userId && new Date(r.logDate).getTime() === keyTime
        );
        if (existing) {
          const updated = { ...existing, ...args.update };
          store.set(existing.id, updated);
          return updated;
        }
        const id = crypto.randomUUID();
        const created = { id, createdAt: new Date(), ...args.create };
        store.set(id, created);
        return created;
      },
      update: async (args: any) => {
        const existing = store.get(args.where.id);
        if (!existing) throw new Error("NOT_FOUND");
        const patch = { ...args.data };
        if (patch.xpPoints?.increment) {
          patch.xpPoints = (existing.xpPoints ?? 0) + patch.xpPoints.increment;
        }
        const updated = { ...existing, ...patch };
        store.set(existing.id, updated);
        return updated;
      },
      deleteMany: async (args?: any) => {
        let count = 0;
        for (const [id, row] of store.entries()) {
          let match = true;
          if (args?.where?.userId && row.userId !== args.where.userId) match = false;
          if (args?.where?.id?.in && !args.where.id.in.includes(id)) match = false;
          if (args?.where?.id && typeof args.where.id === "string" && row.id !== args.where.id) match = false;
          if (args?.where?.isDemo !== undefined && row.isDemo !== args.where.isDemo) match = false;
          if (args?.where?.email?.not && row.email === args.where.email.not) match = false;
          if (match) {
            store.delete(id);
            count += 1;
          }
        }
        return { count };
      },
      aggregate: async () => ({ _sum: { durationMinutes: 0 } }),
    };
  }

  const savedDescriptors = new Map<string, PropertyDescriptor | undefined>();

  before(async () => {
    seedInMemoryTemplate();

    const delegates: Record<string, any> = {
      user: makeDelegate(db.users),
      academicSchedule: makeDelegate(db.schedules),
      dailyWellbeingLog: makeDelegate(db.wellbeingLogs),
      dailyFussionLog: makeDelegate(db.fussionLogs),
      activeBreakSession: makeDelegate(db.activeBreaks),
      physicalActivity: makeDelegate(db.activities),
      sedentarySession: makeDelegate(db.sedentary),
      clinicalAssessment: makeDelegate(db.assessments),
      aiCoachingInsight: makeDelegate(db.insights),
      focusTask: makeDelegate(db.focusTasks),
      userNotification: makeDelegate(db.notifications),
      $transaction: async (input: any) => {
        if (typeof input === "function") {
          return input(prisma);
        }
        return Promise.all(input);
      },
    };

    for (const [key, val] of Object.entries(delegates)) {
      savedDescriptors.set(key, Object.getOwnPropertyDescriptor(prisma, key));
      Object.defineProperty(prisma, key, { value: val, configurable: true, writable: true });
    }

    await new Promise<void>((resolve) => {
      server = createApp().listen(0, () => {
        const addr = server.address();
        if (addr && typeof addr === "object") {
          baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    for (const [key, desc] of savedDescriptors.entries()) {
      if (desc) Object.defineProperty(prisma, key, desc);
    }
    await new Promise<void>((resolve, reject) =>
      server.close((e) => (e ? reject(e) : resolve()))
    );
  });

  beforeEach(() => {
    seedInMemoryTemplate();
    userReadCache.clear();
    demoAuthLimiter.reset();
    aiGenerateLimiter.reset();
    aiIpLimiter.reset();
  });

  test("Dua sesi demo paralel mendapatkan user terisolasi, tidak berbagi check-in/Active Break/tugas/cache, dan DELETE tidak merusak seed", async () => {
    const [resA, resB] = await Promise.all([
      fetch(`${baseUrl}/auth/demo`, { method: "POST" }),
      fetch(`${baseUrl}/auth/demo`, { method: "POST" }),
    ]);

    assert.equal(resA.status, 200);
    assert.equal(resB.status, 200);

    const jsonA: any = await resA.json();
    const jsonB: any = await resB.json();

    const userA = jsonA.data.user;
    const userB = jsonB.data.user;
    const tokenA = jsonA.data.token;
    const tokenB = jsonB.data.token;

    // 1. User sementara berbeda satu sama lain dan berbeda dari seed asli
    assert.notEqual(userA.id, userB.id);
    assert.notEqual(userA.id, SEED_ID);
    assert.notEqual(userB.id, SEED_ID);

    // 2. Sesi A membuat Focus Task, Active Break, dan ubah profil; Sesi B tidak boleh terpengaruh
    const taskResA = await fetch(`${baseUrl}/focus-tasks`, {
      method: "POST",
      headers: { Authorization: `Bearer ${tokenA}`, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Tugas Rahasia Sesi A", tag: "Skripsi" }),
    });
    assert.equal(taskResA.status, 201);

    const breakResA = await fetch(`${baseUrl}/active-break/verify`, {
      method: "POST",
      headers: { Authorization: `Bearer ${tokenA}`, "Content-Type": "application/json" },
      body: JSON.stringify({ durationMins: 2, poseVerified: true, poseType: "OVERHEAD_STRETCH" }),
    });
    assert.equal(breakResA.status, 201);

    const patchProfileA = await fetch(`${baseUrl}/users/me`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${tokenA}`, "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Nama Modifikasi Sesi A" }),
    });
    assert.equal(patchProfileA.status, 200);

    // Warm dashboard cache Sesi A & Sesi B
    const [dashA, dashB] = await Promise.all([
      fetch(`${baseUrl}/dashboard/triad?days=14`, { headers: { Authorization: `Bearer ${tokenA}` } }),
      fetch(`${baseUrl}/dashboard/triad?days=14`, { headers: { Authorization: `Bearer ${tokenB}` } }),
    ]);
    assert.equal(dashA.status, 200);
    assert.equal(dashB.status, 200);
    const dashJsonA: any = await dashA.json();
    const dashJsonB: any = await dashB.json();
    assert.equal(dashJsonA.data.weeklySummary.xpPoints, 435); // +15 XP di Sesi A
    assert.equal(dashJsonB.data.weeklySummary.xpPoints, 420); // Sesi B tetap baseline seed

    // Tasks di Sesi B hanya punya task seed asli, tanpa tugas Sesi A
    const tasksResB = await fetch(`${baseUrl}/focus-tasks`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    const tasksJsonB: any = await tasksResB.json();
    assert.equal(tasksJsonB.data.length, 1);
    assert.equal(tasksJsonB.data[0].text, "Review Materi Seed");

    // 3. Sesi A menghapus seluruh datanya (DELETE /users/me/data)
    const delA = await fetch(`${baseUrl}/users/me/data`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(delA.status, 200);

    // Sesi B dan seed asli tetap utuh 14 hari
    const [histA, histB] = await Promise.all([
      fetch(`${baseUrl}/wellbeing/history?days=14`, { headers: { Authorization: `Bearer ${tokenA}` } }),
      fetch(`${baseUrl}/wellbeing/history?days=14`, { headers: { Authorization: `Bearer ${tokenB}` } }),
    ]);
    const histJsonA: any = await histA.json();
    const histJsonB: any = await histB.json();
    assert.equal(histJsonA.data.count, 0);
    assert.equal(histJsonB.data.count, 14);
    assert.equal(histJsonB.data.items.length, 14);
    assert.equal(db.users.get(SEED_ID).name, "Mahasiswa Demo CampusFlow");
    assert.equal(db.users.get(SEED_ID).xpPoints, 420);
    assert.equal(
      Array.from(db.wellbeingLogs.values()).filter((w) => w.userId === SEED_ID).length,
      14
    );
  });

  test("Cleanup berkala menghapus sesi demo kedaluwarsa & batas maksimum user demo aktif menolak sesi baru (429)", async () => {
    const prevMax = env.DEMO_MAX_ACTIVE_USERS;
    const prevTtl = env.DEMO_SESSION_TTL_MINUTES;
    env.DEMO_MAX_ACTIVE_USERS = 2;
    env.DEMO_SESSION_TTL_MINUTES = 120;

    try {
      const r1 = await fetch(`${baseUrl}/auth/demo`, { method: "POST" });
      const r2 = await fetch(`${baseUrl}/auth/demo`, { method: "POST" });
      assert.equal(r1.status, 200);
      assert.equal(r2.status, 200);

      // Sesi ke-3 melebihi DEMO_MAX_ACTIVE_USERS=2 -> 429
      const r3 = await fetch(`${baseUrl}/auth/demo`, { method: "POST" });
      assert.equal(r3.status, 429);

      // Simulasikan waktu maju melewati TTL + cleanup berkala
      const deletedCount = await cleanupExpiredDemoUsers(new Date(Date.now() + 180 * 60_000));
      assert.equal(deletedCount, 2);
      assert.ok(db.users.has(SEED_ID), "Seed template asli demo@campusflow.id tidak boleh terhapus");

      // Setelah cleanup, sesi baru diizinkan kembali
      const r4 = await fetch(`${baseUrl}/auth/demo`, { method: "POST" });
      assert.equal(r4.status, 200);
    } finally {
      env.DEMO_MAX_ACTIVE_USERS = prevMax;
      env.DEMO_SESSION_TTL_MINUTES = prevTtl;
    }
  });

  test("Anti-abuse /auth/demo per IP & batas global per IP pada jalur AI non-krisis (krisis tetap lolos)", async () => {
    const prevDemoIp = env.DEMO_AUTH_RATE_LIMIT_PER_HOUR;
    const prevAiIp = env.AI_IP_RATE_LIMIT_PER_HOUR;
    env.DEMO_AUTH_RATE_LIMIT_PER_HOUR = 3;
    env.AI_IP_RATE_LIMIT_PER_HOUR = 4;

    try {
      // Buat 3 sesi demo (maks 3 per IP) -> sesi ke-4 ditolak 429
      const s1: any = await (await fetch(`${baseUrl}/auth/demo`, { method: "POST" })).json();
      const s2: any = await (await fetch(`${baseUrl}/auth/demo`, { method: "POST" })).json();
      const s3 = await fetch(`${baseUrl}/auth/demo`, { method: "POST" });
      const s4 = await fetch(`${baseUrl}/auth/demo`, { method: "POST" });
      assert.equal(s3.status, 200);
      assert.equal(s4.status, 429);

      // Kirim 4 request AI non-krisis dibagi lintas sesi s1 & s2 -> request ke-5 dari IP sama ditolak 429
      for (const tok of [s1.data.token, s1.data.token, s2.data.token, s2.data.token]) {
        const res = await fetch(`${baseUrl}/ai-coach/generate`, {
          method: "POST",
          headers: { Authorization: `Bearer ${tok}`, "Content-Type": "application/json" },
          body: JSON.stringify({ notes: "halo" }),
        });
        assert.equal(res.status, 200);
      }

      const blockedByIp = await fetch(`${baseUrl}/ai-coach/generate`, {
        method: "POST",
        headers: { Authorization: `Bearer ${s1.data.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ notes: "halo lagi" }),
      });
      assert.equal(blockedByIp.status, 429);

      // Pesan krisis HARUS tetap lolos melewati limiter per-IP AI dan memberi hotline 119
      const crisisRes = await fetch(`${baseUrl}/ai-coach/generate`, {
        method: "POST",
        headers: { Authorization: `Bearer ${s1.data.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ notes: "aku pengen bunuh diri aja" }),
      });
      assert.equal(crisisRes.status, 201);
      const crisisJson: any = await crisisRes.json();
      assert.equal(crisisJson.data.generationSource, "CRISIS_SAFETY_BYPASS");
      assert.match(crisisJson.data.diagnosisSummary, /119/);
    } finally {
      env.DEMO_AUTH_RATE_LIMIT_PER_HOUR = prevDemoIp;
      env.AI_IP_RATE_LIMIT_PER_HOUR = prevAiIp;
    }
  });
});
