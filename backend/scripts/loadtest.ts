// Konfigurasi env mock wajib diset SEBELUM modul env/app di-import
process.env.OLLAMA_ENABLED = "true";
process.env.OLLAMA_BASE_URL = "https://mock-zerogpu.hf.space";
process.env.GEMINI_API_KEY = "mock-gemini-key-loadtest";

import crypto from "node:crypto";
import type { Server } from "node:http";
import autocannon from "autocannon";

interface ScenarioResult {
  name: string;
  connections: number;
  requestsTotal: number;
  rpsAvg: number;
  ok2xx: number;
  non2xx: number;
  errors: number;
  p50Ms: number;
  p95Ms: number;
  p975Ms: number;
  p99Ms: number;
  externalAiCalls: number;
  externalAi429: number;
  fallbackResponses: number;
}

function calcPercentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Number(sorted[idx].toFixed(2));
}

async function runScenario(
  name: string,
  opts: autocannon.Options,
  getStats: () => { calls: number; rejected429: number },
  resetStats: () => void,
  countFallbacks = false
): Promise<ScenarioResult> {
  resetStats();
  const latencies: number[] = [];
  let fallbackResponses = 0;

  const result = await new Promise<autocannon.Result>((resolve, reject) => {
    const instance = autocannon(
      {
        ...opts,
        ...(countFallbacks
          ? {
              setupClient: (client: any) => {
                client.on("body", (buf: Buffer) => {
                  const text = buf.toString("utf8");
                  if (text.includes("FALLBACK")) fallbackResponses += 1;
                });
              },
            }
          : {}),
      },
      (err, res) => {
        if (err) reject(err);
        else resolve(res);
      }
    );
    instance.on("response", (_client, _statusCode, _resBytes, responseTime) => {
      latencies.push(responseTime);
    });
  });

  latencies.sort((a, b) => a - b);
  const stats = getStats();

  return {
    name,
    connections: opts.connections ?? 10,
    requestsTotal: result.requests.total,
    rpsAvg: Number(result.requests.average.toFixed(1)),
    ok2xx: result["2xx"],
    non2xx: result.non2xx,
    errors: result.errors + result.timeouts,
    p50Ms: Number(result.latency.p50.toFixed(2)),
    p95Ms: calcPercentile(latencies, 95),
    p975Ms: Number(result.latency.p97_5.toFixed(2)),
    p99Ms: Number(result.latency.p99.toFixed(2)),
    externalAiCalls: stats.calls,
    externalAi429: stats.rejected429,
    fallbackResponses,
  };
}

async function main() {
  const { createApp } = await import("../src/app.ts");
  const { prisma } = await import("../src/lib/prisma.ts");
  const { signAuthToken } = await import("../src/middleware/auth.ts");
  const { authLoginLimiter, authRegisterLimiter } = await import("../src/routes/auth.ts");
  const { aiGenerateLimiter } = await import("../src/routes/aiCoach.ts");
  const { scheduleUploadLimiter } = await import("../src/middleware/rateLimit.ts");
  const { hfAiCircuitBreaker, geminiCircuitBreaker } = await import("../src/services/resilience.ts");

  hfAiCircuitBreaker.reset();
  geminiCircuitBreaker.reset();

  const USER_COUNT = 24;
  const userIds: string[] = [];
  const tokens: string[] = [];

  for (let i = 0; i < USER_COUNT; i++) {
    const uid = `loadtest-qa-user-${i}`;
    userIds.push(uid);
    const email = `loadtest-qa-${i}@campusflow.id`;
    await prisma.user.upsert({
      where: { id: uid },
      update: { name: `LoadTest User ${i}` },
      create: {
        id: uid,
        name: `LoadTest User ${i}`,
        nim: `LT.2026.${String(i).padStart(3, "0")}`,
        email,
        passwordHash: "loadtest-hash",
        department: "Teknik Informatika",
      },
    });
    tokens.push(signAuthToken({ sub: uid, email }));
  }

  // Seed data realistis 14 hari pada user utama (user 0) untuk dashboard & history benchmark
  const primaryUid = userIds[0];
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);

  await prisma.academicSchedule.deleteMany({ where: { userId: primaryUid } });
  await prisma.dailyWellbeingLog.deleteMany({ where: { userId: primaryUid } });
  await prisma.dailyFussionLog.deleteMany({ where: { userId: primaryUid } });

  await prisma.academicSchedule.createMany({
    data: [1, 2, 3, 4, 5].map((day) => ({
      userId: primaryUid,
      dayOfWeek: day,
      subjectName: `Mata Kuliah Uji ${day}`,
      creditHours: 3,
      isPracticum: day % 2 === 0,
      classType: day % 2 === 0 ? "praktikum" : "teori",
      isExamWeek: day === 1,
    })),
  });

  for (let d = 0; d < 14; d++) {
    const dt = new Date(today);
    dt.setUTCDate(dt.getUTCDate() - d);
    await prisma.dailyWellbeingLog.create({
      data: {
        userId: primaryUid,
        logDate: dt,
        sleepHours: 6.5 + (d % 3) * 0.5,
        sleepQualityScore: 4,
        nonAcademicScreenHours: 3.0,
        pss4RawAnswersJson: [1, 2, 2, 1],
        pss4TotalScore: 6,
        totalSedentaryHours: 7.5,
        totalMvpaMinutes: 30,
        mvpaPerSedentaryRatio: 4,
        triadPillarsMet: 2,
        stressRiskLevel: "MODERATE",
      },
    });
    await prisma.dailyFussionLog.create({
      data: {
        userId: primaryUid,
        logDate: dt,
        totalScreenTimeMins: 480,
        sleepHours: 7.0,
        academicLoadScore: 6,
        screenFatigueScore: 0,
        recoveryScore: 40,
        verifiedBreakCount: 1,
        burnoutIndex: 34,
        status: "LOW",
      },
    });
  }

  // Mock fetch eksternal: simulasikan HF ZeroGPU (kapasitas max 2 slot paralel, latensi 160ms per call) & Gemini (220ms)
  const originalFetch = globalThis.fetch;
  let activeHfSlots = 0;
  let totalExternalAiCalls = 0;
  let totalExternalAi429 = 0;

  globalThis.fetch = (async (input: any, init?: any) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.startsWith("http://127.0.0.1")) {
      return originalFetch(input, init);
    }

    if (url.includes("mock-zerogpu.hf.space")) {
      if (url.includes("/gradio_api/call/chat") && init?.method === "POST") {
        totalExternalAiCalls += 1;
        if (activeHfSlots >= 2) {
          totalExternalAi429 += 1;
          return new Response("ZeroGPU queue saturated", { status: 429 });
        }
        return new Response(JSON.stringify({ event_id: `evt-${crypto.randomUUID()}` }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      activeHfSlots += 1;
      try {
        await new Promise((r) => setTimeout(r, 160));
        return new Response(
          `event: complete\ndata: ${JSON.stringify([
            JSON.stringify({
              replyText:
                "Rekomendasi belajar 45 menit fokus dengan jeda peregangan 5 menit agar mata tidak cepat lelah.",
            }),
          ])}\n\n`,
          { status: 200, headers: { "Content-Type": "text/event-stream" } }
        );
      } finally {
        activeHfSlots -= 1;
      }
    }

    if (url.includes("generativelanguage.googleapis.com")) {
      totalExternalAiCalls += 1;
      await new Promise((r) => setTimeout(r, 220));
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
                        subject_name: "Algoritma Lanjut",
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

  let server: Server | null = null;
  try {
    await new Promise<void>((resolve) => {
      server = createApp().listen(0, () => resolve());
    });
    const addr = (server as unknown as Server).address();
    const port = typeof addr === "object" && addr ? addr.port : 4100;
    const base = `http://127.0.0.1:${port}/api/v1`;

    const samplePdfBase64 = Buffer.from(
      "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF"
    ).toString("base64");

    const results: ScenarioResult[] = [];
    const getStats = () => ({ calls: totalExternalAiCalls, rejected429: totalExternalAi429 });
    const resetStats = () => {
      totalExternalAiCalls = 0;
      totalExternalAi429 = 0;
    };

    for (const c of [10, 25, 50]) {
      results.push(
        await runScenario(
          `GET /dashboard/triad (c=${c})`,
          {
            url: `${base}/dashboard/triad?days=14`,
            method: "GET",
            connections: c,
            duration: 3,
            headers: { Authorization: `Bearer ${tokens[0]}` },
          },
          getStats,
          resetStats
        )
      );
    }

    results.push(
      await runScenario(
        "GET /burnout/history?days=14 (c=25)",
        {
          url: `${base}/burnout/history?days=14`,
          method: "GET",
          connections: 25,
          duration: 3,
          headers: { Authorization: `Bearer ${tokens[0]}` },
        },
        getStats,
        resetStats
      )
    );

    scheduleUploadLimiter.reset();
    results.push(
      await runScenario(
        "POST /schedule/upload same PDF (c=10)",
        {
          url: `${base}/schedule/upload`,
          method: "POST",
          connections: 10,
          duration: 3,
          requests: tokens.slice(0, 10).map((tok) => ({
            headers: {
              Authorization: `Bearer ${tok}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              fileBase64: samplePdfBase64,
              mimeType: "application/pdf",
              filename: "krs.pdf",
            }),
          })),
        },
        getStats,
        resetStats
      )
    );

    aiGenerateLimiter.reset();
    hfAiCircuitBreaker.reset();
    results.push(
      await runScenario(
        "POST /ai-coach/generate burst (c=6, 24 accounts)",
        {
          url: `${base}/ai-coach/generate`,
          method: "POST",
          connections: 6,
          maxOverallRequests: 24,
          duration: 5,
          requests: tokens.map((tok, i) => ({
            headers: {
              Authorization: `Bearer ${tok}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              notes: `Aku perlu strategi mengatur jadwal belajar untuk 18 SKS minggu ke-${i + 1}`,
            }),
          })),
        },
        getStats,
        resetStats,
        true
      )
    );

    console.log(
      JSON.stringify(
        {
          benchmarkNote:
            "Diukur terhadap MOCK Hugging Face ZeroGPU dan MOCK Google Gemini API; lonjakan throughput pada dashboard/history/KRS berasal dari cache hit in-memory (per proses).",
          results,
        },
        null,
        2
      )
    );
  } finally {
    globalThis.fetch = originalFetch;
    authLoginLimiter.reset();
    authRegisterLimiter.reset();
    aiGenerateLimiter.reset();
    scheduleUploadLimiter.reset();
    hfAiCircuitBreaker.reset();
    geminiCircuitBreaker.reset();

    for (const uid of userIds) {
      await prisma.academicSchedule.deleteMany({ where: { userId: uid } });
      await prisma.dailyWellbeingLog.deleteMany({ where: { userId: uid } });
      await prisma.dailyFussionLog.deleteMany({ where: { userId: uid } });
      await prisma.aiCoachingInsight.deleteMany({ where: { userId: uid } });
      await prisma.user.deleteMany({ where: { id: uid } });
    }
    if (server) {
      await new Promise<void>((resolve, reject) =>
        (server as Server).close((e) => (e ? reject(e) : resolve()))
      );
    }
    await prisma.$disconnect();
    process.exit(0);
  }
}

void main();
