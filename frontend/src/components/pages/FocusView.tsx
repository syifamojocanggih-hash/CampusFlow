import React, { useState, useEffect, useRef } from "react";
import {
  CheckCircle2,
  X,
  Play,
  Pause,
  RotateCcw,
  Volume2,
  VolumeX,
  Plus,
  Trash2,
  ListTodo,
  Check,
  ShieldCheck,
  CloudRain,
  Waves,
  AudioLines,
  Coffee,
} from "lucide-react";
import { VisionGuard } from "@/components/vision/VisionGuard";
import { osScreenLock, useOsScreenLock } from "@/utils/osScreenLock";
import { api } from "@/lib/api";

interface FocusTask {
  id: string;
  text: string;
  isCompleted: boolean;
  tag: string;
}

function getFocusTasksStorageKey(): string {
  try {
    const raw = localStorage.getItem("cf_user_profile");
    if (raw) {
      const parsed = JSON.parse(raw) as { id?: string };
      if (parsed?.id) return `cf_focus_tasks_${parsed.id}`;
    }
  } catch {
    // ignore
  }
  return "cf_focus_tasks_default";
}

function loadSavedFocusTasks(): FocusTask[] {
  try {
    const raw = localStorage.getItem(getFocusTasksStorageKey());
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed as FocusTask[];
    }
  } catch {
    // ignore
  }
  return [];
}

interface PersistedFocusTimer {
  sessionDurationMins: number;
  isRunning: boolean;
  targetEndTimeMs: number | null;
  pausedRemainingSeconds: number;
  startedAtIso: string | null;
}

function getFocusTimerStorageKey(): string {
  try {
    const raw = localStorage.getItem("cf_user_profile");
    if (raw) {
      const parsed = JSON.parse(raw) as { id?: string };
      if (parsed?.id) return `cf_focus_timer_${parsed.id}`;
    }
  } catch {
    // ignore
  }
  return "cf_focus_timer_default";
}

function loadSavedFocusTimer(): {
  sessionDurationMins: number;
  secondsRemaining: number;
  isTimerRunning: boolean;
  targetEndTimeMs: number | null;
  startedAt: Date | null;
} {
  try {
    const raw = localStorage.getItem(getFocusTimerStorageKey());
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedFocusTimer>;
      const durationMins =
        typeof parsed.sessionDurationMins === "number" && parsed.sessionDurationMins > 0
          ? parsed.sessionDurationMins
          : 25;
      const defaultSecs = Math.max(1, Math.round(durationMins * 60));

      if (parsed.isRunning && typeof parsed.targetEndTimeMs === "number") {
        const remaining = Math.max(0, Math.ceil((parsed.targetEndTimeMs - Date.now()) / 1000));
        return {
          sessionDurationMins: durationMins,
          secondsRemaining: remaining,
          isTimerRunning: true,
          targetEndTimeMs: parsed.targetEndTimeMs,
          startedAt: parsed.startedAtIso ? new Date(parsed.startedAtIso) : new Date(),
        };
      }

      const pausedSecs =
        typeof parsed.pausedRemainingSeconds === "number" && parsed.pausedRemainingSeconds >= 0
          ? Math.min(defaultSecs, Math.round(parsed.pausedRemainingSeconds))
          : defaultSecs;
      return {
        sessionDurationMins: durationMins,
        secondsRemaining: pausedSecs,
        isTimerRunning: false,
        targetEndTimeMs: null,
        startedAt: parsed.startedAtIso ? new Date(parsed.startedAtIso) : null,
      };
    }
  } catch {
    // ignore
  }
  return {
    sessionDurationMins: 25,
    secondsRemaining: 25 * 60,
    isTimerRunning: false,
    targetEndTimeMs: null,
    startedAt: null,
  };
}

function saveFocusTimer(state: PersistedFocusTimer): void {
  try {
    localStorage.setItem(getFocusTimerStorageKey(), JSON.stringify(state));
  } catch {
    // ignore
  }
}

export const FocusView: React.FC = () => {
  const osLock = useOsScreenLock();
  const initialTimerRef = useRef(loadSavedFocusTimer());
  // Focus Timer States (Persist lintas pindah halaman / refresh via wall-clock targetEndTimeMs)
  const [sessionDurationMins, setSessionDurationMins] = useState<number>(
    initialTimerRef.current.sessionDurationMins
  );
  const [secondsRemaining, setSecondsRemaining] = useState<number>(
    initialTimerRef.current.secondsRemaining
  );
  const [isTimerRunning, setIsTimerRunning] = useState<boolean>(
    initialTimerRef.current.isTimerRunning
  );
  const targetEndTimeRef = useRef<number | null>(initialTimerRef.current.targetEndTimeMs);
  const sessionStartRef = useRef<Date | null>(initialTimerRef.current.startedAt);

  useEffect(() => {
    if (osLock.isLocked) {
      setIsActiveBreakOpen(false);
    }
  }, [osLock.isLocked]);

  // Track start time when user starts timer
  useEffect(() => {
    if (isTimerRunning && !sessionStartRef.current) {
      sessionStartRef.current = new Date();
    }
  }, [isTimerRunning]);

  // Active Break Incidental Modal State
  const [isActiveBreakOpen, setIsActiveBreakOpen] = useState<boolean>(false);
  const [activeBreakSuccess, setActiveBreakSuccess] = useState<boolean>(false);

  // 1. Task Checklist States (Synced with MySQL /api/v1/focus-tasks, localStorage cache as offline fallback)
  const [tasks, setTasks] = useState<FocusTask[]>(() => loadSavedFocusTasks());
  const [newTaskInput, setNewTaskInput] = useState<string>("");
  const [newTaskTag, setNewTaskTag] = useState<string>("Tugas");
  const [activeTaskId, setActiveTaskId] = useState<string>(() => {
    const initial = loadSavedFocusTasks();
    return initial.find((t) => !t.isCompleted)?.id ?? initial[0]?.id ?? "";
  });

  // Load FocusTasks from MySQL database on mount
  useEffect(() => {
    api
      .getFocusTasks()
      .then((res) => {
        if (Array.isArray(res?.data)) {
          const loaded: FocusTask[] = res.data.map((t) => ({
            id: t.id,
            text: t.text,
            isCompleted: Boolean(t.isCompleted),
            tag: t.tag || "Tugas",
          }));
          setTasks(loaded);
          setActiveTaskId((prev) => {
            if (prev && loaded.some((t) => t.id === prev)) return prev;
            return loaded.find((t) => !t.isCompleted)?.id ?? loaded[0]?.id ?? "";
          });
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(getFocusTasksStorageKey(), JSON.stringify(tasks));
    } catch {
      // ignore storage quota errors
    }
  }, [tasks]);

  // 2. Study Soundscapes (Audio Rekaman Bebas Lisensi + Web Audio API)
  const [isAudioPlaying, setIsAudioPlaying] = useState<boolean>(false);
  const [soundscapeType, setSoundscapeType] = useState<"rain" | "alpha" | "white" | "cafe">("rain");
  const [audioVolume, setAudioVolume] = useState<number>(0.25);
  const audioContextRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const noiseSourceRef = useRef<AudioNode | null>(null);
  const audioElementRef = useRef<HTMLAudioElement | null>(null);

  // Timer Tick Loop (berbasis wall-clock targetEndTimeMs agar akurat meski pindah halaman/tab)
  useEffect(() => {
    if (!isTimerRunning) return;

    if (targetEndTimeRef.current === null) {
      targetEndTimeRef.current = Date.now() + secondsRemaining * 1000;
      saveFocusTimer({
        sessionDurationMins,
        isRunning: true,
        targetEndTimeMs: targetEndTimeRef.current,
        pausedRemainingSeconds: secondsRemaining,
        startedAtIso: (sessionStartRef.current ?? new Date()).toISOString(),
      });
    }

    const syncTick = () => {
      if (targetEndTimeRef.current === null) return;
      const remaining = Math.max(0, Math.ceil((targetEndTimeRef.current - Date.now()) / 1000));
      setSecondsRemaining(remaining);
    };

    syncTick();
    const timer = setInterval(syncTick, 500);

    return () => clearInterval(timer);
  }, [isTimerRunning, sessionDurationMins]);

  // Handle timer completion outside state updater to prevent React StrictMode double-firing
  useEffect(() => {
    if (!isTimerRunning || secondsRemaining > 0) return;

    setIsTimerRunning(false);
    targetEndTimeRef.current = null;
    saveFocusTimer({
      sessionDurationMins,
      isRunning: false,
      targetEndTimeMs: null,
      pausedRemainingSeconds: Math.max(1, Math.round(sessionDurationMins * 60)),
      startedAtIso: null,
    });

    const endTime = new Date();
    const startTime =
      sessionStartRef.current ??
      new Date(endTime.getTime() - Math.max(1, Math.round(sessionDurationMins)) * 60_000);
    sessionStartRef.current = null;

    void api
      .logSedentarySession({
        startTime: startTime.toISOString(),
        endTime: endTime.toISOString(),
        durationMinutes: Math.max(1, Math.round(sessionDurationMins)),
        slouchCount: 0,
        tooCloseCount: 0,
        avgNeckRatio: 1.0,
        breakCompleted: false,
        breakDurationMins: 0,
        verificationSource: "MANUAL_LOG",
      })
      .catch(() => {});

    if (!osScreenLock.getState().isLocked) {
      void osScreenLock.triggerLock(
        "Waktu Sesi Fokus & Screen Time Habis — Wajib Peregangan Aktif"
      );
    }
  }, [isTimerRunning, secondsRemaining, sessionDurationMins]);

  // Clean Web Audio on Unmount
  useEffect(() => {
    return () => {
      stopSoundscape();
    };
  }, []);

  // Web Audio Synthesizer Engine
  const startSoundscape = (type: "rain" | "alpha" | "white" | "cafe", volume: number) => {
    stopSoundscape();
    const audioFiles: Partial<Record<"rain" | "alpha" | "white" | "cafe", string>> = {
      rain: "/audio/rain.ogg",
      cafe: "/audio/cafe.ogg",
    };

    const fileUrl = audioFiles[type];
    if (fileUrl) {
      try {
        const el = new Audio(fileUrl);
        el.loop = true;
        el.volume = Math.max(0, Math.min(1, volume));
        audioElementRef.current = el;
        setIsAudioPlaying(true);
        void el.play().catch((err) => {
          console.warn("Audio file gagal diputar, fallback ke sintesis lokal:", err);
          if (audioElementRef.current === el) {
            audioElementRef.current = null;
          }
          startSynthesizedSoundscape(type, volume);
        });
        return;
      } catch {
        // Fallback ke sintesis Web Audio di bawah
      }
    }

    startSynthesizedSoundscape(type, volume);
  };

  const startSynthesizedSoundscape = (type: "rain" | "alpha" | "white" | "cafe", volume: number) => {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      audioContextRef.current = ctx;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(volume, ctx.currentTime);
      gain.connect(ctx.destination);
      gainNodeRef.current = gain;

      if (type === "white" || type === "rain") {
        const bufferSize = ctx.sampleRate * 2;
        const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
        const output = noiseBuffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) {
          output[i] = Math.random() * 2 - 1;
        }
        const whiteNoise = ctx.createBufferSource();
        whiteNoise.buffer = noiseBuffer;
        whiteNoise.loop = true;

        const filter = ctx.createBiquadFilter();
        if (type === "rain") {
          filter.type = "lowpass";
          filter.frequency.setValueAtTime(550, ctx.currentTime);
        } else {
          filter.type = "bandpass";
          filter.frequency.setValueAtTime(950, ctx.currentTime);
          filter.Q.setValueAtTime(0.6, ctx.currentTime);
        }
        whiteNoise.connect(filter);
        filter.connect(gain);
        whiteNoise.start();
        noiseSourceRef.current = whiteNoise;
      } else if (type === "alpha") {
        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        osc1.type = "sine";
        osc2.type = "sine";
        osc1.frequency.setValueAtTime(432, ctx.currentTime);
        osc2.frequency.setValueAtTime(436, ctx.currentTime);

        const merger = ctx.createChannelMerger(2);
        osc1.connect(merger, 0, 0);
        osc2.connect(merger, 0, 1);
        merger.connect(gain);

        osc1.start();
        osc2.start();
        noiseSourceRef.current = osc1;
      } else if (type === "cafe") {
        const bufferSize = ctx.sampleRate * 2;
        const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
        const output = noiseBuffer.getChannelData(0);
        let lastOut = 0.0;
        for (let i = 0; i < bufferSize; i++) {
          const white = Math.random() * 2 - 1;
          output[i] = (lastOut + 0.02 * white) / 1.02;
          lastOut = output[i];
          output[i] *= 3.5;
        }
        const brownNoise = ctx.createBufferSource();
        brownNoise.buffer = noiseBuffer;
        brownNoise.loop = true;
        brownNoise.connect(gain);
        brownNoise.start();
        noiseSourceRef.current = brownNoise;
      }
      setIsAudioPlaying(true);
    } catch (err) {
      console.warn("Web Audio tidak dapat diputar:", err);
      setIsAudioPlaying(false);
    }
  };

  const stopSoundscape = () => {
    if (audioElementRef.current) {
      try {
        audioElementRef.current.pause();
        audioElementRef.current.currentTime = 0;
      } catch {}
      audioElementRef.current = null;
    }
    if (noiseSourceRef.current) {
      try {
        (noiseSourceRef.current as unknown as { stop?: () => void }).stop?.();
      } catch {}
      noiseSourceRef.current = null;
    }
    if (audioContextRef.current) {
      try {
        audioContextRef.current.close();
      } catch {}
      audioContextRef.current = null;
    }
    setIsAudioPlaying(false);
  };

  const handleToggleAudio = () => {
    if (isAudioPlaying) {
      stopSoundscape();
    } else {
      startSoundscape(soundscapeType, audioVolume);
    }
  };

  const handleChangeSoundType = (type: "rain" | "alpha" | "white" | "cafe") => {
    setSoundscapeType(type);
    if (isAudioPlaying) {
      startSoundscape(type, audioVolume);
    }
  };

  const handleVolumeChange = (vol: number) => {
    setAudioVolume(vol);
    if (audioElementRef.current) {
      audioElementRef.current.volume = Math.max(0, Math.min(1, vol));
    }
    if (gainNodeRef.current && audioContextRef.current) {
      gainNodeRef.current.gain.setValueAtTime(vol, audioContextRef.current.currentTime);
    }
  };

  const handleSelectPreset = (mins: number) => {
    setIsTimerRunning(false);
    targetEndTimeRef.current = null;
    sessionStartRef.current = null;
    setSessionDurationMins(mins);
    const totalSecs = Math.max(1, Math.round(mins * 60));
    setSecondsRemaining(totalSecs);
    saveFocusTimer({
      sessionDurationMins: mins,
      isRunning: false,
      targetEndTimeMs: null,
      pausedRemainingSeconds: totalSecs,
      startedAtIso: null,
    });
    void osScreenLock.disarmTimer();
  };

  const handleResetTimer = () => {
    setIsTimerRunning(false);
    targetEndTimeRef.current = null;
    sessionStartRef.current = null;
    const totalSecs = Math.max(1, Math.round(sessionDurationMins * 60));
    setSecondsRemaining(totalSecs);
    saveFocusTimer({
      sessionDurationMins,
      isRunning: false,
      targetEndTimeMs: null,
      pausedRemainingSeconds: totalSecs,
      startedAtIso: null,
    });
    void osScreenLock.disarmTimer();
  };

  const formatTimer = (totalSeconds: number) => {
    const m = Math.floor(totalSeconds / 60);
    const s = totalSeconds % 60;
    return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  };

  // Task actions (Optimistic UI + Synced to MySQL /api/v1/focus-tasks)
  const handleToggleTask = (id: string) => {
    const target = tasks.find((t) => t.id === id);
    if (!target) return;
    const nextCompleted = !target.isCompleted;
    setTasks((prev) =>
      prev.map((t) => (t.id === id ? { ...t, isCompleted: nextCompleted } : t))
    );
    if (!id.startsWith("task-")) {
      void api.updateFocusTask(id, { isCompleted: nextCompleted }).catch(() => {});
    }
  };

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTaskInput.trim();
    if (!trimmed) return;
    const tempId = `task-${Date.now()}`;
    const optimisticTask: FocusTask = {
      id: tempId,
      text: trimmed,
      isCompleted: false,
      tag: newTaskTag,
    };
    setTasks((prev) => [...prev, optimisticTask]);
    setNewTaskInput("");
    if (!activeTaskId) {
      setActiveTaskId(tempId);
    }

    try {
      const res = await api.createFocusTask({ text: trimmed, tag: newTaskTag });
      if (res?.data?.id) {
        const persisted: FocusTask = {
          id: res.data.id,
          text: res.data.text,
          isCompleted: Boolean(res.data.isCompleted),
          tag: res.data.tag || newTaskTag,
        };
        setTasks((prev) => prev.map((t) => (t.id === tempId ? persisted : t)));
        setActiveTaskId((prev) => (prev === tempId ? persisted.id : prev));
      }
    } catch {
      // Keep optimistic local cache if backend is temporarily unreachable
    }
  };

  const handleDeleteTask = (id: string) => {
    const remaining = tasks.filter((t) => t.id !== id);
    setTasks(remaining);
    if (activeTaskId === id) {
      setActiveTaskId(remaining.length > 0 ? remaining[0].id : "");
    }
    if (!id.startsWith("task-")) {
      void api.deleteFocusTask(id).catch(() => {});
    }
  };

  // Progress metrics
  const totalSessionSeconds = sessionDurationMins * 60;
  const progressPct = Math.min(
    100,
    Math.max(
      0,
      Math.round(((totalSessionSeconds - secondsRemaining) / totalSessionSeconds) * 100)
    )
  );

  const completedTaskCount = tasks.filter((t) => t.isCompleted).length;
  const activeTask = tasks.find((t) => t.id === activeTaskId);

  const radius = 102;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference * (1 - progressPct / 100);
  const progressAngleRad = ((progressPct / 100) * 360 - 90) * (Math.PI / 180);
  const knobX = 125 + radius * Math.cos(progressAngleRad);
  const knobY = 125 + radius * Math.sin(progressAngleRad);

  return (
    <div className="w-full space-y-6 pb-12 font-sans">
      {/* ========================================================
          1. TOP PAGE HEADER
          ======================================================== */}
      <div>
        <h1 className="font-heading font-extrabold text-2xl sm:text-3xl text-[#1D3127] tracking-tight">
          Workstation Belajar &amp; Jeda
        </h1>
        <p className="text-xs sm:text-sm text-[#636B60] mt-1">
          Fokus menyelesaikan satu tugas dalam satu waktu, diselingi jeda restoratif ergonomis.
        </p>
      </div>

      {/* ========================================================
          2. MAIN FOCUS WORKSTATION CARD
          ======================================================== */}
      <div className="relative overflow-hidden rounded-[2rem] p-4 sm:p-6 lg:p-8 border border-[#C9D6C0] bg-gradient-to-br from-[#DCE5D5] via-[#D6E1CE] to-[#CBD8C2] shadow-[0_10px_30px_-10px_rgba(47,58,46,0.12)] space-y-6 sm:space-y-7">
        {/* Decorative Soft Layered Waves (Bottom Background) */}
        <svg
          aria-hidden="true"
          viewBox="0 0 900 220"
          preserveAspectRatio="none"
          className="pointer-events-none select-none absolute inset-x-0 bottom-0 w-full h-44 sm:h-52 z-0"
        >
          <path
            d="M0,105 C210,55 420,145 660,95 C760,74 840,85 900,102 L900,220 L0,220 Z"
            fill="#EFF4EB"
            fillOpacity="0.45"
          />
          <path
            d="M0,150 C240,115 470,180 720,138 C800,124 860,130 900,140 L900,220 L0,220 Z"
            fill="#B7C9AD"
            fillOpacity="0.32"
          />
        </svg>

        {/* Upper Two-Column Hero Section: Circular Timer + Controls */}
        <div className="relative z-10 flex flex-col lg:flex-row items-center gap-7 lg:gap-10">
          {/* LEFT: Circular Countdown Progress Disc */}
          <div className="relative w-56 h-56 sm:w-[272px] sm:h-[272px] shrink-0 rounded-full bg-[#FCFBF8] shadow-[0_14px_34px_-10px_rgba(47,58,46,0.16)] p-2 flex items-center justify-center">
            <svg
              className="w-full h-full select-none pointer-events-none"
              viewBox="0 0 250 250"
            >
              <circle
                cx="125"
                cy="125"
                r={radius}
                fill="none"
                stroke="#E7E2D8"
                strokeWidth="12"
              />
              <circle
                cx="125"
                cy="125"
                r={radius}
                fill="none"
                stroke="#243B2E"
                strokeWidth="12"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={strokeDashoffset}
                transform="rotate(-90 125 125)"
                className="transition-all duration-500 ease-linear"
              />
              {/* Endpoint Amber Progress Knob */}
              <circle
                cx={knobX}
                cy={knobY}
                r="7.5"
                fill="#E8A92B"
                stroke="#FCFBF8"
                strokeWidth="3.5"
                className="transition-all duration-500 ease-linear"
              />
            </svg>

            {/* Inner Center Display */}
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-6 select-none">
              <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#6B766A]">
                Sisa Waktu
              </span>
              <span className="font-heading font-extrabold text-5xl sm:text-[3.35rem] text-[#1D3127] tracking-tight tabular-nums leading-none mt-2">
                {formatTimer(secondsRemaining)}
              </span>
            </div>
          </div>

          {/* RIGHT: Session Header, Presets & Action Controls */}
          <div className="flex-1 min-w-0 w-full flex flex-col items-center lg:items-start text-center lg:text-left space-y-4">
            <div className="space-y-1.5">
              <h2 className="font-heading font-extrabold text-2xl sm:text-[1.75rem] text-[#1D3127] leading-snug tracking-tight max-w-xl">
                {activeTask ? activeTask.text : "Tetap di sini, satu langkah lagi."}
              </h2>
            </div>

            {/* Preset Duration Switcher */}
            <div className="inline-flex flex-wrap items-center justify-center lg:justify-start gap-1 bg-[#F9F7F3]/95 p-1.5 rounded-full border border-white/85 shadow-2xs">
              <button
                type="button"
                onClick={() => {
                  const startedAt = new Date();
                  const endMs = Date.now() + 15_000;
                  sessionStartRef.current = startedAt;
                  targetEndTimeRef.current = endMs;
                  setSessionDurationMins(0.25);
                  setSecondsRemaining(15);
                  setIsTimerRunning(true);
                  saveFocusTimer({
                    sessionDurationMins: 0.25,
                    isRunning: true,
                    targetEndTimeMs: endMs,
                    pausedRemainingSeconds: 15,
                    startedAtIso: startedAt.toISOString(),
                  });
                  void osScreenLock.armTimer(
                    15,
                    "Waktu Sesi Fokus (15 Detik Mode Uji) Habis — Wajib Peregangan Aktif"
                  );
                }}
                className={`px-4 py-1.5 rounded-full text-xs transition-all cursor-pointer ${
                  sessionDurationMins === 0.25
                    ? "bg-[#CFDACA] text-[#1D3127] font-extrabold shadow-2xs"
                    : "text-[#526053] hover:text-[#1D3127] font-semibold"
                }`}
                title="Klik lalu pindah ke tab/aplikasi lain. Dalam 15 detik layar otomatis ditarik kembali ke sini."
              >
                15 detik (Uji OS Lock)
              </button>
              <button
                type="button"
                onClick={() => handleSelectPreset(25)}
                className={`px-4 py-1.5 rounded-full text-xs transition-all cursor-pointer ${
                  sessionDurationMins === 25
                    ? "bg-[#CFDACA] text-[#1D3127] font-extrabold shadow-2xs"
                    : "text-[#526053] hover:text-[#1D3127] font-semibold"
                }`}
              >
                25 menit
              </button>
              <button
                type="button"
                onClick={() => handleSelectPreset(50)}
                className={`px-4 py-1.5 rounded-full text-xs transition-all cursor-pointer ${
                  sessionDurationMins === 50
                    ? "bg-[#CFDACA] text-[#1D3127] font-extrabold shadow-2xs"
                    : "text-[#526053] hover:text-[#1D3127] font-semibold"
                }`}
              >
                50 menit
              </button>
            </div>

            {/* Action Control Buttons */}
            <div className="flex items-center justify-center lg:justify-start flex-wrap gap-2.5 pt-0.5">
              <button
                type="button"
                onClick={() => {
                  if (isTimerRunning) {
                    const remainingNow =
                      targetEndTimeRef.current !== null
                        ? Math.max(0, Math.ceil((targetEndTimeRef.current - Date.now()) / 1000))
                        : secondsRemaining;
                    targetEndTimeRef.current = null;
                    setSecondsRemaining(remainingNow);
                    setIsTimerRunning(false);
                    saveFocusTimer({
                      sessionDurationMins,
                      isRunning: false,
                      targetEndTimeMs: null,
                      pausedRemainingSeconds: remainingNow,
                      startedAtIso: sessionStartRef.current?.toISOString() ?? null,
                    });
                  } else {
                    const nextSecs =
                      secondsRemaining <= 0
                        ? Math.max(1, Math.round(sessionDurationMins * 60))
                        : secondsRemaining;
                    const startedAt = sessionStartRef.current ?? new Date();
                    sessionStartRef.current = startedAt;
                    const endMs = Date.now() + nextSecs * 1000;
                    targetEndTimeRef.current = endMs;
                    setSecondsRemaining(nextSecs);
                    setIsTimerRunning(true);
                    saveFocusTimer({
                      sessionDurationMins,
                      isRunning: true,
                      targetEndTimeMs: endMs,
                      pausedRemainingSeconds: nextSecs,
                      startedAtIso: startedAt.toISOString(),
                    });
                  }
                }}
                className="py-2.5 px-6 rounded-full bg-[#243B2E] hover:bg-[#1B2E23] text-white font-bold text-xs sm:text-sm transition-all shadow-sm active:scale-95 flex items-center gap-2 cursor-pointer"
              >
                {isTimerRunning ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                <span>
                  {isTimerRunning
                    ? "Jeda Sesi"
                    : secondsRemaining > 0 && secondsRemaining < totalSessionSeconds
                    ? "Lanjutkan Sesi"
                    : "Mulai Sesi"}
                </span>
              </button>
              <button
                type="button"
                onClick={handleResetTimer}
                className="py-2.5 px-5 rounded-full bg-[#FBF9F5] hover:bg-white text-[#1D3127] font-bold text-xs sm:text-sm transition-colors active:scale-95 flex items-center gap-2 border border-white/90 shadow-2xs cursor-pointer"
              >
                <RotateCcw className="w-4 h-4 text-[#4C5C4E]" />
                <span>Reset</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  void osScreenLock.triggerLock(
                    "Sesi Jeda Aktif Dimulai — Selesaikan 3 Repetisi Peregangan"
                  )
                }
                className="py-2.5 px-5 rounded-full bg-[#E8DCD0] hover:bg-[#DFD0C0] text-[#2F3A2E] font-bold text-xs sm:text-sm transition-colors active:scale-95 flex items-center gap-2 border border-[#DDD0C1] shadow-2xs cursor-pointer"
                title="Kunci layar level OS sekarang dan mulai peregangan 2 menit dengan validasi MediaPipe on-device."
              >
                <ShieldCheck className="w-4 h-4 text-[#2F3A2E]" />
                <span>Mulai Jeda &amp; Kunci Layar</span>
              </button>
            </div>
          </div>
        </div>

        {/* Study Soundscapes Embedded Card */}
        <div className="relative z-10 bg-[#FCFBF8]/95 backdrop-blur-xs rounded-[1.5rem] p-4 sm:p-5 border border-white/90 shadow-xs space-y-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleToggleAudio}
              className={`w-10 h-10 rounded-xl flex items-center justify-center transition-all shrink-0 cursor-pointer ${
                isAudioPlaying
                  ? "bg-[#CFDACA] text-[#1D3127] shadow-2xs"
                  : "bg-[#FAF6F0] border border-[#E6DFD4] text-[#526053] hover:text-[#1D3127]"
              }`}
              title={isAudioPlaying ? "Hentikan Suara Ambience" : "Putar Suara Ambience"}
            >
              {isAudioPlaying ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-heading font-extrabold text-sm text-[#1D3127]">
                  Suara Ambience Belajar
                </span>
                {isAudioPlaying && (
                  <span className="flex items-center gap-0.5">
                    <span className="w-1 h-3 bg-[#4E8B57] rounded-full animate-pulse" />
                    <span className="w-1 h-4 bg-[#4E8B57] rounded-full animate-pulse delay-75" />
                    <span className="w-1 h-2 bg-[#4E8B57] rounded-full animate-pulse delay-150" />
                  </span>
                )}
              </div>
              <p className="text-xs text-[#636B60]">
                Rekaman alam &amp; audio fokus bebas lisensi untuk meredam kebisingan sekitar.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 flex-wrap">
              {[
                { key: "rain", label: "Hujan", icon: <CloudRain className="w-3.5 h-3.5" /> },
                { key: "alpha", label: "Gelombang 432Hz", icon: <Waves className="w-3.5 h-3.5" /> },
                { key: "white", label: "White Noise", icon: <AudioLines className="w-3.5 h-3.5" /> },
                { key: "cafe", label: "Kafe Kampus", icon: <Coffee className="w-3.5 h-3.5" /> },
              ].map((snd) => (
                <button
                  key={snd.key}
                  type="button"
                  onClick={() => handleChangeSoundType(snd.key as "rain" | "alpha" | "white" | "cafe")}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs transition-all cursor-pointer ${
                    soundscapeType === snd.key
                      ? "bg-[#CFDACA] text-[#1D3127] border border-[#BDCBB7] shadow-2xs font-bold"
                      : "bg-white border border-[#E6DFD4] text-[#3B4A3E] hover:bg-[#FAF6F0] font-semibold"
                  }`}
                >
                  {snd.icon}
                  <span>{snd.label}</span>
                </button>
              ))}
            </div>

            {/* Volume slider + percentage */}
            <div className="flex items-center gap-2.5 pl-1 w-full sm:w-auto justify-between sm:justify-start">
              <input
                type="range"
                min="0.05"
                max="0.8"
                step="0.05"
                value={audioVolume}
                onChange={(e) => handleVolumeChange(parseFloat(e.target.value))}
                className="flex-1 sm:flex-none sm:w-28 accent-[#243B2E] h-1.5 bg-[#E6E0D6] rounded-full cursor-pointer"
                title={`Volume: ${Math.round(audioVolume * 100)}%`}
              />
              <span className="text-xs font-bold text-[#2F3A2E] tabular-nums w-9 text-right">
                {Math.round(audioVolume * 100)}%
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* ========================================================
          3. SUPPORTING FEATURE 1: TARGET TUGAS SESI INI (Checklist)
          ======================================================== */}
      <div className="bg-white rounded-3xl p-4 sm:p-6 border border-[#E8DDCF] shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#E8DDCF] pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#E8DDCF] text-[#2F3A2E] flex items-center justify-center font-bold">
              <ListTodo className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-heading font-extrabold text-base text-[#2F3A2E]">
                Target Tugas Sesi Ini
              </h3>
              <p className="text-[11px] text-[#636B60]">
                Pilih atau tandai tugas akademik yang sedang Anda kerjakan saat ini.
              </p>
            </div>
          </div>
          <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-[#FAF6F0] text-[#2F3A2E] border border-[#E8DDCF] self-start sm:self-auto">
            {completedTaskCount} dari {tasks.length} Selesai
          </span>
        </div>

        {/* Task List */}
        <div className="space-y-2">
          {tasks.length === 0 ? (
            <div className="p-6 rounded-2xl bg-[#FAF6F0] border border-dashed border-[#E8DDCF] text-center space-y-1">
              <p className="text-xs font-bold text-[#2F3A2E]">Belum ada target tugas sesi ini</p>
              <p className="text-[11px] text-[#636B60]">
                Tambahkan tugas yang ingin kamu kerjakan melalui kolom di bawah sebelum memulai timer.
              </p>
            </div>
          ) : (
            tasks.map((task) => {
            const isSelected = activeTaskId === task.id;
            return (
              <div
                key={task.id}
                className={`p-3 rounded-2xl border transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 ${
                  isSelected
                    ? "bg-[#CFD8C4]/20 border-[#BCC8AE]"
                    : "bg-[#FAF6F0] border-[#E8DDCF] hover:bg-white"
                }`}
              >
                <div className="flex items-center gap-3 flex-1 min-w-0 w-full">
                  <button
                    type="button"
                    onClick={() => handleToggleTask(task.id)}
                    className={`w-5 h-5 rounded-lg flex items-center justify-center transition-colors border ${
                      task.isCompleted
                        ? "bg-[#CFD8C4] border-[#CFD8C4] text-[#2F3A2E]"
                        : "border-[#E8DDCF] bg-white hover:border-[#2F3A2E]"
                    }`}
                  >
                    {task.isCompleted && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                  </button>

                  <div
                    onClick={() => setActiveTaskId(task.id)}
                    className="flex-1 min-w-0 cursor-pointer"
                  >
                    <p
                      className={`text-xs sm:text-sm font-semibold truncate ${
                        task.isCompleted
                          ? "line-through text-[#636B60]"
                          : "text-[#2F3A2E]"
                      }`}
                    >
                      {task.text}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-end sm:justify-start gap-2 shrink-0 pl-8 sm:pl-0">
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-white border border-[#E8DDCF] text-[#636B60]">
                    {task.tag}
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTaskId(task.id)}
                    className={`text-[11px] font-bold px-2.5 py-1 rounded-xl transition-all ${
                      isSelected
                        ? "bg-[#CFD8C4] text-[#2F3A2E]"
                        : "bg-white border border-[#E8DDCF] text-[#636B60] hover:text-[#2F3A2E]"
                    }`}
                  >
                    {isSelected ? "Fokus Aktif" : "Pilih"}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteTask(task.id)}
                    className="w-7 h-7 rounded-lg hover:bg-red-50 text-[#636B60] hover:text-red-600 flex items-center justify-center transition-colors"
                    title="Hapus Tugas"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          }))}
        </div>

        {/* Add New Task Form */}
        <form onSubmit={handleAddTask} className="flex flex-col sm:flex-row gap-2 pt-1">
          <input
            type="text"
            value={newTaskInput}
            onChange={(e) => setNewTaskInput(e.target.value)}
            placeholder="Tambah tugas belajar baru..."
            className="w-full sm:flex-1 min-w-0 px-3.5 py-2.5 sm:py-2 rounded-xl text-xs sm:text-sm bg-[#FAF6F0] border border-[#E8DDCF] focus:outline-none focus:border-[#2F3A2E] text-[#2F3A2E]"
          />
          <div className="flex items-center gap-2 shrink-0">
            <select
              value={newTaskTag}
              onChange={(e) => setNewTaskTag(e.target.value)}
              className="flex-1 sm:flex-none px-2.5 py-2.5 sm:py-2 rounded-xl text-xs font-bold bg-[#FAF6F0] border border-[#E8DDCF] text-[#2F3A2E] focus:outline-none"
            >
              <option value="Tugas">Tugas</option>
              <option value="Praktikum">Praktikum</option>
              <option value="Ujian">Ujian</option>
              <option value="Skripsi">Skripsi</option>
            </select>
            <button
              type="submit"
              className="px-4 py-2.5 sm:py-2 rounded-xl bg-[#CFD8C4] hover:bg-[#BCC8AE] text-[#2F3A2E] border border-[#BCC8AE] font-bold text-xs transition-colors flex items-center justify-center gap-1.5 shrink-0"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>Tambah</span>
            </button>
          </div>
        </form>
      </div>

      {/* ========================================================
          8. ACTIVE BREAK 2-MINUTE ON-DEMAND MODAL
          ======================================================== */}
      {isActiveBreakOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-6 shadow-2xl border border-[#E8DDCF] space-y-4 max-h-[92vh] overflow-y-auto">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-3 border-b border-[#E8DDCF]">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-[#E8DDCF] text-[#2F3A2E] flex items-center justify-center shrink-0">
                  <Play className="w-5 h-5 fill-[#2F3A2E] ml-0.5" />
                </div>
                <div>
                  <h3 className="font-heading font-extrabold text-base text-[#2F3A2E]">
                    On-Demand Active Break (2 Menit)
                  </h3>
                  <p className="text-[11px] text-[#636B60]">
                    Rentangkan tangan di atas kepala (Overhead Reach) atau beranjak berdiri selama 3 repetisi.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsActiveBreakOpen(false)}
                className="w-8 h-8 rounded-full bg-[#FAF6F0] hover:bg-[#CFD8C4] text-[#2F3A2E] flex items-center justify-center transition-colors"
                title="Tutup & Matikan Kamera"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Success Banner if Completed */}
            {activeBreakSuccess && (
              <div className="p-4 rounded-2xl bg-[#E8DDCF] text-[#2F3A2E] flex items-center gap-3 animate-in zoom-in-95">
                <CheckCircle2 className="w-5 h-5 shrink-0" />
                <div className="text-xs font-bold">
                  Selamat! Sesi Active Break Berhasil Terverifikasi (+10 Poin Pemulihan Ditambahkan). Kamera telah dinonaktifkan.
                </div>
              </div>
            )}

            {/* MediaPipe Active Break Pose Component (skip if global OS Lock VisionGuard is already mounted) */}
            {!osLock.isLocked && (
              <div className="space-y-3">
                <VisionGuard
                  autoStartCamera={true}
                  onActiveBreakCompleted={() => {
                    setActiveBreakSuccess(true);
                    setTimeout(() => {
                      setIsActiveBreakOpen(false);
                      setActiveBreakSuccess(false);
                    }, 2500);
                  }}
                />
              </div>
            )}

            {/* Modal Footer Reassurance */}
            <div className="pt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#636B60]">
              <span>Kamera otomatis dimatikan setelah pose peregangan selesai.</span>
              <button
                type="button"
                onClick={() => setIsActiveBreakOpen(false)}
                className="px-4 py-2 rounded-xl bg-[#FAF6F0] hover:bg-[#FAF6F0] text-[#2F3A2E] font-bold text-xs transition-colors shrink-0"
              >
                Selesai / Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
