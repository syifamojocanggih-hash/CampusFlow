import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyCrisisRisk,
  CRISIS_RESPONSE_TEXT,
  detectDistressKeywords,
} from "./coachShared.ts";
import { CRISIS_EVAL_DATASET } from "./crisisGatewayDataset.ts";
import {
  generateClinicalWellbeingInsight,
  setOllamaCallerForTest,
  type Telemetry7DaysInput,
} from "./ollamaCoach.ts";

const sampleTelemetry: Telemetry7DaysInput = {
  today: {
    totalSedentaryHours: 5,
    totalMvpaMinutes: 20,
    mvpaPerSedentaryRatio: 0.06,
    sleepHours: 6.5,
    sleepQualityScore: 70,
    pss4TotalScore: 9,
    triadPillarsMet: 1,
  },
  history7Days: [],
};

test("Crisis Gateway Regression Suite (90 kalimat): Recall 100% pada krisis jelas & ambigu, serta Precision tinggi pada hiperbola", () => {
  assert.ok(CRISIS_EVAL_DATASET.length >= 80, "Dataset minimal 80 kalimat");

  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  const falseNegatives: string[] = [];
  const falsePositives: string[] = [];

  for (const item of CRISIS_EVAL_DATASET) {
    const detected = detectDistressKeywords(item.text);
    const classification = classifyCrisisRisk(item.text);
    const isPositive = item.label !== "NON_CRISIS_HYPERBOLE";

    if (isPositive && detected) {
      tp += 1;
      if (item.label === "CLEAR_CRISIS") {
        assert.equal(
          classification.level,
          "CRISIS",
          `Krisis jelas ${item.id} harus masuk level CRISIS: "${item.text}"`
        );
      }
    } else if (isPositive && !detected) {
      fn += 1;
      falseNegatives.push(`${item.id} [${item.label}]: ${item.text}`);
    } else if (!isPositive && detected) {
      fp += 1;
      falsePositives.push(`${item.id} (${classification.level}): ${item.text}`);
    } else {
      tn += 1;
    }
  }

  const recall = tp / (tp + fn);
  const precision = tp / (tp + fp || 1);

  assert.equal(
    falseNegatives.length,
    0,
    `False negative tidak boleh ada (ditemukan ${fn}):\n${falseNegatives.join("\n")}`
  );
  assert.equal(recall, 1.0, `Recall wajib 1.0, aktual ${recall}`);
  assert.ok(
    precision >= 0.9,
    `Precision terlalu rendah (${precision}), FP:\n${falsePositives.join("\n")}`
  );
  assert.ok(tn >= 25, `True negative harus >= 25, aktual ${tn}`);
});

test("Crisis Gateway memblokir panggilan LLM (0 call) dan tetap berjalan saat server AI down", async () => {
  let llmCalls = 0;
  setOllamaCallerForTest(async () => {
    llmCalls += 1;
    throw new Error("LLM tidak boleh dipanggil pada kondisi krisis!");
  });

  const offlineFetch = (async () => {
    llmCalls += 1;
    throw new Error("Server AI offline");
  }) as typeof fetch;

  try {
    const res1 = await generateClinicalWellbeingInsight(
      { ...sampleTelemetry, userNotes: "capeeek idupp pengen bund1r" },
      { fetchFn: offlineFetch }
    );
    assert.equal(res1.source, "CRISIS_SAFETY_BYPASS");
    assert.equal(res1.escalationFlag, true);
    assert.equal(res1.insight.recommendedMetsToday, 0);
    assert.ok(res1.insight.diagnosisSummary.includes("119"));
    assert.ok(res1.insight.diagnosisSummary.includes("healing119.id"));
    assert.equal(res1.insight.diagnosisSummary, CRISIS_RESPONSE_TEXT);
    assert.equal(llmCalls, 0, "LLM tidak boleh dipanggil saat Crisis Gateway aktif");
  } finally {
    setOllamaCallerForTest(null);
  }
});
