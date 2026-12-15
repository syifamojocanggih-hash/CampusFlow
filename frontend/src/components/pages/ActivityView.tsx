import React, { useEffect, useMemo, useState } from "react";
import { PedometerCard } from "@/components/sensor/PedometerCard";
import { CheckinView } from "@/components/pages/CheckinView";
import { Footprints, ClipboardCheck, Check, Sparkles, X, Maximize2, Minimize2, ArrowRight } from "lucide-react";
import type { CoachGuidancePayload } from "@/components/pages/CoachView";
import {
  getLocalDateKey,
  getLocalDayOfWeek,
  getZonedDateParts,
  shiftDateKey,
} from "../../../../shared/date/localDate.ts";
import { api } from "@/lib/api";

interface ActivityViewProps {
  defaultSubTab?: "pedometer" | "checkin";
  activeGuidance?: CoachGuidancePayload | null;
  onDismissGuidance?: () => void;
}

const SHORT_DAYS = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];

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

export const ActivityView: React.FC<ActivityViewProps> = ({
  defaultSubTab = "pedometer",
  activeGuidance = null,
  onDismissGuidance,
}) => {
  const [subTab, setSubTab] = useState<"pedometer" | "checkin">(defaultSubTab);
  const [completedDates, setCompletedDates] = useState<Set<string>>(() => new Set());
  const [checkedSteps, setCheckedSteps] = useState<boolean[]>([]);
  const [isGuidanceExpanded, setIsGuidanceExpanded] = useState<boolean>(false);

  useEffect(() => {
    setSubTab(defaultSubTab);
  }, [defaultSubTab]);

  useEffect(() => {
    if (activeGuidance?.steps) {
      setCheckedSteps(activeGuidance.steps.map(() => false));
      setIsGuidanceExpanded(false);
    } else {
      setCheckedSteps([]);
      setIsGuidanceExpanded(false);
    }
  }, [activeGuidance]);

  useEffect(() => {
    api
      .getTriadDashboard(7)
      .then((res) => {
        if (Array.isArray(res.data?.history)) {
          const dates = new Set<string>();
          for (const item of res.data.history) {
            if (item.logDate) dates.add(item.logDate.slice(0, 10));
          }
          setCompletedDates(dates);
        }
      })
      .catch(() => {});
  }, [subTab]);

  // Hitung 7 hari pekan berjalan (Senin–Minggu) secara dinamis berdasarkan zona waktu user
  const weekDays = useMemo(() => {
    const now = new Date();
    const todayIso = getLocalDateKey(now);
    const currentIsoDow = getLocalDayOfWeek(todayIso); // 1=Sen .. 7=Min
    const mondayIso = shiftDateKey(todayIso, -(currentIsoDow - 1));

    return Array.from({ length: 7 }).map((_, idx) => {
      const iso = shiftDateKey(mondayIso, idx);
      const dayNum = getZonedDateParts(new Date(`${iso}T12:00:00.000Z`), "UTC").day;
      return {
        iso,
        day: SHORT_DAYS[idx],
        dayNumber: dayNum,
        isCompleted: completedDates.has(iso),
        isToday: iso === todayIso,
      };
    });
  }, [completedDates]);

  const completedWeekCount = weekDays.filter((item) => item.isCompleted).length;
  const remainingWeekDays = Math.max(0, 7 - completedWeekCount);

  const weeklyConsistencyCard = (
    <div className="learnova-card p-6 sm:p-7 border-[#E8DDCF] bg-white">
      <div className="flex flex-col md:flex-row md:items-center gap-6 md:gap-8">
        {/* Left Summary Column */}
        <div className="shrink-0 min-w-[185px]">
          <h3 className="font-heading font-extrabold text-sm sm:text-[15px] text-[#1D3127] tracking-tight">
            Kebiasaan Sehat Pekan Ini
          </h3>
          <div className="flex items-baseline gap-2 mt-1.5">
            <span className="font-heading font-extrabold text-4xl sm:text-[2.75rem] leading-none tracking-tight text-[#367546] sensor-num">
              {completedWeekCount}/7
            </span>
            <span className="text-xs sm:text-sm font-medium text-[#636B60]">hari</span>
          </div>
          <p className="text-xs text-[#636B60] mt-2">
            {remainingWeekDays > 0
              ? `${remainingWeekDays} hari lagi pekan ini`
              : "Target pekan ini tercapai!"}
          </p>
        </div>

        {/* Right Connected 7-Day Timeline Stepper */}
        <div className="flex-1 w-full overflow-x-auto pb-1 md:pb-0">
          <div className="flex items-start justify-between min-w-[440px]">
            {weekDays.map((item, idx) => {
              const prevCompleted = idx > 0 && weekDays[idx - 1].isCompleted;
              const nextCompleted = idx < weekDays.length - 1 && weekDays[idx + 1].isCompleted;
              const leftLineActive = prevCompleted && item.isCompleted;
              const rightLineActive = item.isCompleted && nextCompleted;

              return (
                <div key={item.iso} className="relative flex-1 flex flex-col items-center">
                  {/* Left Connector Line */}
                  {idx > 0 && (
                    <span
                      aria-hidden="true"
                      className={`absolute top-5 sm:top-[22px] right-1/2 w-1/2 h-[3px] -translate-y-1/2 transition-colors ${
                        leftLineActive ? "bg-[#3D7A4D]" : "bg-[#E6E6E1]"
                      }`}
                    />
                  )}

                  {/* Right Connector Line */}
                  {idx < weekDays.length - 1 && (
                    <span
                      aria-hidden="true"
                      className={`absolute top-5 sm:top-[22px] left-1/2 w-1/2 h-[3px] -translate-y-1/2 transition-colors ${
                        rightLineActive ? "bg-[#3D7A4D]" : "bg-[#E6E6E1]"
                      }`}
                    />
                  )}

                  {/* Day Circle Node */}
                  <div
                    className={`relative z-10 w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center transition-all ${
                      item.isCompleted
                        ? item.isToday
                          ? "bg-[#3D7A4D] text-white ring-[5px] ring-[#CFE2CE]"
                          : "bg-[#3D7A4D] text-white"
                        : item.isToday
                        ? "bg-white border-2 border-[#A7BEA4] ring-[4px] ring-[#E8EFE6]"
                        : "bg-white border-2 border-[#E2E2DC]"
                    }`}
                  >
                    {item.isCompleted && (
                      <Check className="w-4 h-4 sm:w-[18px] sm:h-[18px] stroke-[2.75]" />
                    )}
                  </div>

                  {/* Day + Date Label */}
                  <span
                    className={`mt-2.5 text-[11px] sm:text-xs whitespace-nowrap transition-colors ${
                      item.isToday
                        ? "font-extrabold text-[#1D3127]"
                        : "font-medium text-[#636B60]"
                    }`}
                  >
                    {item.day} {item.dayNumber}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="space-y-6 w-full pb-10">
      {/* Compact Top Bar: Sub-Tab Switcher & Streak Pill */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 p-1.5 bg-[#FAF6F0] rounded-2xl w-fit border border-[#E8DDCF]">
          <button
            type="button"
            onClick={() => setSubTab("pedometer")}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all duration-200 cursor-pointer ${
              subTab === "pedometer"
                ? "bg-[#CFD8C4] text-[#2F3A2E] font-extrabold shadow-sm border border-[#BCC8AE]"
                : "text-[#636B60] hover:text-[#2F3A2E] hover:bg-white/60"
            }`}
          >
            <Footprints className="w-4 h-4" />
            <span>Aktivitas &amp; Pedometer</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab("checkin")}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all duration-200 cursor-pointer ${
              subTab === "checkin"
                ? "bg-[#CFD8C4] text-[#2F3A2E] font-extrabold shadow-sm border border-[#BCC8AE]"
                : "text-[#636B60] hover:text-[#2F3A2E] hover:bg-white/60"
            }`}
          >
            <ClipboardCheck className="w-4 h-4" />
            <span>Kuis Evaluasi Diri</span>
          </button>
        </div>
      </div>

      {/* Primary Content at Top of Page */}
      <div className="transition-all duration-200">
        {subTab === "pedometer" ? (
          <PedometerCard afterMainCard={weeklyConsistencyCard} />
        ) : (
          <div className="space-y-6">
            <CheckinView embedded={true} />
            {weeklyConsistencyCard}
          </div>
        )}
      </div>

      {/* Floating Step-by-Step Pop-up Arahan AI Coach (1 langkah per waktu, bisa diperbesar) */}
      {activeGuidance && activeGuidance.steps.length > 0 && (() => {
        const totalSteps = activeGuidance.steps.length;
        const completedCount = checkedSteps.filter(Boolean).length;
        const firstPendingIdx = checkedSteps.findIndex((done) => !done);
        const allDone = completedCount === totalSteps;
        const activeIdx = firstPendingIdx === -1 ? totalSteps - 1 : firstPendingIdx;
        const currentStepText = activeGuidance.steps[activeIdx] || "";

        const handleCompleteCurrentStep = () => {
          setCheckedSteps((prev) => {
            const next = prev.map((v, i) => (i === activeIdx ? true : v));
            const nextPending = next.findIndex((done) => !done);
            if (nextPending !== -1) {
              const nextClean = (activeGuidance.steps[nextPending] || "").replace(/\*\*/g, "").trim();
              try {
                window.dispatchEvent(
                  new CustomEvent("campusflow:coach-guidance-pet", {
                    detail: {
                      target: "activity",
                      message: `Bagus! Lanjut langkah ${nextPending + 1}: ${
                        nextClean.length > 90 ? `${nextClean.slice(0, 90)}...` : nextClean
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
                      message: "Keren! Semua langkah arahan AI Coach sudah terlaksana!",
                    },
                  })
                );
              } catch {}
            }
            return next;
          });
        };

        if (isGuidanceExpanded) {
          return (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs p-4 animate-in fade-in duration-150">
              <div className="w-full max-w-xl bg-[#FCFBF8] border border-[#C8D4BC] rounded-[2rem] shadow-2xl overflow-hidden flex flex-col max-h-[85vh] animate-in zoom-in-95 duration-200">
                <div className="px-6 py-4 bg-[#F3F6EF] border-b border-[#DDE6D6] flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#DCE6D2] text-[#2F3A2E] text-[11px] font-extrabold">
                      <Sparkles className="w-3 h-3" />
                      <span>Arahan AI Coach ({completedCount}/{totalSteps} Selesai)</span>
                    </div>
                    <h3 className="font-heading font-extrabold text-base text-[#1D3127]">
                      {activeGuidance.title}
                    </h3>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setIsGuidanceExpanded(false)}
                      title="Perkecil ke pop-up ringkas"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white border border-[#DDE6D6] text-xs font-bold text-[#2F3A2E] hover:bg-[#FAF6F0] cursor-pointer"
                    >
                      <Minimize2 className="w-3.5 h-3.5" />
                      <span>Perkecil</span>
                    </button>
                    {onDismissGuidance && (
                      <button
                        type="button"
                        onClick={onDismissGuidance}
                        title="Tutup arahan"
                        className="p-1.5 rounded-xl text-[#636B60] hover:text-[#2F3A2E] hover:bg-white transition-colors cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="p-5 sm:p-6 overflow-y-auto space-y-2.5">
                  {activeGuidance.steps.map((step, idx) => {
                    const isDone = Boolean(checkedSteps[idx]);
                    const isCurrent = !allDone && idx === activeIdx;
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() =>
                          setCheckedSteps((prev) =>
                            prev.map((val, i) => (i === idx ? !val : val))
                          )
                        }
                        className={`w-full text-left flex items-start gap-3 p-3.5 rounded-2xl border transition-all cursor-pointer ${
                          isDone
                            ? "bg-[#E6F0DF] border-[#B8CEAA] text-[#2B6638]"
                            : isCurrent
                            ? "bg-white border-[#4E8B57] ring-2 ring-[#CFE2CE] text-[#1D3127]"
                            : "bg-white border-[#E4DDD0] text-[#2F3A2E] hover:border-[#C8D4BC]"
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
                        <span className={`text-xs sm:text-[13px] leading-relaxed ${isDone ? "line-through opacity-80" : "font-medium"}`}>
                          {renderStepWithBold(step)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        }

        return (
          <div className="fixed bottom-20 lg:bottom-6 right-4 sm:right-6 z-40 w-[340px] sm:w-[390px] max-w-[calc(100vw-2rem)] bg-[#FCFBF8] border border-[#C8D4BC] rounded-3xl shadow-[0_18px_42px_-12px_rgba(36,59,46,0.25)] overflow-hidden animate-in slide-in-from-bottom-4 duration-200">
            <div className="px-4 py-3 bg-[#F3F6EF] border-b border-[#DDE6D6] flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-[#2F3A2E]">
                <Sparkles className="w-3.5 h-3.5 text-[#4E8B57]" />
                <span>
                  {allDone
                    ? `Semua Langkah Selesai (${totalSteps}/${totalSteps})`
                    : `Arahan AI • Langkah ${activeIdx + 1} dari ${totalSteps}`}
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsGuidanceExpanded(true)}
                  title="Perbesar untuk cek semua langkah"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-[#DDE6D6] text-[10px] font-bold text-[#2F3A2E] hover:bg-[#FAF6F0] transition-colors cursor-pointer"
                >
                  <Maximize2 className="w-3 h-3" />
                  <span>Perbesar</span>
                </button>
                {onDismissGuidance && (
                  <button
                    type="button"
                    onClick={onDismissGuidance}
                    title="Tutup arahan"
                    className="p-1 rounded-lg text-[#636B60] hover:text-[#2F3A2E] hover:bg-white transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="p-4 space-y-3">
              {allDone ? (
                <div className="flex items-center gap-2.5 text-xs font-bold text-[#2B6638] bg-[#E6F0DF] border border-[#B8CEAA] rounded-2xl p-3">
                  <Check className="w-4 h-4 shrink-0 stroke-[3]" />
                  <span>Semua langkah arahan AI Coach sudah terlaksana dengan baik!</span>
                </div>
              ) : (
                <>
                  <div className="flex items-start gap-2.5 bg-white border border-[#EAE3D8] rounded-2xl p-3">
                    <span className="w-6 h-6 rounded-full bg-[#243B2E] text-white text-xs font-extrabold flex items-center justify-center shrink-0 mt-0.5">
                      {activeIdx + 1}
                    </span>
                    <p className="text-xs text-[#2F3A2E] leading-relaxed font-medium">
                      {renderStepWithBold(currentStepText)}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={handleCompleteCurrentStep}
                    className="w-full py-2.5 px-4 rounded-xl bg-[#243B2E] hover:bg-[#1B2E23] text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>
                      {activeIdx + 1 < totalSteps
                        ? `Selesai, Lanjut Langkah ${activeIdx + 2}`
                        : "Tandai Semua Selesai"}
                    </span>
                    {activeIdx + 1 < totalSteps && <ArrowRight className="w-3.5 h-3.5" />}
                  </button>
                </>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
};
