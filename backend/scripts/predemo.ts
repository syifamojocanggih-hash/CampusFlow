/**
 * Pre-Demo Live Verification Script (Non-Localhost Production Smoke Check)
 * Menembak URL deploy dari env `DEPLOY_API_URL` (contoh: https://campusflow-api.onrender.com/api/v1)
 * atau argumen `--url=https://...` sebelum demo juri dimulai.
 */

interface CheckResult {
  name: string;
  passed: boolean;
  latencyMs: number;
  detail: string;
}

function resolveDeployApiBase(): string {
  const cliArg = process.argv.find((a) => a.startsWith("--url="));
  const raw =
    (cliArg ? cliArg.slice(6) : "") ||
    process.env.DEPLOY_API_URL ||
    process.env.API_BASE_URL ||
    process.env.VITE_API_BASE_URL ||
    "";
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) {
    console.error(
      "[PREDEMO FAIL] DEPLOY_API_URL belum disetel. Contoh:\n" +
        '  DEPLOY_API_URL="https://campusflow-api.onrender.com/api/v1" npm --prefix backend run predemo'
    );
    process.exit(1);
  }
  if (/localhost|127\.0\.0\.1/i.test(trimmed)) {
    console.error(
      `[PREDEMO FAIL] DEPLOY_API_URL tidak boleh mengarah ke localhost (${trimmed}). Gunakan URL deploy produksi.`
    );
    process.exit(1);
  }
  return trimmed.endsWith("/api/v1") ? trimmed : `${trimmed}/api/v1`;
}

async function timedCheck(
  name: string,
  fn: () => Promise<string>
): Promise<CheckResult> {
  const start = Date.now();
  try {
    const detail = await fn();
    return { name, passed: true, latencyMs: Date.now() - start, detail };
  } catch (err) {
    return {
      name,
      passed: false,
      latencyMs: Date.now() - start,
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

async function main() {
  const apiBase = resolveDeployApiBase();
  const hfSpaceUrl = (
    process.env.HF_SPACE_URL ||
    process.env.OLLAMA_BASE_URL ||
    "https://kinksipak-campusflow-api.hf.space"
  ).replace(/\/+$/, "");

  console.log("=======================================================");
  console.log(" CampusFlow Pre-Demo Live Verification");
  console.log(` Target Backend : ${apiBase}`);
  console.log(` Target HF Space: ${hfSpaceUrl}`);
  console.log("=======================================================\n");

  const results: CheckResult[] = [];
  let demoToken = "";

  results.push(
    await timedCheck("1. Health & Dependencies", async () => {
      const headers: Record<string, string> = {};
      if (process.env.ADMIN_METRICS_TOKEN) {
        headers["x-admin-token"] = process.env.ADMIN_METRICS_TOKEN;
      }
      const res = await fetch(`${apiBase}/health/dependencies`, {
        headers,
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as {
        data?: {
          status?: string;
          dependencies?: {
            database?: { status?: string };
            aiCoach?: { status?: string; provider?: string };
            geminiKrs?: { status?: string };
          };
        };
      };
      const deps = json.data?.dependencies;
      if (deps?.database?.status !== "connected") {
        throw new Error(`Database status: ${deps?.database?.status ?? "unknown"}`);
      }
      return `status=${json.data?.status}, db=${deps.database.status}, ai=${deps.aiCoach?.status}, gemini=${deps.geminiKrs?.status}`;
    })
  );

  results.push(
    await timedCheck("2. Warm-up HF ZeroGPU Space (/api/tags | /gradio_api/info)", async () => {
      const headers: Record<string, string> = {};
      if (process.env.HF_TOKEN) {
        headers.Authorization = `Bearer ${process.env.HF_TOKEN}`;
      }
      const res = await fetch(`${hfSpaceUrl}/api/tags`, {
        headers,
        signal: AbortSignal.timeout(20_000),
      });
      if (res.ok) {
        const body = (await res.json()) as { models?: Array<{ name?: string }> };
        const names = (body.models ?? []).map((m) => m.name).join(", ");
        if (!names) throw new Error("Tidak ada model terdaftar di HF /api/tags");
        return `models=[${names}]`;
      }
      if (res.status === 404) {
        const gradioRes = await fetch(`${hfSpaceUrl}/gradio_api/info`, {
          headers,
          signal: AbortSignal.timeout(30_000),
        });
        if (!gradioRes.ok) throw new Error(`HF Gradio Space HTTP ${gradioRes.status}`);
        return "gradio_api/info=up";
      }
      throw new Error(`HF Space HTTP ${res.status}`);
    })
  );

  results.push(
    await timedCheck("3. Auth Demo Login", async () => {
      const res = await fetch(`${apiBase}/auth/demo`, {
        method: "POST",
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as { data?: { token?: string; user?: { email?: string } } };
      if (!json.data?.token) throw new Error("Token tidak dikembalikan");
      demoToken = json.data.token;
      return `user=${json.data.user?.email ?? "demo"}`;
    })
  );

  results.push(
    await timedCheck("4. AI Coach Chat + Warm-up GPU", async () => {
      if (!demoToken) throw new Error("Token demo kosong (auth gagal)");
      const res = await fetch(`${apiBase}/ai-coach/generate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${demoToken}`,
        },
        body: JSON.stringify({
          notes: "Leher pegal setelah duduk 5 jam nugas di laptop.",
        }),
        signal: AbortSignal.timeout(90_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as {
        data?: { generationSource?: string; diagnosisSummary?: string };
      };
      if (!json.data?.diagnosisSummary) throw new Error("Respons AI Coach kosong");
      return `source=${json.data.generationSource ?? "OK"}, chars=${json.data.diagnosisSummary.length}`;
    })
  );

  results.push(
    await timedCheck("5. Crisis Gateway (Lokal Tanpa LLM)", async () => {
      if (!demoToken) throw new Error("Token demo kosong (auth gagal)");
      const res = await fetch(`${apiBase}/ai-coach/generate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${demoToken}`,
        },
        body: JSON.stringify({
          notes: "rasanya pengen bunuh diri aja",
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as {
        data?: { generationSource?: string; diagnosisSummary?: string };
      };
      if (
        json.data?.generationSource !== "CRISIS_SAFETY_BYPASS" ||
        !json.data?.diagnosisSummary?.includes("119")
      ) {
        throw new Error(`Crisis Gateway tidak aktif: ${json.data?.generationSource}`);
      }
      return "CRISIS_SAFETY_BYPASS + Hotline 119 aktif";
    })
  );

  results.push(
    await timedCheck("6. Parse KRS Sampel (/schedule/parse-krs/preview)", async () => {
      if (!demoToken) throw new Error("Token demo kosong (auth gagal)");
      const sampleKrsText = [
        "No | Kode | Mata Kuliah | SKS | Hari | Jam",
        "1 | IF2110 | Algoritma dan Struktur Data | 3 | Senin | 08:00 - 10:30",
        "2 | IF2120 | Praktikum Basis Data | 2 | Rabu | 13:00 - 15:00",
      ].join("\n");

      const res = await fetch(`${apiBase}/schedule/parse-krs/preview`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${demoToken}`,
        },
        body: JSON.stringify({ text: sampleKrsText, preferGemini: true }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as {
        data?: { items?: unknown[]; source?: string };
      };
      const count = Array.isArray(json.data?.items) ? json.data.items.length : 0;
      if (count < 2) throw new Error(`Ekstraksi kurang (${count} matkul)`);
      return `extracted=${count}, source=${json.data?.source ?? "unknown"}`;
    })
  );

  console.log("HASIL VERIFIKASI PRA-DEMO:");
  let allPassed = true;
  for (const r of results) {
    const badge = r.passed ? "PASS" : "FAIL";
    if (!r.passed) allPassed = false;
    console.log(`[${badge}] ${r.name} (${r.latencyMs} ms) -> ${r.detail}`);
  }
  console.log("-------------------------------------------------------");
  console.log(allPassed ? "STATUS AKHIR: READY FOR DEMO (PASS)" : "STATUS AKHIR: ADA GAGAL (FAIL)");

  process.exit(allPassed ? 0 : 1);
}

main().catch((err) => {
  console.error("[PREDEMO ERROR]", err);
  process.exit(1);
});
