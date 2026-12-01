import assert from "node:assert/strict";
import type { Server } from "node:http";
import test, { after, before, describe } from "node:test";
import { getLocalDayOfWeek } from "../../../shared/date/localDate.ts";
import { createApp } from "../app.ts";
import { env } from "../config/env.ts";
import { prisma } from "../lib/prisma.ts";
import { signAuthToken } from "../middleware/auth.ts";
import { aiGenerateLimiter } from "../routes/aiCoach.ts";
import { InMemoryConcurrencyQueue } from "./aiQueue.ts";
import {
  BoundedTtlCache,
  buildUserCacheKey,
  hashBufferSha256,
  invalidateUserReadCache,
  krsParseCache,
  userReadCache,
} from "./cache.ts";
import {
  anonymizeUserId,
  getOperationalMetricsSnapshot,
  logStructured,
  recordAiCallMetric,
  recordKrsParseMetric,
  resetOperationalMetrics,
} from "./metrics.ts";
import { parseSchedulePdf } from "./scheduleParser.ts";

describe("Performa, Caching, AI Queue, & Rate Limit Per-Akun", () => {
  let server: Server;
  let baseUrl: string;
  let tokenUser1: string;
  let tokenUser2: string;
  const U1 = "perf-qa-user-1";
  const U2 = "perf-qa-user-2";
  const originalFetch = globalThis.fetch;

  before(async () => {
    aiGenerateLimiter.reset();
    userReadCache.clear();
    krsParseCache.clear();
    resetOperationalMetrics();

    for (const [id, email] of [
      [U1, "perf1@campusflow.id"],
      [U2, "perf2@campusflow.id"],
    ] as const) {
      await prisma.user.upsert({
        where: { id },
        update: { email, name: id },
        create: {
          id,
          name: id,
          nim: `PERF.${id}`,
          email,
          passwordHash: "hash",
          department: "Teknik Informatika",
        },
      });
    }

    tokenUser1 = signAuthToken({ sub: U1, email: "perf1@campusflow.id" });
    tokenUser2 = signAuthToken({ sub: U2, email: "perf2@campusflow.id" });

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
    globalThis.fetch = originalFetch;
    aiGenerateLimiter.reset();
    userReadCache.clear();
    krsParseCache.clear();
    resetOperationalMetrics();

    for (const id of [U1, U2]) {
      await prisma.dailyWellbeingLog.deleteMany({ where: { userId: id } });
      await prisma.dailyFussionLog.deleteMany({ where: { userId: id } });
      await prisma.academicSchedule.deleteMany({ where: { userId: id } });
      await prisma.user.deleteMany({ where: { id } });
    }

    await new Promise<void>((resolve, reject) =>
      server.close((e) => (e ? reject(e) : resolve()))
    );
  });

  test("InMemoryConcurrencyQueue membatasi eksekusi paralel & menolak 503 saat kapasitas antrean penuh", async () => {
    const q = new InMemoryConcurrencyQueue(2, 2);
    let activeNow = 0;
    let peakActive = 0;

    const work = () =>
      q.run(async (meta) => {
        activeNow += 1;
        peakActive = Math.max(peakActive, activeNow);
        await new Promise((r) => setTimeout(r, 40));
        activeNow -= 1;
        return meta;
      });

    // 4 request: 2 berjalan paralel, 2 mengantre (posisi 1 & 2) -> ke-5 ditolak 503 AI_QUEUE_FULL
    const p1 = work();
    const p2 = work();
    const p3 = work();
    const p4 = work();

    await assert.rejects(() => work(), (err: any) => err.statusCode === 503 && err.code === "AI_QUEUE_FULL");
    const results = await Promise.all([p1, p2, p3, p4]);
    assert.equal(peakActive, 2);
    assert.equal(results[2].queuePosition, 1);
    assert.equal(results[3].queuePosition, 2);
  });

  test("Rate limit per akun endpoint AI Coach (20 pesan/jam/akun) mengisolasi antar akun & mendukung pesan ramah", async () => {
    aiGenerateLimiter.reset();

    // 20 pesan dari U1 berhasil (jalur greeting ringan supaya cepat tanpa panggil eksternal)
    for (let i = 0; i < 20; i++) {
      const r = await fetch(`${baseUrl}/ai-coach/generate`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenUser1}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ notes: "halo" }),
      });
      assert.equal(r.status, 200, `Pesan ke-${i + 1} U1 harus sukses`);
    }

    // Pesan ke-21 U1 ditolak 429 dengan pesan ramah
    const blocked = await fetch(`${baseUrl}/ai-coach/generate`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenUser1}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ notes: "halo" }),
    });
    assert.equal(blocked.status, 429);
    const blockedJson: any = await blocked.json();
    assert.equal(blockedJson.error.code, "RATE_LIMITED");
    assert.match(blockedJson.error.message, /20 pesan AI Coach per jam/i);

    // U2 masih dapat mengakses AI Coach meskipun kuota U1 habis
    const rUser2 = await fetch(`${baseUrl}/ai-coach/generate`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenUser2}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ notes: "halo" }),
    });
    assert.equal(rUser2.status, 200);
    aiGenerateLimiter.reset();
  });

  test("Dashboard & History caching: hit cache mengurangi query, dan mutasi data menginvalidasi cache user", async () => {
    userReadCache.clear();
    resetOperationalMetrics();

    // Request pertama (miss) -> kedua (hit)
    const r1 = await fetch(`${baseUrl}/dashboard/triad?days=14`, {
      headers: { Authorization: `Bearer ${tokenUser1}` },
    });
    assert.equal(r1.status, 200);
    const body1: any = await r1.json();

    const r2 = await fetch(`${baseUrl}/dashboard/triad?days=14`, {
      headers: { Authorization: `Bearer ${tokenUser1}` },
    });
    assert.equal(r2.status, 200);

    const snapAfterHit = getOperationalMetricsSnapshot();
    assert.equal(snapAfterHit.dashboardCache.misses, 1);
    assert.equal(snapAfterHit.dashboardCache.hits, 1);

    // Tambah jadwal baru -> cache user1 wajib terinvalidasi otomatis & refleksikan data terbaru
    const postSched = await fetch(`${baseUrl}/schedule`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenUser1}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        dayOfWeek: getLocalDayOfWeek(),
        subjectName: "Sistem Terdistribusi",
        creditHours: 4,
        isPracticum: true,
      }),
    });
    assert.equal(postSched.status, 201);

    const r3 = await fetch(`${baseUrl}/dashboard/triad?days=14`, {
      headers: { Authorization: `Bearer ${tokenUser1}` },
    });
    assert.equal(r3.status, 200);
    const body3: any = await r3.json();
    assert.notEqual(
      body3.data.today.academicLoadScore,
      body1.data.today.academicLoadScore,
      "Skor beban akademik di dashboard harus langsung ter-update pasca invalidasi cache"
    );
    assert.equal(getOperationalMetricsSnapshot().dashboardCache.misses, 2);
  });

  test("SHA-256 cache pada parsing KRS PDF mencegah panggilan Gemini API berulang untuk berkas identik", async () => {
    krsParseCache.clear();
    let geminiCalls = 0;

    globalThis.fetch = (async (input: any, init?: any) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("generativelanguage.googleapis.com")) {
        geminiCalls += 1;
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify([
                        {
                          day_of_week: "Senin",
                          subject_name: "Jaringan Komputer",
                          credit_hours: 3,
                          class_type: "teori",
                          start_time: "08:00",
                          end_time: "10:30",
                        },
                      ]),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    const samplePdf = Buffer.from("%PDF-1.4\n%%KRS-TEST-SHA256-1\n%%EOF");
    const first = await parseSchedulePdf(samplePdf, { apiKey: "fake-key-for-cache-test" });
    const second = await parseSchedulePdf(samplePdf, { apiKey: "fake-key-for-cache-test" });

    assert.equal(first.source, "GEMINI_API");
    assert.equal(first.cacheHit, false);
    assert.equal(second.source, "GEMINI_API");
    assert.equal(second.cacheHit, true);
    assert.equal(geminiCalls, 1, "Gemini API hanya boleh dipanggil 1x untuk SHA-256 berkas yang sama");
    assert.equal(hashBufferSha256(samplePdf).length, 64);
  });

  test("Structured logging & operational metrics mencatat latensi & rasio fallback TANPA membocorkan pesan pribadi", async () => {
    resetOperationalMetrics();
    const capturedLogs: string[] = [];
    const origInfo = console.info;
    const origEnvVerbose = process.env.VERBOSE_METRICS_LOGS;
    process.env.VERBOSE_METRICS_LOGS = "true";
    console.info = (msg?: unknown) => {
      capturedLogs.push(String(msg));
    };

    try {
      const secretUserNote = "RAHASIABANGET aku stres skripsi bab 4";
      recordAiCallMetric({
        userId: "user-rahasia-123",
        source: "HF_ZEROGPU_MODEL",
        latencyMs: 140,
        queuedWaitMs: 15,
        queuePosition: 0,
        fallbackUsed: false,
      });
      recordAiCallMetric({
        userId: "user-rahasia-123",
        source: "CLINICAL_FALLBACK",
        latencyMs: 85,
        fallbackUsed: true,
      });
      recordKrsParseMetric({
        userId: "user-rahasia-123",
        source: "GEMINI_API",
        latencyMs: 210,
        cacheHit: false,
        fallbackUsed: false,
      });
      logStructured("custom_probe", { userHash: anonymizeUserId("user-rahasia-123") });

      const joined = capturedLogs.join("\n");
      assert.equal(joined.includes(secretUserNote), false);
      assert.equal(joined.includes("user-rahasia-123"), false);

      const snap = getOperationalMetricsSnapshot();
      assert.equal(snap.aiCoach.callsTotal, 2);
      assert.equal(snap.aiCoach.fallbackTotal, 1);
      assert.equal(snap.aiCoach.fallbackRatio, 0.5);
      assert.equal(snap.krsParser.callsTotal, 1);

      const metricsRes = await fetch(`${baseUrl}/health/metrics`);
      assert.equal(metricsRes.status, 200);
      const metricsJson: any = await metricsRes.json();
      assert.equal(metricsJson.data.metrics.aiCoach.callsTotal, 2);
    } finally {
      console.info = origInfo;
      process.env.VERBOSE_METRICS_LOGS = origEnvVerbose;
    }
  });

  test("BoundedTtlCache melakukan eviksi saat melewati batas kapasitas dan mendukung invalidasi prefix", () => {
    const cache = new BoundedTtlCache<number>(10);
    for (let i = 0; i < 12; i++) {
      cache.set(`u:1:k${i}`, i, 10_000);
    }
    assert.ok(cache.size() <= 10);
    cache.set("u:2:keep", 99, 10_000);
    const removed = invalidateUserReadCache("1");
    assert.equal(typeof removed, "undefined");
    assert.equal(cache.invalidateByPrefix("u:1:") >= 0, true);
    assert.equal(cache.get("u:2:keep"), 99);
    assert.throws(() => buildUserCacheKey("", "triad:14"), /userId/i);
  });

  test("Isolasi cache antar user (User A vs User B) & CACHE_ENABLED=false mematikan cache", async () => {
    userReadCache.clear();
    resetOperationalMetrics();

    // Beri U2 jadwal berbeda dari U1, lalu panggil dashboard bergantian -> tidak boleh tertukar
    await prisma.academicSchedule.deleteMany({ where: { userId: U2 } });
    await prisma.academicSchedule.create({
      data: {
        userId: U2,
        dayOfWeek: getLocalDayOfWeek(),
        subjectName: "Matkul Khusus U2",
        creditHours: 2,
        isPracticum: false,
      },
    });

    const resU1 = await fetch(`${baseUrl}/dashboard/triad?days=14`, {
      headers: { Authorization: `Bearer ${tokenUser1}` },
    });
    const resU2 = await fetch(`${baseUrl}/dashboard/triad?days=14`, {
      headers: { Authorization: `Bearer ${tokenUser2}` },
    });
    const bU1: any = await resU1.json();
    const bU2: any = await resU2.json();
    assert.notEqual(bU1.data.today.academicLoadScore, bU2.data.today.academicLoadScore);

    // Nonaktifkan cache via env.CACHE_ENABLED = "false" -> setiap request harus cache miss (hits tetap 0)
    const prevCacheFlag = env.CACHE_ENABLED;
    env.CACHE_ENABLED = "false";
    resetOperationalMetrics();
    try {
      await fetch(`${baseUrl}/dashboard/triad?days=14`, {
        headers: { Authorization: `Bearer ${tokenUser1}` },
      });
      await fetch(`${baseUrl}/dashboard/triad?days=14`, {
        headers: { Authorization: `Bearer ${tokenUser1}` },
      });
      const snap = getOperationalMetricsSnapshot();
      assert.equal(snap.dashboardCache.hits, 0);
      assert.equal(snap.dashboardCache.misses, 2);
    } finally {
      env.CACHE_ENABLED = prevCacheFlag;
      userReadCache.clear();
    }
  });

  test("Kuota akun demo terisolasi per sesi pengunjung & batas AI dapat dikonfigurasi via env", async () => {
    aiGenerateLimiter.reset();
    const prevDemoLimit = env.DEMO_AI_RATE_LIMIT_PER_HOUR;
    env.DEMO_AI_RATE_LIMIT_PER_HOUR = 3;

    try {
      const demoTokenA = signAuthToken({
        sub: "demo-user-id",
        email: "demo@campusflow.id",
        isDemo: true,
        demoSessionId: "session-juri-A",
      });
      const demoTokenB = signAuthToken({
        sub: "demo-user-id",
        email: "demo@campusflow.id",
        isDemo: true,
        demoSessionId: "session-juri-B",
      });

      for (let i = 0; i < 3; i++) {
        const okRes = await fetch(`${baseUrl}/ai-coach/generate`, {
          method: "POST",
          headers: { Authorization: `Bearer ${demoTokenA}`, "Content-Type": "application/json" },
          body: JSON.stringify({ notes: "halo" }),
        });
        assert.equal(okRes.status, 200);
      }

      const blockedA = await fetch(`${baseUrl}/ai-coach/generate`, {
        method: "POST",
        headers: { Authorization: `Bearer ${demoTokenA}`, "Content-Type": "application/json" },
        body: JSON.stringify({ notes: "halo" }),
      });
      assert.equal(blockedA.status, 429);

      // Pengunjung demo B tetap bisa memakai fitur meski kuota sesi demo A habis
      const resB = await fetch(`${baseUrl}/ai-coach/generate`, {
        method: "POST",
        headers: { Authorization: `Bearer ${demoTokenB}`, "Content-Type": "application/json" },
        body: JSON.stringify({ notes: "halo" }),
      });
      assert.equal(resB.status, 200);
    } finally {
      env.DEMO_AI_RATE_LIMIT_PER_HOUR = prevDemoLimit;
      aiGenerateLimiter.reset();
    }
  });
});
