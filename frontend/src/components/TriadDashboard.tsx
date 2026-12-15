import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  getLocalDateKey,
  getLocalDayOfWeek,
  getZonedDateParts,
  shiftDateKey,
} from "../../../shared/date/localDate.ts";
import {
  Moon,
  BookOpen,
  Play,
  Monitor,
  Plus,
  X,
  Calendar,
  Clock,
  UploadCloud,
  FileText,
  Trash2,
  SlidersHorizontal,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
} from "lucide-react";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { api } from "@/lib/api";
import {
  VALID_DAYS_ID,
  type ExtractedKrsCourse,
  type DayOfWeekIndonesian,
} from "@/lib/krsPdfClient";
import { screenTimeTracker, useOsScreenTime } from "@/utils/screenTimeTracker";
import {
  autoSleepTracker,
  useAutoSleep,
  getSleepClinicalMeta,
} from "@/utils/autoSleepTracker";
import {
  calculateBurnoutRiskIndex,
  type ScheduleItemInput,
} from "@/utils/burnoutCalculator";
import type { AcademicScheduleDTO } from "@/types";

interface TriadDashboardProps {
  onStartPanicRelief: () => void;
  onNavigateToFocus: () => void;
}

const DAY_NAMES = [
  "Senin",
  "Selasa",
  "Rabu",
  "Kamis",
  "Jumat",
  "Sabtu",
  "Minggu",
];

export const TriadDashboard: React.FC<TriadDashboardProps> = ({
  onStartPanicRelief: _onStartPanicRelief,
  onNavigateToFocus: _onNavigateToFocus,
}) => {
  // 1. Data States (100% Dynamic from MySQL Database)
  const [schedules, setSchedules] = useState<AcademicScheduleDTO[]>([]);
  const [trendHistory, setTrendHistory] = useState<
    Array<{ logDate: string; burnoutIndex: number; recoveryScore: number; academicLoad: number }>
  >([]);
  const autoSleep = useAutoSleep();
  const sleepHours = autoSleep.sleepHours;
  const sleepClinicalMeta = useMemo(
    () => getSleepClinicalMeta(autoSleep.clinicalStatus),
    [autoSleep.clinicalStatus]
  );

  const osScreenTime = useOsScreenTime();
  const screenTimeHours = osScreenTime.totalHours;
  const [verifiedBreakCount, setVerifiedBreakCount] = useState<number>(0);
  const [verifiedPoseTypes, setVerifiedPoseTypes] = useState<string[] | null>(null);
  const [isKrsModalOpen, setIsKrsModalOpen] = useState<boolean>(false);
  const [krsModalTab, setKrsModalTab] = useState<"upload" | "manual" | "manage">("upload");
  const [isExtractingPdf, setIsExtractingPdf] = useState<boolean>(false);
  const krsFileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragOverKrs, setIsDragOverKrs] = useState<boolean>(false);
  const [krsUploadError, setKrsUploadError] = useState<string | null>(null);
  const [krsUploadedFileName, setKrsUploadedFileName] = useState<string | null>(null);
  const [krsPreviewItems, setKrsPreviewItems] = useState<ExtractedKrsCourse[] | null>(null);
  const [krsExtractionSource, setKrsExtractionSource] = useState<string | null>(null);
  const [replaceExistingKrs, setReplaceExistingKrs] = useState<boolean>(true);
  const [isConfirmingKrs, setIsConfirmingKrs] = useState<boolean>(false);

  const realTodayDayOfWeek = useMemo(() => {
    return getLocalDayOfWeek();
  }, []);
  const [selectedDayFilter, setSelectedDayFilter] = useState<number | "ALL">(realTodayDayOfWeek);

  // Auto-Sleep Inspector & Simulator Modal States
  const isValidHHMM = (v?: string) => Boolean(v && /^\d{1,2}:\d{2}$/.test(v));
  const [isSleepModalOpen, setIsSleepModalOpen] = useState<boolean>(false);
  const [isScreenTimeModalOpen, setIsScreenTimeModalOpen] = useState<boolean>(false);
  const [isRefreshingOsHistory, setIsRefreshingOsHistory] = useState<boolean>(false);
  const [selectedHistoryDateKey, setSelectedHistoryDateKey] = useState<string>(() =>
    getLocalDateKey()
  );

  useEffect(() => {
    if (!isScreenTimeModalOpen) return;
    setSelectedHistoryDateKey(getLocalDateKey());
    if (!osScreenTime.bootHistoryRange) {
      setIsRefreshingOsHistory(true);
      void screenTimeTracker.refreshBootHistoryRange(7, false).finally(() => {
        setIsRefreshingOsHistory(false);
      });
    }
  }, [isScreenTimeModalOpen]);
  const [customBedTime, setCustomBedTime] = useState<string>(
    isValidHHMM(autoSleep.bedTime) ? autoSleep.bedTime : "23:00"
  );
  const [customWakeTime, setCustomWakeTime] = useState<string>(
    isValidHHMM(autoSleep.wakeTime) ? autoSleep.wakeTime : "06:30"
  );
  const [customLatencyMins, setCustomLatencyMins] = useState<number | "">(autoSleep.sleepLatencyMins ?? 15);

  useEffect(() => {
    if (isValidHHMM(autoSleep.bedTime)) setCustomBedTime(autoSleep.bedTime);
    if (isValidHHMM(autoSleep.wakeTime)) setCustomWakeTime(autoSleep.wakeTime);
    setCustomLatencyMins(autoSleep.sleepLatencyMins);
  }, [autoSleep.bedTime, autoSleep.wakeTime, autoSleep.sleepLatencyMins]);

  // Dynamic Celestial Theme: Day (Sun + Clouds) vs Night (Moon + Clouds)
  const [timeOfDayOverride, setTimeOfDayOverride] = useState<"day" | "night" | null>(null);

  // Auto-detect based on user's real local time (06:00 - 18:00 = Day, otherwise Night)
  const isDayTime = useMemo(() => {
    if (timeOfDayOverride !== null) return timeOfDayOverride === "day";
    const { hour } = getZonedDateParts();
    return hour >= 6 && hour < 18;
  }, [timeOfDayOverride]);

  const handleToggleTimeOfDay = () => {
    setTimeOfDayOverride((prev) => {
      if (prev === null) {
        const { hour } = getZonedDateParts();
        const currentIsDay = hour >= 6 && hour < 18;
        return currentIsDay ? "night" : "day";
      }
      return prev === "day" ? "night" : "day";
    });
  };

  // Live Clock & Date for Hero Banner
  const [currentDateTime, setCurrentDateTime] = useState<Date>(new Date());

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentDateTime(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const timeFormatted = useMemo(() => {
    const p = getZonedDateParts(currentDateTime);
    const hours = String(p.hour).padStart(2, "0");
    const minutes = String(p.minute).padStart(2, "0");
    const seconds = String(p.second).padStart(2, "0");
    return { hours, minutes, seconds };
  }, [currentDateTime]);

  const dateFormatted = useMemo(() => {
    const dayNames = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
    const monthNames = [
      "Jan", "Feb", "Mar", "Apr", "Mei", "Jun",
      "Jul", "Agu", "Sep", "Okt", "Nov", "Des"
    ];
    const p = getZonedDateParts(currentDateTime);
    const dayName = dayNames[p.weekdayIndexSun0];
    const dateNum = p.day;
    const monthName = monthNames[p.month - 1];
    const yearNum = p.year;
    return { dayName, dateNum, monthName, yearNum };
  }, [currentDateTime]);

  // New Course Form State
  const [newDayOfWeek, setNewDayOfWeek] = useState<number>(1);
  const [newSubjectName, setNewSubjectName] = useState<string>("");
  const [newCreditHours, setNewCreditHours] = useState<number | "">(3);
  const [newIsPracticum, setNewIsPracticum] = useState<boolean>(false);
  const [newIsExamWeek, setNewIsExamWeek] = useState<boolean>(false);

  // Load schedule, active break count & 14-day burnout history from MySQL API
  const refreshDashboardFromDb = () => {
    api
      .getAcademicSchedules()
      .then((res) => {
        setSchedules(Array.isArray(res.data) ? res.data : []);
      })
      .catch((err) => console.warn("[TriadDashboard] Gagal memuat jadwal KRS:", err));

    api
      .getTodayActiveBreaks()
      .then((res) => {
        if (typeof res.data?.verifiedCount === "number") {
          setVerifiedBreakCount(res.data.verifiedCount);
        }
        if (Array.isArray(res.data?.items)) {
          const verifiedTypes = (
            res.data.items as Array<{ poseVerified?: boolean; poseType?: string }>
          )
            .filter((item) => item.poseVerified)
            .map((item) => item.poseType || "OVERHEAD_STRETCH");
          setVerifiedPoseTypes(verifiedTypes);
        }
      })
      .catch(() => { });

    api
      .getBurnoutHistory(14)
      .then((res) => {
        const items = Array.isArray(res.data?.items)
          ? (res.data.items as Array<{
            logDate?: string;
            burnoutIndex?: number;
            recoveryScore?: number;
            academicLoadScore?: number;
          }>)
          : [];
        if (items.length > 0) {
          setTrendHistory(
            items.map((item) => {
              const rawDate = String(item.logDate || "");
              const parts = rawDate.split("-");
              const label =
                parts.length === 3 ? `${parts[2]}/${parts[1]}` : rawDate || "Hari Ini";
              return {
                logDate: label,
                burnoutIndex: Number(item.burnoutIndex ?? 0),
                recoveryScore: Number(item.recoveryScore ?? 0),
                academicLoad: Number(item.academicLoadScore ?? 0),
              };
            })
          );
        }
      })
      .catch(() => { });
  };

  useEffect(() => {
    refreshDashboardFromDb();

    const handleBreakCompleted = (ev: Event) => {
      const detail = (ev as CustomEvent<{ poseType?: string }>).detail;
      const completedPose = detail?.poseType || "OVERHEAD_STRETCH";
      setVerifiedBreakCount((prev) => prev + 1);
      setVerifiedPoseTypes((prev) => (prev ? [...prev, completedPose] : [completedPose]));
      setTimeout(() => refreshDashboardFromDb(), 400);
    };

    window.addEventListener("campusflow:active-break-completed", handleBreakCompleted);
    return () => {
      window.removeEventListener("campusflow:active-break-completed", handleBreakCompleted);
    };
  }, []);

  // Filter jadwal kuliah untuk perhitungan Burnout Hari Ini & tampilan kartu Jadwal
  const todaySchedulesForBurnout = useMemo(() => {
    const exactToday = schedules.filter((s) => s.dayOfWeek === realTodayDayOfWeek);
    if (exactToday.length > 0) return exactToday;
    return schedules.filter(
      (s) => s.dayOfWeek === (selectedDayFilter === "ALL" ? realTodayDayOfWeek : selectedDayFilter)
    );
  }, [schedules, realTodayDayOfWeek, selectedDayFilter]);

  const displayedSchedules = useMemo(() => {
    if (selectedDayFilter === "ALL") return schedules;
    return schedules.filter((s) => s.dayOfWeek === selectedDayFilter);
  }, [schedules, selectedDayFilter]);

  // Compute PRD v4.0 Unified Burnout Risk Index (0-100)
  const scheduleInputs: ScheduleItemInput[] = useMemo(() => {
    return todaySchedulesForBurnout.map((s) => ({
      creditHours: s.creditHours,
      isPracticum: s.isPracticum,
      isExamWeek: s.isExamWeek,
      examDate: s.examDate,
    }));
  }, [todaySchedulesForBurnout]);

  const burnoutResult = useMemo(() => {
    return calculateBurnoutRiskIndex(
      scheduleInputs,
      screenTimeHours,
      sleepHours > 0 ? sleepHours : undefined,
      verifiedBreakCount,
      undefined,
      undefined,
      verifiedPoseTypes
    );
  }, [scheduleInputs, screenTimeHours, sleepHours, verifiedBreakCount, verifiedPoseTypes]);

  const {
    academicLoadScore,
    recoveryScore,
    burnoutIndex,
    status: burnoutStatus,
    floorApplied,
    floorReason,
  } = burnoutResult;

  // Sinkronkan perhitungan Burnout hari ini ke tabel DailyFussionLog di MySQL setiap ada perubahan
  useEffect(() => {
    const timer = setTimeout(() => {
      void api
        .calculateBurnout({
          totalScreenTimeMins: Math.max(0, Math.round(screenTimeHours * 60)),
          sleepHours: sleepHours > 0 ? sleepHours : 7.0,
        })
        .catch(() => { });
    }, 600);
    return () => clearTimeout(timer);
  }, [schedules.length, screenTimeHours, sleepHours, verifiedBreakCount]);

  // Gabungkan riwayat 14 hari dari database dengan skor live hari ini
  const chartData = useMemo(() => {
    const p = getZonedDateParts();
    const todayLabel = `${String(p.day).padStart(2, "0")}/${String(
      p.month
    ).padStart(2, "0")}`;
    const todayPoint = {
      logDate: todayLabel,
      burnoutIndex: Math.round(burnoutIndex),
      recoveryScore: Math.round(recoveryScore),
      academicLoad: academicLoadScore,
    };

    if (trendHistory.length === 0) {
      return [todayPoint];
    }

    const existsIdx = trendHistory.findIndex((p) => p.logDate === todayLabel);
    if (existsIdx >= 0) {
      return trendHistory.map((p, i) => (i === existsIdx ? todayPoint : p));
    }
    return [...trendHistory, todayPoint];
  }, [trendHistory, burnoutIndex, recoveryScore, academicLoadScore]);



  // Status Styling
  const statusMeta = useMemo(() => {
    if (burnoutStatus === "LOW") {
      return {
        label: "Zona aman",
        cardBg: "bg-gradient-to-br from-[#E7EEE2] via-[#E3EBE0] to-[#DCE6D6] border-[#D3DFCC]",
        trackColor: "#C7D3C1",
        ringColor: "#4E8B57",
        textColor: "text-[#1E2E24]",
        desc: "Keseimbangan beban kuliah, waktu layar, dan pemulihan Anda berada di zona aman.",
      };
    }
    if (burnoutStatus === "MODERATE") {
      return {
        label: "Waspada kelelahan",
        cardBg: "bg-gradient-to-br from-[#EFECE0] via-[#EAE6D8] to-[#E4DFCE] border-[#D9D3C1]",
        trackColor: "#DFD7C3",
        ringColor: "#D98A1C",
        textColor: "text-[#1E2E24]",
        desc: "Beban belajar mulai mendominasi. Segera lakukan Active Break 2 menit dan cukupi tidur malam.",
      };
    }
    return {
      label: "Risiko tinggi",
      cardBg: "bg-gradient-to-br from-[#F1E6E3] via-[#ECE0DD] to-[#E6D8D4] border-[#DBCBC6]",
      trackColor: "#E4C8C4",
      ringColor: "#DC2626",
      textColor: "text-[#1E2E24]",
      desc: "Kelelahan kognitif kritis. Disarankan jeda istirahat penuh dan konsultasi dengan AI Coach.",
    };
  }, [burnoutStatus]);

  // Handle Add Course to KRS
  const handleAddCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSubjectName.trim()) return;

    const newCourse: AcademicScheduleDTO = {
      id: `sch-${Date.now()}`,
      dayOfWeek: newDayOfWeek,
      subjectName: newSubjectName.trim(),
      creditHours: Math.min(6, Math.max(1, Number(newCreditHours) || 1)),
      isPracticum: newIsPracticum,
      isExamWeek: newIsExamWeek,
    };

    try {
      const saved = await api.saveAcademicSchedule(newCourse);
      if (saved && typeof saved === "object" && "id" in saved) {
        setSchedules((prev) => [...prev, saved]);
      } else {
        refreshDashboardFromDb();
      }
      setNewSubjectName("");
      setNewCreditHours(3);
      setNewIsPracticum(false);
      setNewIsExamWeek(false);
      setIsKrsModalOpen(false);
    } catch (err) {
      console.error("Gagal menyimpan KRS:", err);
    }
  };

  // Handle Delete Course from KRS
  const handleDeleteSchedule = async (scheduleToDelete: AcademicScheduleDTO) => {
    setSchedules((prev) =>
      prev.filter((s) => {
        if (scheduleToDelete.id && s.id) {
          return s.id !== scheduleToDelete.id;
        }
        return !(
          s.dayOfWeek === scheduleToDelete.dayOfWeek &&
          s.subjectName === scheduleToDelete.subjectName
        );
      })
    );

    try {
      await api.deleteAcademicSchedule(scheduleToDelete.id);
    } catch (err) {
      console.warn("Gagal menghapus jadwal dari API:", err);
    }
  };

  // Handle Real KRS File Upload & Preview Extraction (PRD v4.0 Section 3.1)
  const handleKrsFileUpload = async (file: File | null | undefined) => {
    if (!file) return;
    setKrsUploadError(null);
    setIsExtractingPdf(true);
    setKrsUploadedFileName(file.name);

    try {
      const res = await api.uploadKrsPdfPreview(file);
      if (!res.data?.items || res.data.items.length === 0) {
        throw new Error(
          "Tidak ada mata kuliah yang terdeteksi dari file ini. Pastikan dokumen KRS memuat nama mata kuliah dan SKS."
        );
      }
      setKrsPreviewItems(res.data.items);
      setKrsExtractionSource(
        res.data.source === "GEMINI_API"
          ? "Google Gemini AI OCR"
          : "Heuristik Lokal Backend (Fallback)"
      );
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : "Gagal mengekstrak file KRS. Pastikan format file PDF atau gambar terbaca jelas.";
      setKrsUploadError(msg);
      setKrsPreviewItems(null);
    } finally {
      setIsExtractingPdf(false);
      if (krsFileInputRef.current) {
        krsFileInputRef.current.value = "";
      }
    }
  };

  const handleUpdatePreviewItem = (idx: number, patch: Partial<ExtractedKrsCourse>) => {
    setKrsPreviewItems((prev) => {
      if (!prev) return prev;
      return prev.map((item, i) => (i === idx ? { ...item, ...patch } : item));
    });
  };

  const handleRemovePreviewItem = (idx: number) => {
    setKrsPreviewItems((prev) => {
      if (!prev) return prev;
      const next = prev.filter((_, i) => i !== idx);
      return next.length > 0 ? next : null;
    });
  };

  const handleConfirmExtractedKrs = async () => {
    if (!krsPreviewItems || krsPreviewItems.length === 0) return;
    setIsConfirmingKrs(true);
    setKrsUploadError(null);

    try {
      await api.confirmAcademicSchedules(krsPreviewItems, replaceExistingKrs);
      const refreshed = await api.getAcademicSchedules();
      if (refreshed.data && refreshed.data.length > 0) {
        setSchedules(refreshed.data);
      } else {
        const mapped: AcademicScheduleDTO[] = krsPreviewItems.map((item, idx) => ({
          id: `krs-${Date.now()}-${idx}`,
          dayOfWeek: Math.max(1, VALID_DAYS_ID.indexOf(item.day_of_week) + 1),
          subjectName: item.subject_name,
          creditHours: item.credit_hours,
          isPracticum: item.class_type === "praktikum",
          isExamWeek: item.is_exam_week,
          startTime: item.start_time,
          endTime: item.end_time,
        }));
        setSchedules((prev) => (replaceExistingKrs ? mapped : [...prev, ...mapped]));
      }
      setSelectedDayFilter("ALL");
      setKrsPreviewItems(null);
      setKrsUploadedFileName(null);
      setIsKrsModalOpen(false);
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Gagal menyimpan jadwal KRS ke database.";
      setKrsUploadError(msg);
    } finally {
      setIsConfirmingKrs(false);
    }
  };

  return (
    <div className="space-y-6 pb-8">
      {/* ========================================================
          1. HERO CARD: STRAVA AKADEMIK & BURNOUT RISK INDEX (0-100)
          ======================================================== */}
      <div className={`relative overflow-hidden rounded-[1.75rem] p-5 sm:p-7 md:p-8 border shadow-[0_6px_22px_-6px_rgba(47,58,46,0.08),0_2px_6px_-2px_rgba(47,58,46,0.04)] transition-all ${statusMeta.cardBg}`}>
        {/* Subtle Layered Wave Decoration (Bottom Background) */}
        <svg
          aria-hidden="true"
          viewBox="0 0 800 180"
          preserveAspectRatio="none"
          className="pointer-events-none select-none absolute inset-x-0 bottom-0 w-full h-36 sm:h-40 z-0"
        >
          <path
            d="M0,70 C140,35 280,105 440,85 C600,65 700,115 800,90 L800,180 L0,180 Z"
            fill="#D4DFCD"
            fillOpacity="0.45"
          />
          <path
            d="M0,120 C170,88 320,145 500,120 C650,100 730,135 800,122 L800,180 L0,180 Z"
            fill="#C7D6BF"
            fillOpacity="0.38"
          />
        </svg>

        {/* Dynamic Celestial Sky Illustration: Aligned horizontally with ring on mobile, bottom-right on sm+/desktop */}
        <div
          className="absolute top-[62px] right-3 sm:top-auto sm:bottom-1 sm:right-6 w-44 h-28 sm:w-56 sm:h-32 md:w-72 md:h-36 opacity-95 select-none pointer-events-auto z-0 group cursor-pointer flex items-center sm:items-end justify-center"
          onClick={handleToggleTimeOfDay}
          title={isDayTime ? "Suasana Pagi/Siang ☀️ • Klik untuk beralih ke Malam" : "Suasana Malam 🌙 • Klik untuk beralih ke Siang"}
        >
          {/* Scoped Keyframes for Fluid Celestial Motion */}
          <style>{`
            @keyframes celestialOrbitalStroll {
              0% {
                transform: translate(0px, 0px);
              }
              25% {
                transform: translate(18px, -4px);
              }
              50% {
                transform: translate(34px, 1px);
              }
              75% {
                transform: translate(16px, 5px);
              }
              100% {
                transform: translate(0px, 0px);
              }
            }
            @keyframes driftCloud1 {
              0% {
                transform: translate(0px, 0px) scale(1);
              }
              50% {
                transform: translate(9px, -3px) scale(1.015);
              }
              100% {
                transform: translate(0px, 0px) scale(1);
              }
            }
            @keyframes driftCloud2 {
              0% {
                transform: translate(0px, 0px) scale(1);
              }
              50% {
                transform: translate(-10px, 3px) scale(1.02);
              }
              100% {
                transform: translate(0px, 0px) scale(1);
              }
            }
            @keyframes sunSpinSlow {
              from { transform: rotate(0deg); }
              to { transform: rotate(360deg); }
            }
            @keyframes celestialPulse {
              0%, 100% { opacity: 0.40; transform: scale(0.96); }
              50% { opacity: 0.75; transform: scale(1.05); }
            }
            @keyframes starTwinkleAnim {
              0%, 100% { opacity: 0.25; transform: scale(0.75); }
              50% { opacity: 0.95; transform: scale(1.2); }
            }
            @media (prefers-reduced-motion: reduce) {
              .celestial-anim { animation: none !important; }
            }
          `}</style>

          <svg
            className="w-full h-full"
            viewBox="0 0 280 170"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            preserveAspectRatio="xMidYMid meet"
          >
            <defs>
              {/* HD Ambient Filters for Depth & Soft Shadows */}
              <filter id="hdCloudShadow" x="-20%" y="-20%" width="140%" height="150%">
                <feDropShadow dx="0" dy="5" stdDeviation="4" floodColor="#2F3A2E" floodOpacity="0.08" />
              </filter>
              <filter id="hdSunGlow" x="-30%" y="-30%" width="160%" height="160%">
                <feDropShadow dx="0" dy="0" stdDeviation="8" floodColor="#F59E0B" floodOpacity="0.45" />
              </filter>
              <filter id="hdMoonGlow" x="-30%" y="-30%" width="160%" height="160%">
                <feDropShadow dx="0" dy="0" stdDeviation="8" floodColor="#94A3B8" floodOpacity="0.45" />
              </filter>

              {/* Day Palette Gradients (Warm Yellow Sun) */}
              <linearGradient id="hdSunCoreGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#FEF08A" />
                <stop offset="45%" stopColor="#FACC15" />
                <stop offset="100%" stopColor="#F59E0B" />
              </linearGradient>
              <radialGradient id="hdSunAuraGrad" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#FEF08A" stopOpacity="0.80" />
                <stop offset="55%" stopColor="#FACC15" stopOpacity="0.30" />
                <stop offset="100%" stopColor="#FEF08A" stopOpacity="0.00" />
              </radialGradient>
              <linearGradient id="hdDayCloudFront" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#FFFFFF" />
                <stop offset="65%" stopColor="#F8FAFC" />
                <stop offset="100%" stopColor="#F1F5F9" />
              </linearGradient>
              <linearGradient id="hdDayCloudBack" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.95" />
                <stop offset="100%" stopColor="#E2E8F0" stopOpacity="0.65" />
              </linearGradient>

              {/* Night Palette Gradients (Silver Gray Moon) */}
              <linearGradient id="hdMoonCoreGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#F1F5F9" />
                <stop offset="45%" stopColor="#CBD5E1" />
                <stop offset="100%" stopColor="#94A3B8" />
              </linearGradient>
              <radialGradient id="hdMoonAuraGrad" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#E2E8F0" stopOpacity="0.70" />
                <stop offset="50%" stopColor="#94A3B8" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#94A3B8" stopOpacity="0.00" />
              </radialGradient>
              <linearGradient id="hdNightCloudFront" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#FFFFFF" />
                <stop offset="65%" stopColor="#F1F5F9" />
                <stop offset="100%" stopColor="#E2E8F0" />
              </linearGradient>
              <linearGradient id="hdNightCloudBack" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#E2E8F0" stopOpacity="0.95" />
                <stop offset="100%" stopColor="#94A3B8" stopOpacity="0.55" />
              </linearGradient>
            </defs>

            {isDayTime ? (
              /* ========================================================
                 DAYTIME MODE: MATAHARI JALAN-JALAN KELILING & 2 AWAN DI BAWAH
                 ======================================================== */
              <g className="transition-opacity duration-700">
                {/* 1. MATAHARI BERJALAN KELILING SANTAI (Di Langit Atas) */}
                <g style={{ animation: "celestialOrbitalStroll 15s ease-in-out infinite" }}>
                  {/* Pusat Posisi Awal Matahari di (122, 52) */}
                  {/* Aura Cahaya Hangat */}
                  <circle
                    cx="122"
                    cy="52"
                    r="46"
                    fill="url(#hdSunAuraGrad)"
                    style={{ animation: "celestialPulse 4s ease-in-out infinite", transformOrigin: "122px 52px" }}
                  />

                  {/* 12 Sinar Matahari Berputar Anggun */}
                  <g style={{ transformOrigin: "122px 52px", animation: "sunSpinSlow 45s linear infinite" }}>
                    {[0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map((angle) => (
                      <rect
                        key={angle}
                        x={122 - 3}
                        y={52 - 40}
                        width={6}
                        height={11}
                        rx={3}
                        fill="#FACC15"
                        opacity={0.9}
                        transform={`rotate(${angle} 122 52)`}
                      />
                    ))}
                  </g>

                  {/* Bola Inti Matahari HD dengan Soft Drop Glow */}
                  <circle
                    cx="122"
                    cy="52"
                    r="26"
                    fill="url(#hdSunCoreGrad)"
                    filter="url(#hdSunGlow)"
                    className="transition-transform duration-500 group-hover:scale-105"
                    style={{ transformOrigin: "122px 52px" }}
                  />

                  {/* Cincin Kilau Interior */}
                  <circle cx="122" cy="52" r="24" stroke="#FFFFFF" strokeWidth="1.2" strokeOpacity="0.5" fill="none" />

                  {/* Specular Highlight Kilau 3D */}
                  <ellipse cx="114" cy="44" rx="7" ry="4" fill="#FFFFFF" opacity={0.7} transform="rotate(-35 114 44)" />
                  <circle cx="123" cy="41" r="2.2" fill="#FFFFFF" opacity={0.55} />
                </g>

                {/* 2. AWAN 1 (Awan Utama di Kiri Bawah) */}
                <g
                  filter="url(#hdCloudShadow)"
                  style={{ animation: "driftCloud1 10s ease-in-out infinite", transformOrigin: "108px 118px" }}
                >
                  {/* Lapisan Belakang Kedalaman */}
                  <ellipse cx="108" cy="118" rx="46" ry="22" fill="url(#hdDayCloudBack)" />
                  <circle cx="78" cy="120" r="18" fill="url(#hdDayCloudBack)" />
                  <circle cx="138" cy="120" r="18" fill="url(#hdDayCloudBack)" />

                  {/* Lapisan Depan Lembut & Fluffy */}
                  <ellipse cx="108" cy="116" rx="48" ry="22" fill="url(#hdDayCloudFront)" />
                  <circle cx="74" cy="118" r="20" fill="url(#hdDayCloudFront)" />
                  <circle cx="52" cy="124" r="15" fill="url(#hdDayCloudFront)" />
                  <circle cx="140" cy="118" r="20" fill="url(#hdDayCloudFront)" />
                  <circle cx="108" cy="98" r="24" fill="url(#hdDayCloudFront)" />
                  <rect x="46" y="114" width="124" height="26" rx="13" fill="url(#hdDayCloudFront)" />

                  {/* Kilau Puncak Awan 1 */}
                  <ellipse cx="108" cy="92" rx="15" ry="6" fill="#FFFFFF" opacity={0.6} />
                  <ellipse cx="74" cy="110" rx="11" ry="5" fill="#FFFFFF" opacity={0.35} />
                </g>

                {/* 3. AWAN 2 (Awan Pendamping di Kanan Bawah) */}
                <g
                  filter="url(#hdCloudShadow)"
                  style={{ animation: "driftCloud2 12s ease-in-out infinite", transformOrigin: "176px 126px" }}
                >
                  {/* Lapisan Belakang Kedalaman */}
                  <ellipse cx="176" cy="124" rx="42" ry="20" fill="url(#hdDayCloudBack)" />
                  <circle cx="150" cy="126" r="16" fill="url(#hdDayCloudBack)" />
                  <circle cx="202" cy="126" r="16" fill="url(#hdDayCloudBack)" />

                  {/* Lapisan Depan Lembut & Fluffy */}
                  <ellipse cx="176" cy="122" rx="44" ry="20" fill="url(#hdDayCloudFront)" />
                  <circle cx="148" cy="124" r="18" fill="url(#hdDayCloudFront)" />
                  <circle cx="204" cy="124" r="18" fill="url(#hdDayCloudFront)" />
                  <circle cx="224" cy="130" r="13" fill="url(#hdDayCloudFront)" />
                  <circle cx="176" cy="106" r="22" fill="url(#hdDayCloudFront)" />
                  <rect x="138" y="120" width="100" height="24" rx="12" fill="url(#hdDayCloudFront)" />

                  {/* Kilau Puncak Awan 2 */}
                  <ellipse cx="176" cy="100" rx="13" ry="5" fill="#FFFFFF" opacity={0.55} />
                  <ellipse cx="204" cy="116" rx="10" ry="4.5" fill="#FFFFFF" opacity={0.35} />
                </g>
              </g>
            ) : (
              /* ========================================================
                 NIGHTTIME MODE: REMBULAN JALAN-JALAN KELILING & 2 AWAN DI BAWAH
                 ======================================================== */
              <g className="transition-opacity duration-700">
                {/* 1. BINTANG-BINTANG BERKELIP HD DI LANGIT ATAS */}
                {[
                  { x: 34, y: 32, scale: 1.0, delay: "0s" },
                  { x: 68, y: 22, scale: 0.8, delay: "1.2s" },
                  { x: 198, y: 26, scale: 1.1, delay: "0.6s" },
                  { x: 236, y: 44, scale: 0.85, delay: "1.8s" },
                  { x: 40, y: 64, scale: 0.7, delay: "2.4s" },
                  { x: 242, y: 72, scale: 0.75, delay: "1.5s" },
                  { x: 138, y: 18, scale: 0.9, delay: "0.9s" },
                ].map((star, idx) => (
                  <path
                    key={idx}
                    d="M 0,-7 Q 0,0 7,0 Q 0,0 0,7 Q 0,0 -7,0 Q 0,0 0,-7 Z"
                    fill="#CBD5E1"
                    transform={`translate(${star.x}, ${star.y}) scale(${star.scale})`}
                    style={{
                      animation: "starTwinkleAnim 3s ease-in-out infinite",
                      animationDelay: star.delay,
                      transformOrigin: `${star.x}px ${star.y}px`,
                    }}
                  />
                ))}

                {/* 2. REMBULAN SABIT BERJALAN KELILING SANTAI (Di Langit Atas) */}
                <g style={{ animation: "celestialOrbitalStroll 15s ease-in-out infinite" }}>
                  {/* Pusat Posisi Awal Rembulan di (122, 50) */}
                  {/* Aura Cahaya Rembulan */}
                  <circle
                    cx="122"
                    cy="50"
                    r="44"
                    fill="url(#hdMoonAuraGrad)"
                    style={{ animation: "celestialPulse 5s ease-in-out infinite", transformOrigin: "122px 50px" }}
                  />

                  {/* Bulan Sabit Indah HD dengan Drop Glow */}
                  <path
                    d="M 122,26 C 140,26 154,38 154,50 C 154,62 140,74 122,74 C 112,74 106,70 100,64 C 114,64 126,56 126,50 C 126,42 116,34 102,34 C 109,29 115,26 122,26 Z"
                    fill="url(#hdMoonCoreGrad)"
                    filter="url(#hdMoonGlow)"
                    className="transition-transform duration-500 group-hover:scale-105"
                    style={{ transformOrigin: "122px 50px" }}
                  />

                  {/* Kawah Halus & Refleksi Lunar HD */}
                  <circle cx="139" cy="46" r="3.8" fill="#64748B" opacity={0.4} />
                  <circle cx="134" cy="60" r="2.8" fill="#64748B" opacity={0.35} />
                  <path
                    d="M 123,28 C 134,28 144,36 147,46 C 145,39 136,31 123,28 Z"
                    fill="#FFFFFF"
                    opacity={0.65}
                  />
                </g>

                {/* 3. AWAN MALAM 1 (Awan Utama di Kiri Bawah) */}
                <g
                  filter="url(#hdCloudShadow)"
                  style={{ animation: "driftCloud1 10s ease-in-out infinite", transformOrigin: "108px 118px" }}
                >
                  {/* Lapisan Belakang Kedalaman */}
                  <ellipse cx="108" cy="118" rx="46" ry="22" fill="url(#hdNightCloudBack)" />
                  <circle cx="78" cy="120" r="18" fill="url(#hdNightCloudBack)" />
                  <circle cx="138" cy="120" r="18" fill="url(#hdNightCloudBack)" />

                  {/* Lapisan Depan Lembut & Fluffy */}
                  <ellipse cx="108" cy="116" rx="48" ry="22" fill="url(#hdNightCloudFront)" />
                  <circle cx="74" cy="118" r="20" fill="url(#hdNightCloudFront)" />
                  <circle cx="52" cy="124" r="15" fill="url(#hdNightCloudFront)" />
                  <circle cx="140" cy="118" r="20" fill="url(#hdNightCloudFront)" />
                  <circle cx="108" cy="98" r="24" fill="url(#hdNightCloudFront)" />
                  <rect x="46" y="114" width="124" height="26" rx="13" fill="url(#hdNightCloudFront)" />

                  {/* Kilau Permukaan Awan Malam 1 */}
                  <ellipse cx="108" cy="92" rx="15" ry="6" fill="#FFFFFF" opacity={0.4} />
                  <ellipse cx="74" cy="110" rx="11" ry="5" fill="#FFFFFF" opacity={0.25} />
                </g>

                {/* 4. AWAN MALAM 2 (Awan Pendamping di Kanan Bawah) */}
                <g
                  filter="url(#hdCloudShadow)"
                  style={{ animation: "driftCloud2 12s ease-in-out infinite", transformOrigin: "176px 126px" }}
                >
                  {/* Lapisan Belakang Kedalaman */}
                  <ellipse cx="176" cy="124" rx="42" ry="20" fill="url(#hdNightCloudBack)" />
                  <circle cx="150" cy="126" r="16" fill="url(#hdNightCloudBack)" />
                  <circle cx="202" cy="126" r="16" fill="url(#hdNightCloudBack)" />

                  {/* Lapisan Depan Lembut & Fluffy */}
                  <ellipse cx="176" cy="122" rx="44" ry="20" fill="url(#hdNightCloudFront)" />
                  <circle cx="148" cy="124" r="18" fill="url(#hdNightCloudFront)" />
                  <circle cx="204" cy="124" r="18" fill="url(#hdNightCloudFront)" />
                  <circle cx="224" cy="130" r="13" fill="url(#hdNightCloudFront)" />
                  <circle cx="176" cy="106" r="22" fill="url(#hdNightCloudFront)" />
                  <rect x="138" y="120" width="100" height="24" rx="12" fill="url(#hdNightCloudFront)" />

                  {/* Kilau Permukaan Awan Malam 2 */}
                  <ellipse cx="176" cy="100" rx="13" ry="5" fill="#FFFFFF" opacity={0.35} />
                  <ellipse cx="204" cy="116" rx="10" ry="4.5" fill="#FFFFFF" opacity={0.2} />
                </g>
              </g>
            )}
          </svg>
        </div>

        {/* Top-Right Unified Capsule: Centered in-flow on mobile; floating top-right on md+ */}
        <div className="relative z-20 flex justify-center md:justify-end mb-3 sm:mb-4 md:mb-0 md:absolute md:top-5 md:right-6 select-none">
          <div className="inline-flex flex-wrap items-center justify-center md:justify-end gap-2 sm:gap-3 px-3 sm:px-4 py-1.5 sm:py-2 rounded-full bg-white/95 hover:bg-white backdrop-blur-md border border-white/95 shadow-xs text-[#2F3A2E] transition-all max-w-full">
            {/* Live Digital Clock */}
            <div className="flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-[#5C6B5C]" />
              <span className="font-mono font-bold text-xs tabular-nums tracking-tight text-[#2F3A2E]">
                {timeFormatted.hours}:{timeFormatted.minutes}:{timeFormatted.seconds}
              </span>
            </div>

            <span className="w-px h-3.5 bg-[#E0E5DC]" />

            {/* Localized Date */}
            <div className="flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-[#5C6B5C]" />
              <span className="text-[11px] sm:text-xs font-semibold text-[#2F3A2E] tracking-tight">
                <span className="hidden md:inline">{dateFormatted.dayName}, </span>
                {dateFormatted.dateNum} {dateFormatted.monthName}
                <span className="hidden sm:inline"> {dateFormatted.yearNum}</span>
              </span>
            </div>

            <span className="w-px h-3.5 bg-[#E0E5DC]" />

            {/* Day / Night Mode Switcher Button */}
            <button
              type="button"
              onClick={handleToggleTimeOfDay}
              className="flex items-center gap-1.5 text-xs font-bold text-[#2F3A2E] hover:opacity-80 transition-all active:scale-95 cursor-pointer"
              title={isDayTime ? "Beralih ke suasana Malam 🌙" : "Beralih ke suasana Siang ☀️"}
              aria-label="Ganti suasana Siang atau Malam"
            >
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${isDayTime ? "bg-[#F5B014]" : "bg-[#64748B]"
                  }`}
              />
              <span className="text-[11px] sm:text-xs font-bold leading-none">{isDayTime ? "Siang" : "Malam"}</span>
            </button>
          </div>
        </div>

        <div className="relative z-10 flex flex-col sm:flex-row items-start sm:items-center gap-5 sm:gap-8 md:pt-2">
          {/* Circular Ring Gauge */}
          <div className="relative w-28 h-28 sm:w-32 sm:h-32 lg:w-36 lg:h-36 ml-2 sm:ml-3 shrink-0 flex items-center justify-center select-none">
            <svg className="w-full h-full -rotate-90 transform" viewBox="0 0 100 100">
              <circle
                cx="50"
                cy="50"
                r="44"
                stroke={statusMeta.trackColor}
                strokeWidth="7"
                fill="none"
              />
              <circle
                cx="50"
                cy="50"
                r="44"
                stroke={statusMeta.ringColor}
                strokeWidth="7"
                strokeDasharray={276.46}
                strokeDashoffset={276.46 - (Math.min(100, burnoutIndex) / 100) * 276.46}
                strokeLinecap="round"
                fill="none"
                className="transition-all duration-1000 ease-out"
              />
              {/* 12 o'clock Status Indicator Dot */}
              <circle cx="94" cy="50" r="3.75" fill={statusMeta.ringColor} />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-3">
              <span className="text-3xl sm:text-4xl font-heading font-extrabold text-[#1E2E24] sensor-num leading-none">
                {Math.round(burnoutIndex)}
              </span>
              <span className="text-[9px] sm:text-[10px] text-[#5C6B5C] font-bold uppercase tracking-wide mt-1 whitespace-nowrap">
                Index / 100
              </span>
            </div>
          </div>

          {/* Title & Description */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-extrabold uppercase tracking-[0.1em] text-[#5C6B5C]">
                Dashboard Akademik
              </span>
            </div>
            <h2 className="text-2xl sm:text-[1.95rem] font-heading font-extrabold text-[#1E2E24] tracking-tight leading-tight">
              Burnout Risk Index
            </h2>
            <p className="text-xs sm:text-[13px] text-[#3E4F40] font-medium max-w-md leading-relaxed">
              {statusMeta.desc}
            </p>
            {floorApplied && floorReason && (
              <div
                data-testid="safety-floor-banner"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/80 border border-[#D9D3C1] text-[11px] font-bold text-[#2F3A2E]"
              >
                <AlertCircle className="w-3.5 h-3.5 text-[#D98A1C] shrink-0" />
                <span>{floorReason}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ========================================================
          2. ROW OF 4 CORE PARAMETER CARDS (Clean Output Display)
          ======================================================== */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {/* Card 1: Academic Load (KRS) */}
        <div className="relative overflow-hidden bg-[#FDFBF8] rounded-[1.6rem] border border-[#EDE6DB] shadow-[0_6px_22px_-6px_rgba(47,58,46,0.08),0_2px_6px_-2px_rgba(47,58,46,0.04)] hover:shadow-[0_10px_28px_-6px_rgba(47,58,46,0.11),0_3px_8px_-2px_rgba(47,58,46,0.05)] transition-all p-4 sm:p-5 flex flex-col justify-between min-h-[120px] sm:min-h-[126px] h-full min-w-0">
          <svg
            aria-hidden="true"
            viewBox="0 0 110 110"
            className="pointer-events-none select-none absolute bottom-0 right-0 w-24 h-24 sm:w-28 sm:h-28 text-[#EFEAE1]"
          >
            <circle cx="84" cy="86" r="44" fill="none" stroke="currentColor" strokeWidth="11" />
            <circle cx="84" cy="86" r="19" fill="none" stroke="currentColor" strokeWidth="11" />
          </svg>
          <div className="relative z-10 flex items-center gap-2.5 sm:gap-3 min-w-0">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-[#D9E0D1] flex items-center justify-center text-[#2F3A2E] shrink-0">
              <BookOpen className="w-[18px] h-[18px] text-[#2F3A2E]" />
            </div>
            <p className="text-xs sm:text-sm font-bold text-[#2F3A2E] truncate">Beban Kuliah</p>
          </div>
          <h3 className="relative z-10 mt-4 sm:mt-5 text-2xl sm:text-[2.1rem] font-heading font-extrabold text-[#2F3A2E] sensor-num tracking-tight leading-none">
            {academicLoadScore}
            <span className="text-xs sm:text-sm font-medium text-[#636B60] ml-1.5">Poin</span>
          </h3>
        </div>

        {/* Card 2: Screen Time (OS-Level System Idle & Activity Tracker + Event Log History) */}
        <div
          onClick={() => setIsScreenTimeModalOpen(true)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setIsScreenTimeModalOpen(true);
            }
          }}
          className="relative overflow-hidden bg-[#FDFBF8] rounded-[1.6rem] border border-[#EDE6DB] hover:border-[#CFD8C4] shadow-[0_6px_22px_-6px_rgba(47,58,46,0.08),0_2px_6px_-2px_rgba(47,58,46,0.04)] hover:shadow-[0_10px_28px_-6px_rgba(47,58,46,0.11),0_3px_8px_-2px_rgba(47,58,46,0.05)] transition-all p-4 sm:p-5 flex flex-col justify-between min-h-[120px] sm:min-h-[126px] h-full min-w-0 cursor-pointer group"
          title="Klik untuk melihat detail Waktu Layar & Riwayat Nyala Laptop (OS Event Log)"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 110 110"
            className="pointer-events-none select-none absolute bottom-0 right-0 w-24 h-24 sm:w-28 sm:h-28 text-[#EFEAE1]"
          >
            <circle cx="84" cy="86" r="44" fill="none" stroke="currentColor" strokeWidth="11" />
            <circle cx="84" cy="86" r="19" fill="none" stroke="currentColor" strokeWidth="11" />
          </svg>
          <div className="relative z-10 flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-[#D9E0D1] flex items-center justify-center text-[#2F3A2E] shrink-0">
                <Monitor className="w-[18px] h-[18px] text-[#2F3A2E]" />
              </div>
              <p className="text-xs sm:text-sm font-bold text-[#2F3A2E] leading-tight truncate">
                Waktu Layar
              </p>
            </div>
            <SlidersHorizontal className="w-4 h-4 text-[#636B60] group-hover:text-[#2F3A2E] transition-colors shrink-0" />
          </div>
          <h3 className="relative z-10 mt-4 sm:mt-5 text-2xl sm:text-[2.1rem] font-heading font-extrabold text-[#2F3A2E] sensor-num tracking-tight leading-none">
            {screenTimeHours}
            <span className="text-xs sm:text-sm font-medium text-[#636B60] ml-1.5">Jam</span>
          </h3>
        </div>

        {/* Card 3: Sleep Duration & Recovery (Automatic Passive Sleep Detector) */}
        <div
          onClick={() => setIsSleepModalOpen(true)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setIsSleepModalOpen(true);
            }
          }}
          className="relative overflow-hidden bg-[#FDFBF8] rounded-[1.6rem] border border-[#EDE6DB] hover:border-[#CFD8C4] shadow-[0_6px_22px_-6px_rgba(47,58,46,0.08),0_2px_6px_-2px_rgba(47,58,46,0.04)] hover:shadow-[0_10px_28px_-6px_rgba(47,58,46,0.11),0_3px_8px_-2px_rgba(47,58,46,0.05)] transition-all p-4 sm:p-5 flex flex-col justify-between min-h-[120px] sm:min-h-[126px] h-full min-w-0 cursor-pointer group"
          title="Klik untuk melihat detail deteksi tidur otomatis atau simulasi jam tidur"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 110 110"
            className="pointer-events-none select-none absolute bottom-0 right-0 w-24 h-24 sm:w-28 sm:h-28 text-[#EFEAE1]"
          >
            <circle cx="84" cy="86" r="44" fill="none" stroke="currentColor" strokeWidth="11" />
            <circle cx="84" cy="86" r="19" fill="none" stroke="currentColor" strokeWidth="11" />
          </svg>
          <div className="relative z-10 flex items-center justify-between gap-1.5 min-w-0">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-[#D9E0D1] flex items-center justify-center text-[#2F3A2E] shrink-0">
                <Moon className="w-[18px] h-[18px] text-[#2F3A2E]" />
              </div>
              <p className="text-xs sm:text-sm font-bold text-[#2F3A2E] leading-tight">
                Tidur Semalam
              </p>
            </div>
            <span
              className={`relative w-8 h-8 rounded-full flex items-center justify-center transition-colors shrink-0 ${sleepHours <= 0
                ? "bg-orange-50 border border-orange-200 text-orange-600 group-hover:bg-orange-100"
                : "text-[#636B60] group-hover:text-[#2F3A2E] group-hover:bg-[#FAF6F0]"
                }`}
              title={
                sleepHours <= 0
                  ? "Atur jam tidurmu terlebih dahulu agar deteksi tidur & burnout akurat"
                  : "Atur atau lihat detail deteksi jam tidur"
              }
            >
              <SlidersHorizontal className="w-4 h-4" />
              {sleepHours <= 0 && (
                <>
                  <span className="animate-ping absolute -top-1 -right-1 w-4 h-4 rounded-full bg-orange-400 opacity-60 pointer-events-none" />
                  <span className="min-w-[16px] h-[16px] px-1 rounded-full bg-orange-500 text-white font-extrabold text-[10px] leading-none flex items-center justify-center absolute -top-1 -right-1 ring-2 ring-[#FDFBF8] shadow-xs">
                    !
                  </span>
                </>
              )}
            </span>
          </div>
          <h3 className="relative z-10 mt-4 sm:mt-5 text-2xl sm:text-[2.1rem] font-heading font-extrabold text-[#2F3A2E] sensor-num tracking-tight leading-none">
            {sleepHours}
            <span className="text-xs sm:text-sm font-medium text-[#636B60] ml-1.5">Jam</span>
          </h3>
        </div>

        {/* Card 4: Verified Active Break (On-Demand MediaPipe 2 Mins) */}
        <div className="relative overflow-hidden bg-[#FDFBF8] rounded-[1.6rem] border border-[#EDE6DB] shadow-[0_6px_22px_-6px_rgba(47,58,46,0.08),0_2px_6px_-2px_rgba(47,58,46,0.04)] hover:shadow-[0_10px_28px_-6px_rgba(47,58,46,0.11),0_3px_8px_-2px_rgba(47,58,46,0.05)] transition-all p-4 sm:p-5 flex flex-col justify-between min-h-[120px] sm:min-h-[126px] h-full min-w-0">
          <svg
            aria-hidden="true"
            viewBox="0 0 110 110"
            className="pointer-events-none select-none absolute bottom-0 right-0 w-24 h-24 sm:w-28 sm:h-28 text-[#EFEAE1]"
          >
            <circle cx="84" cy="86" r="44" fill="none" stroke="currentColor" strokeWidth="11" />
            <circle cx="84" cy="86" r="19" fill="none" stroke="currentColor" strokeWidth="11" />
          </svg>
          <div className="relative z-10 flex items-center gap-2.5 sm:gap-3 min-w-0">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-[#D9E0D1] flex items-center justify-center text-[#2F3A2E] shrink-0">
              <Play className="w-[18px] h-[18px] fill-[#2F3A2E] text-[#2F3A2E] ml-0.5" />
            </div>
            <p className="text-xs sm:text-sm font-bold text-[#2F3A2E] truncate">Active Break</p>
          </div>
          <h3 className="relative z-10 mt-4 sm:mt-5 text-2xl sm:text-[2.1rem] font-heading font-extrabold text-[#2F3A2E] sensor-num tracking-tight leading-none">
            {verifiedBreakCount}
            <span className="text-xs sm:text-sm font-medium text-[#636B60] ml-1.5">Sesi</span>
          </h3>
        </div>
      </div>

      {/* ========================================================
          3. MAIN TWO-COLUMN SECTION (KRS Today & 14-Day History Trend)
          ======================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left Column: Smart Academic Planner - Today's KRS (7 cols) */}
        <div className="lg:col-span-7 flex flex-col">
          <div className="learnova-card p-5 sm:p-6 flex flex-col justify-between h-full">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2.5 pb-2.5">
                <div className="min-w-0">
                  <h3 className="font-heading font-extrabold text-base text-[#2F3A2E]">
                    {selectedDayFilter === "ALL"
                      ? "Seluruh Jadwal Kuliah (KRS)"
                      : selectedDayFilter === realTodayDayOfWeek
                        ? `Jadwal Kuliah Hari Ini (${DAY_NAMES[realTodayDayOfWeek - 1]})`
                        : `Jadwal Kuliah Hari ${DAY_NAMES[selectedDayFilter - 1]}`}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setIsKrsModalOpen(true)}
                  title={
                    schedules.length === 0
                      ? "Isi jadwal KRS terlebih dahulu agar perhitungan beban akademik & Burnout Index lebih akurat"
                      : "Kelola jadwal kuliah (KRS)"
                  }
                  className={`relative text-xs font-bold px-3 py-1.5 rounded-full border flex items-center gap-1.5 transition-colors shrink-0 cursor-pointer ${schedules.length === 0
                    ? "text-orange-700 bg-orange-50 hover:bg-orange-100 border-orange-200"
                    : "text-[#2F3A2E] bg-[#FAF6F0] hover:bg-[#CFD8C4] border-[#E8DDCF]"
                    }`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Tambah / Edit KRS</span>
                  {schedules.length === 0 && (
                    <span aria-hidden="true" className="contents">
                      <span className="animate-ping absolute -top-1 -right-1 w-4 h-4 rounded-full bg-orange-400 opacity-60 pointer-events-none" />
                      <span className="min-w-[16px] h-[16px] px-1 rounded-full bg-orange-500 text-white font-extrabold text-[10px] leading-none flex items-center justify-center absolute -top-1 -right-1 ring-2 ring-[#FDFBF8] shadow-xs">
                        !
                      </span>
                    </span>
                  )}
                </button>
              </div>

              {/* Filter Hari Perkuliahan */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-2.5 mb-1">
                <button
                  type="button"
                  onClick={() => setSelectedDayFilter(realTodayDayOfWeek)}
                  className={`px-2.5 py-1 rounded-xl text-[11px] font-extrabold transition-all shrink-0 cursor-pointer ${selectedDayFilter === realTodayDayOfWeek
                    ? "bg-[#CFD8C4] text-[#2F3A2E] border border-[#BCC8AE]"
                    : "bg-[#FAF6F0] text-[#636B60] hover:text-[#2F3A2E]"
                    }`}
                >
                  Hari Ini
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedDayFilter("ALL")}
                  className={`px-2.5 py-1 rounded-xl text-[11px] font-extrabold transition-all shrink-0 cursor-pointer ${selectedDayFilter === "ALL"
                    ? "bg-[#CFD8C4] text-[#2F3A2E] border border-[#BCC8AE]"
                    : "bg-[#FAF6F0] text-[#636B60] hover:text-[#2F3A2E]"
                    }`}
                >
                  Semua ({schedules.length})
                </button>
                {DAY_NAMES.slice(0, 6).map((dayLabel, idx) => {
                  const dayNum = idx + 1;
                  const countForDay = schedules.filter((s) => s.dayOfWeek === dayNum).length;
                  return (
                    <button
                      key={dayNum}
                      type="button"
                      onClick={() => setSelectedDayFilter(dayNum)}
                      className={`px-2.5 py-1 rounded-xl text-[11px] font-bold transition-all shrink-0 cursor-pointer ${selectedDayFilter === dayNum
                        ? "bg-[#CFD8C4] text-[#2F3A2E] font-extrabold"
                        : "bg-[#FAF6F0] text-[#636B60] hover:text-[#2F3A2E]"
                        }`}
                    >
                      {dayLabel.slice(0, 3)}
                      {countForDay > 0 ? ` (${countForDay})` : ""}
                    </button>
                  );
                })}
              </div>

              {/* Schedule List */}
              <div className="space-y-3 pt-1">
                {displayedSchedules.length === 0 ? (
                  <div className="flex-1 flex flex-col items-center justify-center p-6 rounded-2xl bg-[#FAF6F0] border border-[#E8DDCF] text-center space-y-2 min-h-[160px]">
                    <Calendar className="w-8 h-8 text-[#636B60] mx-auto" />
                    <p className="text-xs font-bold text-[#2F3A2E]">
                      Tidak Ada Jadwal Kuliah pada Hari Ini
                    </p>
                    <p className="text-[11px] text-[#636B60] max-w-xs">
                      Bagus untuk pemulihan energi! Pilih tab <strong>Semua ({schedules.length})</strong> untuk melihat seluruh mata kuliah KRS Anda.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3 max-h-[260px] overflow-y-auto pr-0.5">
                    {displayedSchedules.map((item, idx) => (
                      <div
                        key={item.id || `${item.subjectName}-${item.dayOfWeek}-${idx}`}
                        className="p-3.5 rounded-2xl bg-[#FAF6F0] border border-[#E8DDCF] flex items-center justify-between hover:bg-white hover:border-[#CFD8C4] transition-colors group"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-10 h-10 rounded-xl bg-white border border-[#E8DDCF] flex flex-col items-center justify-center text-[#2F3A2E] shrink-0 font-mono">
                            <span className="text-xs font-extrabold">{item.creditHours}</span>
                            <span className="text-[9px] text-[#636B60] uppercase">SKS</span>
                          </div>
                          <div className="min-w-0">
                            <h4 className="text-xs font-bold text-[#2F3A2E] truncate">
                              {item.subjectName}
                            </h4>
                            <p className="text-[10px] text-[#636B60] mt-0.5">
                              {DAY_NAMES[item.dayOfWeek - 1] || `Hari ${item.dayOfWeek}`} &bull;{" "}
                              {item.isPracticum ? "Praktikum (1.5x)" : "Teori (1.0x)"}
                              {item.startTime && item.endTime
                                ? ` · ${item.startTime}–${item.endTime}`
                                : ""}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteSchedule(item)}
                          className="w-7 h-7 rounded-xl bg-white hover:bg-[#FEE2E2] text-[#636B60] hover:text-[#DC2626] border border-[#E8DDCF] hover:border-[#FCA5A5] flex items-center justify-center transition-colors shadow-2xs group/del shrink-0"
                          title={`Hapus jadwal ${item.subjectName}`}
                          aria-label={`Hapus jadwal ${item.subjectName}`}
                        >
                          <Trash2 className="w-3.5 h-3.5 text-[#636B60] group-hover/del:text-[#DC2626] transition-colors" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* KRS Load Summary Bar */}
            <div className="pt-3 border-t border-[#E8DDCF] flex flex-wrap items-center justify-between gap-2 text-xs mt-4">
              <span className="text-[#636B60]">
                Total Bobot SKS Ditampilkan:{" "}
                <strong>{displayedSchedules.reduce((acc, s) => acc + s.creditHours, 0)} SKS</strong>
              </span>
              <span className="inline-flex items-center gap-1.5 font-bold text-xs text-[#2F3A2E] bg-[#EAE1D6] px-3.5 py-1.5 rounded-full">
                <BookOpen className="w-3.5 h-3.5 text-[#2F3A2E] shrink-0" />
                <span>Beban Kognitif: {academicLoadScore} Poin</span>
              </span>
            </div>
          </div>
        </div>

        {/* Right Column: 14-Day Performance Overview Chart (5 cols) */}
        <div className="lg:col-span-5 flex flex-col">
          <div className="learnova-card p-5 sm:p-6 flex flex-col justify-between h-full">
            <div>
              <div className="pb-3">
                <h3 className="font-heading font-extrabold text-base text-[#2F3A2E]">
                  Tren Burnout &amp; Pemulihan 14 Hari
                </h3>
                <p className="text-[11px] text-[#636B60]">
                  Perbandingan Burnout Index vs Skor Pemulihan
                </p>
              </div>

              <div className="h-52 w-full pt-2">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartData} margin={{ top: 5, right: 5, left: -25, bottom: 0 }}>
                    <defs>
                      <linearGradient id="burnoutGradient" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#2F3A2E" stopOpacity={0.35} />
                        <stop offset="95%" stopColor="#2F3A2E" stopOpacity={0.03} />
                      </linearGradient>
                      <linearGradient id="recoveryGradient" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#7A946E" stopOpacity={0.48} />
                        <stop offset="95%" stopColor="#CFD8C4" stopOpacity={0.05} />
                      </linearGradient>
                    </defs>
                    <XAxis
                      dataKey="logDate"
                      tick={{ fontSize: 10, fill: "#636B60" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 10, fill: "#636B60" }}
                      axisLine={false}
                      tickLine={false}
                      domain={[0, 100]}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "#FFFFFF",
                        color: "#2F3A2E",
                        borderRadius: "16px",
                        border: "1px solid #CFD8C4",
                        fontSize: "11px",
                        boxShadow: "0 8px 20px -4px rgba(47,58,46,0.12)",
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="burnoutIndex"
                      name="Burnout Index"
                      stroke="#2F3A2E"
                      strokeWidth={2.5}
                      fillOpacity={1}
                      fill="url(#burnoutGradient)"
                    />
                    <Area
                      type="monotone"
                      dataKey="recoveryScore"
                      name="Skor Pemulihan"
                      stroke="#7A946E"
                      strokeWidth={2.5}
                      fillOpacity={1}
                      fill="url(#recoveryGradient)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="pt-3 border-t border-[#E8DDCF] flex items-center justify-start gap-5 text-xs font-semibold text-[#2F3A2E] mt-4">
              <div className="flex items-center gap-2">
                <span className="w-3 h-3 rounded-full bg-[#2F3A2E] shrink-0" />
                <span>Burnout Index</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-3 h-3 rounded-full bg-[#7A946E] shrink-0" />
                <span>Skor Pemulihan</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ========================================================
          5. KRS SCHEDULE MODAL (Smart Academic Planner & PDF Parser)
          ======================================================== */}
      {isKrsModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl max-w-lg w-full p-4 sm:p-6 shadow-2xl border border-[#E8DDCF] space-y-5 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-[#E8DDCF]">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#E8DDCF] flex items-center justify-center text-[#2F3A2E]">
                  <BookOpen className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-heading font-extrabold text-base text-[#2F3A2E]">
                    Smart Academic Planner
                  </h3>
                  <p className="text-[11px] text-[#636B60]">Input Jadwal Kuliah &amp; Ekstraksi KRS Otomatis</p>
                </div>
              </div>
              <button
                onClick={() => setIsKrsModalOpen(false)}
                className="w-8 h-8 rounded-full bg-[#FAF6F0] hover:bg-[#CFD8C4] text-[#2F3A2E] flex items-center justify-center transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Tabs: PDF Upload vs Manual Form vs Daftar Matakuliah */}
            <div className="flex gap-2 p-1 bg-[#FAF6F0] rounded-2xl border border-[#E8DDCF]">
              <button
                type="button"
                onClick={() => setKrsModalTab("upload")}
                className={`flex-1 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${krsModalTab === "upload"
                  ? "bg-white text-[#2F3A2E] shadow-xs"
                  : "text-[#636B60] hover:text-[#2F3A2E]"
                  }`}
              >
                <UploadCloud className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Upload PDF</span>
                <span className="sm:hidden">PDF</span>
              </button>
              <button
                type="button"
                onClick={() => setKrsModalTab("manual")}
                className={`flex-1 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${krsModalTab === "manual"
                  ? "bg-white text-[#2F3A2E] shadow-xs"
                  : "text-[#636B60] hover:text-[#2F3A2E]"
                  }`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Input Manual</span>
                <span className="sm:hidden">Manual</span>
              </button>
              <button
                type="button"
                onClick={() => setKrsModalTab("manage")}
                className={`flex-1 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${krsModalTab === "manage"
                  ? "bg-white text-[#2F3A2E] shadow-xs"
                  : "text-[#636B60] hover:text-[#2F3A2E]"
                  }`}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Daftar ({schedules.length})</span>
              </button>
            </div>

            {/* Tab 1: Real PDF / Image KRS Upload Dropzone & Preview Editor (No Demo Button) */}
            {krsModalTab === "upload" ? (
              <div className="space-y-4">
                <input
                  ref={krsFileInputRef}
                  type="file"
                  accept=".pdf,application/pdf,image/png,image/jpeg,image/jpg,image/webp,.txt,.csv"
                  className="hidden"
                  onChange={(e) => {
                    const selected = e.target.files?.[0];
                    void handleKrsFileUpload(selected);
                  }}
                />

                {krsUploadError && (
                  <div className="p-3.5 rounded-2xl bg-[#FAF6F0] border border-[#CFD8C4] text-[#2F3A2E] text-xs flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div className="flex-1">
                      <p className="font-extrabold">Gagal Memproses Dokumen KRS</p>
                      <p className="text-[11px] mt-0.5">{krsUploadError}</p>
                    </div>
                  </div>
                )}

                {!krsPreviewItems ? (
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setIsDragOverKrs(true);
                    }}
                    onDragLeave={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setIsDragOverKrs(false);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setIsDragOverKrs(false);
                      const droppedFile = e.dataTransfer.files?.[0];
                      void handleKrsFileUpload(droppedFile);
                    }}
                    onClick={() => {
                      if (!isExtractingPdf) {
                        krsFileInputRef.current?.click();
                      }
                    }}
                    className={`p-7 border-2 border-dashed rounded-2xl text-center space-y-3 transition-all cursor-pointer ${isDragOverKrs
                      ? "border-[#2F3A2E] bg-[#CFD8C4]/30 scale-[1.01]"
                      : "border-[#CFD8C4] bg-[#FAF6F0] hover:border-[#CFD8C4]"
                      }`}
                  >
                    <div className="w-12 h-12 rounded-2xl bg-white text-[#2F3A2E] flex items-center justify-center mx-auto shadow-xs">
                      <FileText className="w-6 h-6 text-[#2F3A2E]" />
                    </div>
                    <div>
                      <p className="text-xs font-extrabold text-[#2F3A2E]">
                        {isExtractingPdf
                          ? `Mengekstrak ${krsUploadedFileName || "Dokumen KRS"}...`
                          : "Tarik & Lepas Berkas PDF / Screenshot KRS"}
                      </p>
                      <p className="text-[11px] text-[#636B60] mt-0.5">
                        Mendukung dokumen KRS resmi format PDF, PNG, atau JPG (maksimal 10 MB).
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        krsFileInputRef.current?.click();
                      }}
                      disabled={isExtractingPdf}
                      className="px-4 py-2.5 rounded-xl bg-[#CFD8C4] hover:bg-[#BCC8AE] text-[#2F3A2E] border border-[#BCC8AE] text-xs font-bold transition-all shadow-xs disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <UploadCloud className="w-3.5 h-3.5" />
                      <span>
                        {isExtractingPdf
                          ? "Mengekstrak Jadwal & SKS..."
                          : "Pilih File KRS & Ekstrak Otomatis"}
                      </span>
                    </button>
                  </div>
                ) : (
                  /* Interactive Preview & Review Table before Saving to DB */
                  <div className="space-y-3.5">
                    <div className="p-3 rounded-2xl bg-[#FAF6F0] border border-[#CFD8C4] flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div>
                        <span className="font-extrabold text-[#2F3A2E] block">
                          {krsPreviewItems.length} Mata Kuliah Berhasil Diekstrak (
                          {krsPreviewItems.reduce((sum, it) => sum + it.credit_hours, 0)} SKS)
                        </span>
                        <span className="text-[10px] text-[#636B60]">
                          Berkas: <strong>{krsUploadedFileName}</strong> &bull; Mesin:{" "}
                          <strong>{krsExtractionSource}</strong>
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setKrsPreviewItems(null);
                          setKrsUploadedFileName(null);
                          setKrsUploadError(null);
                        }}
                        className="px-2.5 py-1 rounded-xl bg-white hover:bg-[#FAF6F0] text-[#2F3A2E] border border-[#E8DDCF] text-[11px] font-bold cursor-pointer"
                      >
                        Ganti File
                      </button>
                    </div>

                    <div className="max-h-[250px] overflow-y-auto space-y-2 pr-1">
                      {krsPreviewItems.map((item, idx) => (
                        <div
                          key={idx}
                          className="p-2.5 rounded-xl bg-[#FAF6F0] border border-[#E8DDCF] space-y-2 text-xs"
                        >
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={item.subject_name}
                              onChange={(e) =>
                                handleUpdatePreviewItem(idx, { subject_name: e.target.value })
                              }
                              className="flex-1 min-w-0 px-2.5 py-1 rounded-lg bg-white border border-[#E8DDCF] font-bold text-xs text-[#2F3A2E]"
                              placeholder="Nama Mata Kuliah"
                            />
                            <button
                              type="button"
                              onClick={() => handleRemovePreviewItem(idx)}
                              className="w-7 h-7 rounded-lg bg-white hover:bg-[#FEE2E2] text-[#636B60] hover:text-[#DC2626] border border-[#E8DDCF] flex items-center justify-center shrink-0 cursor-pointer"
                              title="Hapus baris ini"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <select
                              value={item.day_of_week}
                              onChange={(e) =>
                                handleUpdatePreviewItem(idx, {
                                  day_of_week: e.target.value as DayOfWeekIndonesian,
                                })
                              }
                              className="px-2 py-1 rounded-lg bg-white border border-[#E8DDCF] text-[11px] font-semibold text-[#2F3A2E]"
                            >
                              {VALID_DAYS_ID.map((d) => (
                                <option key={d} value={d}>
                                  {d}
                                </option>
                              ))}
                            </select>

                            <select
                              value={item.credit_hours}
                              onChange={(e) =>
                                handleUpdatePreviewItem(idx, {
                                  credit_hours: Number(e.target.value) || 2,
                                })
                              }
                              className="px-2 py-1 rounded-lg bg-white border border-[#E8DDCF] text-[11px] font-semibold text-[#2F3A2E]"
                            >
                              {[1, 2, 3, 4, 5, 6].map((sks) => (
                                <option key={sks} value={sks}>
                                  {sks} SKS
                                </option>
                              ))}
                            </select>

                            <select
                              value={item.class_type}
                              onChange={(e) =>
                                handleUpdatePreviewItem(idx, {
                                  class_type: e.target.value as "teori" | "praktikum",
                                })
                              }
                              className="px-2 py-1 rounded-lg bg-white border border-[#E8DDCF] text-[11px] font-semibold text-[#2F3A2E]"
                            >
                              <option value="teori">Teori (1.0x)</option>
                              <option value="praktikum">Praktikum (1.5x)</option>
                            </select>
                          </div>
                        </div>
                      ))}
                    </div>

                    <label className="flex items-center gap-2 text-xs font-semibold text-[#2F3A2E] cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={replaceExistingKrs}
                        onChange={(e) => setReplaceExistingKrs(e.target.checked)}
                        className="rounded text-[#2F3A2E]"
                      />
                      <span>Ganti seluruh jadwal kuliah lama dengan hasil ekstraksi KRS ini</span>
                    </label>

                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setKrsPreviewItems(null)}
                        className="px-3.5 py-2 rounded-xl text-xs font-bold text-[#636B60] hover:text-[#2F3A2E] cursor-pointer"
                      >
                        Batal
                      </button>
                      <button
                        type="button"
                        disabled={isConfirmingKrs}
                        onClick={() => void handleConfirmExtractedKrs()}
                        className="px-4 py-2 rounded-xl bg-[#CFD8C4] hover:bg-[#BCC8AE] text-[#2F3A2E] border border-[#BCC8AE] text-xs font-extrabold flex items-center gap-1.5 shadow-xs disabled:opacity-50 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>
                          {isConfirmingKrs
                            ? "Menyimpan Jadwal..."
                            : `Simpan ${krsPreviewItems.length} Mata Kuliah`}
                        </span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : krsModalTab === "manual" ? (
              /* Tab 2: Manual Form */
              <form onSubmit={handleAddCourse} className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-[#2F3A2E] mb-1">
                    Nama Matakuliah
                  </label>
                  <input
                    type="text"
                    required
                    value={newSubjectName}
                    onChange={(e) => setNewSubjectName(e.target.value)}
                    placeholder="Contoh: Pemrograman Mobile Lanjut"
                    className="w-full px-3.5 py-2 text-xs bg-[#FAF6F0] border border-[#E8DDCF] rounded-xl text-[#2F3A2E] focus:outline-none focus:border-[#CFD8C4] focus:bg-white transition-all"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-[#2F3A2E] mb-1">
                      Hari Perkuliahan
                    </label>
                    <select
                      value={newDayOfWeek}
                      onChange={(e) => setNewDayOfWeek(Number(e.target.value))}
                      className="w-full px-3.5 py-2 text-xs bg-[#FAF6F0] border border-[#E8DDCF] rounded-xl text-[#2F3A2E] focus:outline-none focus:border-[#CFD8C4] focus:bg-white transition-all"
                    >
                      {DAY_NAMES.map((name, idx) => (
                        <option key={idx + 1} value={idx + 1}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-[#2F3A2E] mb-1">
                      Bobot SKS
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={6}
                      value={newCreditHours}
                      onChange={(e) => {
                        const raw = e.target.value;
                        if (raw === "") {
                          setNewCreditHours("");
                          return;
                        }
                        const parsed = Number(raw.replace(/^0+(?=\d)/, ""));
                        if (Number.isFinite(parsed)) {
                          setNewCreditHours(Math.min(6, Math.max(0, parsed)));
                        }
                      }}
                      onBlur={() => {
                        if (newCreditHours === "" || newCreditHours < 1) {
                          setNewCreditHours(1);
                        }
                      }}
                      className="w-full px-3.5 py-2 text-xs bg-[#FAF6F0] border border-[#E8DDCF] rounded-xl text-[#2F3A2E] focus:outline-none focus:border-[#CFD8C4] focus:bg-white transition-all"
                    />
                  </div>
                </div>

                {/* Toggles */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <label className="flex items-center gap-2 p-2.5 rounded-xl bg-[#FAF6F0] border border-[#E8DDCF] cursor-pointer text-xs font-semibold text-[#2F3A2E]">
                    <input
                      type="checkbox"
                      checked={newIsPracticum}
                      onChange={(e) => setNewIsPracticum(e.target.checked)}
                      className="rounded text-[#2F3A2E] focus:ring-0"
                    />
                    <span>Praktikum (Bobot 1.5x)</span>
                  </label>

                  <label className="flex items-center gap-2 p-2.5 rounded-xl bg-[#FAF6F0] border border-[#E8DDCF] cursor-pointer text-xs font-semibold text-[#2F3A2E]">
                    <input
                      type="checkbox"
                      checked={newIsExamWeek}
                      onChange={(e) => setNewIsExamWeek(e.target.checked)}
                      className="rounded text-[#2F3A2E] focus:ring-0"
                    />
                    <span>Pekan Ujian (H-7)</span>
                  </label>
                </div>

                <div className="pt-2 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setIsKrsModalOpen(false)}
                    className="px-4 py-2 rounded-xl text-xs font-bold text-[#636B60] hover:text-[#2F3A2E] transition-colors"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 rounded-xl text-xs font-bold bg-[#CFD8C4] text-[#2F3A2E] hover:bg-[#BCC8AE] border border-[#BCC8AE] transition-colors shadow-xs"
                  >
                    Simpan Matakuliah
                  </button>
                </div>
              </form>
            ) : (
              /* Tab 3: Daftar & Hapus Matakuliah */
              <div className="space-y-3">
                <div className="flex items-center justify-between text-xs text-[#636B60]">
                  <span>Total Matakuliah: <strong>{schedules.length}</strong></span>
                  <span>Total Beban: <strong>{schedules.reduce((acc, s) => acc + s.creditHours, 0)} SKS</strong></span>
                </div>

                {schedules.length === 0 ? (
                  <div className="p-6 rounded-2xl bg-[#FAF6F0] border border-[#E8DDCF] text-center space-y-2">
                    <Calendar className="w-8 h-8 text-[#636B60] mx-auto" />
                    <p className="text-xs font-bold text-[#2F3A2E]">Belum Ada Matakuliah</p>
                    <p className="text-[11px] text-[#636B60]">
                      Tambahkan matakuliah baru melalui tab Input Manual atau Upload PDF.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1 divide-y divide-[#E8DDCF]">
                    {schedules.map((item, idx) => (
                      <div
                        key={item.id || `${item.subjectName}-${item.dayOfWeek}-${idx}`}
                        className="pt-2 pb-1 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-14 text-center px-2 py-1 rounded-lg bg-[#FAF6F0] text-[10px] font-extrabold text-[#2F3A2E] shrink-0">
                            {DAY_NAMES[item.dayOfWeek - 1] || `Hari ${item.dayOfWeek}`}
                          </span>
                          <div className="min-w-0">
                            <p className="font-bold text-[#2F3A2E] truncate">{item.subjectName}</p>
                            <p className="text-[10px] text-[#636B60]">
                              {item.creditHours} SKS · {item.isPracticum ? "Praktikum (1.5x)" : "Teori (1.0x)"}
                              {item.isExamWeek ? " · Ujian (+3.0)" : ""}
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleDeleteSchedule(item)}
                          className="w-7 h-7 rounded-xl bg-white hover:bg-[#FEE2E2] text-[#636B60] hover:text-[#DC2626] border border-[#E8DDCF] hover:border-[#FCA5A5] flex items-center justify-center transition-colors shadow-2xs shrink-0 group/del"
                          title={`Hapus ${item.subjectName}`}
                          aria-label={`Hapus ${item.subjectName}`}
                        >
                          <Trash2 className="w-3.5 h-3.5 text-[#636B60] group-hover/del:text-[#DC2626] transition-colors" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================
          6. AUTO-SLEEP INSPECTOR & PASSIVE WAKEUP SIMULATOR MODAL
          ======================================================== */}
      {isSleepModalOpen && (() => {
        const parseTimelinePct = (hhmm: string): number | null => {
          const m = /^(\d{1,2}):(\d{2})$/.exec((hhmm || "").trim());
          if (!m) return null;
          const h = Number(m[1]);
          const min = Number(m[2]);
          if (h > 23 || min > 59) return null;
          const offsetMins = h >= 18 ? (h - 21) * 60 + min : (h + 3) * 60 + min;
          return Math.min(100, Math.max(0, (offsetMins / 720) * 100));
        };
        const startPct = autoSleep.sleepHours > 0 ? parseTimelinePct(autoSleep.bedTime) : null;
        const endPct = autoSleep.sleepHours > 0 ? parseTimelinePct(autoSleep.wakeTime) : null;
        const barLeft = startPct !== null && endPct !== null ? Math.min(startPct, endPct) : 0;
        const barWidth =
          startPct !== null && endPct !== null ? Math.max(0, endPct - startPct) : 0;
        const formattedSleepHours = Number(autoSleep.sleepHours || 0)
          .toFixed(1)
          .replace(".", ",");

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4 animate-in fade-in duration-200">
            <div className="bg-[#FDFBF8] rounded-[2rem] max-w-[500px] w-full p-6 sm:p-7 shadow-2xl border border-[#E8DDCF] space-y-6 max-h-[92vh] overflow-y-auto">
              {/* Header */}
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3.5">
                  <div className="w-12 h-12 rounded-2xl bg-[#CFD8C4]/75 border border-[#BCC8AE]/60 flex items-center justify-center text-[#2F3A2E] shrink-0">
                    <Moon className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-heading font-extrabold text-xl text-[#2F3A2E] leading-tight">
                      Deteksi Jam Tidur
                    </h3>
                    <p className="text-xs text-[#636B60] mt-0.5">
                      Otomatis dari inaktivitas layar malam
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsSleepModalOpen(false)}
                  aria-label="Tutup modal deteksi jam tidur"
                  className="w-10 h-10 rounded-full bg-[#FAF6F0] hover:bg-[#EFE8DB] border border-[#E8DDCF]/70 text-[#2F3A2E] flex items-center justify-center transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Hero Sleep Summary Card */}
              <div className="rounded-[1.6rem] bg-[#FAF6F0] border border-[#ECE5DA] p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <span className="text-xs font-medium text-[#636B60] block">
                      Tidur bersih
                    </span>
                    <div className="flex items-baseline gap-1.5 mt-1">
                      <span className="font-heading font-extrabold text-5xl tracking-tight text-[#2F3A2E] leading-none">
                        {formattedSleepHours}
                      </span>
                      <span className="text-xl font-semibold text-[#2F3A2E]">jam</span>
                    </div>
                  </div>
                  <span className="px-4 py-1.5 rounded-full bg-[#2F3A2E] text-white text-xs font-bold tracking-tight shrink-0 mb-1">
                    {sleepClinicalMeta.label}
                  </span>
                </div>

                {/* Sleep Timeline Bar (21:00 - 09:00) */}
                <div className="space-y-2 pt-1">
                  <div className="relative h-2.5 w-full rounded-full bg-[#E5E0D5] overflow-hidden">
                    {barWidth > 0 && (
                      <div
                        className="absolute top-0 bottom-0 rounded-full bg-[#2F3A2E] transition-all duration-300"
                        style={{ left: `${barLeft}%`, width: `${barWidth}%` }}
                      />
                    )}
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-medium text-[#636B60] tabular-nums">
                    <span>21:00</span>
                    <span>00:00</span>
                    <span>03:00</span>
                    <span>06:00</span>
                    <span>09:00</span>
                  </div>
                </div>

                {/* 3 Metric Sub-Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                  <div className="rounded-2xl bg-white border border-[#ECE5DA] px-3.5 py-3">
                    <span className="text-[11px] text-[#636B60] block leading-snug">
                      Terakhir aktif malam
                    </span>
                    <strong className="font-heading font-extrabold text-lg text-[#2F3A2E] block mt-1 tabular-nums">
                      {autoSleep.bedTime}
                    </strong>
                  </div>
                  <div className="rounded-2xl bg-white border border-[#ECE5DA] px-3.5 py-3">
                    <span className="text-[11px] text-[#636B60] block leading-snug">
                      Pertama aktif pagi
                    </span>
                    <strong className="font-heading font-extrabold text-lg text-[#2F3A2E] block mt-1 tabular-nums">
                      {autoSleep.wakeTime}
                    </strong>
                  </div>
                  <div className="rounded-2xl bg-white border border-[#ECE5DA] px-3.5 py-3">
                    <span className="text-[11px] text-[#636B60] block leading-snug">
                      Kontribusi recovery
                    </span>
                    <div className="mt-1 tabular-nums">
                      <strong className="font-heading font-extrabold text-lg text-[#2F3A2E]">
                        +{autoSleep.recoveryPoints}
                      </strong>
                      <span className="text-xs font-semibold text-[#636B60]">/40</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Coba simulasi */}
              <div className="space-y-2.5">
                <p className="text-sm font-bold text-[#2F3A2E]">Coba simulasi</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      void autoSleepTracker.simulateSleepWindow(
                        "02:15",
                        "06:30",
                        "OVERNIGHT_INACTIVITY",
                        15
                      );
                    }}
                    className="px-4 py-3 rounded-2xl bg-white hover:bg-[#FAF6F0] border border-[#E8DDCF] hover:border-[#CFD8C4] text-left transition-all cursor-pointer"
                  >
                    <div className="text-sm font-bold text-[#2F3A2E]">Begadang</div>
                    <div className="text-xs text-[#636B60] mt-0.5">4,0 jam</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      void autoSleepTracker.simulateSleepWindow(
                        "00:30",
                        "06:30",
                        "OVERNIGHT_INACTIVITY",
                        15
                      );
                    }}
                    className="px-4 py-3 rounded-2xl bg-white hover:bg-[#FAF6F0] border border-[#E8DDCF] hover:border-[#CFD8C4] text-left transition-all cursor-pointer"
                  >
                    <div className="text-sm font-bold text-[#2F3A2E]">Defisit</div>
                    <div className="text-xs text-[#636B60] mt-0.5">5,8 jam</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      void autoSleepTracker.simulateSleepWindow(
                        "23:00",
                        "06:45",
                        "OS_POWER_MONITOR",
                        15
                      );
                    }}
                    className="px-4 py-3 rounded-2xl bg-white hover:bg-[#FAF6F0] border border-[#E8DDCF] hover:border-[#CFD8C4] text-left transition-all cursor-pointer"
                  >
                    <div className="text-sm font-bold text-[#2F3A2E]">Optimal</div>
                    <div className="text-xs text-[#636B60] mt-0.5">7,5 jam</div>
                  </button>
                </div>
              </div>

              {/* Atur manual */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void autoSleepTracker.simulateSleepWindow(
                    customBedTime,
                    customWakeTime,
                    "OVERNIGHT_INACTIVITY",
                    Number(customLatencyMins) || 0
                  );
                  setIsSleepModalOpen(false);
                }}
                className="space-y-4"
              >
                <div className="space-y-2.5">
                  <p className="text-sm font-bold text-[#2F3A2E]">Atur manual</p>
                  <div className="grid grid-cols-2 sm:grid-cols-12 gap-2.5">
                    <div className="col-span-1 sm:col-span-5">
                      <label className="block text-xs font-medium text-[#636B60] mb-1.5">
                        Layar mati
                      </label>
                      <input
                        type="time"
                        value={customBedTime}
                        onChange={(e) => setCustomBedTime(e.target.value)}
                        className="w-full px-3 sm:px-3.5 py-2.5 text-sm font-semibold bg-white border border-[#E8DDCF] focus:border-[#2F3A2E] focus:outline-none rounded-2xl text-[#2F3A2E] tabular-nums"
                      />
                    </div>
                    <div className="col-span-1 sm:col-span-4">
                      <label className="block text-xs font-medium text-[#636B60] mb-1.5">
                        Layar aktif
                      </label>
                      <input
                        type="time"
                        value={customWakeTime}
                        onChange={(e) => setCustomWakeTime(e.target.value)}
                        className="w-full px-3 sm:px-3.5 py-2.5 text-sm font-semibold bg-white border border-[#E8DDCF] focus:border-[#2F3A2E] focus:outline-none rounded-2xl text-[#2F3A2E] tabular-nums"
                      />
                    </div>
                    <div className="col-span-2 sm:col-span-3">
                      <label className="block text-xs font-medium text-[#636B60] mb-1.5 truncate">
                        Latensi (menit)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={120}
                        value={customLatencyMins}
                        onChange={(e) => {
                          const raw = e.target.value;
                          if (raw === "") {
                            setCustomLatencyMins("");
                            return;
                          }
                          const parsed = Number(raw.replace(/^0+(?=\d)/, ""));
                          if (Number.isFinite(parsed)) {
                            setCustomLatencyMins(Math.min(120, Math.max(0, parsed)));
                          }
                        }}
                        onBlur={() => {
                          if (customLatencyMins === "") setCustomLatencyMins(0);
                        }}
                        className="w-full px-3.5 py-2.5 text-sm font-semibold bg-white border border-[#E8DDCF] focus:border-[#2F3A2E] focus:outline-none rounded-2xl text-[#2F3A2E] tabular-nums"
                      />
                    </div>
                  </div>
                </div>

                {/* Footer Actions */}
                <div className="flex items-center justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setIsSleepModalOpen(false)}
                    className="px-5 py-2.5 rounded-2xl text-sm font-semibold text-[#636B60] hover:text-[#2F3A2E] transition-colors cursor-pointer"
                  >
                    Tutup
                  </button>
                  <button
                    type="submit"
                    className="px-6 py-2.5 rounded-2xl text-sm font-bold bg-[#2F3A2E] hover:bg-[#232C22] text-white transition-colors shadow-xs cursor-pointer"
                  >
                    Terapkan &amp; Sinkronkan
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* ========================================================
          7. OS SCREEN TIME & POWER EVENT LOG INSPECTOR MODAL
          ======================================================== */}
      {isScreenTimeModalOpen && (() => {
        const todayDateKey = getLocalDateKey();
        const yesterdayDateKey = shiftDateKey(todayDateKey, -1);
        const bootHistory = osScreenTime.bootHistory;
        const historyRange = osScreenTime.bootHistoryRange;
        const sleepEstimate = osScreenTime.overnightSleepEstimate ?? historyRange?.overnightSleepEstimate ?? null;

        const dailySummariesDesc = historyRange?.dailySummaries?.length
          ? [...historyRange.dailySummaries].sort((a, b) => b.dateKey.localeCompare(a.dateKey))
          : [
            {
              dateKey: todayDateKey,
              totalActiveSeconds: bootHistory?.historyActiveSeconds ?? 0,
              totalActiveMinutes: Math.floor((bootHistory?.historyActiveSeconds ?? 0) / 60),
              sessions: bootHistory?.sessionsToday ?? [],
            },
          ];

        const activeDaySummary =
          dailySummariesDesc.find((d) => d.dateKey === selectedHistoryDateKey) ??
          dailySummariesDesc[0];
        const sessions = activeDaySummary?.sessions ?? [];
        const selectedDayHours = activeDaySummary
          ? Number((activeDaySummary.totalActiveSeconds / 3600).toFixed(2))
          : 0;

        const formatDayChipLabel = (dateKey: string): string => {
          if (dateKey === todayDateKey) return "Hari Ini";
          if (dateKey === yesterdayDateKey) return "Kemarin";
          try {
            return new Intl.DateTimeFormat("id-ID", {
              weekday: "short",
              day: "numeric",
            }).format(new Date(`${dateKey}T12:00:00Z`));
          } catch {
            return dateKey.slice(5);
          }
        };

        const formatDayLongLabel = (dateKey: string): string => {
          if (dateKey === todayDateKey) return "Hari Ini";
          if (dateKey === yesterdayDateKey) return "Kemarin";
          try {
            return new Intl.DateTimeFormat("id-ID", {
              weekday: "long",
              day: "numeric",
              month: "short",
            }).format(new Date(`${dateKey}T12:00:00Z`));
          } catch {
            return dateKey;
          }
        };

        const formatCompactDuration = (seconds: number): string => {
          const mins = Math.floor(Math.max(0, seconds) / 60);
          if (mins >= 60) {
            const h = Math.floor(mins / 60);
            const m = mins % 60;
            return m > 0 ? `${h}j ${m}m` : `${h}j`;
          }
          return `${mins}m`;
        };

        const historyHours = bootHistory
          ? Number((bootHistory.historyActiveSeconds / 3600).toFixed(2))
          : 0;
        const formattedHours = Number(screenTimeHours || 0)
          .toFixed(2)
          .replace(".", ",");

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4 animate-in fade-in duration-200">
            <div className="bg-[#FDFBF8] rounded-[2rem] max-w-[540px] w-full p-6 sm:p-7 shadow-2xl border border-[#E8DDCF] space-y-5 max-h-[92vh] overflow-y-auto">
              {/* Header */}
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3.5">
                  <div className="w-12 h-12 rounded-2xl bg-[#CFD8C4]/75 border border-[#BCC8AE]/60 flex items-center justify-center text-[#2F3A2E] shrink-0">
                    <Monitor className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-heading font-extrabold text-xl text-[#2F3A2E] leading-tight">
                      Waktu Layar &amp; Riwayat Akun
                    </h3>
                    <p className="text-xs text-[#636B60] mt-0.5">
                      Sensor Idle OS Real-Time &bull; {bootHistory?.sourceLabel || "Terisolasi per Akun"}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsScreenTimeModalOpen(false)}
                  aria-label="Tutup modal detail waktu layar"
                  className="w-10 h-10 rounded-full bg-[#FAF6F0] hover:bg-[#EFE8DB] border border-[#E8DDCF]/70 text-[#2F3A2E] flex items-center justify-center transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Hero Summary */}
              <div className="rounded-[1.6rem] bg-[#FAF6F0] border border-[#ECE5DA] p-5 space-y-4">
                <div className="flex items-end justify-between gap-3">
                  <div>
                    <span className="text-xs font-medium text-[#636B60] block">
                      Total waktu layar hari ini
                    </span>
                    <div className="flex items-baseline gap-1.5 mt-1">
                      <span className="font-heading font-extrabold text-5xl tracking-tight text-[#2F3A2E] leading-none">
                        {formattedHours}
                      </span>
                      <span className="text-xl font-semibold text-[#2F3A2E]">jam</span>
                    </div>
                    <p className="text-[11px] font-mono text-[#636B60] mt-1">
                      Durasi tepat: {osScreenTime.formattedHMS}
                    </p>
                  </div>
                  <span
                    className={`px-3.5 py-1.5 rounded-full text-xs font-bold shrink-0 mb-1 ${osScreenTime.isOsActive
                      ? "bg-[#2F3A2E] text-white"
                      : "bg-[#E8DDCF] text-[#2F3A2E]"
                      }`}
                  >
                    {osScreenTime.isOsActive
                      ? "OS Aktif"
                      : `Idle ${Math.floor(osScreenTime.osIdleSeconds / 60)}m`}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="rounded-2xl bg-white border border-[#ECE5DA] px-3.5 py-3">
                    <span className="text-[11px] text-[#636B60] block">
                      Waktu layar akun hari ini
                    </span>
                    <strong className="font-heading font-extrabold text-lg text-[#2F3A2E] block mt-1 tabular-nums">
                      {historyHours.toFixed(2).replace(".", ",")} jam
                    </strong>
                  </div>
                  <div className="rounded-2xl bg-white border border-[#ECE5DA] px-3.5 py-3">
                    <span className="text-[11px] text-[#636B60] block">
                      Status idle keyboard/mouse
                    </span>
                    <strong className="font-heading font-extrabold text-lg text-[#2F3A2E] block mt-1 tabular-nums">
                      {osScreenTime.osIdleSeconds}d <span className="text-xs font-medium text-[#636B60]">/ 180d</span>
                    </strong>
                  </div>
                </div>

                {sleepEstimate && (
                  <div className="rounded-2xl bg-white border border-[#E8DDCF] px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 text-[#2F3A2E] min-w-0">
                      <Moon className="w-4 h-4 text-[#636B60] shrink-0" />
                      <span className="truncate">
                        Tidur semalam (OS Log):{" "}
                        <strong className="font-bold tabular-nums">
                          {sleepEstimate.bedTime} &ndash; {sleepEstimate.wakeTime}
                        </strong>{" "}
                        ({sleepEstimate.estimatedSleepHours.toFixed(1).replace(".", ",")} jam)
                      </span>
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-[#CFD8C4]/70 text-[#2F3A2E] text-[10px] font-bold shrink-0">
                      {sleepEstimate.confidence === "HIGH" ? "Akurasi Tinggi" : "Estimasi"}
                    </span>
                  </div>
                )}
              </div>

              {/* 7-Day Desktop Activity History Inspector */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-[#2F3A2E]">
                      Riwayat Waktu Layar Akun 7 Hari Terakhir
                    </p>
                    <p className="text-[11px] text-[#636B60]">
                      {formatDayLongLabel(activeDaySummary.dateKey)} &bull;{" "}
                      {selectedDayHours.toFixed(2).replace(".", ",")} jam ({sessions.length} Sesi)
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isRefreshingOsHistory}
                    onClick={async () => {
                      setIsRefreshingOsHistory(true);
                      try {
                        await screenTimeTracker.refreshBootHistory();
                      } finally {
                        setIsRefreshingOsHistory(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#FAF6F0] hover:bg-[#CFD8C4] border border-[#E8DDCF] text-xs font-bold text-[#2F3A2E] transition-colors cursor-pointer disabled:opacity-60 shrink-0"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingOsHistory ? "animate-spin" : ""}`} />
                    <span>Segarkan Log OS</span>
                  </button>
                </div>

                {/* Day Selector Strip */}
                <div className="grid grid-cols-4 sm:grid-cols-7 gap-1.5">
                  {dailySummariesDesc.map((day) => {
                    const isSelected = day.dateKey === activeDaySummary.dateKey;
                    return (
                      <button
                        key={day.dateKey}
                        type="button"
                        onClick={() => setSelectedHistoryDateKey(day.dateKey)}
                        className={`rounded-xl px-2 py-2 text-center border transition-colors cursor-pointer ${isSelected
                          ? "bg-[#2F3A2E] border-[#2F3A2E] text-white"
                          : "bg-white border-[#E8DDCF] text-[#2F3A2E] hover:bg-[#FAF6F0]"
                          }`}
                      >
                        <span className="block text-[10px] font-bold truncate">
                          {formatDayChipLabel(day.dateKey)}
                        </span>
                        <span
                          className={`block text-[11px] font-mono mt-0.5 tabular-nums ${isSelected ? "text-[#CFD8C4]" : "text-[#636B60]"
                            }`}
                        >
                          {formatCompactDuration(day.totalActiveSeconds)}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {sessions.length > 0 ? (
                  <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                    {sessions.map((s, idx) => (
                      <div
                        key={`${s.startIso}-${idx}`}
                        className="rounded-2xl bg-white border border-[#E8DDCF] px-4 py-2.5 flex items-center justify-between gap-3 text-xs"
                      >
                        <div>
                          <div className="font-bold text-[#2F3A2E] tabular-nums">
                            {s.startLabel} &ndash; {s.endLabel}
                          </div>
                          <div className="text-[11px] text-[#636B60]">{s.startSource}</div>
                        </div>
                        <span className="px-2.5 py-1 rounded-full bg-[#FAF6F0] border border-[#E8DDCF] font-mono font-bold text-[#2F3A2E] shrink-0">
                          {s.durationMinutes} mnt
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-2xl bg-[#FAF6F0] border border-[#E8DDCF] p-3.5 text-xs text-[#636B60] leading-relaxed">
                    {osScreenTime.trackingDisabledByConsent
                      ? "Pelacakan Screen Time & Log Daya OS saat ini dinonaktifkan sesuai preferensi privasi Anda. Aktifkan kembali di Pengaturan jika ingin memantau durasi layar otomatis."
                      : bootHistory?.supported === false
                        ? "Log event nyala OS otomatis tersedia di Windows / macOS; saat ini memakai sensor idle real-time."
                        : `Belum ada catatan transisi Boot / Wake / Sleep pada ${formatDayLongLabel(activeDaySummary.dateKey).toLowerCase()} dari Event Log OS.`}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end pt-1">
                <button
                  type="button"
                  onClick={() => setIsScreenTimeModalOpen(false)}
                  className="px-5 py-2.5 rounded-2xl text-sm font-bold bg-[#2F3A2E] hover:bg-[#232C22] text-white transition-colors cursor-pointer"
                >
                  Tutup
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
