import assert from "node:assert/strict";
import type { Server } from "node:http";
import test, { after, before, beforeEach } from "node:test";
import { createApp } from "../app.ts";
import { env, validateProductionEnv } from "../config/env.ts";
import { prisma } from "../lib/prisma.ts";
import { healthDepsLimiter } from "../routes/health.ts";
import { parseKrsWithGemini } from "./krsParserService.ts";
import {
  checkOllamaStatus,
  generateClinicalWellbeingInsight,
  type Telemetry7DaysInput,
} from "./ollamaCoach.ts";
import { geminiCircuitBreaker, hfAiCircuitBreaker } from "./resilience.ts";
import { parseSchedulePdf } from "./scheduleParser.ts";

const sampleTelemetry: Telemetry7DaysInput = {
  today: {
    totalSedentaryHours: 7.5,
    totalMvpaMinutes: 10,
    mvpaPerSedentaryRatio: 0.02,
    sleepHours: 5.5,
    sleepQualityScore: 60,
    pss4TotalScore: 9,
    triadPillarsMet: 0,
  },
  history7Days: [],
};

beforeEach(() => {
  hfAiCircuitBreaker.reset();
  geminiCircuitBreaker.reset();
  healthDepsLimiter.reset();
});

test("Ketahanan AI Coach: timeout, HTTP 429/503, respons kosong, dan JSON rusak semuanya fallback ke CLINICAL_FALLBACK", async () => {
  const prevUrl = env.OLLAMA_BASE_URL;
  const prevEnabled = env.OLLAMA_ENABLED;
  env.OLLAMA_BASE_URL = "https://kinksipak-campusflow-api.hf.space";
  env.OLLAMA_ENABLED = "false";

  try {
    // 1. TimeoutError
    const timeoutFetch = (async () => {
      const err = new Error("The operation timed out");
      err.name = "TimeoutError";
      throw err;
    }) as typeof fetch;
    const rTimeout = await generateClinicalWellbeingInsight(sampleTelemetry, {
      fetchFn: timeoutFetch,
    });
    assert.equal(rTimeout.source, "CLINICAL_FALLBACK");

    // 2. HTTP 429 & 503
    const rateLimitFetch = (async () =>
      new Response("Too Many Requests", { status: 429 })) as typeof fetch;
    const r429 = await generateClinicalWellbeingInsight(sampleTelemetry, {
      fetchFn: rateLimitFetch,
    });
    assert.equal(r429.source, "CLINICAL_FALLBACK");

    const serviceUnavailableFetch = (async () =>
      new Response("Service Unavailable", { status: 503 })) as typeof fetch;
    const r503 = await generateClinicalWellbeingInsight(sampleTelemetry, {
      fetchFn: serviceUnavailableFetch,
    });
    assert.equal(r503.source, "CLINICAL_FALLBACK");

    // 3. Circuit breaker sekarang harus OPEN setelah 3 kegagalan beruntun, tapi panggilan ke-4 tidak menyentuh fetch!
    assert.equal(hfAiCircuitBreaker.getSnapshot().state, "OPEN");
    let callsWhileOpen = 0;
    const probeFetch = (async () => {
      callsWhileOpen += 1;
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    const rOpen = await generateClinicalWellbeingInsight(sampleTelemetry, { fetchFn: probeFetch });
    assert.equal(rOpen.source, "CLINICAL_FALLBACK");
    assert.equal(callsWhileOpen, 0, "Saat Circuit OPEN tidak boleh memukul layanan eksternal");

    // 4. Crisis Gateway tetap jalan 100% walaupun Circuit Breaker dalam kondisi OPEN
    const rCrisis = await generateClinicalWellbeingInsight(
      { ...sampleTelemetry, userNotes: "pengen bunuh diri aja" },
      { fetchFn: probeFetch }
    );
    assert.equal(rCrisis.source, "CRISIS_SAFETY_BYPASS");
    assert.ok(rCrisis.insight.diagnosisSummary.includes("119"));
    assert.equal(callsWhileOpen, 0);

    // 5. Respons kosong & JSON rusak dari HF SSE
    hfAiCircuitBreaker.reset();
    const emptySseFetch = (async (input: string | URL | Request) => {
      const u = String(input);
      if (u.endsWith("/chat_api")) {
        return new Response(JSON.stringify({ event_id: "evt1" }), { status: 200 });
      }
      return new Response('event: complete\ndata: [""]\n', { status: 200 });
    }) as typeof fetch;
    const rEmpty = await generateClinicalWellbeingInsight(sampleTelemetry, {
      fetchFn: emptySseFetch,
    });
    assert.equal(rEmpty.source, "CLINICAL_FALLBACK");

    hfAiCircuitBreaker.reset();
    const corruptJsonSseFetch = (async (input: string | URL | Request) => {
      const u = String(input);
      if (u.endsWith("/chat_api")) {
        return new Response(JSON.stringify({ event_id: "evt2" }), { status: 200 });
      }
      return new Response(
        'event: complete\ndata: ["{\\"message\\":{\\"content\\":\\"{corrupt_json\\"}}"]\n',
        { status: 200 }
      );
    }) as typeof fetch;
    const rCorrupt = await generateClinicalWellbeingInsight(sampleTelemetry, {
      fetchFn: corruptJsonSseFetch,
    });
    assert.equal(rCorrupt.source, "CLINICAL_FALLBACK");
  } finally {
    env.OLLAMA_BASE_URL = prevUrl;
    env.OLLAMA_ENABLED = prevEnabled;
  }
});

test("OLLAMA_ENABLED=false di production langsung skip localhost (0 latensi jaringan)", async () => {
  const prevUrl = env.OLLAMA_BASE_URL;
  const prevEnabled = env.OLLAMA_ENABLED;
  env.OLLAMA_BASE_URL = "http://localhost:11434";
  env.OLLAMA_ENABLED = "false";

  let networkCalls = 0;
  const spyFetch = (async () => {
    networkCalls += 1;
    throw new Error("Tidak boleh dipanggil saat OLLAMA_ENABLED=false");
  }) as typeof fetch;

  try {
    const status = await checkOllamaStatus(spyFetch);
    assert.equal(status.reachable, false);
    assert.equal(networkCalls, 0);

    const start = Date.now();
    const res = await generateClinicalWellbeingInsight(sampleTelemetry, { fetchFn: spyFetch });
    const elapsed = Date.now() - start;
    assert.equal(res.source, "CLINICAL_FALLBACK");
    assert.equal(networkCalls, 0);
    assert.ok(elapsed < 50, `Harus instan (<50ms), aktual ${elapsed}ms`);
  } finally {
    env.OLLAMA_BASE_URL = prevUrl;
    env.OLLAMA_ENABLED = prevEnabled;
  }
});

test("Ketahanan KRS Parser: API key hilang, HTTP 429/503, dan JSON rusak fallback ke heuristik lokal", async () => {
  const origFetch = globalThis.fetch;
  try {
    // 1. API Key hilang -> parseKrsWithGemini returns null
    const noKeyResult = await parseKrsWithGemini({ text: "Senin Matematika 3 SKS" }, "");
    assert.equal(noKeyResult, null);

    // 2. HTTP 503 pada Gemini -> fallback ke LOCAL_FALLBACK di parseSchedulePdf
    globalThis.fetch = (async () =>
      new Response("Gemini overloaded", { status: 503 })) as typeof fetch;

    const sampleScheduleText = Buffer.from(
      "Senin 08:00-09:40 | IF101 | Algoritma Pemrograman | 3 SKS | Teori",
      "utf-8"
    );
    const fallback503 = await parseSchedulePdf(sampleScheduleText, {
      apiKey: "fake-gemini-key",
      mimeType: "text/plain",
    });
    assert.equal(fallback503.source, "LOCAL_FALLBACK");
    assert.ok(fallback503.items.length >= 1);

    // 2b. HTTP 429 (kuota Gemini habis) -> retry lalu fallback ke LOCAL_FALLBACK
    geminiCircuitBreaker.reset();
    globalThis.fetch = (async () =>
      new Response("Quota exceeded", { status: 429 })) as typeof fetch;

    const fallback429 = await parseSchedulePdf(sampleScheduleText, {
      apiKey: "fake-gemini-key",
      mimeType: "text/plain",
    });
    assert.equal(fallback429.source, "LOCAL_FALLBACK");
    assert.ok(fallback429.items.length >= 1);

    // 2c. HTTP 401 (API key invalid) -> langsung gagal tanpa retry sia-sia, fallback ke LOCAL_FALLBACK
    geminiCircuitBreaker.reset();
    let invalidKeyFetchCount = 0;
    globalThis.fetch = (async () => {
      invalidKeyFetchCount += 1;
      return new Response("API key not valid", { status: 401 });
    }) as typeof fetch;

    const fallback401 = await parseSchedulePdf(sampleScheduleText, {
      apiKey: "invalid-gemini-key",
      mimeType: "text/plain",
    });
    assert.equal(fallback401.source, "LOCAL_FALLBACK");
    assert.equal(invalidKeyFetchCount, 1);

    // 3. JSON rusak dari Gemini -> fallback ke LOCAL_FALLBACK
    geminiCircuitBreaker.reset();
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: "{not valid json[" }] } }] }),
        { status: 200 }
      )) as typeof fetch;

    const fallbackCorrupt = await parseSchedulePdf(sampleScheduleText, {
      apiKey: "fake-gemini-key",
      mimeType: "text/plain",
    });
    assert.equal(fallbackCorrupt.source, "LOCAL_FALLBACK");
    assert.ok(fallbackCorrupt.items.length >= 1);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("validateProductionEnv menolak start jika env production wajib hilang atau masih localhost", () => {
  assert.throws(
    () =>
      validateProductionEnv({
        NODE_ENV: "production",
        JWT_SECRET: "campusflow_dev_secret_key_change_in_prod",
        DATABASE_URL: "mysql://root:password@localhost:3306/campusflow",
        CORS_ORIGIN: "",
        OLLAMA_BASE_URL: "http://localhost:11434",
        OLLAMA_ENABLED: "false",
      }),
    /Env production wajib belum valid/i
  );

  // Jebakan default CORS_ORIGIN localhost saat deployer lupa set CORS_ORIGIN/FRONTEND_URL
  assert.throws(
    () =>
      validateProductionEnv({
        NODE_ENV: "production",
        JWT_SECRET: "super_strong_random_secret_key_minimum_32_characters",
        DATABASE_URL: "mysql://user:pass@gateway.tidbcloud.com:4000/campusflow",
        CORS_ORIGIN: "http://localhost:5180,http://127.0.0.1:5180",
        FRONTEND_URL: "",
        OLLAMA_BASE_URL: "https://kinksipak-campusflow-api.hf.space",
        OLLAMA_ENABLED: "false",
      }),
    /CORS_ORIGIN \/ FRONTEND_URL/i
  );

  assert.doesNotThrow(() =>
    validateProductionEnv({
      NODE_ENV: "production",
      JWT_SECRET: "super_strong_random_secret_key_minimum_32_characters",
      DATABASE_URL: "mysql://user:pass@gateway.tidbcloud.com:4000/campusflow",
      CORS_ORIGIN: "http://localhost:5180",
      FRONTEND_URL: "https://app.campusflow.id",
      OLLAMA_BASE_URL: "https://kinksipak-campusflow-api.hf.space",
      OLLAMA_ENABLED: "false",
    })
  );

  assert.doesNotThrow(() =>
    validateProductionEnv({
      NODE_ENV: "production",
      JWT_SECRET: "super_strong_random_secret_key_minimum_32_characters",
      DATABASE_URL: "mysql://user:pass@gateway.tidbcloud.com:4000/campusflow",
      CORS_ORIGIN: "https://campusflow.vercel.app",
      OLLAMA_BASE_URL: "https://kinksipak-campusflow-api.hf.space",
      OLLAMA_ENABLED: "false",
    })
  );
});

let testServer: Server;
let testBaseUrl = "";

test("GET /api/v1/health/dependencies melaporkan status tanpa membocorkan secret & dibatasi rate limit", async () => {
  const origQueryRaw = prisma.$queryRaw;
  const origFetch = globalThis.fetch;
  const prevHfToken = env.HF_TOKEN;
  const prevGeminiKey = env.GEMINI_API_KEY;
  const prevUrl = env.OLLAMA_BASE_URL;
  const prevAdminToken = env.ADMIN_METRICS_TOKEN;

  env.HF_TOKEN = "hf_SECRET_SHOULD_NOT_LEAK_12345";
  env.GEMINI_API_KEY = "AIza_SECRET_GEMINI_SHOULD_NOT_LEAK";
  env.OLLAMA_BASE_URL = "https://kinksipak-campusflow-api.hf.space";
  env.ADMIN_METRICS_TOKEN = "ops-secret-admin-token-2027";

  Object.defineProperty(prisma, "$queryRaw", {
    value: async () => [{ "1": 1 }],
    configurable: true,
  });
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ models: [{ name: "campusflow-coach:latest" }] }), {
      status: 200,
    })) as typeof fetch;

  const app = createApp();
  await new Promise<void>((resolve) => {
    testServer = app.listen(0, () => {
      const addr = testServer.address();
      if (addr && typeof addr === "object") {
        testBaseUrl = `http://127.0.0.1:${addr.port}/api/v1`;
      }
      resolve();
    });
  });

  try {
    // 0. /health publik minimal hanya mengembalikan { status: "ok" }, sementara /dependencies & /metrics dilindungi token admin
    const pubHealthRes = await origFetch(`${testBaseUrl.replace("/api/v1", "")}/health`);
    assert.equal(pubHealthRes.status, 200);
    assert.deepStrictEqual(await pubHealthRes.json(), { status: "ok" });

    const unauthDeps = await origFetch(`${testBaseUrl}/health/dependencies`);
    assert.equal(unauthDeps.status, 401);
    const unauthMetrics = await origFetch(`${testBaseUrl}/health/metrics`);
    assert.equal(unauthMetrics.status, 401);

    const res = await origFetch(`${testBaseUrl}/health/dependencies`, {
      headers: { "x-admin-token": "ops-secret-admin-token-2027" },
    });
    assert.equal(res.status, 200);
    const rawText = await res.text();
    assert.ok(!rawText.includes("hf_SECRET_SHOULD_NOT_LEAK"), "HF_TOKEN tidak boleh bocor");
    assert.ok(!rawText.includes("AIza_SECRET_GEMINI"), "GEMINI_API_KEY tidak boleh bocor");
    assert.ok(!rawText.includes("kinksipak-campusflow-api.hf.space"), "URL internal AI tidak boleh bocor");

    const parsed = JSON.parse(rawText) as {
      data: {
        dependencies: {
          database: { status: string };
          aiCoach: { status: string; hfTokenConfigured: boolean };
          geminiKrs: { status: string; configured: boolean };
        };
      };
    };
    assert.equal(parsed.data.dependencies.database.status, "connected");
    assert.equal(parsed.data.dependencies.aiCoach.status, "up");
    assert.equal(parsed.data.dependencies.aiCoach.hfTokenConfigured, true);
    assert.equal(parsed.data.dependencies.geminiKrs.configured, true);

    // Fallback probe ke /gradio_api/info ketika HF Space membalas 404 pada /api/tags
    globalThis.fetch = (async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/tags")) {
        return new Response("Not Found", { status: 404 });
      }
      if (url.endsWith("/gradio_api/info")) {
        return new Response(JSON.stringify({ named_endpoints: { "/chat_api": {} } }), { status: 200 });
      }
      return new Response(JSON.stringify({ models: [] }), { status: 200 });
    }) as typeof fetch;

    const gradioProbeRes = await origFetch(`${testBaseUrl}/health/dependencies`, {
      headers: {
        "X-Forwarded-For": "198.51.100.77",
        "x-admin-token": "ops-secret-admin-token-2027",
      },
    });
    assert.equal(gradioProbeRes.status, 200);
    const gradioParsed = (await gradioProbeRes.json()) as {
      data: { dependencies: { aiCoach: { status: string } } };
    };
    assert.equal(gradioParsed.data.dependencies.aiCoach.status, "up");

    // Cek rate limiter (maks 15 req/menit -> ke-16 harus 429)
    for (let i = 0; i < 14; i++) {
      await origFetch(`${testBaseUrl}/health/dependencies`, {
        headers: { "x-admin-token": "ops-secret-admin-token-2027" },
      });
    }
    const limitedRes = await origFetch(`${testBaseUrl}/health/dependencies`, {
      headers: { "x-admin-token": "ops-secret-admin-token-2027" },
    });
    assert.equal(limitedRes.status, 429);
  } finally {
    await new Promise<void>((resolve) => testServer.close(() => resolve()));
    Object.defineProperty(prisma, "$queryRaw", { value: origQueryRaw, configurable: true });
    globalThis.fetch = origFetch;
    env.HF_TOKEN = prevHfToken;
    env.GEMINI_API_KEY = prevGeminiKey;
    env.OLLAMA_BASE_URL = prevUrl;
    env.ADMIN_METRICS_TOKEN = prevAdminToken;
  }
});
