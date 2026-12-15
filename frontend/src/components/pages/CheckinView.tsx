import React, { useEffect, useState } from "react";
import { ArrowRight, Moon, Check, Smartphone, Activity } from "lucide-react";
import { getLocalDateKey } from "../../../../shared/date/localDate.ts";
import { api } from "@/lib/api";
import { screenTimeTracker } from "@/utils/screenTimeTracker";
import { getUserScopedKey } from "@/utils/userScopedStorage";
import {
  autoSleepTracker,
  useAutoSleep,
  getSleepSourceLabel,
} from "@/utils/autoSleepTracker";

interface CheckinViewProps {
  embedded?: boolean;
}

export const CheckinView: React.FC<CheckinViewProps> = ({ embedded = false }) => {
  const autoSleep = useAutoSleep();
  const [sleepHours, setSleepHours] = useState<number | string>(autoSleep.sleepHours);
  const [screenHours, setScreenHours] = useState<number | string>(() =>
    screenTimeTracker.getTodayScreenTimeHours()
  );
  const [answers, setAnswers] = useState<[number, number, number, number]>([3, 3, 3, 3]);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    setSleepHours(autoSleep.sleepHours);
  }, [autoSleep.sleepHours]);

  const handleSleepHoursChange = (val: number | string) => {
    setSleepHours(val);
    const parsed = typeof val === "number" ? val : parseFloat(String(val));
    if (!isNaN(parsed) && parsed >= 0.5 && parsed <= 16) {
      void autoSleepTracker.overrideSleepHours(parsed);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalSleep = typeof sleepHours === "number" && !isNaN(sleepHours) ? sleepHours : parseFloat(String(sleepHours)) || 0;
    const finalScreen = typeof screenHours === "number" && !isNaN(screenHours) ? screenHours : parseFloat(String(screenHours)) || 0;
    // Konversi skala UI (1-5) ke kontrak Likert PSS-4 standar (0-4)
    const pss4AnswersPayload = answers.map((val) =>
      Math.max(0, Math.min(4, (val || 1) - 1))
    ) as [number, number, number, number];

    if (finalSleep >= 0.5) {
      await autoSleepTracker.overrideSleepHours(finalSleep);
    }

    const todayKey = getLocalDateKey();
    await api.submitDailyWellbeing({
      logDate: todayKey,
      sleepHours: finalSleep,
      sleepQualityScore: autoSleep.sleepQualityScore || 4,
      nonAcademicScreenHours: finalScreen,
      pss4Answers: pss4AnswersPayload,
    });
    try {
      localStorage.setItem(getUserScopedKey("campusflow_last_checkin_date"), todayKey);
      window.dispatchEvent(new CustomEvent("campusflow:wellbeing-submitted"));
    } catch {}
    setSubmitted(true);
  };

  return (
    <div className="space-y-6 w-full pb-10">
      {/* Header (Hidden when embedded in unified Activity view) */}
      {!embedded && (
        <div className="space-y-1">
          <h2 className="font-heading font-extrabold text-xl sm:text-2xl text-[#1E2E24] tracking-tight">
            Check-in Harian
          </h2>
          <p className="text-xs text-[#636B60]">
            Isi singkat, lalu AI Coach menyesuaikan saran untukmu.
          </p>
        </div>
      )}

      {submitted ? (
        <div className="learnova-card p-8 text-center space-y-4 bg-[#E8DDCF]/30 border-[#CFD8C4]">
          <div className="w-14 h-14 bg-[#E8DDCF] text-[#2F3A2E] rounded-2xl flex items-center justify-center mx-auto shadow-sm">
            <Check className="w-7 h-7" />
          </div>
          <h3 className="font-heading font-extrabold text-lg text-[#2F3A2E]">
            Check-in Berhasil Disimpan!
          </h3>
          <p className="text-xs text-[#2F3A2E]/80 max-w-sm mx-auto leading-relaxed">
            Data kebugaran Anda telah diperbarui. Kunjungi tab <strong>AI Coach</strong> untuk melihat rekomendasi aktivitas fisik hari ini.
          </p>
          <button
            type="button"
            onClick={() => setSubmitted(false)}
            className="text-xs font-bold text-[#2F3A2E] underline pt-2 cursor-pointer"
          >
            Isi Ulang Formulir
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4 sm:space-y-5">
          {/* Row 1: Sleep Hours & Non-Academic Screen Time (2 Columns) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
            {/* Card 1: Sleep Hours */}
            <div className="learnova-card p-5 sm:p-6 flex flex-col justify-between gap-4 border-[#E8DDCF]">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-[#ECEAF6] text-[#5B5288] flex items-center justify-center shrink-0">
                    <Moon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <span className="font-heading font-extrabold text-sm text-[#2F3A2E] block leading-tight">
                      Durasi Tidur Semalam
                    </span>
                    <span className="text-[11px] text-[#636B60] block mt-0.5 truncate">
                      {autoSleep.sleepHours > 0
                        ? `Target 7–9 jam · ${getSleepSourceLabel(autoSleep.source)}`
                        : "Target 7–9 jam · terisi otomatis dari inaktivitas malam"}
                    </span>
                  </div>
                </div>
                <div className="flex items-baseline gap-1 shrink-0">
                  <input
                    type="number"
                    min="0"
                    max="24"
                    step="0.1"
                    value={sleepHours}
                    onChange={(e) => {
                      const val = e.target.value;
                      handleSleepHoursChange(val === "" ? ("" as unknown as number) : parseFloat(val));
                    }}
                    className="w-12 text-right font-heading font-extrabold text-2xl text-[#1E2E24] bg-transparent focus:outline-none focus:bg-[#FAF6F0] rounded-lg px-1 sensor-num"
                    aria-label="Ketik durasi tidur dalam jam"
                  />
                  <span className="text-xs font-medium text-[#636B60] select-none">jam</span>
                </div>
              </div>

              <div className="space-y-2">
                <input
                  type="range"
                  min="0"
                  max="16"
                  step="0.5"
                  value={
                    typeof sleepHours === "number" && !isNaN(sleepHours)
                      ? Math.min(16, Math.max(0, sleepHours))
                      : 0
                  }
                  onChange={(e) => handleSleepHoursChange(parseFloat(e.target.value))}
                  className="w-full accent-[#5D5491] h-2 bg-[#EFECE5] rounded-lg cursor-pointer"
                />
                <div className="flex justify-between text-[11px] text-[#636B60]">
                  <span>Kurang (&lt;7)</span>
                  <span className="text-[#2F3A2E] font-extrabold">Optimal (7–9)</span>
                  <span>Lebih (&gt;9)</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="px-2.5 py-1 rounded-xl bg-[#FAF6F0] border border-[#ECE5DA] text-[#636B60]">
                  Layar mati <strong className="text-[#2F3A2E] font-mono">{autoSleep.bedTime}</strong>
                </span>
                <span className="px-2.5 py-1 rounded-xl bg-[#FAF6F0] border border-[#ECE5DA] text-[#636B60]">
                  Bangun <strong className="text-[#2F3A2E] font-mono">{autoSleep.wakeTime}</strong>
                </span>
                <span className="px-2.5 py-1 rounded-xl bg-[#FAF6F0] border border-[#ECE5DA] text-[#636B60]">
                  Recovery <strong className="text-[#2F3A2E]">+{autoSleep.recoveryPoints}/40 poin</strong>
                </span>
              </div>
            </div>

            {/* Card 2: Recreational Screen Time */}
            <div className="learnova-card p-5 sm:p-6 flex flex-col justify-between gap-4 border-[#E8DDCF]">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-[#EBF2F7] text-[#2B5A7E] flex items-center justify-center shrink-0">
                    <Smartphone className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <span className="font-heading font-extrabold text-sm text-[#2F3A2E] block leading-tight">
                      Waktu Layar Hiburan
                    </span>
                    <span className="text-[11px] text-[#636B60] block mt-0.5">
                      Non-akademik
                    </span>
                  </div>
                </div>
                <div className="flex items-baseline gap-1 shrink-0">
                  <input
                    type="number"
                    min="0"
                    max="24"
                    step="0.1"
                    value={screenHours}
                    onChange={(e) => {
                      const val = e.target.value;
                      setScreenHours(val === "" ? ("" as unknown as number) : parseFloat(val));
                    }}
                    className="w-16 text-right font-heading font-extrabold text-2xl text-[#1E2E24] bg-transparent focus:outline-none focus:bg-[#FAF6F0] rounded-lg px-1 sensor-num"
                    aria-label="Ketik waktu layar non-akademik dalam jam"
                  />
                  <span className="text-xs font-medium text-[#636B60] select-none">jam</span>
                </div>
              </div>

              <div className="space-y-2">
                <input
                  type="range"
                  min="0"
                  max="16"
                  step="0.5"
                  value={
                    typeof screenHours === "number" && !isNaN(screenHours)
                      ? Math.min(16, Math.max(0, screenHours))
                      : 0
                  }
                  onChange={(e) => setScreenHours(parseFloat(e.target.value))}
                  className="w-full accent-[#2D5F8B] h-2 bg-[#EFECE5] rounded-lg cursor-pointer"
                />
                <div className="flex justify-between text-[11px] text-[#636B60]">
                  <span>Rendah (&lt;2)</span>
                  <span className="text-[#2F3A2E] font-extrabold">Sedang (2–4)</span>
                  <span>Tinggi (&gt;4)</span>
                </div>
              </div>

              <div className="px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#ECE5DA] text-[11px] text-[#636B60]">
                Media sosial, game, atau video streaming di luar perkuliahan dan tugas kampus.
              </div>
            </div>
          </div>

          {/* Row 2: PSS-4 Stress Evaluation (Left 8 cols) + Recovery Preview Panel (Right 4 cols) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-stretch">
            {/* Card 3: PSS-4 Questionnaire */}
            <div className="lg:col-span-8 learnova-card p-5 sm:p-6 space-y-5 border-[#E8DDCF]">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#F7EBEE] text-[#9E4A5E] flex items-center justify-center shrink-0">
                  <Activity className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-heading font-extrabold text-sm text-[#2F3A2E] leading-tight">
                    Evaluasi Tingkat Stres
                  </h3>
                  <p className="text-[11px] text-[#636B60] mt-0.5">
                    24 jam terakhir &bull; 1 = tidak pernah, 5 = sangat sering
                  </p>
                </div>
              </div>

              <div className="space-y-4">
                {[
                  "1. Seberapa sering Anda merasa tidak mampu mengendalikan hal penting?",
                  "2. Seberapa sering Anda merasa yakin pada kemampuan mengatasi masalah pribadi?",
                  "3. Seberapa sering Anda merasa segala hal berjalan sesuai keinginan?",
                  "4. Seberapa sering Anda merasa beban dan kesulitan menumpuk begitu tinggi?",
                ].map((q, idx) => (
                  <div key={idx} className="space-y-2">
                    <p className="text-xs font-semibold text-[#2F3A2E] leading-snug">{q}</p>
                    <div className="grid grid-cols-5 gap-2">
                      {[1, 2, 3, 4, 5].map((val) => {
                        const isSelected = answers[idx] === val;
                        return (
                          <button
                            type="button"
                            key={val}
                            onClick={() => {
                              const next = [...answers] as [number, number, number, number];
                              next[idx] = val;
                              setAnswers(next);
                            }}
                            className={`py-2.5 rounded-xl text-center text-xs font-bold transition-all cursor-pointer ${
                              isSelected
                                ? "bg-[#394D38] text-white border border-[#394D38] font-extrabold shadow-xs"
                                : "bg-[#FAF6F0] border border-[#E8DDCF] text-[#2F3A2E] hover:bg-white"
                            }`}
                          >
                            {val}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Card 4: Dark Green Recovery Preview & Submit */}
            {(() => {
              const numSleep =
                typeof sleepHours === "number" && !isNaN(sleepHours)
                  ? sleepHours
                  : parseFloat(String(sleepHours)) || 0;
              const numScreen =
                typeof screenHours === "number" && !isNaN(screenHours)
                  ? screenHours
                  : parseFloat(String(screenHours)) || 0;
              const stressSum = answers.reduce((a, b) => a + b, 0);

              const sleepLabel =
                numSleep <= 0
                  ? "Belum terdata"
                  : numSleep >= 7 && numSleep <= 9
                  ? "+40 Poin (Optimal)"
                  : numSleep >= 6
                  ? "+25 Poin (Cukup)"
                  : numSleep > 9
                  ? "+30 Poin (Lebih)"
                  : "+10 Poin (Kurang)";
              const screenLabel =
                numScreen <= 4
                  ? "Aman (Rendah)"
                  : numScreen <= 7
                  ? "Moderat"
                  : "Tinggi (Kelelahan)";
              const stressLabel =
                stressSum <= 10
                  ? "Rendah (Rileks)"
                  : stressSum <= 15
                  ? "Sedang (Wajar)"
                  : "Tinggi (Stres)";

              return (
                <div className="lg:col-span-4 rounded-[1.5rem] bg-[#1F3527] text-white p-5 sm:p-6 flex flex-col justify-between gap-5 shadow-[0_12px_30px_-8px_rgba(31,53,39,0.35)]">
                  <div className="space-y-4">
                    <h3 className="font-heading font-extrabold text-base text-white">
                      Pratinjau Pemulihan
                    </h3>

                    <div className="space-y-3">
                      <div className="p-3.5 rounded-2xl bg-white/10 border border-white/10">
                        <span className="text-[11px] text-[#B7C7BA] block mb-0.5">
                          Pemulihan tidur
                        </span>
                        <strong className="text-sm font-heading font-extrabold text-white">
                          {sleepLabel}
                        </strong>
                      </div>

                      <div className="p-3.5 rounded-2xl bg-white/10 border border-white/10">
                        <span className="text-[11px] text-[#B7C7BA] block mb-0.5">
                          Layar hiburan
                        </span>
                        <strong className="text-sm font-heading font-extrabold text-white">
                          {screenLabel}
                        </strong>
                      </div>

                      <div className="p-3.5 rounded-2xl bg-white/10 border border-white/10">
                        <span className="text-[11px] text-[#B7C7BA] block mb-0.5">
                          Stres (PSS-4)
                        </span>
                        <strong className="text-sm font-heading font-extrabold text-white">
                          {stressLabel}
                        </strong>
                      </div>
                    </div>
                  </div>

                  <button
                    type="submit"
                    className="w-full bg-[#F4CE52] hover:bg-[#EBC038] text-[#1E2E24] font-extrabold text-xs sm:text-[13px] py-3.5 px-4 rounded-2xl transition-all shadow-sm flex items-center justify-center gap-2 text-center cursor-pointer"
                  >
                    <span>Simpan &amp; Analisis Rekomendasi AI Coach</span>
                    <ArrowRight className="w-4 h-4 shrink-0" />
                  </button>
                </div>
              );
            })()}
          </div>
        </form>
      )}
    </div>
  );
};
