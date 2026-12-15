import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import {
  X,
  Flame,
  Snowflake,
  Pencil,
  Check,
  RotateCcw,
} from "lucide-react";
import {
  getLocalDateKey,
  getLocalDayOfWeek,
  shiftDateKey,
} from "../../../../shared/date/localDate.ts";
import { api } from "@/lib/api";
import { getUserScopedKey } from "@/utils/userScopedStorage";
import {
  getMimiSvg,
  STAGE_MAP,
  STAGE_NAMES,
  STAGE_STARTS,
  PET_CHATS,
  PetMood,
} from "./mimiSvg";

interface Particle {
  id: number;
  char: string;
  x: number;
  y: number;
  color: string;
}

const STORAGE_KEY = "campusflow_mimi_pet_state";
const POS_KEY = "campusflow_mimi_pos";

interface MimiPetWidgetProps {
  userId?: string | null;
}

function getScopedStorageKey(userId?: string | null): string {
  return userId ? `${STORAGE_KEY}_${userId}` : STORAGE_KEY;
}

interface PersistedPetState {
  streak?: number;
  questsDone?: [boolean, boolean, boolean];
  questsDate?: string;
  streakBoostDate?: string | null;
  todayCountedInBackend?: boolean;
  freeze?: number;
  petName?: string;
}

function readPersistedPetState(storageKey: string): PersistedPetState | null {
  try {
    const saved = localStorage.getItem(storageKey);
    if (!saved) return null;
    return JSON.parse(saved) as PersistedPetState;
  } catch {
    return null;
  }
}

export const MimiPetWidget: React.FC<MimiPetWidgetProps> = ({ userId }) => {
  const storageKey = getScopedStorageKey(userId);
  const initialToday = getLocalDateKey();

  // 1. Persistent Pet State (Terisolasi per userId & tanggal lokal hari ini)
  const [streak, setStreak] = useState<number>(() => {
    const parsed = readPersistedPetState(storageKey);
    return typeof parsed?.streak === "number" ? parsed.streak : 0;
  });

  const [questsDate, setQuestsDate] = useState<string>(() => {
    const parsed = readPersistedPetState(storageKey);
    return parsed?.questsDate === initialToday ? initialToday : initialToday;
  });

  const [questsDone, setQuestsDone] = useState<[boolean, boolean, boolean]>(() => {
    const parsed = readPersistedPetState(storageKey);
    if (
      parsed?.questsDate === initialToday &&
      Array.isArray(parsed.questsDone) &&
      parsed.questsDone.length === 3
    ) {
      return [Boolean(parsed.questsDone[0]), Boolean(parsed.questsDone[1]), Boolean(parsed.questsDone[2])];
    }
    return [false, false, false];
  });

  const [streakBoostDate, setStreakBoostDate] = useState<string | null>(() => {
    const parsed = readPersistedPetState(storageKey);
    return parsed?.streakBoostDate === initialToday ? initialToday : null;
  });

  const [todayCountedInBackend, setTodayCountedInBackend] = useState<boolean>(() => {
    const parsed = readPersistedPetState(storageKey);
    return parsed?.questsDate === initialToday ? Boolean(parsed?.todayCountedInBackend) : false;
  });

  const questsDateRef = useRef<string>(questsDate);
  const streakBoostDateRef = useRef<string | null>(streakBoostDate);
  const questsDoneRef = useRef<[boolean, boolean, boolean]>(questsDone);
  const backendStreakRef = useRef<number>(0);
  const todayCountedInBackendRef = useRef<boolean>(todayCountedInBackend);
  questsDateRef.current = questsDate;
  streakBoostDateRef.current = streakBoostDate;
  questsDoneRef.current = questsDone;
  todayCountedInBackendRef.current = todayCountedInBackend;

  const [autoVerified, setAutoVerified] = useState<[boolean, boolean, boolean]>([false, false, false]);
  const [completedHistoryDates, setCompletedHistoryDates] = useState<Set<string>>(new Set());

  const [freeze, setFreeze] = useState<number>(() => {
    const parsed = readPersistedPetState(storageKey);
    return typeof parsed?.freeze === "number" ? parsed.freeze : 1;
  });

  const [petName, setPetName] = useState<string>(() => {
    const parsed = readPersistedPetState(storageKey);
    if (parsed?.petName && typeof parsed.petName === "string" && parsed.petName.trim()) {
      return parsed.petName.trim().slice(0, 20);
    }
    return "Mimi";
  });

  const [isEditingName, setIsEditingName] = useState<boolean>(false);
  const [tempName, setTempName] = useState<string>("");

  const [isBroken, setIsBroken] = useState<boolean>(false);
  const [note, setNote] = useState<string>("");
  const [mood, setMood] = useState<PetMood | null>(null);
  const [animClass, setAnimClass] = useState<string>("");
  const [particles, setParticles] = useState<Particle[]>([]);

  // 2. UI View State
  const [isOpen, setIsOpen] = useState(false);
  const [isResetConfirmOpen, setIsResetConfirmOpen] = useState(false);
  const [showTooltip, setShowTooltip] = useState(true);
  const [isWalking, setIsWalking] = useState(false);
  const [guidanceBubbleText, setGuidanceBubbleText] = useState<string | null>(null);
  const walkTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 3. Draggable Position State
  const [position, setPosition] = useState<{ x: number; y: number }>(() => {
    try {
      const saved = localStorage.getItem(POS_KEY);
      if (saved) return JSON.parse(saved);
    } catch {}
    // Default position: bottom-right (clears MobileBottomNav on phones)
    const w = typeof window !== "undefined" ? window.innerWidth : 1024;
    const h = typeof window !== "undefined" ? window.innerHeight : 768;
    const bottomOffset = w < 1024 ? 195 : 165;
    return { x: Math.max(16, w - 104), y: Math.max(96, h - bottomOffset) };
  });

  const [isDragging, setIsDragging] = useState(false);
  const dragStartRef = useRef<{ startX: number; startY: number; initX: number; initY: number; moved: boolean }>({
    startX: 0,
    startY: 0,
    initX: 0,
    initY: 0,
    moved: false,
  });

  // Muat ulang state pet saat berganti akun (isolasi antar-user & per tanggal lokal)
  useEffect(() => {
    const todayIso = getLocalDateKey();
    const parsed = readPersistedPetState(storageKey);
    if (parsed) {
      const isSameDay = parsed.questsDate === todayIso;
      setStreak(typeof parsed.streak === "number" ? parsed.streak : 0);
      setQuestsDate(todayIso);
      setQuestsDone(
        isSameDay && Array.isArray(parsed.questsDone) && parsed.questsDone.length === 3
          ? [Boolean(parsed.questsDone[0]), Boolean(parsed.questsDone[1]), Boolean(parsed.questsDone[2])]
          : [false, false, false]
      );
      setStreakBoostDate(parsed.streakBoostDate === todayIso ? todayIso : null);
      setTodayCountedInBackend(isSameDay ? Boolean(parsed.todayCountedInBackend) : false);
      setFreeze(typeof parsed.freeze === "number" ? parsed.freeze : 1);
      setPetName(
        typeof parsed.petName === "string" && parsed.petName.trim()
          ? parsed.petName.trim().slice(0, 20)
          : "Mimi"
      );
    } else {
      setStreak(0);
      setQuestsDate(todayIso);
      setQuestsDone([false, false, false]);
      setStreakBoostDate(null);
      setTodayCountedInBackend(false);
      setFreeze(1);
      setPetName("Mimi");
    }
    setCompletedHistoryDates(new Set());
  }, [storageKey]);

  // Save pet state to localStorage (terisolasi per userId & tanggal lokal)
  useEffect(() => {
    try {
      const payload: PersistedPetState = {
        streak,
        questsDone,
        questsDate,
        streakBoostDate,
        todayCountedInBackend,
        freeze,
        petName,
      };
      localStorage.setItem(storageKey, JSON.stringify(payload));
      window.dispatchEvent(new CustomEvent("campusflow:streak-updated"));
    } catch {}
  }, [storageKey, streak, questsDone, questsDate, streakBoostDate, todayCountedInBackend, freeze, petName]);

  // Save position to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(POS_KEY, JSON.stringify(position));
    } catch {}
  }, [position]);

  // Window resize bounds check
  useEffect(() => {
    const handleResize = () => {
      const bottomPad = window.innerWidth < 1024 ? 190 : 120;
      setPosition((prev) => ({
        x: Math.max(12, Math.min(window.innerWidth - 100, prev.x)),
        y: Math.max(70, Math.min(window.innerHeight - bottomPad, prev.y)),
      }));
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  // Auto-sync missions and streak with backend API & local sensor status
  const syncWithBackend = useCallback(async () => {
    try {
      const todayIso = getLocalDateKey();
      let isBreakComplete = false;
      let isCheckinComplete = false;
      let isMovementComplete = false;
      let hasAnyBackendActivityToday = false;
      let backendStreak: number | null = null;

      // 0. Primary: Fetch unified daily summary from backend MySQL API
      try {
        const dailySummaryRes = await api.getDailySummary();
        const d = dailySummaryRes?.data;
        if (d) {
          if (typeof d.user?.currentStreakDays === "number") {
            backendStreak = d.user.currentStreakDays;
          }
          if ((d.activeBreaks?.verifiedCount ?? 0) > 0 || (d.burnout?.verifiedBreakCount ?? 0) > 0) {
            isBreakComplete = true;
            hasAnyBackendActivityToday = true;
          }
          if (Boolean(d.wellbeing?.checkedInToday)) {
            isCheckinComplete = true;
            hasAnyBackendActivityToday = true;
          }
          if (
            (d.activity?.sessionsCount ?? 0) > 0 ||
            (d.activity?.steps ?? 0) > 0 ||
            (d.activity?.mvpaMinutes ?? 0) > 0
          ) {
            hasAnyBackendActivityToday = true;
          }
          if ((d.activity?.steps ?? 0) >= 3000 || (d.activity?.mvpaMinutes ?? 0) >= 30) {
            isMovementComplete = true;
          }
        }
      } catch {}

      // Fallback: Individual service calls if any mission is still not detected
      const breaksPromise = !isBreakComplete ? api.getTodayActiveBreaks().catch(() => null) : null;
      const breakHistoryPromise = api.getActiveBreakHistory(7).catch(() => null);
      const wellbeingPromise = !isCheckinComplete ? api.getTodayWellbeing().catch(() => null) : null;
      const activitiesPromise = api.getPhysicalActivities(7).catch(() => null);
      const triadPromise = api.getTriadDashboard(7).catch(() => null);

      const [breaksRes, breakHistoryRes, wellbeingRes, activitiesRes, triadRes] = await Promise.all([
        breaksPromise,
        breakHistoryPromise,
        wellbeingPromise,
        activitiesPromise,
        triadPromise,
      ]);

      // 1. Istirahat mata 20-20-20 (Verified Active Breaks >= 1)
      if (!isBreakComplete) {
        const verifiedBreaks = breaksRes?.data?.verifiedCount ?? 0;
        if (verifiedBreaks > 0) hasAnyBackendActivityToday = true;
        let localBreaks = 0;
        try {
          const savedBreaks = localStorage.getItem(getUserScopedKey("campusflow_verified_breaks", userId));
          if (savedBreaks) localBreaks = Number(savedBreaks) || 0;
        } catch {}
        isBreakComplete = verifiedBreaks >= 1 || localBreaks >= 1;
      }

      // 2. Check-in PSS & Relaksasi
      if (!isCheckinComplete) {
        if (wellbeingRes?.data?.checkedInToday) hasAnyBackendActivityToday = true;
        let localCheckin = false;
        try {
          const savedCheckin = localStorage.getItem(getUserScopedKey("campusflow_last_checkin_date", userId));
          if (savedCheckin === todayIso) localCheckin = true;
        } catch {}
        isCheckinComplete = Boolean(wellbeingRes?.data?.checkedInToday) || localCheckin;
      }

      // 3. Gerak aktif 30 menit (Physical activity duration >= 30m or steps >= 3000 or MVPA >= 30)
      if (!isMovementComplete) {
        const rawItems = Array.isArray(activitiesRes?.data?.items)
          ? (activitiesRes.data.items as Array<{ activityDate?: string; durationMinutes?: number; stepsCount?: number }>)
          : [];
        const todayActivities = rawItems.filter((it) =>
          String(it.activityDate || "").startsWith(todayIso)
        );
        const totalActivityMins = todayActivities.reduce(
          (acc: number, it) => acc + (Number(it.durationMinutes) || 0),
          0
        );
        const totalSteps = todayActivities.reduce(
          (acc: number, it) => acc + (Number(it.stepsCount) || 0),
          0
        );
        const triadMvpa = triadRes?.data?.today?.totalMvpaMinutes ?? 0;
        const triadSteps = triadRes?.data?.today?.todaySteps ?? 0;
        if (todayActivities.length > 0 || triadMvpa > 0 || triadSteps > 0) {
          hasAnyBackendActivityToday = true;
        }

        let localSteps = 0;
        try {
          const savedSteps = localStorage.getItem(getUserScopedKey("campusflow_pedometer_steps", userId));
          if (savedSteps) localSteps = Number(savedSteps) || 0;
        } catch {}

        isMovementComplete =
          totalActivityMins >= 30 || totalSteps >= 3000 || triadMvpa >= 30 || localSteps >= 3000;
      }

      // Update streak from backend:
      // - Untuk akun baru / hari biasa, ikuti backendStreak (termasuk 0 agar tidak bocor dari akun lain)
      // - Jika hari ini user sudah menuntaskan 3/3 misi secara manual (streakBoostDate === todayIso),
      //   pertahankan nilai tertinggi agar bonus +1 hari ini tidak di-overwrite turun oleh polling 15 detik.
      // Update 7-day completed history dates (mencakup check-in, Active Break terverifikasi, & aktivitas fisik)
      const historyDates = new Set<string>();
      if (Array.isArray(triadRes?.data?.history)) {
        for (const h of triadRes.data.history) {
          if (h.logDate) historyDates.add(h.logDate.slice(0, 10));
        }
      }
      if (Array.isArray(breakHistoryRes?.data?.items)) {
        for (const br of breakHistoryRes.data.items as Array<{
          startTime?: string;
          poseVerified?: boolean;
        }>) {
          if (br?.poseVerified && br?.startTime) {
            historyDates.add(getLocalDateKey(new Date(br.startTime)));
          }
        }
      }
      if (Array.isArray(activitiesRes?.data?.items)) {
        for (const act of activitiesRes.data.items as Array<{ activityDate?: string }>) {
          if (act?.activityDate) {
            historyDates.add(String(act.activityDate).slice(0, 10));
          }
        }
      }
      if (hasAnyBackendActivityToday || isBreakComplete || isCheckinComplete || isMovementComplete) {
        historyDates.add(todayIso);
      }
      setCompletedHistoryDates(historyDates);

      const countedTodayInBackend =
        hasAnyBackendActivityToday ||
        isBreakComplete ||
        isCheckinComplete ||
        isMovementComplete ||
        historyDates.has(todayIso);
      setTodayCountedInBackend(countedTodayInBackend);
      todayCountedInBackendRef.current = countedTodayInBackend;

      if (backendStreak === null && typeof triadRes?.data?.weeklySummary?.currentStreakDays === "number") {
        backendStreak = triadRes.data.weeklySummary.currentStreakDays;
      }
      if (backendStreak !== null) {
        const resolvedBackendStreak = backendStreak;
        backendStreakRef.current = resolvedBackendStreak;
        const hasManualBoostToday =
          !countedTodayInBackend &&
          streakBoostDateRef.current === todayIso &&
          questsDoneRef.current.every(Boolean);

        if (hasManualBoostToday) {
          setStreak(resolvedBackendStreak + 1);
        } else {
          if (streakBoostDateRef.current) {
            setStreakBoostDate(null);
          }
          setStreak(resolvedBackendStreak);
        }
      }

      setAutoVerified([isMovementComplete, isBreakComplete, isCheckinComplete]);

      // Gabungkan centang manual hari ini dengan status otomatis backend (dan reset jika sudah ganti hari)
      if (questsDateRef.current !== todayIso) {
        setQuestsDate(todayIso);
        setStreakBoostDate(null);
        setQuestsDone([isMovementComplete, isBreakComplete, isCheckinComplete]);
      } else {
        setQuestsDone((prev) => {
          const next: [boolean, boolean, boolean] = [
            prev[0] || isMovementComplete,
            prev[1] || isBreakComplete,
            prev[2] || isCheckinComplete,
          ];
          if (next[0] !== prev[0] || next[1] !== prev[1] || next[2] !== prev[2]) {
            return next;
          }
          return prev;
        });
      }
    } catch (err) {
      console.warn("[MimiPetWidget] Auto-sync error:", err);
    }
  }, [userId]);

  // Event listeners for real-time automatic quest completions
  useEffect(() => {
    void syncWithBackend();

    const handleBreakDone = () => {
      setAutoVerified((prev) => [prev[0], true, prev[2]]);
      setQuestsDone((prev) => [prev[0], true, prev[2]]);
      void syncWithBackend();
    };

    const handleCheckinDone = () => {
      setAutoVerified((prev) => [prev[0], prev[1], true]);
      setQuestsDone((prev) => [prev[0], prev[1], true]);
      void syncWithBackend();
    };

    const handleActivityDone = () => {
      void syncWithBackend();
    };

    const handleCoachGuidance = (ev: Event) => {
      const detail = (ev as CustomEvent<{ message?: string }>).detail;
      const message = detail?.message?.trim();
      if (!message) return;

      setIsOpen(false);
      setGuidanceBubbleText(message);
      setShowTooltip(true);
      setIsWalking(true);

      setPosition((prev) => {
        const w = typeof window !== "undefined" ? window.innerWidth : 1024;
        const h = typeof window !== "undefined" ? window.innerHeight : 768;
        const stepX = prev.x < w / 2 ? 150 : -150;
        const nextX = Math.max(24, Math.min(w - 130, prev.x + stepX));
        const nextY = Math.max(120, Math.min(h - 160, Math.round(h * 0.62)));
        return { x: nextX, y: nextY };
      });

      if (walkTimeoutRef.current) {
        clearTimeout(walkTimeoutRef.current);
      }
      walkTimeoutRef.current = setTimeout(() => {
        setIsWalking(false);
      }, 1450);
    };

    window.addEventListener("campusflow:active-break-completed", handleBreakDone);
    window.addEventListener("campusflow:wellbeing-submitted", handleCheckinDone);
    window.addEventListener("campusflow:activity-logged", handleActivityDone);
    window.addEventListener("campusflow:coach-guidance-pet", handleCoachGuidance);
    window.addEventListener("focus", syncWithBackend);

    const intervalId = setInterval(syncWithBackend, 15000);

    return () => {
      window.removeEventListener("campusflow:active-break-completed", handleBreakDone);
      window.removeEventListener("campusflow:wellbeing-submitted", handleCheckinDone);
      window.removeEventListener("campusflow:activity-logged", handleActivityDone);
      window.removeEventListener("campusflow:coach-guidance-pet", handleCoachGuidance);
      window.removeEventListener("focus", syncWithBackend);
      clearInterval(intervalId);
      if (walkTimeoutRef.current) {
        clearTimeout(walkTimeoutRef.current);
      }
    };
  }, [syncWithBackend]);

  // Re-sync whenever the pet modal is opened & allow Escape to close
  useEffect(() => {
    if (!isOpen) return;
    void syncWithBackend();
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsResetConfirmOpen(false);
        setIsOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, syncWithBackend]);

  // Compute stage
  const getStageIndex = (n: number) => {
    if (n >= 100) return 4;
    if (n >= 50) return 3;
    if (n >= 20) return 2;
    if (n >= 10) return 1;
    return 0;
  };

  const st = getStageIndex(streak);
  const completedCount = questsDone.filter(Boolean).length;
  const isAllQuestsDone = completedCount === 3;

  const currentMood: PetMood =
    mood || (isBroken ? "sad" : isAllQuestsDone ? "excited" : completedCount === 0 ? "sleepy" : "happy");

  const bubbleText = () => {
    if (note) return note;
    if (isBroken) return `Streakmu terputus. Tidak apa-apa, ${petName} siap tanam lagi dari biji.`;
    if (isAllQuestsDone) return `Streak aman hari ini! ${petName} senang sekali belajar bareng kamu.`;
    if (completedCount === 0) {
      return st === 0
        ? `Aku ${petName}, masih biji kecil. Siram aku dengan langkah gerakmu ya!`
        : `${petName} haus semangat nih! Selesaikan satu misi kecil dulu yuk?`;
    }
    return `Tinggal ${3 - completedCount} misi lagi untuk menjaga streak hari ini.`;
  };

  // Custom Pet Name Handlers
  const handleStartEditing = () => {
    setTempName(petName);
    setIsEditingName(true);
  };

  const handleSaveName = () => {
    const trimmed = tempName.trim();
    const finalName = trimmed ? trimmed.slice(0, 20) : "Mimi";
    setPetName(finalName);
    setIsEditingName(false);
    setMood("excited");
    setNote(`Nama baruku sekarang ${finalName}! Aku suka banget. Makasih ya!`);
    triggerParticles(["♥", "✦", "✨"], 8);
    setAnimClass("animate-mimi-pop");
    setTimeout(() => setAnimClass(""), 600);
    setTimeout(() => {
      setMood(null);
      setNote("");
    }, 3200);
  };

  const handleCancelEditing = () => {
    setIsEditingName(false);
    setTempName("");
  };

  // Trigger floating particles
  const triggerParticles = (list: string[], count = 6) => {
    const newItems: Particle[] = Array.from({ length: count }).map((_, i) => ({
      id: Date.now() + Math.random(),
      char: list[i % list.length],
      x: 30 + Math.random() * 40,
      y: 40 + Math.random() * 25,
      color: i % 2 ? "#F2D3D1" : "#E7DCCF",
    }));

    setParticles((prev) => [...prev, ...newItems]);
    setTimeout(() => {
      setParticles((prev) => prev.filter((p) => !newItems.some((n) => n.id === p.id)));
    }, 1100);
  };

  // Tap interaction
  const handlePetTap = () => {
    setMood("excited");
    const randomChat = PET_CHATS[Math.floor(Math.random() * PET_CHATS.length)];
    setNote(randomChat);
    triggerParticles(["♥", "✦"], 6);

    setAnimClass("animate-mimi-pop");
    setTimeout(() => setAnimClass(""), 600);

    setTimeout(() => {
      setMood(null);
      setNote("");
    }, 2400);
  };

  // Complete a quest
  const handleQuestComplete = (idx: number) => {
    if (questsDone[idx]) return;

    const todayIso = getLocalDateKey();
    const nextQuests = [...questsDone] as [boolean, boolean, boolean];
    nextQuests[idx] = true;
    setQuestsDate(todayIso);
    setQuestsDone(nextQuests);
    setIsBroken(false);

    const newDoneCount = nextQuests.filter(Boolean).length;

    if (newDoneCount === 3) {
      const prevStage = getStageIndex(streak);
      const alreadyCountedToday =
        todayCountedInBackendRef.current || streakBoostDateRef.current === todayIso;
      const nextStreak = alreadyCountedToday
        ? Math.max(1, backendStreakRef.current || streak)
        : backendStreakRef.current + 1;
      const nextStage = getStageIndex(nextStreak);
      if (!todayCountedInBackendRef.current) {
        setStreakBoostDate(todayIso);
      }
      setStreak(nextStreak);

      if (nextStage > prevStage) {
        setNote(`Hore! ${petName} tumbuh jadi ${STAGE_NAMES[nextStage]}! Makasih sudah konsisten.`);
        setAnimClass("animate-mimi-lvl");
        setTimeout(() => setAnimClass(""), 1100);
      } else {
        setNote(`Streak ${nextStreak} hari tercapai! Sampai ketemu besok ya.`);
        setAnimClass("animate-mimi-pop");
        setTimeout(() => setAnimClass(""), 600);
      }

      if (nextStreak === 20) {
        setFreeze((f) => f + 1);
        setNote((prev) => prev + " Kamu dapat bonus 1 Streak Freeze!");
      }

      triggerParticles(["♥", "✦", "🎉"], 10);
    } else {
      setNote(`Hebat! Tinggal ${3 - newDoneCount} misi lagi.`);
      triggerParticles(["✦"], 4);
      setAnimClass("animate-mimi-pop");
      setTimeout(() => setAnimClass(""), 500);
    }
  };

  const handleResetPet = () => {
    setStreak(0);
    setQuestsDone([false, false, false]);
    setStreakBoostDate(null);
    setFreeze(0);
    setIsBroken(false);
    setNote(`${petName} kembali tertidur sebagai biji kecil. Ayo mulai streak baru!`);
    setMood(null);
  };

  // 4. Pointer Events for Smooth Dragging
  const handlePointerDown = (e: React.PointerEvent) => {
    // Only drag with primary mouse button or touch
    if (e.button !== 0 && e.pointerType === "mouse") return;

    dragStartRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      initX: position.x,
      initY: position.y,
      moved: false,
    };
    setIsDragging(true);

    const onPointerMove = (moveEv: PointerEvent) => {
      const dx = moveEv.clientX - dragStartRef.current.startX;
      const dy = moveEv.clientY - dragStartRef.current.startY;

      if (Math.abs(dx) > 6 || Math.abs(dy) > 6) {
        dragStartRef.current.moved = true;
      }

      const newX = Math.max(12, Math.min(window.innerWidth - 95, dragStartRef.current.initX + dx));
      const newY = Math.max(65, Math.min(window.innerHeight - 110, dragStartRef.current.initY + dy));

      setPosition({ x: newX, y: newY });
    };

    const onPointerUp = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      setIsDragging(false);

      // If user did not drag:
      // - 1st click while Arahan Mimi pop-up is visible -> close the pop-up bubble only
      // - Subsequent click (or when no Arahan pop-up is shown) -> open Mimi Hub modal
      if (!dragStartRef.current.moved) {
        if (showTooltip && guidanceBubbleText) {
          setShowTooltip(false);
          setGuidanceBubbleText(null);
        } else {
          setIsOpen(true);
          setShowTooltip(false);
          setGuidanceBubbleText(null);
        }
      }
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
  };

  const questsData = [
    {
      title: "Gerak aktif 30 menit",
      desc: "Pedometer inersia kampus atau jeda peregangan",
    },
    {
      title: "Istirahat mata 20-20-20",
      desc: "Lihat objek 6 meter selama 20 detik via Vision Guard",
    },
    {
      title: "Check-in PSS & Relaksasi",
      desc: "Empat pertanyaan singkat tentang stres harian",
    },
  ];

  const nextThreshold = STAGE_STARTS[st + 1];
  const progressPercent = nextThreshold
    ? Math.min(100, Math.round((streak / nextThreshold) * 100))
    : 100;

  // Days of current week (Senin s.d Minggu) berdasarkan zona waktu aktif user
  const weekDaysProgress = useMemo(() => {
    const todayIso = getLocalDateKey();
    const currentIsoDow = getLocalDayOfWeek(todayIso); // 1=Sen .. 7=Min
    const mondayIso = shiftDateKey(todayIso, -(currentIsoDow - 1));

    const labels = ["S", "S", "R", "K", "J", "S", "M"];

    return labels.map((lbl, idx) => {
      const dateIso = shiftDateKey(mondayIso, idx);
      const isToday = dateIso === todayIso;
      const isCompleted =
        completedHistoryDates.has(dateIso) || (isToday && completedCount > 0);
      return {
        label: lbl,
        dateIso,
        isToday,
        isCompleted,
      };
    });
  }, [completedHistoryDates, completedCount]);

  return (
    <>
      {/* ========================================================
          1. COMPACT DRAGGABLE FLOATING PET (Mengambang & Bisa Digeser)
          ======================================================== */}
      {!isOpen && (
        <div
          style={{
            transform: `translate3d(${position.x}px, ${position.y}px, 0)`,
            touchAction: "none",
          }}
          className={`fixed top-0 left-0 z-40 select-none ${
            isWalking
              ? "transition-transform duration-[1400ms] ease-in-out"
              : "transition-shadow"
          } ${isDragging ? "cursor-grabbing opacity-90 scale-105" : "cursor-grab"}`}
          onPointerDown={handlePointerDown}
          title={`Geser ${petName} ke mana saja di layar, atau klik untuk buka Misi Streak`}
          aria-label={`Pet ${petName} Mengambang`}
        >
          {/* Floating Speech Bubble Tooltip (auto-anchors left/center/right so it never clips off-screen) */}
          {showTooltip && (() => {
            const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
            const isNearRight = position.x > vw - 220;
            const isNearLeft = position.x < 120;
            const bubbleAlignClass = isNearRight
              ? "right-0 translate-x-0"
              : isNearLeft
              ? "left-0 translate-x-0"
              : "left-1/2 -translate-x-1/2";
            const arrowAlignClass = isNearRight
              ? "right-8"
              : isNearLeft
              ? "left-8"
              : "left-1/2 -translate-x-1/2";

            return (
              <div
                onPointerDown={(ev) => {
                  if (guidanceBubbleText) {
                    ev.stopPropagation();
                  }
                }}
                onClick={(ev) => {
                  if (guidanceBubbleText) {
                    ev.stopPropagation();
                    setShowTooltip(false);
                    setGuidanceBubbleText(null);
                  }
                }}
                className={`absolute ${bubbleAlignClass} bg-white border border-[#E8DDCF] text-[#2F3A2E] text-[11px] px-3.5 py-2 rounded-2xl shadow-md animate-in fade-in zoom-in-95 duration-200 max-w-[calc(100vw-2rem)] ${
                  guidanceBubbleText
                    ? "bottom-full mb-2 w-60 whitespace-normal font-semibold leading-snug text-left cursor-pointer hover:bg-[#FAF6F0]"
                    : "-top-12 whitespace-nowrap font-extrabold pointer-events-none"
                }`}
                title={guidanceBubbleText ? "Klik untuk menutup arahan" : undefined}
              >
                {guidanceBubbleText ? (
                  <div className="space-y-0.5">
                    <span className="block text-[9px] font-extrabold uppercase tracking-wider text-[#4E8B57]">
                      Arahan {petName}
                    </span>
                    <span>{guidanceBubbleText}</span>
                  </div>
                ) : (
                  <span className="flex items-center gap-1">
                    <span>Hai! apa kabar hari ini?</span>
                  </span>
                )}
                <div
                  className={`absolute ${arrowAlignClass} -bottom-1.5 w-2.5 h-2.5 bg-white border-b border-r border-[#E8DDCF] rotate-45`}
                />
              </div>
            );
          })()}

          {/* Draggable Pet Container - Borderless, Large Pet Icon + Streak Below */}
          <div className="relative group flex flex-col items-center justify-center p-1 transition-transform duration-200 hover:scale-105">
            {/* Mimi Animated SVG - Large Pet Icon */}
            <div
              className={`w-20 h-20 sm:w-22 sm:h-22 drop-shadow-md select-none pointer-events-none ${
                isDragging ? "" : isWalking ? "animate-bounce" : "animate-mimi-bob"
              }`}
              dangerouslySetInnerHTML={{
                __html: getMimiSvg(
                  STAGE_MAP[st],
                  isWalking || guidanceBubbleText ? "excited" : currentMood,
                  completedCount > 0 && st === 0
                ),
              }}
            />

            {/* Streak Counter Beneath Pet (Clean & Stroke-free) */}
            <div className="mt-1 bg-[#E8DDCF] text-[#2F3A2E] px-2.5 py-0.5 rounded-full text-[11px] font-extrabold flex items-center gap-1 shadow-xs select-none">
              <Flame className="w-3.5 h-3.5 fill-[#F2D3D1] text-[#2F3A2E]" />
              <span>{streak} Hari</span>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================
          2. EXPANDED MIMI PET HUB MODAL (Dialog Penuh Interaktif)
          ======================================================== */}
      {isOpen && (
        <div
          onClick={() => {
            setIsResetConfirmOpen(false);
            setIsOpen(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/40 backdrop-blur-xs animate-in fade-in duration-150"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl bg-white border-2 border-[#4A3B2C] rounded-[2.5rem] shadow-2xl overflow-hidden flex flex-col max-h-[92vh] animate-in zoom-in-95 duration-200"
          >
            {/* Top Modal Header */}
            <div className="px-6 py-4 border-b border-[#E8DDCF] flex items-center justify-between bg-white shrink-0 gap-3">
              <div className="flex items-center gap-2.5 flex-1 min-w-0">
                <div className="w-9 h-9 rounded-2xl bg-[#E8DDCF] flex items-center justify-center text-[#2F3A2E] border border-[#CFD8C4] shadow-xs shrink-0">
                  <Flame className="w-5 h-5 fill-[#F2D3D1] text-[#2F3A2E]" />
                </div>
                {isEditingName ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleSaveName();
                    }}
                    className="flex items-center gap-1.5 flex-wrap"
                  >
                    <input
                      type="text"
                      value={tempName}
                      onChange={(e) => setTempName(e.target.value)}
                      maxLength={20}
                      autoFocus
                      placeholder="Nama pet..."
                      className="px-2.5 py-1 text-xs sm:text-sm font-extrabold text-[#2F3A2E] bg-white border-2 border-[#4A3B2C] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E8DDCF] shadow-xs w-36 sm:w-48"
                    />
                    <button
                      type="submit"
                      className="w-7 h-7 flex items-center justify-center rounded-xl bg-[#E8DDCF] hover:bg-[#CFD8C4] active:bg-[#CFD8C4] text-[#2F3A2E] border border-[#4A3B2C] transition-colors"
                      title="Simpan Nama"
                      aria-label="Simpan Nama"
                    >
                      <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                    </button>
                    <button
                      type="button"
                      onClick={handleCancelEditing}
                      className="w-7 h-7 flex items-center justify-center rounded-xl bg-[#FAF6F0] hover:bg-[#CFD8C4] text-[#2F3A2E] border border-[#E8DDCF] transition-colors"
                      title="Batal"
                      aria-label="Batal"
                    >
                      <X className="w-3.5 h-3.5 stroke-[2.5]" />
                    </button>
                  </form>
                ) : (
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <h3 className="font-heading font-extrabold text-base text-[#2F3A2E] truncate">
                        {petName} — Teman Streak
                      </h3>
                      <button
                        type="button"
                        onClick={handleStartEditing}
                        className="p-1 rounded-lg text-[#636B60] hover:text-[#2F3A2E] hover:bg-[#FAF6F0] transition-colors inline-flex items-center gap-1 text-xs font-semibold"
                        title="Ganti nama pet"
                        aria-label="Ganti nama pet"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline text-[11px] text-[#636B60]">Ganti</span>
                      </button>
                    </div>
                    <p className="text-[11px] text-[#636B60] font-medium truncate">
                      Tumbuh bersama rutinitas sehat &amp; kebiasaan aktif Anda
                    </p>
                  </div>
                )}
              </div>

              {/* Top Right Actions: Reset Icon & Close */}
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsResetConfirmOpen((prev) => !prev)}
                  className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors focus:outline-none cursor-pointer ${
                    isResetConfirmOpen
                      ? "bg-rose-100 text-rose-700 border border-rose-200"
                      : "bg-[#FAF6F0] hover:bg-rose-50 text-[#636B60] hover:text-rose-600"
                  }`}
                  title="Reset Pet"
                  aria-label="Reset Pet"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsResetConfirmOpen(false);
                    setIsOpen(false);
                  }}
                  className="w-8 h-8 rounded-full bg-[#FAF6F0] hover:bg-[#CFD8C4] text-[#2F3A2E] flex items-center justify-center transition-colors focus:outline-none cursor-pointer"
                  title="Tutup & Minimalkan ke Mascot Mengambang"
                >
                  <X className="w-4 h-4 stroke-[2.5]" />
                </button>
              </div>
            </div>

            {isResetConfirmOpen && (
              <div className="px-6 py-3.5 bg-rose-50/90 border-b border-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
                <div className="space-y-0.5">
                  <p className="text-xs font-extrabold text-rose-900">
                    Apakah Anda ingin mereset pet Anda?
                  </p>
                  <p className="text-[11px] text-rose-700">
                    Streak, misi hari ini, dan progres pet akan dimulai ulang dari awal.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setIsResetConfirmOpen(false)}
                    className="px-3 py-1.5 rounded-xl bg-white hover:bg-[#FAF6F0] text-[#2F3A2E] border border-[#E8DDCF] text-xs font-bold transition-colors cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      handleResetPet();
                      setIsResetConfirmOpen(false);
                    }}
                    className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition-colors cursor-pointer"
                  >
                    Ya, Reset Pet
                  </button>
                </div>
              </div>
            )}

            {/* Scrollable Body Content */}
            <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-4 space-y-4">
              {/* Stage Arena (Pastel Mint Green #C9DCE6) */}
              <div className="relative rounded-3xl bg-[#E8DDCF] p-5 sm:p-6 border border-[#CFD8C4] overflow-hidden text-center text-[#2F3A2E] shadow-xs">
                {/* Top Stat Pills */}
                <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
                  <div className="flex items-center gap-1.5 bg-white px-3 py-1.5 rounded-full font-bold shadow-xs">
                    <Flame className="w-4 h-4 fill-[#F2D3D1] text-[#2F3A2E]" />
                    <span className="text-base font-extrabold">{streak}</span>
                    <span className="text-[11px] text-[#636B60]">hari streak</span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className="bg-white/70 px-2.5 py-1.5 rounded-full font-bold text-[11px] flex items-center gap-1">
                      <Snowflake className="w-3.5 h-3.5 text-blue-500" />
                      <span>{freeze} Freeze</span>
                    </span>
                  </div>
                </div>

                    {/* Speech Bubble */}
                    <div className="relative bg-white rounded-2xl px-4 py-2.5 mt-4 mx-auto max-w-sm text-xs font-bold text-[#2F3A2E] shadow-xs min-h-[44px] flex items-center justify-center">
                      <span>{bubbleText()}</span>
                      <div className="absolute left-1/2 -bottom-2 -translate-x-1/2 w-4 h-4 bg-white rotate-45 rounded-xs" />
                    </div>

                    {/* Main Interactive Mascot Pet */}
                    <div className="relative w-40 sm:w-48 h-40 sm:h-48 mx-auto mt-2">
                      <button
                        type="button"
                        onClick={handlePetTap}
                        className={`w-full h-full bg-transparent border-0 cursor-pointer focus:outline-none transition-transform active:scale-95 ${animClass}`}
                        title={`Ketuk ${petName} untuk menyapa!`}
                      >
                        <div
                          className="w-full h-full"
                          dangerouslySetInnerHTML={{
                            __html: getMimiSvg(
                              STAGE_MAP[st],
                              currentMood,
                              completedCount > 0 && st === 0
                            ),
                          }}
                        />
                      </button>

                      {/* Rising Particles */}
                      <div className="absolute inset-0 pointer-events-none">
                        {particles.map((p) => (
                          <span
                            key={p.id}
                            className="absolute font-extrabold text-lg animate-mimi-rise pointer-events-none"
                            style={{
                              left: `${p.x}%`,
                              top: `${p.y}%`,
                              color: p.color,
                            }}
                          >
                            {p.char}
                          </span>
                        ))}
                      </div>
                    </div>



                    {/* Progress to Next Level */}
                    <div className="mt-4 text-left space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] font-bold">
                        <span>
                          {nextThreshold
                            ? `Menuju Level ${st + 2} (${STAGE_NAMES[st + 1]})`
                            : "Tingkat Tertinggi (Legenda)!"}
                        </span>
                        <span>{streak} / {nextThreshold || 100} hari</span>
                      </div>
                      <div className="h-3 rounded-full bg-white/60 p-0.5 overflow-hidden">
                        <div
                          className="h-full bg-[#CFD8C4] rounded-full transition-all duration-500"
                          style={{ width: `${progressPercent}%` }}
                        />
                      </div>
                    </div>

                    {/* 7-Day History Badges */}
                    <div className="grid grid-cols-7 gap-1.5 mt-4 pt-3 border-t border-black/10">
                      {weekDaysProgress.map((day, i) => {
                        return (
                          <div key={i} className="flex flex-col items-center gap-1">
                            <span className={`text-[10px] font-bold ${day.isToday ? "text-[#1D3127]" : "text-[#2F3A2E]/60"}`}>
                              {day.label}
                            </span>
                            <div
                              className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-extrabold border ${
                                day.isCompleted
                                  ? "bg-[#CFD8C4] border-[#4A3B2C] text-[#2F3A2E] shadow-2xs"
                                  : day.isToday
                                  ? "bg-white border-2 border-[#4A3B2C] text-[#2F3A2E]"
                                  : "bg-white/50 border-dashed border-[#4A3B2C]/30 text-[#636B60]"
                              }`}
                            >
                              {day.isCompleted ? "✓" : day.isToday ? "•" : ""}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Quests Section */}
                  <div className="space-y-2.5 pt-1">
                    <div className="flex items-center justify-between">
                      <h4 className="font-heading font-extrabold text-sm text-[#2F3A2E]">
                        Misi Sehat Hari Ini
                      </h4>
                      <span className="text-[11px] font-bold text-[#636B60]">
                        {completedCount} dari 3 Selesai
                      </span>
                    </div>

                    <div className="space-y-2">
                      {questsData.map((q, i) => {
                        const isDone = questsDone[i];
                        const isAuto = autoVerified[i];
                        return (
                          <button
                            key={i}
                            type="button"
                            onClick={() => handleQuestComplete(i)}
                            disabled={isDone}
                            className={`w-full p-3.5 rounded-2xl border text-left transition-all flex items-center gap-3 ${
                              isDone
                                ? "bg-[#CFD8C4] border-[#BCC8AE] text-[#2F3A2E]"
                                : "bg-[#FAF6F0] border-[#E8DDCF] hover:border-[#4A3B2C] text-[#2F3A2E]"
                            }`}
                          >
                            <div
                              className={`w-8 h-8 rounded-full border-2 flex items-center justify-center font-extrabold text-xs shrink-0 ${
                                isDone
                                  ? "bg-[#2F3A2E] text-white border-[#2F3A2E]"
                                  : "border-[#4A3B2C] text-transparent"
                              }`}
                            >
                              ✓
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between gap-2">
                                <p className="text-xs font-extrabold text-[#2F3A2E]">
                                  {q.title}
                                </p>
                                {isDone && (
                                  <span className="text-[10px] font-bold text-[#1D3127] bg-[#BCC8AE]/60 px-2 py-0.5 rounded-full border border-[#BCC8AE] shrink-0">
                                    {isAuto ? "Tersinkron Otomatis" : "Selesai"}
                                  </span>
                                )}
                              </div>
                              <p
                                className={`text-[11px] leading-tight mt-0.5 ${
                                   isDone ? "text-[#2F3A2E]/80" : "text-[#636B60]"
                                }`}
                              >
                                {q.desc}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
            </div>

            {/* Bottom Modal Footer */}
            <div className="px-6 py-3 border-t border-[#E8DDCF] bg-[#FAF6F0] flex items-center justify-end text-xs text-[#636B60] shrink-0">
              <button
                onClick={() => setIsOpen(false)}
                className="px-4 py-1.5 rounded-full bg-[#CFD8C4] hover:bg-[#BCC8AE] text-[#2F3A2E] border border-[#BCC8AE] font-bold text-xs transition-colors"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
