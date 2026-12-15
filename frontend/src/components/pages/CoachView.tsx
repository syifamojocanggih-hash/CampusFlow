import React, { useState, useEffect, useRef } from "react";
import {
  Heart,
  BookOpen,
  Monitor,
  Moon,
  ShieldCheck,
  ArrowRight,
  ArrowLeft,
  Clock,
  Sparkles,
  RotateCcw,
  Trash2,
  Plus,
  PanelLeft,
  MessageSquare,
  X,
} from "lucide-react";
import { getZonedDateParts } from "../../../../shared/date/localDate.ts";
import { api } from "@/lib/api";
import { screenTimeTracker } from "@/utils/screenTimeTracker";
import { useAutoSleep } from "@/utils/autoSleepTracker";
import { getUserScopedKey } from "@/utils/userScopedStorage";
import type { ActiveBreakStretchType } from "@/utils/poseHeuristics";

export interface CoachGuidancePayload {
  title: string;
  summary: string;
  steps: string[];
}

interface CoachViewProps {
  onNavigateToFocus?: () => void;
  onNavigateToActivity?: (subTab?: "pedometer" | "checkin", guidance?: CoachGuidancePayload) => void;
  onNavigateToVision?: (presetStretch?: ActiveBreakStretchType) => void;
  onStartPanicRelief?: () => void;
}

export interface CoachActionRoute {
  target: "activity" | "vision" | "focus";
  subTab?: "pedometer" | "checkin";
  presetStretch?: ActiveBreakStretchType;
  label: string;
}

/**
 * Memetakan rekomendasi kegiatan dari AI Coach ke fitur tujuan yang sesuai:
 * - Jalan/kardio ringan -> Pedometer & Aktivitas HP
 * - Peregangan leher/bahu/punggung/torso -> VisionGuard Active Break (dengan preset gerakan sesuai)
 * - Pernapasan/relaksasi/fokus -> Mode Fokus
 */
export function inferCoachActionRoute(text: string, userContextText = ""): CoachActionRoute | null {
  if (!text || /healing119\.id|hotline\s*119/i.test(text)) {
    return null;
  }

  const fullContext = `${userContextText} ${text}`.trim();

  if (
    (/\b(?:kepala|leher|tengkuk|neck|trapezius|cervical)\b/i.test(text) &&
      /\b(?:peregangan|regang|stretch|miring|putar|rileks|gerakan|latihan|sakit|tegang|kaku|pegal|nyeri)\b/i.test(
        text
      )) ||
    /\b(?:leher|tengkuk|cervical|trapezius|kepala\s+(?:tegang|kaku|berat|pusing))\b/i.test(
      userContextText
    )
  ) {
    return {
      target: "vision",
      presetStretch: "NECK_LATERAL_STRETCH",
      label: "Mulai Peregangan Leher di Vision AI",
    };
  }

  if (
    (/\b(?:bahu|dada|punggung|skapula|belikat|pundak|bungkuk)\b/i.test(text) &&
      /\b(?:peregangan|regang|stretch|buka|tarik|gerakan|latihan|sakit|tegang|kaku|pegal|nyeri)\b/i.test(
        text
      )) ||
    /\b(?:bahu|pundak|dada|punggung|belikat|skapula|bungkuk)\b/i.test(userContextText)
  ) {
    return {
      target: "vision",
      presetStretch: "CHEST_OPENER_W_STRETCH",
      label: "Mulai Peregangan Bahu & Dada di Vision AI",
    };
  }

  if (
    /\b(?:samping\s+tubuh|torso|side\s+bend|side\s+trunk|pinggang|punggung\s+bawah|rusuk)\b/i.test(
      fullContext
    )
  ) {
    return {
      target: "vision",
      presetStretch: "SIDE_TRUNK_STRETCH",
      label: "Mulai Peregangan Samping di Vision AI",
    };
  }

  if (
    /\b(?:tangan\s+ke\s+atas|overhead\s+(?:arm\s+)?stretch|lengan|pergelangan|badan\s+(?:kaku|pegal|capek)|duduk\s+(?:kelamaan|lama)|pegel|pegal|kaku)\b/i.test(
      fullContext
    )
  ) {
    return {
      target: "vision",
      presetStretch: "OVERHEAD_STRETCH",
      label: "Mulai Peregangan Atas di Vision AI",
    };
  }

  if (
    /\b(?:mata\s+(?:lelah|perih|kering|berair|buram)|20-20-20|istirahat\s+mata|pernapasan|latihan\s+napas|relaksasi|pomodoro|mode\s+fokus|susah\s+fokus)\b/i.test(
      fullContext
    )
  ) {
    return {
      target: "focus",
      label: "Buka Mode Fokus & Relaksasi",
    };
  }

  if (
    /\b(?:jalan\s+(?:santai|cepat|sore|pagi|kaki|keliling|ringan)|naik[\s-]turun\s+tangga|lari\s+ringan|pedometer|langkah)\b/i.test(
      text
    )
  ) {
    return {
      target: "activity",
      subTab: "pedometer",
      label: "Buka Pedometer & Aktivitas HP",
    };
  }

  if (/\b(?:peregangan|stretching|stretch|active\s*break|jeda\s*aktif|berdiri\s+dan\s+gerak)\b/i.test(text)) {
    return {
      target: "vision",
      presetStretch: "OVERHEAD_STRETCH",
      label: "Mulai Active Break di Vision AI",
    };
  }

  if (/\b(?:pernapasan|latihan\s+napas|relaksasi|pomodoro|mode\s+fokus|20-20-20|istirahat\s+mata)\b/i.test(text)) {
    return {
      target: "focus",
      label: "Buka Mode Fokus & Relaksasi",
    };
  }

  return null;
}

interface ChatMessage {
  id: string;
  sender: "coach" | "user";
  text: string;
  recommendedMetsToday?: number;
  scientificCitationNote?: string;
  movementOptions?: string[];
  clarificationOptions?: Array<{ id: string; label: string }>;
  guidance?: string[];
  escalationFlag?: boolean;
}

interface RecommendationItem {
  id: string;
  icon: React.ReactNode;
  prompt: string;
}

const CHAT_RECOMMENDATIONS: RecommendationItem[] = [
  {
    id: "rec-1",
    icon: <BookOpen className="w-4 h-4 text-[#2F3A2E]" />,
    prompt: "Saya ingin bantuan terkait tugas dan beban kuliah",
  },
  {
    id: "rec-2",
    icon: <Clock className="w-4 h-4 text-[#2F3A2E]" />,
    prompt: "Saya ingin mengatur jadwal belajar dan istirahat seimbang",
  },
  {
    id: "rec-3",
    icon: <Monitor className="w-4 h-4 text-[#2F3A2E]" />,
    prompt: "Saya butuh saran peregangan leher dan mata lelah",
  },
  {
    id: "rec-4",
    icon: <Moon className="w-4 h-4 text-[#2F3A2E]" />,
    prompt: "Saya ingin memulihkan kualitas tidur malam ini",
  },
  {
    id: "rec-5",
    icon: <Sparkles className="w-4 h-4 text-[#2F3A2E]" />,
    prompt: "Saya butuh saran untuk menenangkan pikiran saat stres",
  },
];

interface CoachChatSession {
  id: string;
  title: string;
  updatedAt: string;
  messages: ChatMessage[];
}

const COACH_SESSIONS_STORAGE_KEY = "campusflow_coach_chat_history_v1";
const COACH_ACTIVE_SESSION_KEY = "campusflow_coach_active_session_v1";
const MAX_SAVED_SESSIONS = 20;

const getCoachSessionsKey = () => getUserScopedKey(COACH_SESSIONS_STORAGE_KEY);
const getCoachActiveSessionKey = () => getUserScopedKey(COACH_ACTIVE_SESSION_KEY);

function loadStoredSessions(): CoachChatSession[] {
  try {
    const raw = localStorage.getItem(getCoachSessionsKey());
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CoachChatSession[]) : [];
  } catch {
    return [];
  }
}

function saveStoredSessions(sessions: CoachChatSession[]): void {
  try {
    localStorage.setItem(
      getCoachSessionsKey(),
      JSON.stringify(sessions.slice(0, MAX_SAVED_SESSIONS))
    );
  } catch {
    // Ignore storage quota errors
  }
}

function createSessionId(): string {
  return `session-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function deriveSessionTitle(msgs: ChatMessage[]): string {
  const firstUser = msgs.find((m) => m.sender === "user")?.text.trim();
  if (!firstUser) return "Obrolan AI Coach";
  return firstUser.length > 48 ? `${firstUser.slice(0, 48)}...` : firstUser;
}

function formatSessionDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const months = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  const p = getZonedDateParts(d);
  const hh = String(p.hour).padStart(2, "0");
  const mm = String(p.minute).padStart(2, "0");
  return `${p.day} ${months[p.month - 1]} · ${hh}.${mm}`;
}

function renderInlineBold(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={i} className="font-bold text-[#1D251C]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={i}>{part.replace(/\*\*/g, "")}</React.Fragment>;
  });
}

function renderCoachFormattedText(rawText: string): React.ReactNode {
  // Rapikan item bernomor yang menempel di satu baris (mis. "... hari ini: 1. **Judul:** ... 2. **Judul:** ...")
  const normalized = rawText
    .replace(/\r\n/g, "\n")
    .replace(/([:.!?])\s+(\d+\.\s+)/g, "$1\n$2")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const blocks = normalized.split(/\n+/);
  return (
    <div className="space-y-2 leading-relaxed">
      {blocks.map((block, idx) => {
        const trimmed = block.trim();
        if (!trimmed) return null;
        const isNumberedItem = /^\d+\.\s+/.test(trimmed);
        return (
          <p
            key={idx}
            className={isNumberedItem ? "pl-3 border-l-2 border-[#CFD8C4] py-0.5" : ""}
          >
            {renderInlineBold(trimmed)}
          </p>
        );
      })}
    </div>
  );
}

// In-memory cache preserves active chat & in-flight AI requests across in-app tab switches;
// full page refresh starts on the default welcome screen while keeping all chats in localStorage history.
let cachedCoachMessages: ChatMessage[] = [];
let cachedIsFullChatMode = false;
let cachedActiveSessionId: string | null = null;
let cachedIsTyping = false;
let cachedTypingStartedAt: number | null = null;
const coachListeners = new Set<() => void>();

function notifyCoachListeners(): void {
  for (const listener of coachListeners) {
    listener();
  }
}

function persistAndCacheCoachMessages(sessionId: string, nextMessages: ChatMessage[]): void {
  if (cachedActiveSessionId === sessionId || !cachedActiveSessionId) {
    cachedCoachMessages = nextMessages;
    cachedActiveSessionId = sessionId;
  }
  if (nextMessages.length > 0) {
    try {
      localStorage.setItem(getCoachActiveSessionKey(), sessionId);
    } catch {
      // Ignore
    }
    const existing = loadStoredSessions();
    const updatedSession: CoachChatSession = {
      id: sessionId,
      title: deriveSessionTitle(nextMessages),
      updatedAt: new Date().toISOString(),
      messages: nextMessages,
    };
    const nextSessions = [
      updatedSession,
      ...existing.filter((s) => s.id !== sessionId),
    ].slice(0, MAX_SAVED_SESSIONS);
    saveStoredSessions(nextSessions);
  }
  notifyCoachListeners();
}

export function resetCoachChatSession(): void {
  cachedCoachMessages = [];
  cachedIsFullChatMode = false;
  cachedActiveSessionId = null;
  cachedIsTyping = false;
  cachedTypingStartedAt = null;
  try {
    localStorage.removeItem(getCoachActiveSessionKey());
  } catch {
    // Ignore
  }
  notifyCoachListeners();
}

export const CoachView: React.FC<CoachViewProps> = ({
  onNavigateToFocus,
  onNavigateToActivity,
  onNavigateToVision,
}) => {
  const autoSleep = useAutoSleep();
  const [userName, setUserName] = useState<string>("Mahasiswa");
  const [totalSks, setTotalSks] = useState<number>(0);
  const [totalCourses, setTotalCourses] = useState<number>(0);
  const [hasExamWeek, setHasExamWeek] = useState<boolean>(false);
  const [verifiedBreakCount, setVerifiedBreakCount] = useState<number>(0);
  const [todayMvpaMinutes, setTodayMvpaMinutes] = useState<number>(0);
  const [todaySteps, setTodaySteps] = useState<number>(0);
  const [screenHours, setScreenHours] = useState<number>(() =>
    screenTimeTracker.getTodayScreenTimeHours()
  );
  const [inputText, setInputText] = useState<string>("");
  const [isTyping, setIsTyping] = useState<boolean>(() => cachedIsTyping);
  const [isColdStartNotice, setIsColdStartNotice] = useState<boolean>(false);
  const [sessions, setSessions] = useState<CoachChatSession[]>(() => loadStoredSessions());
  const [activeSessionId, setActiveSessionId] = useState<string>(() => {
    if (cachedIsFullChatMode && cachedActiveSessionId) {
      return cachedActiveSessionId;
    }
    return createSessionId();
  });
  const [showHistoryPanel, setShowHistoryPanel] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth >= 768 : true
  );
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem("campusflow_coach_sidebar_width_v1"));
      if (Number.isFinite(saved) && saved >= 200 && saved <= 460) return saved;
    } catch {
      // Ignore
    }
    return 272;
  });
  const [isResizingSidebar, setIsResizingSidebar] = useState<boolean>(false);
  const [isDesktopViewport, setIsDesktopViewport] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth >= 768 : true
  );
  const splitContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onResize = () => setIsDesktopViewport(window.innerWidth >= 768);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    if (!isResizingSidebar) return;
    const onMouseMove = (e: MouseEvent) => {
      const rect = splitContainerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const next = Math.min(460, Math.max(200, Math.round(e.clientX - rect.left)));
      setSidebarWidth(next);
    };
    const onMouseUp = () => {
      setIsResizingSidebar(false);
    };
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [isResizingSidebar]);

  useEffect(() => {
    try {
      localStorage.setItem("campusflow_coach_sidebar_width_v1", String(sidebarWidth));
    } catch {
      // Ignore
    }
  }, [sidebarWidth]);
  const [messages, setMessages] = useState<ChatMessage[]>(() =>
    cachedIsFullChatMode && cachedCoachMessages.length > 0 ? cachedCoachMessages : []
  );
  const [isFullChatMode, setIsFullChatMode] = useState<boolean>(() => cachedIsFullChatMode);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const syncFromCache = () => {
      setIsTyping(cachedIsTyping);
      setSessions(loadStoredSessions());
      if (cachedActiveSessionId) {
        setActiveSessionId(cachedActiveSessionId);
      }
      setIsFullChatMode(cachedIsFullChatMode);
      setMessages(
        cachedIsFullChatMode && cachedCoachMessages.length > 0 ? cachedCoachMessages : []
      );
    };
    coachListeners.add(syncFromCache);
    syncFromCache();
    return () => {
      coachListeners.delete(syncFromCache);
    };
  }, []);

  useEffect(() => {
    cachedCoachMessages = messages;
    cachedActiveSessionId = activeSessionId;
    if (messages.length === 0) return;

    try {
      localStorage.setItem(getCoachActiveSessionKey(), activeSessionId);
    } catch {
      // Ignore
    }

    setSessions((prev) => {
      const nowIso = new Date().toISOString();
      const updatedSession: CoachChatSession = {
        id: activeSessionId,
        title: deriveSessionTitle(messages),
        updatedAt: nowIso,
        messages,
      };
      const others = prev.filter((s) => s.id !== activeSessionId);
      const next = [updatedSession, ...others].slice(0, MAX_SAVED_SESSIONS);
      saveStoredSessions(next);
      return next;
    });
  }, [messages, activeSessionId]);

  useEffect(() => {
    cachedIsFullChatMode = isFullChatMode;
  }, [isFullChatMode]);

  const sessionTimestampLabel = React.useMemo(() => {
    const p = getZonedDateParts(new Date());
    const months = [
      "JANUARI", "FEBRUARI", "MARET", "APRIL", "MEI", "JUNI",
      "JULI", "AGUSTUS", "SEPTEMBER", "OKTOBER", "NOVEMBER", "DESEMBER",
    ];
    const hh = String(p.hour).padStart(2, "0");
    const mm = String(p.minute).padStart(2, "0");
    return `${p.day} ${months[p.month - 1]} · ${hh}.${mm}`;
  }, []);

  const handleResetSession = () => {
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = null;
    }
    resetCoachChatSession();
    setActiveSessionId(createSessionId());
    setMessages([]);
    setIsFullChatMode(false);
    setShowHistoryPanel(false);
    setInputText("");
    setIsTyping(false);
  };

  const handleSelectHistorySession = (session: CoachChatSession) => {
    setActiveSessionId(session.id);
    setMessages(session.messages);
    setIsFullChatMode(true);
    setShowHistoryPanel(false);
    try {
      localStorage.setItem(getCoachActiveSessionKey(), session.id);
    } catch {
      // Ignore
    }
  };

  const handleDeleteHistorySession = (sessionId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSessions((prev) => {
      const next = prev.filter((s) => s.id !== sessionId);
      saveStoredSessions(next);
      return next;
    });
    if (sessionId === activeSessionId) {
      handleResetSession();
    }
  };

  useEffect(() => {
    return () => {
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    api
      .getDailySummary()
      .then((res) => {
        const d = res?.data;
        if (!d) return;
        if (d.user?.name) {
          setUserName(d.user.name.split(" ")[0]);
        }
        if (typeof d.activeBreaks?.verifiedCount === "number") {
          setVerifiedBreakCount(d.activeBreaks.verifiedCount);
        }
        if (typeof d.activity?.mvpaMinutes === "number") {
          setTodayMvpaMinutes(d.activity.mvpaMinutes);
        }
        if (typeof d.activity?.steps === "number") {
          setTodaySteps(d.activity.steps);
        }
        if (typeof d.burnout?.totalScreenTimeMins === "number" && d.burnout.totalScreenTimeMins > 0) {
          const dbHours = Number((d.burnout.totalScreenTimeMins / 60).toFixed(2));
          setScreenHours((prev) => Math.max(prev, dbHours));
        }
      })
      .catch(() => { });

    api
      .getAcademicSchedules()
      .then((res) => {
        const list = Array.isArray(res.data) ? res.data : [];
        setTotalCourses(list.length);
        setTotalSks(list.reduce((sum, s) => sum + (Number(s.creditHours) || 0), 0));
        setHasExamWeek(list.some((s) => Boolean(s.isExamWeek)));
      })
      .catch(() => { });

    setScreenHours(screenTimeTracker.getTodayScreenTimeHours());
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isTyping]);

  useEffect(() => {
    if (!isTyping) {
      setIsColdStartNotice(false);
      return;
    }
    const elapsed = cachedTypingStartedAt ? Date.now() - cachedTypingStartedAt : 0;
    const remaining = Math.max(0, 3500 - elapsed);
    const timer = setTimeout(() => {
      setIsColdStartNotice(true);
    }, remaining);
    return () => clearTimeout(timer);
  }, [isTyping]);

  const sendMessageToBackendCoach = async (
    promptText: string,
    extraOptions?: { clarificationChoice?: string; movementChoice?: string }
  ) => {
    if (cachedIsTyping || isTyping) return;
    setInputText("");

    // Jika pesan dikirim dari layar default (!isFullChatMode) saat sesi sebelumnya masih ada,
    // mulai sesi obrolan baru agar tidak menumpuk ke riwayat obrolan lama.
    const startingFreshSession = !isFullChatMode && messages.length > 0;
    const targetSessionId = startingFreshSession ? createSessionId() : activeSessionId;
    if (startingFreshSession) {
      setActiveSessionId(targetSessionId);
    }

    const baseMessages = startingFreshSession ? [] : messages;
    const recentHistory = baseMessages.slice(-6).map((m) => ({
      role: m.sender === "coach" ? ("assistant" as const) : ("user" as const),
      text: m.text.slice(0, 1500),
    }));

    const newMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      sender: "user",
      text: promptText,
    };

    const nextUserMessages = [...baseMessages, newMsg];
    const fallbackSnapshot = {
      totalSks,
      totalCourses,
      sleepHours: autoSleep.sleepHours,
      bedTime: autoSleep.bedTime,
      wakeTime: autoSleep.wakeTime,
    };

    cachedIsFullChatMode = true;
    cachedActiveSessionId = targetSessionId;
    cachedIsTyping = true;
    cachedTypingStartedAt = Date.now();
    persistAndCacheCoachMessages(targetSessionId, nextUserMessages);

    try {
      const payload = extraOptions?.movementChoice
        ? { movementChoice: extraOptions.movementChoice }
        : extraOptions?.clarificationChoice
          ? { clarificationChoice: extraOptions.clarificationChoice }
          : { notes: promptText, chatHistory: recentHistory };

      const res = await api.generateAiCoachInsight(payload);
      const data = res?.data;
      let reply = "";
      let clarificationOptions: Array<{ id: string; label: string }> | undefined;

      if (data?.clarification?.question) {
        reply = data.clarification.question;
        clarificationOptions = data.clarification.options;
      } else if (data?.diagnosisSummary || data?.isotemporalActionPlan) {
        const parts = [data.diagnosisSummary, data.isotemporalActionPlan].filter(Boolean);
        reply = parts.join("\n\n");
      }

      if (!reply.trim()) {
        throw new Error("Empty coach reply");
      }

      const coachMsg: ChatMessage = {
        id: data?.id || `coach-${Date.now()}`,
        sender: "coach",
        text: reply,
        recommendedMetsToday:
          typeof data?.recommendedMetsToday === "number" && data.recommendedMetsToday > 0
            ? data.recommendedMetsToday
            : undefined,
        scientificCitationNote:
          data?.scientificCitationNote &&
            !/di luar cakupan/i.test(data.scientificCitationNote) &&
            !/protokol keselamatan/i.test(data.scientificCitationNote)
            ? data.scientificCitationNote
            : undefined,
        movementOptions:
          Array.isArray(data?.movementOptions) && data.movementOptions.length > 0
            ? data.movementOptions
            : undefined,
        clarificationOptions,
        guidance:
          Array.isArray(data?.guidance) && data.guidance.length > 0 ? data.guidance : undefined,
        escalationFlag: Boolean(data?.escalationFlag),
      };

      persistAndCacheCoachMessages(targetSessionId, [...nextUserMessages, coachMsg]);
    } catch (err: unknown) {
      const apiErr = err as Error & { status?: number; code?: string };
      if (
        apiErr?.status === 429 ||
        apiErr?.status === 400 ||
        apiErr?.code === "RATE_LIMITED" ||
        apiErr?.code === "VALIDATION_ERROR" ||
        apiErr?.code === "AI_QUEUE_FULL"
      ) {
        const limitMsg: ChatMessage = {
          id: `coach-limit-${Date.now()}`,
          sender: "coach",
          text:
            apiErr.message ||
            "Permintaan AI Coach sedang dibatasi sementara. Coba lagi beberapa saat lagi.",
        };
        persistAndCacheCoachMessages(targetSessionId, [...nextUserMessages, limitMsg]);
        return;
      }

      let fallbackReply =
        "Aku mendengarkanmu. Bernapaslah perlahan sejenak. Kamu sudah berjuang sebaik mungkin hari ini, dan tidak apa-apa untuk beristirahat sebentar.";
      const lower = promptText.toLowerCase();
      if (lower.includes("beban kuliah") || lower.includes("tugas") || lower.includes("ujian")) {
        fallbackReply = `Dengan beban aktif ${fallbackSnapshot.totalSks} SKS (${fallbackSnapshot.totalCourses} mata kuliah), strategi terbaik adalah memecah tugas menjadi sesi mikro 25 menit diikuti jeda aktif 2 menit agar beban kognitif tetap terkendali.`;
      } else if (lower.includes("peregangan") || lower.includes("mata lelah") || lower.includes("leher")) {
        fallbackReply =
          "Mari lakukan 3 langkah cepat: (1) Aturan 20-20-20: tatap titik berjarak 6 meter selama 20 detik. (2) Tarik bahu ke atas lalu putar ke belakang 5 kali. (3) Buka menu Workstation & Jeda dan klik Active Break untuk memandu sesi peregangan 2 menit.";
      } else if (lower.includes("tidur") || lower.includes("lelah") || lower.includes("capek")) {
        fallbackReply = `Tidur terdeteksimu saat ini ${fallbackSnapshot.sleepHours} jam (${fallbackSnapshot.bedTime}–${fallbackSnapshot.wakeTime}). Redupkan layar 30 menit sebelum tidur dan lakukan teknik pernapasan 4-7-8 untuk memulihkan sistem saraf.`;
      }

      const fallbackMsg: ChatMessage = {
        id: `coach-${Date.now()}`,
        sender: "coach",
        text: fallbackReply,
      };
      persistAndCacheCoachMessages(targetSessionId, [...nextUserMessages, fallbackMsg]);
    } finally {
      cachedIsTyping = false;
      cachedTypingStartedAt = null;
      notifyCoachListeners();
    }
  };

  const handleSendQuickPrompt = (promptText: string) => {
    void sendMessageToBackendCoach(promptText);
  };

  const handleSendMessage = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim() || isTyping) return;
    void sendMessageToBackendCoach(inputText.trim());
  };

  const isChatting = isFullChatMode && messages.length > 0;

  return (
    <div className="w-full space-y-6 pb-12 font-sans">
      {/* ========================================================
          1. TOP PAGE HEADER
          ======================================================== */}
      <div>
        <h1 className="font-heading font-extrabold text-3xl sm:text-4xl text-[#2F3A2E] tracking-tight">
          Kamu tidak sendirian.
        </h1>
        <p className="text-sm text-[#636B60] mt-2">
          Kenali kebutuhan tubuh dan pikiranmu bersama Wellbeing AI Coach.
        </p>
      </div>

      {/* ========================================================
          2. DYNAMIC LAYOUT: 2 COLUMNS BY DEFAULT, FULL-WIDTH LEFT-ALIGNED WHEN CHATTING
          ======================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* --------------------------------------------------------
            LEFT COLUMN (3 Cards — Hidden automatically while chatting)
            -------------------------------------------------------- */}
        {!isChatting && (
          <div className="order-2 lg:order-1 lg:col-span-4 space-y-5">
            {/* CARD 1: Cerita tubuhmu hari ini */}
            <div className="bg-white rounded-[1.75rem] p-6 shadow-xs border border-[#E8DDCF] space-y-5">
              <h2 className="font-heading font-extrabold text-base sm:text-lg text-[#2F3A2E]">
                Cerita tubuhmu hari ini
              </h2>

              <div className="space-y-4">
                {/* Item 1: Beban kuliah */}
                <div className="flex items-center gap-3.5">
                  <div className="w-12 h-12 rounded-2xl bg-[#CFD8C4] border border-[#BCC8AE] text-[#2F3A2E] flex items-center justify-center shrink-0 shadow-2xs">
                    <BookOpen className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="font-bold text-sm text-[#2F3A2E] leading-tight">Beban kuliah</p>
                    <p className="text-xs text-[#636B60] mt-0.5">
                      {totalSks} SKS ({totalCourses} Matkul) &middot;{" "}
                      {hasExamWeek ? "Pekan ujian" : "Perkuliahan aktif"}
                    </p>
                  </div>
                </div>

                {/* Item 2: Paparan layar */}
                <div className="flex items-center gap-3.5">
                  <div className="w-12 h-12 rounded-2xl bg-[#CFD8C4] border border-[#BCC8AE] text-[#2F3A2E] flex items-center justify-center shrink-0 shadow-2xs">
                    <Monitor className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="font-bold text-sm text-[#2F3A2E] leading-tight">Paparan layar</p>
                    <p className="text-xs text-[#636B60] mt-0.5">
                      {screenHours} jam &middot; {screenHours > 8 ? "Butuh jeda aktif" : "Batas aman"}
                    </p>
                  </div>
                </div>

                {/* Item 3: Pemulihan tidur */}
                <div className="flex items-center gap-3.5">
                  <div className="w-12 h-12 rounded-2xl bg-[#CFD8C4] border border-[#BCC8AE] text-[#2F3A2E] flex items-center justify-center shrink-0 shadow-2xs">
                    <Moon className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="font-bold text-sm text-[#2F3A2E] leading-tight">Pemulihan tidur</p>
                    <p className="text-xs text-[#636B60] mt-0.5">
                      {autoSleep.sleepHours} jam dari target 8 jam ({autoSleep.bedTime}&ndash;{autoSleep.wakeTime})
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* CARD 2: Sedikit lebih baik, hari ini. */}
            <div className="bg-white rounded-[1.75rem] p-6 shadow-xs border border-[#E8DDCF] space-y-5">
              <h2 className="font-heading font-extrabold text-base sm:text-lg text-[#2F3A2E]">
                Sedikit lebih baik, hari ini.
              </h2>

              <div className="space-y-4">
                {/* Step 01: Active Break Recommendation (Dynamic) */}
                <div className="flex items-start gap-3.5">
                  <div className="w-9 h-9 rounded-full bg-[#CFD8C4] border border-[#BCC8AE] text-[#2F3A2E] font-extrabold text-xs flex items-center justify-center shrink-0 mt-0.5 shadow-2xs">
                    01
                  </div>
                  <div className="min-w-0">
                    <p className="font-bold text-sm text-[#2F3A2E] leading-tight">
                      {verifiedBreakCount >= 2
                        ? "Ritme jeda aktif terjaga"
                        : `Ambil ${2 - verifiedBreakCount} jeda aktif lagi`}
                    </p>
                    <p className="text-xs text-[#636B60] mt-0.5 leading-relaxed">
                      {verifiedBreakCount >= 2
                        ? `${verifiedBreakCount} sesi peregangan terverifikasi hari ini.`
                        : "Peregangan singkat 2 menit di sela tugas kuliah."}
                    </p>
                  </div>
                </div>

                {/* Step 02: Movement / Screen Time Recommendation (Dynamic) */}
                <div className="flex items-start gap-3.5">
                  <div className="w-9 h-9 rounded-full bg-[#CFD8C4] border border-[#BCC8AE] text-[#2F3A2E] font-extrabold text-xs flex items-center justify-center shrink-0 mt-0.5 shadow-2xs">
                    02
                  </div>
                  <div className="min-w-0">
                    <p className="font-bold text-sm text-[#2F3A2E] leading-tight">
                      {todayMvpaMinutes >= 20 || todaySteps >= 3000
                        ? "Target gerak harian tercapai"
                        : screenHours > 6
                          ? "Jauhkan layar & jalan 20 menit"
                          : "Jalan santai 20 menit"}
                    </p>
                    <p className="text-xs text-[#636B60] mt-0.5 leading-relaxed">
                      {todayMvpaMinutes >= 20 || todaySteps >= 3000
                        ? `Tercatat ${todaySteps.toLocaleString("id-ID")} langkah (${todayMvpaMinutes} menit aktif).`
                        : "Bergerak tanpa melihat layar untuk segarkan fokus."}
                    </p>
                  </div>
                </div>

                {/* Step 03: Sleep Recommendation (Dynamic) */}
                <div className="flex items-start gap-3.5">
                  <div className="w-9 h-9 rounded-full bg-[#CFD8C4] border border-[#BCC8AE] text-[#2F3A2E] font-extrabold text-xs flex items-center justify-center shrink-0 mt-0.5 shadow-2xs">
                    03
                  </div>
                  <div className="min-w-0">
                    <p className="font-bold text-sm text-[#2F3A2E] leading-tight">
                      {autoSleep.sleepHours >= 7.5 ? "Pertahankan jam tidurmu" : "Tidur lebih awal malam ini"}
                    </p>
                    <p className="text-xs text-[#636B60] mt-0.5 leading-relaxed">
                      {autoSleep.sleepHours >= 7.5
                        ? `Durasi tidurmu ${autoSleep.sleepHours} jam — sudah di zona pemulihan ideal.`
                        : `Tambah ${Math.max(0.5, Number((8 - autoSleep.sleepHours).toFixed(1)))} jam lagi untuk capai target 8 jam.`}
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* CARD 3: Ruang aman untuk bercerita */}
            <div className="bg-[#CFD8C4] rounded-[1.75rem] p-6 border border-[#BCC8AE] space-y-2">
              <div className="w-7 h-7 flex items-center justify-center text-[#2F3A2E]">
                <ShieldCheck className="w-6 h-6 stroke-[2]" />
              </div>
              <h3 className="font-heading font-extrabold text-sm text-[#2F3A2E] pt-0.5">
                Ruang aman untuk bercerita
              </h3>
              <p className="text-xs text-[#2F3A2E] leading-relaxed">
                AI Coach bukan diagnosis atau pengganti tenaga profesional. Saat butuh, bantuan manusia
                selalu penting.
              </p>
            </div>
          </div>
        )}

        {/* --------------------------------------------------------
            CHAT PANEL (8 cols default, full 12 cols flush-left when chatting)
            -------------------------------------------------------- */}
        <div
          className={`order-1 lg:order-2 ${isChatting ? "lg:col-span-12" : "lg:col-span-8"
            } w-full bg-white rounded-[1.75rem] shadow-xs border border-[#E8DDCF] overflow-hidden flex flex-col transition-all duration-300`}
        >
          {/* Header Chat Panel (Full Width dari ujung kiri sampai kanan) */}
          <div className="bg-[#CFD8C4] px-4 sm:px-6 py-3.5 sm:py-4 flex flex-wrap items-center justify-between gap-2.5 border-b border-[#BCC8AE]">
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              {isChatting && (
                <button
                  type="button"
                  onClick={() => setShowHistoryPanel((v) => !v)}
                  className={`w-8 h-8 rounded-full flex items-center justify-center shadow-2xs transition-all active:scale-95 cursor-pointer shrink-0 ${showHistoryPanel
                    ? "bg-[#2F3A2E] text-white"
                    : "bg-white/85 hover:bg-white text-[#2F3A2E]"
                    }`}
                  title={showHistoryPanel ? "Sembunyikan sidebar riwayat" : "Tampilkan sidebar riwayat"}
                  aria-label="Toggle sidebar riwayat"
                >
                  <PanelLeft className="w-4 h-4" />
                </button>
              )}
              {isChatting && (
                <button
                  type="button"
                  onClick={() => setIsFullChatMode(false)}
                  className="w-8 h-8 rounded-full bg-white/85 hover:bg-white text-[#2F3A2E] flex items-center justify-center shadow-2xs transition-all active:scale-95 cursor-pointer shrink-0"
                  title="Kembali ke tampilan awal"
                  aria-label="Kembali ke tampilan awal"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
              )}
              <Heart className="w-6 h-6 text-[#2F3A2E] stroke-[2] shrink-0" />
              <div>
                <h3 className="font-heading font-extrabold text-base text-[#2F3A2E] leading-tight">
                  Wellbeing AI Coach
                </h3>
                <p className="text-xs text-[#636B60] mt-0.5">Pendamping ritme sehatmu</p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {!isChatting && messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => setIsFullChatMode(true)}
                  className="px-3.5 py-1.5 rounded-full bg-white/90 hover:bg-white text-xs font-bold text-[#2F3A2E] transition-colors flex items-center gap-1.5 shadow-2xs active:scale-95 cursor-pointer"
                  title="Lanjutkan obrolan sebelumnya"
                >
                  <span>Lanjutkan Chat</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}

              <button
                type="button"
                onClick={handleResetSession}
                className="px-3.5 py-1.5 rounded-full bg-white/90 hover:bg-white text-xs font-bold text-[#2F3A2E] transition-colors flex items-center gap-1.5 shadow-2xs active:scale-95 cursor-pointer"
                title="Mulai obrolan baru"
              >
                <RotateCcw className="w-3.5 h-3.5 text-[#636B60]" />
                <span>Reset</span>
              </button>
            </div>
          </div>

          {/* Body Split: Left Sidebar (hanya saat fase chat) + Resize Handle + Right Chat Area */}
          <div
            ref={splitContainerRef}
            className={`flex-1 flex flex-col md:flex-row min-h-0 ${isResizingSidebar ? "select-none" : ""
              }`}
          >
            {isChatting && showHistoryPanel && (
              <>
                <aside
                  style={isDesktopViewport ? { width: `${sidebarWidth}px` } : undefined}
                  className="w-full md:shrink-0 bg-[#F6F8F3] border-b md:border-b-0 border-[#E8DDCF] flex flex-col max-h-64 md:max-h-[700px]"
                >
                  <div className="p-3.5 border-b border-[#E8DDCF] flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleResetSession}
                      className="flex-1 px-3 py-2 rounded-xl bg-[#CFD8C4] hover:bg-[#BCC8AE] text-xs font-bold text-[#2F3A2E] flex items-center justify-center gap-1.5 cursor-pointer transition-colors shadow-2xs active:scale-[0.98]"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Obrolan Baru</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowHistoryPanel(false)}
                      className="md:hidden p-2 rounded-xl bg-white/80 hover:bg-white text-[#636B60] border border-[#E8DDCF] cursor-pointer"
                      title="Tutup riwayat"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="px-3.5 pt-3 pb-1.5 flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#636B60]">
                      Riwayat Obrolan
                    </span>
                    <span className="text-[11px] font-semibold text-[#636B60]">
                      {sessions.length}
                    </span>
                  </div>

                  <div className="flex-1 overflow-y-auto px-2.5 pb-3 space-y-1">
                    {sessions.length === 0 ? (
                      <p className="text-xs text-[#636B60] px-2 py-4 text-center leading-relaxed">
                        Belum ada riwayat obrolan. Mulai chat untuk menyimpannya otomatis.
                      </p>
                    ) : (
                      sessions.map((session) => {
                        const isActive = session.id === activeSessionId && messages.length > 0;
                        return (
                          <div
                            key={session.id}
                            onClick={() => handleSelectHistorySession(session)}
                            className={`group w-full rounded-xl px-2.5 py-2 flex items-center justify-between gap-2 transition-all cursor-pointer ${isActive
                              ? "bg-[#E2EAD9] text-[#2F3A2E] border border-[#B8C6A9]"
                              : "hover:bg-[#EBF0E4]/80 text-[#2F3A2E] border border-transparent"
                              }`}
                          >
                            <div className="flex items-start gap-2 min-w-0 text-left">
                              <MessageSquare className="w-3.5 h-3.5 text-[#636B60] mt-0.5 shrink-0" />
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-[#2F3A2E] truncate">
                                  {session.title}
                                </p>
                                <p className="text-[10px] text-[#636B60] mt-0.5">
                                  {formatSessionDate(session.updatedAt)} · {session.messages.length} pesan
                                </p>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => handleDeleteHistorySession(session.id, e)}
                              className="p-1 rounded-lg text-[#636B60] md:opacity-0 md:group-hover:opacity-100 hover:text-red-600 hover:bg-red-50 transition-all shrink-0 cursor-pointer"
                              title="Hapus riwayat ini"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </aside>
                <div
                  role="separator"
                  aria-orientation="vertical"
                  title="Tarik untuk ubah lebar riwayat (klik ganda untuk reset)"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setIsResizingSidebar(true);
                  }}
                  onDoubleClick={() => setSidebarWidth(272)}
                  className={`hidden md:block w-1.5 shrink-0 cursor-col-resize transition-colors border-r border-[#E8DDCF] ${isResizingSidebar
                    ? "bg-[#7C9473]/60"
                    : "bg-transparent hover:bg-[#9FB196]/50"
                    }`}
                />
              </>
            )}

            {/* Main Right Chat Column */}
            <div className="flex-1 flex flex-col min-w-0">

              {/* Chat Messages Body */}
              <div
                className={`p-4 sm:p-6 space-y-5 flex-1 overflow-y-auto ${isChatting ? "min-h-[380px] sm:min-h-[460px] max-h-[62dvh] sm:max-h-[640px]" : "max-h-[580px]"
                  }`}
              >
                {!isChatting ? (
                  /* Hero State */
                  <div className="py-8 px-2 sm:px-6 flex flex-col items-center justify-center text-center space-y-5 animate-in fade-in zoom-in-95 duration-200">
                    <div>
                      <h3 className="font-heading font-extrabold text-2xl sm:text-3xl text-[#2F3A2E]">
                        Hai, {userName}! Apa kabar hari ini?
                      </h3>
                      <p className="text-xs sm:text-sm text-[#636B60] mt-1.5 max-w-md mx-auto leading-relaxed">
                        Kenali ritme tubuh dan pikiranmu. Pilih salah satu rekomendasi topik di bawah untuk memulai sesi obrolan sehat:
                      </p>
                    </div>

                    {/* Vertical Stack of Recommendation Cards (Matching Reference Screenshot) */}
                    <div className="w-full max-w-lg space-y-2.5 text-left pt-2">
                      {CHAT_RECOMMENDATIONS.map((rec) => (
                        <button
                          key={rec.id}
                          type="button"
                          onClick={() => handleSendQuickPrompt(rec.prompt)}
                          disabled={isTyping}
                          className="w-full bg-white hover:bg-[#FAF6F0] border border-[#E8DDCF] hover:border-[#BCC8AE] rounded-2xl p-3.5 sm:p-4 flex items-center justify-between gap-3 transition-all shadow-2xs group active:scale-[0.99] disabled:opacity-50 cursor-pointer"
                        >
                          <div className="flex items-center gap-3.5 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-[#CFD8C4] group-hover:bg-[#BCC8AE] text-[#2F3A2E] flex items-center justify-center shrink-0 border border-[#BCC8AE] shadow-2xs transition-colors">
                              {rec.icon}
                            </div>
                            <span className="text-xs sm:text-sm font-semibold text-[#2F3A2E] group-hover:text-black">
                              {rec.prompt}
                            </span>
                          </div>
                          <ArrowRight className="w-4 h-4 text-[#636B60] group-hover:text-[#2F3A2E] shrink-0 transition-colors" />
                        </button>
                      ))}
                    </div>

                    {sessions.length > 0 && (
                      <div className="w-full max-w-lg text-left pt-2 space-y-2">
                        <div className="flex items-center justify-between px-1">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-[#636B60]">
                            Obrolan Terakhir
                          </span>
                          <button
                            type="button"
                            onClick={() => setShowHistoryPanel(true)}
                            className="text-[11px] font-bold text-[#2F3A2E] hover:underline cursor-pointer"
                          >
                            Lihat semua ({sessions.length})
                          </button>
                        </div>
                        <div className="space-y-1.5">
                          {sessions.slice(0, 3).map((session) => (
                            <button
                              key={session.id}
                              type="button"
                              onClick={() => handleSelectHistorySession(session)}
                              className="w-full bg-[#F6F8F3] hover:bg-[#E7ECE0] border border-[#DDE4D4] rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
                            >
                              <span className="text-xs font-semibold text-[#2F3A2E] truncate">
                                {session.title}
                              </span>
                              <span className="text-[11px] text-[#636B60] shrink-0">
                                {formatSessionDate(session.updatedAt)}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    {/* Timestamp Separator */}
                    <div className="text-center">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[#636B60]">
                        {sessionTimestampLabel}
                      </span>
                    </div>

                    {/* Render Messages */}
                    {messages.map((msg, msgIdx) => {
                      const isUser = msg.sender === "user";
                      const isLatestCoachMsg = !isUser && msgIdx === messages.length - 1;
                      return (
                        <div
                          key={msg.id}
                          className={`flex ${isUser ? "justify-end" : "justify-start"} animate-in fade-in duration-200`}
                        >
                          <div
                            className={`text-sm leading-relaxed text-left ${isUser
                              ? "bg-[#CFD8C4]/65 border border-[#BCC8AE] text-[#2F3A2E] rounded-2xl sm:rounded-3xl p-4 max-w-xl shadow-2xs whitespace-pre-line"
                              : "bg-[#FAF6F0] border border-[#E8DDCF] text-[#2F3A2E] rounded-2xl sm:rounded-3xl p-5 max-w-3xl shadow-2xs space-y-3"
                              }`}
                          >
                            {isUser ? (
                              <div className="whitespace-pre-line">
                                {msg.text.replace("Tiara", userName)}
                              </div>
                            ) : (
                              renderCoachFormattedText(msg.text.replace("Tiara", userName))
                            )}

                            {!isUser && msg.guidance && msg.guidance.length > 0 && (
                              <div className="rounded-2xl bg-white/90 border border-[#E8DDCF] p-3.5 space-y-1.5">
                                <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#4C5C4E]">
                                  Langkah Panduan Terstruktur
                                </p>
                                <ol className="list-decimal list-inside space-y-1 text-xs sm:text-[13px] text-[#2F3A2E]">
                                  {msg.guidance.map((step, idx) => (
                                    <li key={idx}>{step}</li>
                                  ))}
                                </ol>
                              </div>
                            )}

                            {!isUser && !msg.escalationFlag && (() => {
                              const prevUserMsg =
                                msgIdx > 0 && messages[msgIdx - 1]?.sender === "user"
                                  ? messages[msgIdx - 1].text
                                  : "";
                              const combinedActionText = [
                                msg.text,
                                ...(msg.guidance ?? []),
                              ].join(" ");
                              const actionRoute = inferCoachActionRoute(combinedActionText, prevUserMsg);
                              if (!actionRoute) return null;
                              const canNavigate =
                                (actionRoute.target === "activity" && Boolean(onNavigateToActivity)) ||
                                (actionRoute.target === "vision" && Boolean(onNavigateToVision)) ||
                                (actionRoute.target === "focus" && Boolean(onNavigateToFocus));
                              if (!canNavigate) return null;

                              const buildActivityGuidance = (): CoachGuidancePayload => {
                                const extractedSteps =
                                  msg.guidance && msg.guidance.length > 0
                                    ? msg.guidance
                                    : msg.text
                                      .split(/\n+/)
                                      .map((line) => line.trim())
                                      .filter((line) => /^\d+\.\s+/.test(line))
                                      .map((line) => line.replace(/^\d+\.\s+/, "").trim());

                                const fallbackSteps = [
                                  "Tekan tombol 'Aktifkan sensor HP' di bawah lalu simpan ponsel di saku atau pegang sambil berjalan.",
                                  "Mulai dengan jalan santai 2–3 menit sebagai pemanasan, lalu lanjutkan dengan tempo stabil 10–15 menit.",
                                  "Akhiri dengan pendinginan 2 menit dan minum air putih agar pemulihan optimal.",
                                ];

                                const firstLine =
                                  msg.text
                                    .split(/\n+/)
                                    .map((l) => l.trim())
                                    .find((l) => l && !/^\d+\.\s+/.test(l)) ?? actionRoute.label;

                                return {
                                  title: firstLine.length > 80 ? `${firstLine.slice(0, 80)}...` : firstLine,
                                  summary: "Ikuti langkah rekomendasi AI Coach sambil menyalakan sensor langkah di bawah.",
                                  steps: extractedSteps.length > 0 ? extractedSteps : fallbackSteps,
                                };
                              };

                              return (
                                <div className="pt-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const guidance = buildActivityGuidance();
                                      const firstCleanStep = (guidance.steps[0] || "")
                                        .replace(/\*\*/g, "")
                                        .trim();
                                      const petMessage =
                                        actionRoute.target === "activity"
                                          ? firstCleanStep
                                            ? `Yuk ikuti arahan AI Coach: ${firstCleanStep.length > 95
                                              ? `${firstCleanStep.slice(0, 95)}...`
                                              : firstCleanStep
                                            }`
                                            : "Yuk ikuti arahan AI Coach sambil nyalakan pedometer!"
                                          : actionRoute.target === "vision"
                                            ? actionRoute.presetStretch === "NECK_LATERAL_STRETCH"
                                              ? "Yuk lakukan Peregangan Leher Samping di Active Break! Gerakannya sudah kupilihkan untukmu."
                                              : actionRoute.presetStretch === "CHEST_OPENER_W_STRETCH"
                                              ? "Yuk buka dada & bahu di Active Break! Gerakannya sudah kupilihkan untukmu."
                                              : actionRoute.presetStretch === "SIDE_TRUNK_STRETCH"
                                              ? "Yuk lakukan Peregangan Samping Tubuh di Active Break! Sudah kupilihkan gerakannya."
                                              : "Ayo kita Peregangan Tangan ke Atas di Active Break! Ikuti gerakan di kamera ya."
                                            : "Yuk mulai sesi fokus & relaksasi! Aku temani di sini sampai waktunya jeda.";

                                      try {
                                        window.dispatchEvent(
                                          new CustomEvent("campusflow:coach-guidance-pet", {
                                            detail: {
                                              target: actionRoute.target,
                                              message: petMessage,
                                            },
                                          })
                                        );
                                      } catch { }

                                      if (actionRoute.target === "activity") {
                                        onNavigateToActivity?.(
                                          actionRoute.subTab ?? "pedometer",
                                          guidance
                                        );
                                      } else if (actionRoute.target === "vision") {
                                        onNavigateToVision?.(actionRoute.presetStretch);
                                      } else {
                                        onNavigateToFocus?.();
                                      }
                                    }}
                                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#2F3A2E] hover:bg-[#3F4E3E] text-white text-xs font-bold transition-all cursor-pointer shadow-2xs"
                                  >
                                    <span>{actionRoute.label}</span>
                                    <ArrowRight className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              );
                            })()}

                            {!isUser && isLatestCoachMsg && msg.clarificationOptions && msg.clarificationOptions.length > 0 && (
                              <div className="pt-1 flex flex-wrap gap-2">
                                {msg.clarificationOptions.map((opt) => (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    disabled={isTyping}
                                    onClick={() =>
                                      void sendMessageToBackendCoach(`${opt.id}. ${opt.label}`, {
                                        clarificationChoice: opt.id,
                                      })
                                    }
                                    className="px-3.5 py-2 rounded-xl bg-white hover:bg-[#CFD8C4]/60 border border-[#DDD0C1] hover:border-[#BCC8AE] text-xs font-bold text-[#2F3A2E] transition-all cursor-pointer disabled:opacity-50"
                                  >
                                    {opt.id}. {opt.label}
                                  </button>
                                ))}
                              </div>
                            )}

                            {!isUser && isLatestCoachMsg && msg.movementOptions && msg.movementOptions.length > 0 && (
                              <div className="pt-1 space-y-1.5">
                                <p className="text-[11px] font-bold text-[#636B60]">
                                  Pilih alternatif gerakan untuk lihat panduan langkahnya:
                                </p>
                                <div className="flex flex-wrap gap-2">
                                  {msg.movementOptions.map((opt, idx) => {
                                    const letter = String.fromCharCode(65 + idx);
                                    return (
                                      <button
                                        key={opt}
                                        type="button"
                                        disabled={isTyping}
                                        onClick={() =>
                                          void sendMessageToBackendCoach(opt, {
                                            movementChoice: letter,
                                          })
                                        }
                                        className="px-3 py-1.5 rounded-full bg-white hover:bg-[#CFD8C4] border border-[#DDD0C1] hover:border-[#BCC8AE] text-xs font-bold text-[#2F3A2E] transition-all cursor-pointer disabled:opacity-50"
                                      >
                                        {letter}. {opt}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                          </div>
                        </div>
                      );
                    })}

                    {/* Typing Indicator (+ pesan cold-start HF Space jika > 3.5 detik) */}
                    {isTyping && (
                      <div className="flex justify-start">
                        <div className="bg-[#FAF6F0] border border-[#E8DDCF] rounded-2xl px-4 py-3 flex items-center gap-2.5 shadow-2xs">
                          <div className="flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-[#746252] animate-pulse" />
                            <span className="w-2 h-2 rounded-full bg-[#746252] animate-pulse delay-150" />
                            <span className="w-2 h-2 rounded-full bg-[#746252] animate-pulse delay-300" />
                          </div>
                          {isColdStartNotice && (
                            <span className="text-xs font-medium text-[#636B60]">
                              AI sedang berpikir...
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                    <div ref={chatEndRef} />
                  </>
                )}
              </div>

              {/* Chat Input Bar */}
              <div className="px-4 sm:px-6 pb-4 sm:pb-6 pt-2 border-t border-[#E8DDCF]">
                <form
                  onSubmit={handleSendMessage}
                  className="flex items-center gap-2 bg-white rounded-full border border-[#E8DDCF] pl-4 sm:pl-5 pr-2 py-2 focus-within:border-[#4A3B2C] transition-colors shadow-2xs"
                >
                  <input
                    type="text"
                    maxLength={500}
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                    placeholder="Ceritakan yang sedang kamu rasakan..."
                    className="flex-1 min-w-0 bg-transparent text-xs sm:text-sm text-[#2F3A2E] placeholder-[#636B60] focus:outline-none"
                  />
                  {inputText.length >= 400 && (
                    <span className="text-[10px] font-semibold text-[#636B60] shrink-0">
                      {inputText.length}/500
                    </span>
                  )}
                  <button
                    type="submit"
                    disabled={!inputText.trim() || isTyping}
                    className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-[#CFD8C4] hover:bg-[#BCC8AE] text-[#2F3A2E] border border-[#BCC8AE] flex items-center justify-center transition-colors active:scale-95 shrink-0 disabled:opacity-40"
                    title="Kirim pesan"
                  >
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>
                <p className="text-[10px] text-[#636B60] text-center mt-2">
                  CampusFlow AI Coach &amp; skor PSS-4 bukan alat diagnosis medis/psikologis dan bukan pengganti tenaga profesional.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
