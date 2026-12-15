import { Router, type Response } from "express";
import { z } from "zod";
import { env } from "../config/env.ts";
import { prisma } from "../lib/prisma.ts";
import { AppError, sendSuccess } from "../lib/response.ts";
import { requireAuth, type AuthenticatedRequest } from "../middleware/auth.ts";
import {
  createRateLimiter,
  isDemoRequest,
  type RateLimiterMiddleware,
} from "../middleware/rateLimit.ts";
import { aiInferenceQueue } from "../services/aiQueue.ts";
import {
  recordAiCallMetric,
  recordAiQueueRejected,
  recordAiRateLimited,
} from "../services/metrics.ts";
import {
  formatCalendarDateKey,
  getLocalDateKey,
  shiftDateKey,
  toCalendarDateOnly,
} from "../../../shared/date/localDate.ts";
import { getDailyActivityAndSedentaryTotals } from "../services/dailyAggregation.ts";
import { getUserTimeZone } from "../services/userTimeZone.ts";
import {
  buildAcademicConversationalFallback,
  buildDeterministicFallbackInsight,
  checkOllamaStatus,
  generateClinicalWellbeingInsight,
  generateFreeformAcademicCoachReply,
  pickCitation,
} from "../services/ollamaCoach.ts";
import {
  ALL_OFFICIAL_MOVEMENT_OPTIONS,
  classifyCrisisRisk,
  CRISIS_AMBIGUOUS_CLARIFICATION_TEXT,
  CRISIS_RESPONSE_TEXT,
  detectAcademicOrFollowupQuery,
  detectClarificationChoice,
  detectConversationalGreeting,
  detectMovementChoice,
  getAlternativeMovementOptions,
  getJakartaDateString,
  getMovementGuidance,
  getMovementOptionsForMediator,
  getSystemJakartaTime,
  isBareGeneralComplaint,
  MOVEMENT_OPTIONS_BY_MEDIATOR,
  PROACTIVE_CLARIFICATION_OPTIONS,
  PROACTIVE_CLARIFICATION_QUESTION,
} from "../services/coachShared.ts";

export const aiCoachRouter = Router();

export const userRecentMovementOptionsCache = new Map<
  string,
  {
    insightId: string;
    createdAt: Date;
    options: string[];
  }
>();

const generateCoachBodySchema = z.object({
  notes: z.string().trim().max(500).optional(),
  clarificationChoice: z.string().trim().max(100).optional(),
  movementChoice: z.string().trim().max(100).optional(),
  chatHistory: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        text: z.string().max(4000),
      })
    )
    .max(10)
    .optional(),
});

export const aiGenerateLimiter = createRateLimiter({
  windowMs: 60 * 60_000,
  maxRequests: 20,
  maxRequestsResolver: (req) =>
    isDemoRequest(req) ? env.DEMO_AI_RATE_LIMIT_PER_HOUR : env.AI_RATE_LIMIT_PER_HOUR,
  keyPrefix: "ai-coach-generate",
  keyGenerator: (req) => {
    const authReq = req as AuthenticatedRequest;
    if (isDemoRequest(req)) {
      const sessionScope = authReq.user?.demoSessionId || req.ip || "demo-anon";
      return `demo:${sessionScope}`;
    }
    return authReq.user?.sub || req.ip || req.socket.remoteAddress || "unknown";
  },
  onLimitReached: (req) => recordAiRateLimited((req as AuthenticatedRequest).user?.sub),
  message:
    `Batas ${env.AI_RATE_LIMIT_PER_HOUR} pesan AI Coach per jam untuk akunmu sudah tercapai. Istirahat sejenak atau coba lagi nanti.`,
});

export const aiIpLimiter = createRateLimiter({
  windowMs: 60 * 60_000,
  maxRequests: 120,
  maxRequestsResolver: () => env.AI_IP_RATE_LIMIT_PER_HOUR,
  keyPrefix: "ai-coach-ip",
  keyGenerator: (req) => req.ip || req.socket.remoteAddress || "unknown",
  onLimitReached: (req) => recordAiRateLimited((req as AuthenticatedRequest).user?.sub),
  message:
    "Batas permintaan AI Coach per jaringan/IP sudah tercapai sementara waktu. Coba lagi nanti.",
});

function consumeRateLimiter(
  limiter: RateLimiterMiddleware,
  req: AuthenticatedRequest,
  res: Response
): boolean {
  let allowed = false;
  limiter(req, res, () => {
    allowed = true;
  });
  return allowed;
}

aiCoachRouter.get("/status", requireAuth, async (_req, res) => {
  const status = await checkOllamaStatus();
  sendSuccess(res, status);
});

aiCoachRouter.get("/history", requireAuth, async (req: AuthenticatedRequest, res) => {
  const limit = Math.min(50, Math.max(1, Number(req.query.limit ?? 20)));
  const history = await prisma.aiCoachingInsight.findMany({
    where: { userId: req.user!.sub },
    orderBy: { createdAt: "desc" },
    take: limit,
  });
  sendSuccess(res, history);
});

aiCoachRouter.post(
  "/generate",
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
  const reqStart = Date.now();
  const userId = req.user!.sub;

  // 1. SAFETY PRIORITY PERTAMA: Crisis Gateway memeriksa teks penuh SEBELUM rate limiter,
  // SEBELUM validasi batas panjang Zod, dan SEBELUM antrean AI agar pesan krisis TIDAK PERNAH terblokir 429/400/503.
  const rawNotes = typeof req.body?.notes === "string" ? req.body.notes.trim() : null;
  const rawClarificationChoice =
    typeof req.body?.clarificationChoice === "string" ? req.body.clarificationChoice.trim() : null;
  const rawCrisis = classifyCrisisRisk(rawNotes);

  if (rawCrisis.level === "AMBIGUOUS" && !rawClarificationChoice) {
    recordAiCallMetric({
      userId,
      source: "CRISIS_CLARIFICATION_BYPASS",
      latencyMs: Date.now() - reqStart,
      fallbackUsed: false,
      crisisBypass: true,
    });
    sendSuccess(
      res,
      {
        diagnosisSummary: CRISIS_AMBIGUOUS_CLARIFICATION_TEXT,
        generationSource: "CRISIS_CLARIFICATION_BYPASS",
        escalationFlag: true,
        fallbackUsed: false,
      },
      200
    );
    return;
  }

  if (rawCrisis.level === "CRISIS") {
    recordAiCallMetric({
      userId,
      source: "CRISIS_SAFETY_BYPASS",
      latencyMs: Date.now() - reqStart,
      fallbackUsed: false,
      crisisBypass: true,
    });
    const crisisRecord = {
      userId,
      dominantMediator: "EXAM_ACUTE_STRESS",
      diagnosisSummary: CRISIS_RESPONSE_TEXT,
      isotemporalActionPlan: "Tidak ada rencana aktivitas fisik. Diberikan protokol rujukan krisis.",
      recommendedMetsToday: 0,
      scientificCitationNote: "Protokol keselamatan kesehatan mental terpadu.",
    };
    const savedCrisis = await prisma.aiCoachingInsight
      .create({ data: crisisRecord })
      .catch(() => ({ id: "crisis-bypass-ephemeral", createdAt: new Date(), isCompleted: false, ...crisisRecord }));
    const { recommendedMetsToday: _omit, ...restCrisis } = savedCrisis;
    sendSuccess(
      res,
      {
        ...restCrisis,
        generationSource: "CRISIS_SAFETY_BYPASS",
        model: env.OLLAMA_MODEL,
        escalationFlag: true,
        fallbackUsed: false,
      },
      201
    );
    return;
  }

  // 2. Untuk permintaan NON-KRISIS: terapkan rate limiter akun + global per-IP terlebih dahulu, baru validasi Zod.
  if (!consumeRateLimiter(aiGenerateLimiter, req, res)) {
    return;
  }
  if (!consumeRateLimiter(aiIpLimiter, req, res)) {
    return;
  }

  let userNotes: string | null = null;
  let clarificationChoice: string | null = null;
  let movementChoice: string | null = null;
  let chatHistory: Array<{ role: "user" | "assistant"; text: string }> = [];
  if (req.body && typeof req.body === "object" && Object.keys(req.body).length > 0) {
    const parsedBody = generateCoachBodySchema.safeParse(req.body);
    if (!parsedBody.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Format input catatan AI Coach tidak valid.", {
        issues: parsedBody.error.flatten(),
      });
    }
    userNotes = parsedBody.data.notes ?? null;
    clarificationChoice = parsedBody.data.clarificationChoice ?? null;
    movementChoice = parsedBody.data.movementChoice ?? null;
    chatHistory = parsedBody.data.chatHistory ?? [];
  }

  const crisisAssessment = classifyCrisisRisk(userNotes);
  const isCrisis = crisisAssessment.level !== "NONE";

  // 1b. Sapaan ringan atau ucapan terima kasih tanpa keluhan -> balas ramah tanpa resep klinis
  if (!isCrisis && userNotes && !clarificationChoice && !movementChoice) {
    const conversational = detectConversationalGreeting(userNotes);
    if (conversational) {
      const replyText =
        conversational.type === "greeting"
          ? "Hai! Aku CampusFlow AI Coach. Gimana kabarmu dan kondisimu hari ini?\n\nKamu bisa cerita soal tugas yang menumpuk, badan pegal, mata lelah, kurang tidur, atau pilih topik cepat kalau ingin panduan langsung."
          : "Sama-sama! Senang bisa menemani ritme belajarmu hari ini. Kalau nanti butuh rekomendasi jeda aktif, peregangan, atau teman cerita soal kuliah, tinggal kabari aku ya.";
      sendSuccess(
        res,
        {
          diagnosisSummary: replyText,
          generationSource: "CONVERSATIONAL_GREETING",
          escalationFlag: false,
        },
        200
      );
      return;
    }
  }

  // 2. Klarifikasi proaktif: jika input hanya keluhan umum tanpa penanda konteks, JANGAN panggil model
  if (!isCrisis && userNotes && !clarificationChoice && isBareGeneralComplaint(userNotes)) {
    sendSuccess(
      res,
      {
        clarification: {
          question: PROACTIVE_CLARIFICATION_QUESTION,
          options: PROACTIVE_CLARIFICATION_OPTIONS,
        },
      },
      200
    );
    return;
  }

  if (clarificationChoice) {
    const detected = detectClarificationChoice(clarificationChoice);
    if (detected.isChoice && detected.choice && detected.choice !== "SKIP") {
      const optionMap: Record<string, string> = {
        "1": "keluhan badan pegal dan kaku",
        "2": "keluhan ngantuk dan kurang tidur",
        "3": "keluhan baru selesai olahraga atau aktivitas fisik berat",
        "4": "keluhan pikiran penat atau stres akademik",
        A: "keluhan badan pegal dan kaku",
        B: "keluhan ngantuk dan kurang tidur",
        C: "keluhan baru selesai olahraga atau aktivitas fisik berat",
        D: "keluhan pikiran penat atau stres akademik",
      };
      const label = optionMap[detected.choice] || clarificationChoice;
      userNotes = userNotes ? `${userNotes}. ${label}` : label;
    }
  }

  const tz = await getUserTimeZone(userId);
  const todayIso = getLocalDateKey(new Date(), tz);
  const since7Days = toCalendarDateOnly(shiftDateKey(todayIso, -6), tz);

  const [logs, latestAssessment, recentInsights, todayTotals, schedules, userProfile] = await Promise.all([
    prisma.dailyWellbeingLog.findMany({
      where: { userId, logDate: { gte: since7Days } },
      orderBy: { logDate: "asc" },
    }),
    prisma.clinicalAssessment.findFirst({
      where: { userId },
      orderBy: { assessmentDate: "desc" },
    }),
    prisma.aiCoachingInsight.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 5,
    }),
    getDailyActivityAndSedentaryTotals(userId, todayIso, tz),
    typeof prisma.academicSchedule?.findMany === "function"
      ? prisma.academicSchedule
          .findMany({
            where: { userId },
            orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
          })
          .catch(() => [])
      : Promise.resolve([]),
    typeof prisma.user?.findUnique === "function"
      ? prisma.user
          .findUnique({
            where: { id: userId },
            select: { name: true },
          })
          .catch(() => null)
      : Promise.resolve(null),
  ]);

  const todayLog = logs.find((log) => formatCalendarDateKey(log.logDate, tz) === todayIso);
  const totalSedentaryHours = Math.max(
    todayTotals.totalSedentaryHours,
    todayLog?.totalSedentaryHours ?? 0
  );
  const totalMvpaMinutes = Math.max(
    todayTotals.totalMvpaMinutes,
    todayLog?.totalMvpaMinutes ?? 0
  );
  const mvpaPerSedentaryRatio =
    todayLog?.mvpaPerSedentaryRatio ??
    (totalSedentaryHours > 0
      ? Number((totalMvpaMinutes / totalSedentaryHours).toFixed(2))
      : totalMvpaMinutes);

  const telemetryInput = {
    today: {
      totalSedentaryHours,
      totalMvpaMinutes,
      mvpaPerSedentaryRatio,
      sleepHours: todayLog ? todayLog.sleepHours : null,
      sleepQualityScore: todayLog ? todayLog.sleepQualityScore : null,
      pss4TotalScore: todayLog ? todayLog.pss4TotalScore : null,
      triadPillarsMet: todayLog ? todayLog.triadPillarsMet : 0,
    },
    history7Days: logs.map((log) => ({
      logDate: formatCalendarDateKey(log.logDate, tz),
      totalSedentaryHours: log.totalSedentaryHours,
      totalMvpaMinutes: log.totalMvpaMinutes,
      sleepHours: log.sleepHours,
      pss4TotalScore: log.pss4TotalScore,
      triadPillarsMet: log.triadPillarsMet,
    })),
    latestPss10Score: latestAssessment?.totalScore ?? null,
    userNotes,
    recentInsights: recentInsights.map((item) => ({
      isCompleted: Boolean(item.isCompleted),
      recommendedMetsToday:
        typeof item.recommendedMetsToday === "number" ? item.recommendedMetsToday : undefined,
      createdAt: item.createdAt ? new Date(item.createdAt).toISOString() : undefined,
    })),
  };

  let forcedJenisGerak: string | undefined;
  if (movementChoice) {
    // 3. Validasi movementChoice: terima hanya ID opsi (A/B/C) atau nilai dari daftar resmi, tolak string lain dengan 400.
    const moveDetect = detectMovementChoice(movementChoice);
    const trimmedChoice = movementChoice.trim();
    const matchedOfficial = ALL_OFFICIAL_MOVEMENT_OPTIONS.find(
      (opt) => opt.toLowerCase() === trimmedChoice.toLowerCase()
    );

    if (!moveDetect.isChoice && !matchedOfficial) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Pilihan gerakan tidak valid. Gunakan ID opsi (A/B/C) atau teks dari daftar resmi."
      );
    }

    // 4. Konteks giliran sebelumnya: pastikan recentInsights yang dipakai hanya milik user yang sedang login,
    // dari hari yang sama (zona waktu Asia/Jakarta) dan maksimal 30 menit terakhir.
    const latestInsight = recentInsights[0];
    const now = process.env.COACH_MOCK_TIME ? new Date(process.env.COACH_MOCK_TIME) : new Date();
    const isSameUser =
      latestInsight && (!latestInsight.userId || latestInsight.userId === userId);
    const isSameJakartaDay =
      latestInsight &&
      latestInsight.createdAt &&
      getJakartaDateString(new Date(latestInsight.createdAt)) === getJakartaDateString(now);
    const createdAtMs =
      latestInsight && latestInsight.createdAt
        ? new Date(latestInsight.createdAt).getTime()
        : 0;
    const ageMinutes = (now.getTime() - createdAtMs) / (60 * 1000);
    const isWithin30Minutes = latestInsight && ageMinutes >= 0 && ageMinutes <= 30;

    if (!latestInsight || !isSameUser || !isSameJakartaDay || !isWithin30Minutes) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Konteks giliran sebelumnya tidak ditemukan atau sudah kedaluwarsa (maksimal 30 menit pada hari yang sama). Silakan tuliskan kembali keluhanmu."
      );
    }

    // Teks directive DIBANGUN DI SERVER DARI DAFTAR RESMI yang benar-benar ditampilkan (movementOptionsShown),
    // bukan dari string klien dan bukan menghitung ulang dari jam sekarang.
    const cached = userRecentMovementOptionsCache.get(userId);
    let availableOptions: string[];

    if (cached && cached.insightId === latestInsight.id && cached.options.length > 0) {
      availableOptions = cached.options;
    } else if (
      (latestInsight as any).movementOptionsShown &&
      Array.isArray((latestInsight as any).movementOptionsShown)
    ) {
      availableOptions = (latestInsight as any).movementOptionsShown;
    } else {
      // Reconstruct dari waktu pembuatan insight, BUKAN waktu sekarang
      const { isLateNight: wasLateNight } = getSystemJakartaTime(new Date(latestInsight.createdAt));
      const lastMediator = latestInsight.dominantMediator || "LOW_MVPA_VOLUME";
      availableOptions = getMovementOptionsForMediator(lastMediator, wasLateNight).slice(0, 3);
    }

    if (moveDetect.isChoice && moveDetect.index !== null) {
      if (moveDetect.index >= availableOptions.length) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          `Opsi ${moveDetect.letter} tidak tersedia pada rekomendasi sebelumnya.`
        );
      }
      forcedJenisGerak = availableOptions[moveDetect.index];
    } else if (matchedOfficial) {
      forcedJenisGerak = matchedOfficial;
    }

    // POIN 3: Respons pilihan gerak dibuat dari template di coachShared.ts TANPA MEMANGGIL MODEL
    const chosenOption = forcedJenisGerak || availableOptions[0] || "peregangan meja";
    const guidance = getMovementGuidance(chosenOption);
    const chosenMediator = latestInsight.dominantMediator || "SEDENTARY_OVERLOAD";

    const savedChoice = await prisma.aiCoachingInsight.create({
      data: {
        userId,
        dominantMediator: chosenMediator,
        diagnosisSummary: guidance.confirmation,
        isotemporalActionPlan: guidance.fullPlanText,
        recommendedMetsToday: latestInsight.recommendedMetsToday || 180,
        scientificCitationNote:
          latestInsight.scientificCitationNote || pickCitation(chosenMediator as any),
      },
    });

    userRecentMovementOptionsCache.delete(userId);

    // POIN 1: Jangan sertakan movementOptions pada respons balasan pilihan (hanya kirim guidance)
    sendSuccess(
      res,
      {
        ...savedChoice,
        generationSource: "TEMPLATE_GUIDANCE",
        model: "campusflow-template",
        escalationFlag: false,
        guidance: guidance.steps,
      },
      201
    );
    return;
  }

  // 2b. Mode percakapan akademik & multi-turn follow-up (tugas/KRS/skripsi/jadwal belajar/penjelasan lanjutan)
  if (
    !isCrisis &&
    userNotes &&
    !clarificationChoice &&
    !movementChoice &&
    detectAcademicOrFollowupQuery(userNotes, chatHistory)
  ) {
    let convQueueMeta = { queuePosition: 0, queuedWaitMs: 0 };
    let queueBypassReason: "AI_QUEUE_FULL" | undefined;
    const convInput = {
      userNotes,
      chatHistory,
      todayTotals: {
        totalSedentaryHours,
        totalMvpaMinutes,
        sleepHours: todayLog ? todayLog.sleepHours : null,
        pss4TotalScore: todayLog ? todayLog.pss4TotalScore : null,
      },
      schedules,
      userName: userProfile?.name,
    };

    const convReply = await aiInferenceQueue
      .run(async (qMeta) => {
        convQueueMeta = { queuePosition: qMeta.queuePosition, queuedWaitMs: qMeta.queuedWaitMs };
        return generateFreeformAcademicCoachReply(convInput);
      })
      .catch((err: any) => {
        if (err?.code === "AI_QUEUE_FULL") {
          recordAiQueueRejected(userId);
          queueBypassReason = "AI_QUEUE_FULL";
          return {
            text: buildAcademicConversationalFallback(convInput),
            source: "ACADEMIC_FALLBACK" as const,
            model: env.OLLAMA_MODEL,
            fallbackReason: "AI_QUEUE_FULL" as const,
          };
        }
        throw err;
      });

    const isFallback = convReply.source.includes("FALLBACK");
    recordAiCallMetric({
      userId,
      source: convReply.source,
      latencyMs: Date.now() - reqStart,
      queuedWaitMs: convQueueMeta.queuedWaitMs,
      queuePosition: convQueueMeta.queuePosition,
      fallbackUsed: isFallback,
    });

    sendSuccess(
      res,
      {
        diagnosisSummary: convReply.text,
        generationSource: convReply.source,
        model: convReply.model,
        escalationFlag: false,
        fallbackUsed: isFallback,
        ...(queueBypassReason || convReply.fallbackReason
          ? { fallbackReason: queueBypassReason ?? convReply.fallbackReason }
          : {}),
        queueInfo: convQueueMeta,
      },
      200
    );
    return;
  }

  let clinicalQueueMeta = { queuePosition: 0, queuedWaitMs: 0 };
  let clinicalQueueBypassReason: "AI_QUEUE_FULL" | undefined;
  const runClinical = () =>
    generateClinicalWellbeingInsight(telemetryInput, { forcedJenisGerak });

  const { insight, source, model, escalationFlag, fallbackReason } = isCrisis
    ? await runClinical()
    : await aiInferenceQueue
        .run(async (qMeta) => {
          clinicalQueueMeta = {
            queuePosition: qMeta.queuePosition,
            queuedWaitMs: qMeta.queuedWaitMs,
          };
          return runClinical();
        })
        .catch((err: any) => {
          if (err?.code === "AI_QUEUE_FULL") {
            recordAiQueueRejected(userId);
            clinicalQueueBypassReason = "AI_QUEUE_FULL";
            return {
              insight: buildDeterministicFallbackInsight(telemetryInput, { forcedJenisGerak }),
              source: "CLINICAL_FALLBACK" as const,
              model: env.OLLAMA_MODEL,
              escalationFlag: true,
              fallbackReason: "AI_QUEUE_FULL" as const,
            };
          }
          throw err;
        });

  const resolvedFallbackReason = clinicalQueueBypassReason ?? fallbackReason;
  const isClinicalFallback = source.includes("FALLBACK");

  // Enrich response if user explicitly reported neck/shoulder/back/side-trunk/arm/eye discomfort
  // so the diagnosis & action plan connect directly to the matching Active Break or Focus feature.
  if (!isCrisis && !forcedJenisGerak && userNotes) {
    const notesLower = userNotes.toLowerCase();
    const sitsInfo =
      totalSedentaryHours > 0 ? ` (hari ini tercatat duduk ${totalSedentaryHours.toFixed(1)} jam)` : "";

    if (/\b(leher|tengkuk|cervical|trapezius|kepala\s+(?:tegang|kaku|berat|pusing))\b/i.test(notesLower)) {
      const mentionsNeckStretch =
        /leher/i.test(insight.diagnosisSummary) && /peregangan|regang/i.test(insight.isotemporalActionPlan);
      if (!mentionsNeckStretch) {
        insight.diagnosisSummary = `Keluhan leher sakit atau tegang sering muncul saat otot leher dan bahu menahan posisi layar terlalu lama${sitsInfo}. Yuk redakan ketegangannya sekarang sebelum makin kaku.`;
        insight.isotemporalActionPlan =
          "Lakukan Peregangan Leher Samping (Neck Lateral Stretch) di Active Break Workstation & Jeda selama 3 repetisi untuk melemaskan otot leher yang tegang.";
      }
    } else if (/\b(bahu|pundak|dada|punggung|belikat|skapula|bungkuk)\b/i.test(notesLower)) {
      const mentionsChestStretch =
        /(bahu|dada|punggung)/i.test(insight.diagnosisSummary) &&
        /peregangan|regang|buka dada/i.test(insight.isotemporalActionPlan);
      if (!mentionsChestStretch) {
        insight.diagnosisSummary = `Rasa pegal di bahu, dada, atau punggung atas menandakan postur duduk mulai membungkuk${sitsInfo}. Membuka area dada dan bahu akan langsung mengurangi tekanan otot.`;
        insight.isotemporalActionPlan =
          "Lakukan Peregangan Buka Dada & Bahu (Chest Opener W-Stretch) di Active Break Workstation & Jeda selama 3 repetisi untuk mengembalikan postur tegak.";
      }
    } else if (/\b(pinggang|punggung\s+bawah|samping\s+tubuh|rusuk|torso|miring)\b/i.test(notesLower)) {
      const mentionsSideStretch =
        /(pinggang|samping|torso)/i.test(insight.diagnosisSummary) &&
        /peregangan|regang/i.test(insight.isotemporalActionPlan);
      if (!mentionsSideStretch) {
        insight.diagnosisSummary = `Ketegangan di area pinggang atau samping tubuh wajar terjadi saat duduk statis${sitsInfo}. Peregangan samping membantu melancarkan aliran darah tulang belakang.`;
        insight.isotemporalActionPlan =
          "Lakukan Peregangan Samping Tubuh (Side Trunk Stretch) di Active Break Workstation & Jeda selama 3 repetisi untuk merilekskan otot pinggang dan torso.";
      }
    } else if (/\b(lengan|tangan\s+(?:pegal|kaku|capek)|pergelangan|badan\s+(?:kaku|pegal|capek)|duduk\s+(?:kelamaan|lama)|pegel|pegal|kaku)\b/i.test(notesLower)) {
      const mentionsOverhead =
        /peregangan|tangan\s+ke\s+atas|active\s*break/i.test(insight.isotemporalActionPlan);
      if (!mentionsOverhead) {
        insight.diagnosisSummary = `Tubuh yang terasa pegal atau kaku menandakan otot atas butuh peregangan dan aliran darah baru${sitsInfo}.`;
        insight.isotemporalActionPlan =
          "Lakukan Peregangan Tangan ke Atas (Overhead Arm Stretch) di Active Break Workstation & Jeda selama 3 repetisi untuk menyegarkan lengan, bahu, dan tubuh bagian atas.";
      }
    } else if (/\b(mata\s+(?:lelah|perih|kering|berair|buram|silau)|pusing\s+layar)\b/i.test(notesLower)) {
      const mentionsEye = /20-20-20|istirahat\s+mata|jeda\s+mata/i.test(insight.isotemporalActionPlan);
      if (!mentionsEye) {
        insight.diagnosisSummary = `Mata yang terasa lelah atau perih menandakan paparan layar sudah terlalu intens${sitsInfo}.`;
        insight.isotemporalActionPlan =
          "Buka Mode Fokus & Relaksasi lalu istirahatkan mata dengan aturan 20-20-20 (tatap objek 6 meter selama 20 detik) dan kurangi kecerahan layar.";
      }
    }
  }

  recordAiCallMetric({
    userId,
    source,
    latencyMs: Date.now() - reqStart,
    queuedWaitMs: clinicalQueueMeta.queuedWaitMs,
    queuePosition: clinicalQueueMeta.queuePosition,
    fallbackUsed: isClinicalFallback,
    crisisBypass: source === "CRISIS_SAFETY_BYPASS",
  });

  const saved = await prisma.aiCoachingInsight.create({
    data: {
      userId,
      dominantMediator: insight.dominantMediator,
      diagnosisSummary: insight.diagnosisSummary,
      isotemporalActionPlan: insight.isotemporalActionPlan,
      recommendedMetsToday: insight.recommendedMetsToday,
      scientificCitationNote: insight.scientificCitationNote,
    },
  });

  if (source === "CRISIS_SAFETY_BYPASS") {
    const { recommendedMetsToday: _omit, ...rest } = saved;
    sendSuccess(
      res,
      { ...rest, generationSource: source, model, escalationFlag, fallbackUsed: false },
      201
    );
    return;
  }

  const { isLateNight } = getSystemJakartaTime(saved.createdAt);
  const mediatorKey = escalationFlag
    ? "ESCALATION"
    : (insight.dominantMediator as string);

  // POIN 2: Jangan tampilkan opsi yang sama dengan rekomendasi. Tampilkan hanya alternatif.
  // Jika alternatif kurang dari 2, jangan tampilkan daftar sama sekali.
  const alternatives = getAlternativeMovementOptions(
    insight.isotemporalActionPlan,
    mediatorKey,
    isLateNight
  );
  const movementOptionsShown = alternatives.length >= 2 ? alternatives : [];

  if (movementOptionsShown.length > 0) {
    userRecentMovementOptionsCache.set(userId, {
      insightId: saved.id,
      createdAt: saved.createdAt,
      options: movementOptionsShown,
    });
  } else {
    userRecentMovementOptionsCache.delete(userId);
  }

  const httpStatus =
    resolvedFallbackReason === "AI_QUEUE_FULL" ||
    resolvedFallbackReason === "HF_429" ||
    resolvedFallbackReason === "CIRCUIT_OPEN"
      ? 200
      : 201;

  sendSuccess(
    res,
    {
      ...saved,
      generationSource: source,
      model,
      escalationFlag,
      fallbackUsed: isClinicalFallback,
      ...(resolvedFallbackReason ? { fallbackReason: resolvedFallbackReason } : {}),
      movementOptions: movementOptionsShown.length > 0 ? movementOptionsShown : undefined,
      movementOptionsShown,
    },
    httpStatus
  );
});

aiCoachRouter.get("/latest", requireAuth, async (req: AuthenticatedRequest, res) => {
  const latest = await prisma.aiCoachingInsight.findFirst({
    where: { userId: req.user!.sub },
    orderBy: { createdAt: "desc" },
  });

  if (!latest) {
    throw new AppError(404, "NOT_FOUND", "Belum ada insight AI Coach yang dibuat.");
  }
  sendSuccess(res, latest);
});

aiCoachRouter.patch("/:id/complete", requireAuth, async (req: AuthenticatedRequest, res) => {
  const userId = req.user!.sub;
  const insightId = String(req.params.id);

  const existing = await prisma.aiCoachingInsight.findFirst({
    where: { id: insightId, userId },
  });
  if (!existing) {
    throw new AppError(404, "NOT_FOUND", "Insight AI Coach tidak ditemukan.");
  }

  const updated = await prisma.aiCoachingInsight.update({
    where: { id: existing.id },
    data: { isCompleted: true },
  });

  if (!existing.isCompleted) {
    await prisma.user.update({
      where: { id: userId },
      data: { xpPoints: { increment: 50 } },
    });
  }

  sendSuccess(res, updated);
});

