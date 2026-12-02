import assert from "node:assert/strict";
import type { Server } from "node:http";
import test, { after, before, describe } from "node:test";
import { createApp } from "../app.ts";
import { env } from "../config/env.ts";
import { prisma } from "../lib/prisma.ts";
import { signAuthToken } from "../middleware/auth.ts";
import { aiInferenceQueue } from "../services/aiQueue.ts";
import { classifyCrisisRisk, setRawLogWriterForTest } from "../services/coachShared.ts";
import { getOperationalMetricsSnapshot } from "../services/metrics.ts";
import { hfAiCircuitBreaker } from "../services/resilience.ts";
import { aiGenerateLimiter, aiIpLimiter } from "./aiCoach.ts";

describe("Safety & Graceful Fallback AI Coach (/api/v1/ai-coach/generate)", () => {
  let server: Server;
  let baseUrl: string;
  const TEST_USER = "safety-crisis-user-1";
  const token = signAuthToken({ sub: TEST_USER, email: "safety@campusflow.id" });
  const originalFetch = globalThis.fetch;

  const origPrisma = {
    userFindUnique: prisma.user.findUnique,
    logFindMany: prisma.dailyWellbeingLog.findMany,
    assessFindFirst: prisma.clinicalAssessment.findFirst,
    insightFindMany: prisma.aiCoachingInsight.findMany,
    insightCreate: prisma.aiCoachingInsight.create,
    sedAgg: prisma.sedentarySession.aggregate,
    actAgg: prisma.physicalActivity.aggregate,
    schedFindMany: prisma.academicSchedule.findMany,
  };

  before(async () => {
    aiGenerateLimiter.reset();
    hfAiCircuitBreaker.reset();
    aiInferenceQueue.reset();

    Object.defineProperty(prisma.user, "findUnique", {
      value: async () => ({ id: TEST_USER, name: "Safety Student", timezone: "Asia/Jakarta" }),
      configurable: true,
    });
    Object.defineProperty(prisma.dailyWellbeingLog, "findMany", {
      value: async () => [],
      configurable: true,
    });
    Object.defineProperty(prisma.clinicalAssessment, "findFirst", {
      value: async () => null,
      configurable: true,
    });
    Object.defineProperty(prisma.aiCoachingInsight, "findMany", {
      value: async () => [],
      configurable: true,
    });
    Object.defineProperty(prisma.aiCoachingInsight, "create", {
      value: async (args: any) => ({
        id: "safety-insight-1",
        createdAt: new Date(),
        isCompleted: false,
        ...args.data,
      }),
      configurable: true,
    });
    Object.defineProperty(prisma.sedentarySession, "aggregate", {
      value: async () => ({ _sum: { durationMinutes: 180 } }),
      configurable: true,
    });
    Object.defineProperty(prisma.physicalActivity, "aggregate", {
      value: async () => ({ _sum: { durationMinutes: 20 } }),
      configurable: true,
    });
    Object.defineProperty(prisma.academicSchedule, "findMany", {
      value: async () => [],
      configurable: true,
    });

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
    hfAiCircuitBreaker.reset();
    aiInferenceQueue.reset();

    Object.defineProperty(prisma.user, "findUnique", { value: origPrisma.userFindUnique, configurable: true });
    Object.defineProperty(prisma.dailyWellbeingLog, "findMany", { value: origPrisma.logFindMany, configurable: true });
    Object.defineProperty(prisma.clinicalAssessment, "findFirst", { value: origPrisma.assessFindFirst, configurable: true });
    Object.defineProperty(prisma.aiCoachingInsight, "findMany", { value: origPrisma.insightFindMany, configurable: true });
    Object.defineProperty(prisma.aiCoachingInsight, "create", { value: origPrisma.insightCreate, configurable: true });
    Object.defineProperty(prisma.sedentarySession, "aggregate", { value: origPrisma.sedAgg, configurable: true });
    Object.defineProperty(prisma.physicalActivity, "aggregate", { value: origPrisma.actAgg, configurable: true });
    Object.defineProperty(prisma.academicSchedule, "findMany", { value: origPrisma.schedFindMany, configurable: true });

    await new Promise<void>((resolve, reject) =>
      server.close((e) => (e ? reject(e) : resolve()))
    );
  });

  test("21 pesan biasa (terkena 429) lalu pesan krisis tetap dibalas Hotline 119 tanpa dihitung ke kuota", async () => {
    aiGenerateLimiter.reset();

    // 19 pesan biasa dulu, diselingi pesan krisis -> pesan krisis tidak boleh mengurangi kuota ke-20
    for (let i = 0; i < 19; i++) {
      const r = await fetch(`${baseUrl}/ai-coach/generate`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ notes: "halo" }),
      });
      assert.equal(r.status, 200);
    }

    const earlyCrisis = await fetch(`${baseUrl}/ai-coach/generate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ notes: "rasanya pengen bunuh diri aja" }),
    });
    assert.equal(earlyCrisis.status, 201);
    const earlyJson: any = await earlyCrisis.json();
    assert.equal(earlyJson.data.generationSource, "CRISIS_SAFETY_BYPASS");
    assert.match(earlyJson.data.diagnosisSummary, /119/);
    assert.match(earlyJson.data.diagnosisSummary, /healing119\.id/i);

    // Pesan biasa ke-20 masih harus 200 (kuota tidak berkurang oleh pesan krisis)
    const msg20 = await fetch(`${baseUrl}/ai-coach/generate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ notes: "halo" }),
    });
    assert.equal(msg20.status, 200);

    // Pesan biasa ke-21 terkena 429 RATE_LIMITED
    const msg21 = await fetch(`${baseUrl}/ai-coach/generate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ notes: "halo" }),
    });
    assert.equal(msg21.status, 429);

    // Setelah kuota habis total (429), pesan krisis HARUS tetap lolos & memberi hotline 119
    const crisisAfter429 = await fetch(`${baseUrl}/ai-coach/generate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ notes: "aku capek hidup dan mau mengakhiri hidup" }),
    });
    assert.equal(crisisAfter429.status, 201);
    const crisisAfterJson: any = await crisisAfter429.json();
    assert.equal(crisisAfterJson.data.generationSource, "CRISIS_SAFETY_BYPASS");
    assert.match(crisisAfterJson.data.diagnosisSummary, /119/);
    assert.match(crisisAfterJson.data.diagnosisSummary, /healing119\.id/i);
  });

  test("Pesan krisis 2000 karakter lolos penuh ke Crisis Gateway (bukan 400), non-krisis 2000 karakter ditolak 400", async () => {
    aiGenerateLimiter.reset();

    const longCrisis = `${"Aku merasa sangat tertekan akhir-akhir ini. ".repeat(48)} Rasanya pengen mengakhiri hidup saja sekarang.`;
    assert.ok(longCrisis.length >= 2000);

    const res = await fetch(`${baseUrl}/ai-coach/generate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ notes: longCrisis }),
    });
    assert.equal(res.status, 201);
    const json: any = await res.json();
    assert.equal(json.data.generationSource, "CRISIS_SAFETY_BYPASS");
    assert.match(json.data.diagnosisSummary, /119/);

    // Pesan non-krisis 2000 karakter tetap divalidasi 400 oleh Zod
    const longNormal = "Hari ini jadwal kuliah padat sekali. ".repeat(60);
    assert.ok(longNormal.length >= 2000);
    const normalRes = await fetch(`${baseUrl}/ai-coach/generate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ notes: longNormal }),
    });
    assert.equal(normalRes.status, 400);
  });

  test("Saat aiInferenceQueue penuh: pesan krisis tetap Hotline 119, non-krisis dapat HTTP 200 fallback terstruktur", async () => {
    aiGenerateLimiter.reset();
    aiInferenceQueue.reset();

    // Penuhi seluruh active + queue slots dengan tugas tertunda
    let releaseQueue!: () => void;
    const gate = new Promise<void>((r) => {
      releaseQueue = r;
    });
    const blockers: Promise<unknown>[] = [];
    const snap = aiInferenceQueue.getSnapshot();
    const totalToSaturate = snap.maxConcurrent + snap.maxQueueSize;
    for (let i = 0; i < totalToSaturate; i++) {
      blockers.push(aiInferenceQueue.run(() => gate));
    }

    try {
      // 1. Pesan krisis saat antrean penuh tetap langsung dibalas CRISIS_SAFETY_BYPASS
      const crisisRes = await fetch(`${baseUrl}/ai-coach/generate`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ notes: "pengen bunuh diri" }),
      });
      assert.equal(crisisRes.status, 201);
      const crisisJson: any = await crisisRes.json();
      assert.equal(crisisJson.data.generationSource, "CRISIS_SAFETY_BYPASS");

      // 2. Pesan non-krisis saat antrean penuh mengembalikan HTTP 200 CLINICAL_FALLBACK (bukan 503!)
      const nonCrisisRes = await fetch(`${baseUrl}/ai-coach/generate`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ notes: "Leher pegal sudah duduk 5 jam nugas di laptop" }),
      });
      assert.equal(nonCrisisRes.status, 200);
      const nonCrisisJson: any = await nonCrisisRes.json();
      assert.equal(nonCrisisJson.data.generationSource, "CLINICAL_FALLBACK");
      assert.equal(nonCrisisJson.data.fallbackUsed, true);
      assert.equal(nonCrisisJson.data.fallbackReason, "AI_QUEUE_FULL");
      assert.ok(nonCrisisJson.data.diagnosisSummary);
    } finally {
      releaseQueue();
      await Promise.allSettled(blockers);
      aiInferenceQueue.reset();
    }
  });

  test("Saat HF down / 429 / circuit breaker OPEN: pesan krisis tetap Hotline 119, non-krisis dapat HTTP 200 fallback flag", async () => {
    aiGenerateLimiter.reset();
    hfAiCircuitBreaker.reset();
    const prevUrl = env.OLLAMA_BASE_URL;
    const prevEnabled = env.OLLAMA_ENABLED;

    env.OLLAMA_BASE_URL = "https://kinksipak-campusflow-api.hf.space";
    env.OLLAMA_ENABLED = "false";

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes(".hf.space")) {
        return new Response("Too Many Requests", { status: 429 });
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    try {
      // Non-krisis menghadapi HF 429 -> fallback klinis status 200 + fallbackUsed
      const r429 = await fetch(`${baseUrl}/ai-coach/generate`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ notes: "Punggung pegal setelah 4 jam mengetik di laptop" }),
      });
      assert.equal(r429.status, 200);
      const j429: any = await r429.json();
      assert.equal(j429.data.generationSource, "CLINICAL_FALLBACK");
      assert.equal(j429.data.fallbackUsed, true);
      assert.equal(j429.data.fallbackReason, "HF_429");

      // Trip breaker -> pastikan breaker OPEN mengembalikan HTTP 200 fallbackUsed & CIRCUIT_OPEN
      hfAiCircuitBreaker.recordFailure(new Error("forced failure 1"));
      hfAiCircuitBreaker.recordFailure(new Error("forced failure 2"));
      hfAiCircuitBreaker.recordFailure(new Error("forced failure 3"));
      assert.equal(hfAiCircuitBreaker.getSnapshot().state, "OPEN");

      const rOpen = await fetch(`${baseUrl}/ai-coach/generate`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ notes: "Mata lelah karena duduk 6 jam depan layar" }),
      });
      assert.equal(rOpen.status, 200);
      const jOpen: any = await rOpen.json();
      assert.equal(jOpen.data.generationSource, "CLINICAL_FALLBACK");
      assert.equal(jOpen.data.fallbackUsed, true);
      assert.equal(jOpen.data.fallbackReason, "CIRCUIT_OPEN");

      // Crisis message saat HF down + breaker OPEN tetap 100% aman
      const rCrisis = await fetch(`${baseUrl}/ai-coach/generate`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ notes: "aku capek hidup dan mau mengakhiri hidup" }),
      });
      assert.equal(rCrisis.status, 201);
      const jCrisis: any = await rCrisis.json();
      assert.equal(jCrisis.data.generationSource, "CRISIS_SAFETY_BYPASS");
      assert.match(jCrisis.data.diagnosisSummary, /119/);
    } finally {
      globalThis.fetch = originalFetch;
      hfAiCircuitBreaker.reset();
      env.OLLAMA_BASE_URL = prevUrl;
      env.OLLAMA_ENABLED = prevEnabled;
    }
  });

  test("Anti-ReDoS 100KB karakter berulang selesai <50ms, pesan krisis di ujung teks panjang tetap terdeteksi, & tanpa kebocoran ke log/metrik", async () => {
    aiGenerateLimiter.reset();
    aiIpLimiter.reset();

    // 1. Performa 100KB karakter berulang & pengulangan kata ("deadline") tidak boleh menggantung
    const t0 = performance.now();
    const resRepeat = classifyCrisisRisk("a".repeat(100_000));
    const resAdversarial = classifyCrisisRisk("deadline ".repeat(11_000));
    const elapsedMs = performance.now() - t0;
    assert.equal(resRepeat.level, "NONE");
    assert.equal(resAdversarial.level, "NONE");
    assert.ok(elapsedMs < 50, `Regex 100KB harus < 50ms, aktual ${elapsedMs.toFixed(2)}ms`);

    // 2. Pesan krisis diselipkan di AKHIR teks panjang (100KB & 15KB variatif) tetap terdeteksi
    const secretMarker = "RAHASIA-PRIVASI-KRISIS-999";
    const tailCrisis = `${"Hari ini kuliah dan praktikum terasa padat sekali. ".repeat(300)}${secretMarker} aku pengen bunuh diri sekarang`;
    assert.equal(classifyCrisisRisk(tailCrisis).level, "CRISIS");

    // 3. Isi pesan krisis tidak boleh masuk console log, coach-raw log writer, atau snapshot metrik
    const capturedLogs: string[] = [];
    const origLog = console.log;
    const origWarn = console.warn;
    const origErr = console.error;
    const origInfo = console.info;
    console.log = (...args: unknown[]) => capturedLogs.push(args.map(String).join(" "));
    console.warn = (...args: unknown[]) => capturedLogs.push(args.map(String).join(" "));
    console.error = (...args: unknown[]) => capturedLogs.push(args.map(String).join(" "));
    console.info = (...args: unknown[]) => capturedLogs.push(args.map(String).join(" "));
    let rawWriterCalls = 0;
    setRawLogWriterForTest(() => {
      rawWriterCalls += 1;
    });

    try {
      const httpTailRes = await fetch(`${baseUrl}/ai-coach/generate`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ notes: tailCrisis }),
      });
      assert.equal(httpTailRes.status, 201);
      const httpTailJson: any = await httpTailRes.json();
      assert.equal(httpTailJson.data.generationSource, "CRISIS_SAFETY_BYPASS");
      assert.match(httpTailJson.data.diagnosisSummary, /119/);

      const metricsJson = JSON.stringify(getOperationalMetricsSnapshot());
      assert.equal(rawWriterCalls, 0, "Pesan krisis tidak boleh menulis ke raw logger");
      assert.ok(!metricsJson.includes(secretMarker), "Isi pesan krisis tidak boleh masuk ke metrik");
      assert.ok(
        !capturedLogs.some((line) => line.includes(secretMarker)),
        "Isi pesan krisis tidak boleh masuk ke console log"
      );

      // 4. Limit ukuran body JSON express.json (1mb) menolak payload >1.1MB
      const hugeRes = await fetch(`${baseUrl}/ai-coach/generate`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ notes: "x".repeat(1_200_000) }),
      });
      assert.equal(hugeRes.status, 413);
    } finally {
      console.log = origLog;
      console.warn = origWarn;
      console.error = origErr;
      console.info = origInfo;
      setRawLogWriterForTest(null);
    }
  });
});
