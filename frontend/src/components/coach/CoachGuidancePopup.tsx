import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  GripHorizontal,
  Maximize2,
  Minimize2,
  Smartphone,
  X,
} from "lucide-react";
import type { CoachGuidancePayload } from "@/components/pages/CoachView";
import {
  ACTIVITY_PROFILES,
  inferActivityModeFromStepText,
} from "@/utils/activityConversion";
import { api } from "@/lib/api";
import { getLocalDateKey } from "../../../../shared/date/localDate.ts";
import { getUserScopedKey } from "@/utils/userScopedStorage";
import { showLocalBrowserNotification } from "@/utils/webPushClient";

interface CoachGuidancePopupProps {
  guidance: CoachGuidancePayload | null;
  onDismiss: () => void;
}

const PROGRESS_STORAGE_KEY = "campusflow_coach_guidance_progress_v1";
const POS_STORAGE_KEY = "campusflow_coach_guidance_pos_v1";
const getProgressStorageKey = () => getUserScopedKey(PROGRESS_STORAGE_KEY);
const getPosStorageKey = () => getUserScopedKey(POS_STORAGE_KEY);

interface DragPosition {
  x: number;
  y: number;
}

function clampPopupPosition(x: number, y: number, width: number, height: number): DragPosition {
  if (typeof window === "undefined") return { x, y };
  const pad = 8;
  const maxX = Math.max(pad, window.innerWidth - width - pad);
  const maxY = Math.max(pad, window.innerHeight - height - pad);
  return {
    x: Math.min(maxX, Math.max(pad, Math.round(x))),
    y: Math.min(maxY, Math.max(pad, Math.round(y))),
  };
}

interface StoredGuidanceProgress {
  title: string;
  checkedSteps: boolean[];
  stepStartSteps: number;
}

function renderStepWithBold(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-extrabold text-[#1D3127]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function inferStepTargetSteps(stepText: string): number {
  const lower = stepText.toLowerCase();
  const minMatch = lower.match(/(\d+)\s*(?:-\s*\d+\s*)?menit/);
  if (minMatch) {
    const mins = Number(minMatch[1]);
    if (Number.isFinite(mins) && mins > 0) {
      return Math.min(600, Math.max(40, mins * 35));
    }
  }
  if (/tangga/.test(lower)) return 60;
  if (/jalan|berjalan|langkah/.test(lower)) return 100;
  if (/peregangan|regang|berdiri/.test(lower)) return 40;
  return 80;
}

export const CoachGuidancePopup: React.FC<CoachGuidancePopupProps> = ({
  guidance,
  onDismiss,
}) => {
  const [checkedSteps, setCheckedSteps] = useState<boolean[]>([]);
  const [isExpanded, setIsExpanded] = useState<boolean>(false);
  const [liveTodaySteps, setLiveTodaySteps] = useState<number>(0);
  const [stepStartSteps, setStepStartSteps] = useState<number | null>(null);
  const [sensorActiveNotice, setSensorActiveNotice] = useState<boolean>(false);
  const [dragPos, setDragPos] = useState<DragPosition | null>(() => {
    try {
      const raw = localStorage.getItem(getPosStorageKey());
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<DragPosition>;
      if (typeof parsed?.x === "number" && typeof parsed?.y === "number") {
        return clampPopupPosition(parsed.x, parsed.y, 390, 240);
      }
    } catch {}
    return null;
  });
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const dragStartRef = useRef<{
    startX: number;
    startY: number;
    initX: number;
    initY: number;
    width: number;
    height: number;
  } | null>(null);
  const lastGuidanceTitleRef = useRef<string | null>(null);
  const notifiedStepRef = useRef<number>(-1);

  useEffect(() => {
    if (!dragPos || typeof window === "undefined") return;
    const handleResize = () => {
      const rect = cardRef.current?.getBoundingClientRect();
      const w = rect?.width || 390;
      const h = rect?.height || 240;
      setDragPos((prev) => (prev ? clampPopupPosition(prev.x, prev.y, w, h) : null));
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [dragPos !== null]);

  useEffect(() => {
    if (!dragPos) return;
    try {
      localStorage.setItem(getPosStorageKey(), JSON.stringify(dragPos));
    } catch {}
  }, [dragPos]);

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const rect = cardRef.current?.getBoundingClientRect();
    if (!rect) return;
    e.preventDefault();
    setIsDragging(true);
    dragStartRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      initX: rect.left,
      initY: rect.top,
      width: rect.width,
      height: rect.height,
    };

    const handleMove = (moveEv: PointerEvent) => {
      const origin = dragStartRef.current;
      if (!origin) return;
      const dx = moveEv.clientX - origin.startX;
      const dy = moveEv.clientY - origin.startY;
      setDragPos(clampPopupPosition(origin.initX + dx, origin.initY + dy, origin.width, origin.height));
    };

    const handleUp = () => {
      setIsDragging(false);
      dragStartRef.current = null;
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleUp);
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleUp);
  };

  // Sync guidance & restore stored step progress
  useEffect(() => {
    if (!guidance || !guidance.steps || guidance.steps.length === 0) {
      setCheckedSteps([]);
      setIsExpanded(false);
      setStepStartSteps(null);
      lastGuidanceTitleRef.current = null;
      try {
        localStorage.removeItem(getProgressStorageKey());
      } catch {}
      return;
    }

    if (lastGuidanceTitleRef.current === guidance.title) return;
    lastGuidanceTitleRef.current = guidance.title;

    let restored: StoredGuidanceProgress | null = null;
    try {
      const raw = localStorage.getItem(getProgressStorageKey());
      if (raw) {
        const parsed = JSON.parse(raw) as StoredGuidanceProgress;
        if (
          parsed.title === guidance.title &&
          Array.isArray(parsed.checkedSteps) &&
          parsed.checkedSteps.length === guidance.steps.length
        ) {
          restored = parsed;
        }
      }
    } catch {}

    if (restored) {
      setCheckedSteps(restored.checkedSteps);
      setStepStartSteps(
        typeof restored.stepStartSteps === "number" ? restored.stepStartSteps : null
      );
    } else {
      setCheckedSteps(guidance.steps.map(() => false));
      setStepStartSteps(null);
      setIsExpanded(false);
    }
  }, [guidance]);

  // Persist progress across page switches and reloads
  useEffect(() => {
    if (!guidance || checkedSteps.length === 0 || stepStartSteps === null) return;
    try {
      const payload: StoredGuidanceProgress = {
        title: guidance.title,
        checkedSteps,
        stepStartSteps,
      };
      localStorage.setItem(getProgressStorageKey(), JSON.stringify(payload));
    } catch {}
  }, [guidance, checkedSteps, stepStartSteps]);

  // Poll backend physical activities (from HP Pedometer) + listen to live local sensor events
  useEffect(() => {
    if (!guidance || guidance.steps.length === 0) return;

    let cancelled = false;
    const fetchStepsFromBackend = async () => {
      try {
        const todayIso = getLocalDateKey();
        const res = await api.getPhysicalActivities(2);
        const items = Array.isArray(res.data?.items)
          ? (res.data.items as Array<{
              activityDate?: string;
              stepsCount?: number | null;
              source?: string;
            }>)
          : [];
        const todayItems = items.filter((it) =>
          String(it.activityDate || "").startsWith(todayIso)
        );
        const sumSteps = todayItems.reduce(
          (acc, it) => acc + (Number(it.stepsCount) || 0),
          0
        );
        if (!cancelled) {
          setLiveTodaySteps((prev) => Math.max(prev, sumSteps));
          setStepStartSteps((prev) => (prev === null ? sumSteps : prev));
          if (todayItems.some((it) => it.source === "WEB_SENSOR_API") && sumSteps > 0) {
            setSensorActiveNotice(true);
          }
        }
      } catch {
        if (!cancelled) {
          setStepStartSteps((prev) => (prev === null ? 0 : prev));
        }
      }
    };

    void fetchStepsFromBackend();
    const pollId = setInterval(fetchStepsFromBackend, 3500);

    const handleLocalStep = (ev: Event) => {
      const detail = (ev as CustomEvent<{ totalSteps?: number; isTracking?: boolean }>).detail;
      if (typeof detail?.totalSteps === "number") {
        setLiveTodaySteps((prev) => Math.max(prev, detail.totalSteps!));
        setStepStartSteps((prev) => (prev === null ? detail.totalSteps! : prev));
      }
      if (detail?.isTracking) {
        setSensorActiveNotice(true);
      }
    };

    const handleActivityLogged = () => {
      void fetchStepsFromBackend();
    };

    window.addEventListener("campusflow:pedometer-step", handleLocalStep);
    window.addEventListener("campusflow:activity-logged", handleActivityLogged);

    return () => {
      cancelled = true;
      clearInterval(pollId);
      window.removeEventListener("campusflow:pedometer-step", handleLocalStep);
      window.removeEventListener("campusflow:activity-logged", handleActivityLogged);
    };
  }, [guidance]);

  const totalSteps = guidance?.steps.length ?? 0;
  const completedCount = checkedSteps.filter(Boolean).length;
  const firstPendingIdx = checkedSteps.findIndex((done) => !done);
  const allDone = totalSteps > 0 && completedCount === totalSteps;
  const activeIdx =
    totalSteps > 0 ? (firstPendingIdx === -1 ? totalSteps - 1 : firstPendingIdx) : 0;
  const currentStepText = guidance?.steps[activeIdx] || "";
  const detectedStepMode = useMemo(
    () => inferActivityModeFromStepText(currentStepText),
    [currentStepText]
  );
  const detectedStepProfile = ACTIVITY_PROFILES[detectedStepMode];
  const targetStepCount = useMemo(
    () => inferStepTargetSteps(currentStepText),
    [currentStepText]
  );

  const baseline = stepStartSteps ?? liveTodaySteps;
  const deltaSteps = Math.max(0, liveTodaySteps - baseline);
  const validationPct = allDone
    ? 100
    : Math.min(100, Math.round((deltaSteps / Math.max(1, targetStepCount)) * 100));

  // Automatically validate and advance ONLY when real HP movement reaches the target
  useEffect(() => {
    if (!guidance || totalSteps === 0 || allDone || stepStartSteps === null) return;
    if (deltaSteps < targetStepCount) return;

    setCheckedSteps((prev) => {
      if (prev[activeIdx]) return prev;
      const next = prev.map((v, i) => (i === activeIdx ? true : v));
      const nextPending = next.findIndex((done) => !done);

      if (nextPending !== -1) {
        const nextClean = (guidance.steps[nextPending] || "")
          .replace(/\*\*/g, "")
          .trim();
        try {
          window.dispatchEvent(
            new CustomEvent("campusflow:coach-guidance-pet", {
              detail: {
                target: "activity",
                message: `Langkah ${activeIdx + 1} tervalidasi dari sensor HP! Lanjut langkah ${nextPending + 1}: ${
                  nextClean.length > 85 ? `${nextClean.slice(0, 85)}...` : nextClean
                }`,
              },
            })
          );
        } catch {}
      } else {
        try {
          window.dispatchEvent(
            new CustomEvent("campusflow:coach-guidance-pet", {
              detail: {
                target: "activity",
                message: "Hebat! Semua arahan AI Coach sudah tervalidasi dari gerakan HP!",
              },
            })
          );
        } catch {}
      }
      return next;
    });

    // Reset baseline for the next step
    setStepStartSteps(liveTodaySteps);
  }, [
    guidance,
    totalSteps,
    allDone,
    stepStartSteps,
    deltaSteps,
    targetStepCount,
    activeIdx,
    liveTodaySteps,
  ]);

  // Persistent reminder when user switches browser tabs or laptop apps
  useEffect(() => {
    if (!guidance || totalSteps === 0 || allDone) return;

    const cleanCurrent = currentStepText.replace(/\*\*/g, "").trim();

    const handleVisibility = () => {
      if (typeof document === "undefined") return;
      if (document.hidden) {
        if (!document.title.startsWith("[TERKUNCI]")) {
          document.title = `[Langkah ${activeIdx + 1}/${totalSteps}] Arahan AI — CampusFlow`;
        }
        if (
          typeof Notification !== "undefined" &&
          Notification.permission === "granted" &&
          notifiedStepRef.current !== activeIdx
        ) {
          notifiedStepRef.current = activeIdx;
          void showLocalBrowserNotification(
            `Pengingat Arahan AI • Langkah ${activeIdx + 1}/${totalSteps}`,
            {
              body: cleanCurrent.slice(0, 140),
              tag: "campusflow-coach-guidance",
              url: "/?tab=activity",
              actionTab: "activity",
            }
          );
        }
      } else if (!document.title.startsWith("[TERKUNCI]")) {
        document.title = "CampusFlow — Active Wellbeing PWA";
      }
    };

    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      if (typeof document !== "undefined" && !document.title.startsWith("[TERKUNCI]")) {
        document.title = "CampusFlow — Active Wellbeing PWA";
      }
    };
  }, [guidance, totalSteps, allDone, activeIdx, currentStepText]);

  if (!guidance || totalSteps === 0) return null;

  if (isExpanded) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs p-4 animate-in fade-in duration-150">
        <div className="w-full max-w-xl bg-[#FCFBF8] border border-[#C8D4BC] rounded-[2rem] shadow-2xl overflow-hidden flex flex-col max-h-[85vh] animate-in zoom-in-95 duration-200">
          <div className="px-6 py-4 bg-[#F3F6EF] border-b border-[#DDE6D6] flex items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#DCE6D2] text-[#2F3A2E] text-[11px] font-extrabold">
                <span>Langkah {completedCount}/{totalSteps}</span>
              </div>
              <h3 className="font-heading font-extrabold text-base text-[#1D3127]">
                {guidance.title}
              </h3>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setIsExpanded(false)}
                title="Perkecil ke pop-up ringkas"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white border border-[#DDE6D6] text-xs font-bold text-[#2F3A2E] hover:bg-[#FAF6F0] cursor-pointer"
              >
                <Minimize2 className="w-3.5 h-3.5" />
                <span>Perkecil</span>
              </button>
              <button
                type="button"
                onClick={onDismiss}
                title="Tutup arahan"
                className="p-1.5 rounded-xl text-[#636B60] hover:text-[#2F3A2E] hover:bg-white transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="p-5 sm:p-6 overflow-y-auto space-y-2.5">
            {guidance.steps.map((step, idx) => {
              const isDone = Boolean(checkedSteps[idx]);
              const isCurrent = !allDone && idx === activeIdx;
              return (
                <div
                  key={idx}
                  className={`w-full text-left flex items-start gap-3 p-3.5 rounded-2xl border transition-all ${
                    isDone
                      ? "bg-[#E6F0DF] border-[#B8CEAA] text-[#2B6638]"
                      : isCurrent
                      ? "bg-white border-[#4E8B57] ring-2 ring-[#CFE2CE] text-[#1D3127]"
                      : "bg-white border-[#E4DDD0] text-[#636B60]"
                  }`}
                >
                  <span
                    className={`w-6 h-6 mt-0.5 rounded-full flex items-center justify-center text-xs font-extrabold shrink-0 border ${
                      isDone
                        ? "bg-[#4E8B57] border-[#4E8B57] text-white"
                        : isCurrent
                        ? "bg-[#243B2E] border-[#243B2E] text-white"
                        : "bg-[#FAF6F0] border-[#C8D4BC] text-[#2F3A2E]"
                    }`}
                  >
                    {isDone ? <Check className="w-3.5 h-3.5 stroke-[3]" /> : idx + 1}
                  </span>
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <p
                      className={`text-xs sm:text-[13px] leading-relaxed ${
                        isDone ? "line-through opacity-80" : "font-medium"
                      }`}
                    >
                      {renderStepWithBold(step)}
                    </p>
                    <span className="inline-block text-[10px] font-bold">
                      {isDone
                        ? "✓ Tervalidasi berjalan dari HP"
                        : isCurrent
                        ? `Sedang divalidasi (${deltaSteps}/${targetStepCount} langkah)`
                        : "Menunggu langkah sebelumnya selesai"}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={cardRef}
      style={dragPos ? { left: `${dragPos.x}px`, top: `${dragPos.y}px` } : undefined}
      className={`fixed z-40 w-[340px] sm:w-[390px] max-w-[calc(100vw-2rem)] bg-[#FCFBF8] border border-[#C8D4BC] rounded-3xl shadow-[0_18px_42px_-12px_rgba(36,59,46,0.25)] overflow-hidden ${
        dragPos ? "" : "bottom-24 lg:bottom-6 right-4 sm:right-6 animate-in slide-in-from-bottom-4 duration-200"
      } ${isDragging ? "ring-2 ring-[#4E8B57]/40 opacity-95" : ""}`}
    >
      <div
        onPointerDown={handleHeaderPointerDown}
        title="Geser untuk memindahkan posisi"
        className={`px-4 py-3 bg-[#F3F6EF] border-b border-[#DDE6D6] flex items-center justify-between gap-2 touch-none select-none ${
          isDragging ? "cursor-grabbing" : "cursor-grab"
        }`}
      >
        <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-[#2F3A2E]">
          <GripHorizontal className="w-3.5 h-3.5 text-[#636B60] shrink-0" />
          <span>
            {allDone
              ? `Semua Langkah Selesai (${totalSteps}/${totalSteps})`
              : `Langkah ${activeIdx + 1} dari ${totalSteps}`}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0" onPointerDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={() => setIsExpanded(true)}
            title="Perbesar untuk cek semua langkah"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-[#DDE6D6] text-[10px] font-bold text-[#2F3A2E] hover:bg-[#FAF6F0] transition-colors cursor-pointer"
          >
            <Maximize2 className="w-3 h-3" />
            <span>Perbesar</span>
          </button>
          <button
            type="button"
            onClick={onDismiss}
            title="Tutup arahan"
            className="p-1 rounded-lg text-[#636B60] hover:text-[#2F3A2E] hover:bg-white transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="p-4 space-y-3">
        {allDone ? (
          <div className="flex items-center gap-2.5 text-xs font-bold text-[#2B6638] bg-[#E6F0DF] border border-[#B8CEAA] rounded-2xl p-3">
            <Check className="w-4 h-4 shrink-0 stroke-[3]" />
            <span>Semua langkah arahan AI Coach sudah tervalidasi dari sensor HP!</span>
          </div>
        ) : (
          <>
            <div className="flex items-start gap-2.5 bg-white border border-[#EAE3D8] rounded-2xl p-3">
              <span className="w-6 h-6 rounded-full bg-[#243B2E] text-white text-xs font-extrabold flex items-center justify-center shrink-0 mt-0.5">
                {activeIdx + 1}
              </span>
              <div className="flex-1 min-w-0 space-y-1.5">
                <p className="text-xs text-[#2F3A2E] leading-relaxed font-medium">
                  {renderStepWithBold(currentStepText)}
                </p>
                {detectedStepMode !== "WALKING" && (
                  <span className="inline-block text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#EFF4EA] text-[#2B6638] border border-[#D4E2C8]">
                    Mode {detectedStepProfile.label} · {detectedStepProfile.mets} MET (1 {detectedStepProfile.unitLabel} = {detectedStepProfile.walkingEquivalentFactor}x langkah)
                  </span>
                )}
              </div>
            </div>

            {/* Button-shaped Sensor Validation Bar (empty by default, fills automatically when HP movement is validated) */}
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={validationPct}
              className="relative w-full h-10 rounded-xl bg-[#EFECE5] border border-[#D7CFC1] overflow-hidden flex items-center justify-center select-none"
            >
              <div
                className="absolute inset-y-0 left-0 bg-[#243B2E] transition-all duration-500 ease-out"
                style={{ width: `${validationPct}%` }}
              />
              <div className="relative z-10 flex items-center gap-1.5 px-3 text-[11px] font-bold">
                <Smartphone
                  className={`w-3.5 h-3.5 shrink-0 ${
                    validationPct > 52 ? "text-white" : "text-[#4E8B57]"
                  }`}
                />
                <span className={validationPct > 52 ? "text-white" : "text-[#2F3A2E]"}>
                  {deltaSteps > 0
                    ? `Tervalidasi HP: ${deltaSteps} / ${targetStepCount} langkah (${validationPct}%)`
                    : sensorActiveNotice
                    ? `Sensor HP terhubung • Mulai berjalan (0/${targetStepCount})`
                    : `Menunggu sensor berjalan dari HP (0/${targetStepCount})`}
                </span>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
