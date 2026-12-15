import { execFile } from "node:child_process";
import {
  getLocalDateKey,
  getLocalDayUtcRange,
  shiftDateKey,
  zonedWallTimeToUtcMs,
} from "../../../shared/date/localDate.ts";

export type OsEventKind = "ON" | "OFF";

export interface RawOsPowerEvent {
  timestampMs: number;
  kind: OsEventKind;
  source: string;
}

export interface OsPowerSession {
  startIso: string;
  endIso: string | null;
  startLabel: string;
  endLabel: string;
  durationMinutes: number;
  startSource: string;
}

export interface DailyOsActivitySummary {
  dateKey: string;
  totalActiveSeconds: number;
  totalActiveMinutes: number;
  sessions: OsPowerSession[];
}

export interface OvernightSleepEstimate {
  dateKey: string;
  bedTime: string;
  wakeTime: string;
  lastOffIso: string;
  firstWakeIso: string;
  lastOffMs: number;
  firstWakeMs: number;
  rawGapHours: number;
  estimatedSleepHours: number;
  confidence: "HIGH" | "MEDIUM";
  source: "OS_POWER_LOG";
}

export interface OsBootHistorySummary {
  supported: boolean;
  sourceLabel: string;
  historyActiveSeconds: number;
  sessionsToday: OsPowerSession[];
  lastBootIso: string | null;
}

export interface OsBootHistoryRangeSummary extends OsBootHistorySummary {
  days: number;
  timeZone: string;
  dailySummaries: DailyOsActivitySummary[];
  overnightSleepEstimate: OvernightSleepEstimate | null;
}

const MIN_PLAUSIBLE_SLEEP_HOURS = 2.0;
const MAX_PLAUSIBLE_SLEEP_HOURS = 14.0;

function execCommandAsync(
  cmd: string,
  args: string[],
  timeoutMs = 5000,
  maxBuffer = 4 * 1024 * 1024
): Promise<string> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer, windowsHide: true }, (err, stdout) => {
      if (err) {
        resolve("");
        return;
      }
      resolve((stdout || "").trim());
    });
  });
}

function formatClockHHMM(ms: number, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("id-ID", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })
      .format(new Date(ms))
      .replace(".", ":");
  } catch {
    const d = new Date(ms);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }
}

/**
 * Mengklasifikasikan Windows System Event Log menjadi transisi ON/OFF yang bersih.
 * Hanya memakai provider yang merepresentasikan aktivitas pengguna / state daya nyata:
 * - ON: Kernel-General 12 (OS Boot), Power-Troubleshooter 1 (Wake), Winlogon 7001 (Logon)
 * - OFF: Kernel-General 13 (Shutdown), Kernel-Power 41 (Crash/Reboot) & 42 (Sleep), Winlogon 7002 (Logoff)
 */
export function mapWindowsEventToTransition(
  providerName: string,
  eventId: number
): { kind: OsEventKind; source: string } | null {
  const provider = providerName.trim();
  if (provider === "Microsoft-Windows-Kernel-General") {
    if (eventId === 12) return { kind: "ON", source: "OS Boot" };
    if (eventId === 13) return { kind: "OFF", source: "OS Shutdown" };
  }
  if (provider === "Microsoft-Windows-Power-Troubleshooter" && eventId === 1) {
    return { kind: "ON", source: "Bangun dari Sleep" };
  }
  if (provider === "Microsoft-Windows-Winlogon") {
    if (eventId === 7001) return { kind: "ON", source: "User Logon" };
    if (eventId === 7002) return { kind: "OFF", source: "User Logoff / Sleep" };
  }
  if (provider === "Microsoft-Windows-Kernel-Power") {
    if (eventId === 42) return { kind: "OFF", source: "Masuk Mode Sleep" };
    if (eventId === 41) return { kind: "OFF", source: "Restart / Mati Mendadak" };
  }
  return null;
}

/**
 * Mem-parse keluaran `pmset -g log` macOS menjadi daftar transisi ON/OFF.
 * Mengabaikan `DarkWake` dan `Maintenance Sleep` (Power Nap) agar bangun palsu di tengah malam
 * tidak mengacaukan sesi layar ataupun estimasi tidur.
 */
export function parseMacOsPmsetLog(
  rawOutput: string,
  sinceMs?: number
): RawOsPowerEvent[] {
  if (!rawOutput.trim()) return [];

  const events: RawOsPowerEvent[] = [];
  const lineRegex =
    /^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})\s+([+-]\d{4})\s+(Wake|Start|Sleep|Shutdown|DarkWake|Hibernate)\b(.*)$/i;

  for (const rawLine of rawOutput.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const match = line.match(lineRegex);
    if (!match) continue;

    const [, datePart, timePart, offsetRaw, eventTypeRaw, detailsRaw] = match;
    const eventType = eventTypeRaw.toLowerCase();
    const details = (detailsRaw || "").toLowerCase();

    if (eventType === "darkwake") continue;
    if (eventType === "sleep" && details.includes("maintenance sleep")) continue;

    const isoOffset = `${offsetRaw.slice(0, 3)}:${offsetRaw.slice(3)}`;
    const timestampMs = Date.parse(`${datePart}T${timePart}${isoOffset}`);
    if (!Number.isFinite(timestampMs)) continue;
    if (typeof sinceMs === "number" && timestampMs < sinceMs) continue;

    if (eventType === "start") {
      events.push({ timestampMs, kind: "ON", source: "OS Boot" });
    } else if (eventType === "wake") {
      events.push({ timestampMs, kind: "ON", source: "Bangun dari Sleep" });
    } else if (eventType === "sleep" || eventType === "hibernate") {
      events.push({ timestampMs, kind: "OFF", source: "Masuk Mode Sleep" });
    } else if (eventType === "shutdown") {
      events.push({ timestampMs, kind: "OFF", source: "OS Shutdown" });
    }
  }

  return events.sort((a, b) => a.timestampMs - b.timestampMs);
}

/**
 * Menghitung daftar sesi laptop menyala dan total detik aktif hari ini dari daftar event OS.
 * Hanya sesi yang dimulai hari ini (`>= dayStartMs`) yang dihitung agar laptop yang lupa dimatikan semalaman
 * tidak otomatis menggelembungkan durasi tidur malam menjadi waktu layar.
 */
export function computeScreenTimeFromOsEvents(
  rawEvents: readonly RawOsPowerEvent[],
  nowMs: number,
  dayStartMs: number,
  timeZone = "Asia/Jakarta"
): { historyActiveSeconds: number; sessionsToday: OsPowerSession[] } {
  const validEvents = rawEvents
    .filter(
      (ev) =>
        Number.isFinite(ev.timestampMs) &&
        ev.timestampMs >= dayStartMs &&
        ev.timestampMs <= nowMs
    )
    .sort((a, b) => a.timestampMs - b.timestampMs);

  const sessionsToday: OsPowerSession[] = [];
  let activeStartMs: number | null = null;
  let activeSource = "OS Boot";

  for (const ev of validEvents) {
    if (ev.kind === "ON") {
      if (activeStartMs === null) {
        activeStartMs = ev.timestampMs;
        activeSource = ev.source;
      }
      // Jika sudah ON (mis. Power-Troubleshooter 1 disusul Winlogon 7001 1 detik kemudian),
      // pertahankan timestamp awal sesi yang sedang berjalan.
    } else if (ev.kind === "OFF") {
      if (activeStartMs !== null) {
        const durationMs = Math.max(0, ev.timestampMs - activeStartMs);
        sessionsToday.push({
          startIso: new Date(activeStartMs).toISOString(),
          endIso: new Date(ev.timestampMs).toISOString(),
          startLabel: formatClockHHMM(activeStartMs, timeZone),
          endLabel: formatClockHHMM(ev.timestampMs, timeZone),
          durationMinutes: Math.max(1, Math.round(durationMs / 60_000)),
          startSource: activeSource,
        });
        activeStartMs = null;
      }
    }
  }

  // Jika masih aktif sampai saat ini (`nowMs`)
  if (activeStartMs !== null && nowMs >= activeStartMs) {
    const durationMs = Math.max(0, nowMs - activeStartMs);
    sessionsToday.push({
      startIso: new Date(activeStartMs).toISOString(),
      endIso: null,
      startLabel: formatClockHHMM(activeStartMs, timeZone),
      endLabel: "Aktif",
      durationMinutes: Math.max(0, Math.round(durationMs / 60_000)),
      startSource: activeSource,
    });
  }

  const totalSeconds = sessionsToday.reduce((sum, s) => {
    const end = s.endIso ? Date.parse(s.endIso) : nowMs;
    const start = Date.parse(s.startIso);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return sum;
    return sum + Math.floor((end - start) / 1000);
  }, 0);

  return {
    historyActiveSeconds: Math.max(0, totalSeconds),
    sessionsToday,
  };
}

interface PairedPowerInterval {
  startMs: number;
  endMs: number;
  hasExplicitOff: boolean;
  startSource: string;
}

/**
 * Mengelompokkan dan memecah sesi aktif ON->OFF lintas hari ke tanggal kalender lokal masing-masing.
 * Aturan keamanan: sesi dari hari sebelumnya yang TIDAK memiliki event OFF (laptop lupa dimatikan semalaman)
 * dibatasi maksimal hingga akhir hari dimulainya sesi tersebut sehingga tidak menggelembungkan screen time hari ini.
 */
export function computeDailyScreenTimeFromOsEvents(
  rawEvents: readonly RawOsPowerEvent[],
  options: {
    nowMs: number;
    days?: number;
    timeZone?: string;
  }
): {
  dateKeys: string[];
  dailySummaries: DailyOsActivitySummary[];
} {
  const timeZone = options.timeZone || "Asia/Jakarta";
  const days = Math.max(1, Math.min(30, Math.round(options.days ?? 7)));
  const nowMs = options.nowMs;
  const todayKey = getLocalDateKey(nowMs, timeZone);

  const dateKeys: string[] = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    dateKeys.push(shiftDateKey(todayKey, -i));
  }

  const dayRanges = new Map<
    string,
    { startMs: number; endMs: number; totalActiveSeconds: number; sessions: OsPowerSession[] }
  >();
  for (const key of dateKeys) {
    const { startUtc, endUtc } = getLocalDayUtcRange(key, timeZone);
    dayRanges.set(key, {
      startMs: startUtc.getTime(),
      endMs: endUtc.getTime(),
      totalActiveSeconds: 0,
      sessions: [],
    });
  }

  const validEvents = rawEvents
    .filter((ev) => Number.isFinite(ev.timestampMs) && ev.timestampMs <= nowMs)
    .sort((a, b) => a.timestampMs - b.timestampMs);

  const intervals: PairedPowerInterval[] = [];
  let activeStartMs: number | null = null;
  let activeSource = "OS Boot";

  for (const ev of validEvents) {
    if (ev.kind === "ON") {
      if (activeStartMs === null) {
        activeStartMs = ev.timestampMs;
        activeSource = ev.source;
      } else {
        // Jika OS Boot baru muncul pada hari yang berbeda saat sesi lama belum ditutup log OFF,
        // tutup sesi lama secara implisit di akhir hari asalnya lalu mulai sesi baru.
        const prevKey = getLocalDateKey(activeStartMs, timeZone);
        const curKey = getLocalDateKey(ev.timestampMs, timeZone);
        if (prevKey !== curKey && ev.source === "OS Boot") {
          const prevDayEndMs = getLocalDayUtcRange(prevKey, timeZone).endUtc.getTime();
          intervals.push({
            startMs: activeStartMs,
            endMs: Math.min(ev.timestampMs, prevDayEndMs),
            hasExplicitOff: false,
            startSource: activeSource,
          });
          activeStartMs = ev.timestampMs;
          activeSource = ev.source;
        }
      }
    } else if (ev.kind === "OFF" && activeStartMs !== null) {
      intervals.push({
        startMs: activeStartMs,
        endMs: Math.max(activeStartMs, ev.timestampMs),
        hasExplicitOff: true,
        startSource: activeSource,
      });
      activeStartMs = null;
    }
  }

  if (activeStartMs !== null && nowMs >= activeStartMs) {
    const startKey = getLocalDateKey(activeStartMs, timeZone);
    const startDayEndMs = getLocalDayUtcRange(startKey, timeZone).endUtc.getTime();
    // Jika sesi mulai sebelum hari ini dan belum pernah dimatikan (tanpa event OFF),
    // jangan biarkan durasi semalaman meluber ke hari berikutnya/hari ini.
    const cappedEndMs =
      startKey === todayKey ? nowMs : Math.min(nowMs, startDayEndMs);

    intervals.push({
      startMs: activeStartMs,
      endMs: Math.max(activeStartMs, cappedEndMs),
      hasExplicitOff: false,
      startSource: activeSource,
    });
  }

  for (const interval of intervals) {
    const isOngoingToday =
      !interval.hasExplicitOff &&
      getLocalDateKey(interval.startMs, timeZone) === todayKey &&
      interval.endMs >= nowMs - 1000;

    for (const dateKey of dateKeys) {
      const bucket = dayRanges.get(dateKey)!;
      const segStartMs = Math.max(interval.startMs, bucket.startMs);
      const segEndMs = Math.min(interval.endMs, bucket.endMs);
      if (segEndMs < segStartMs) continue;
      if (segEndMs === segStartMs && !isOngoingToday) continue;

      const durationSec = Math.floor((segEndMs - segStartMs) / 1000);
      const isSegmentOpenNow = isOngoingToday && dateKey === todayKey;

      bucket.totalActiveSeconds += Math.max(0, durationSec);
      bucket.sessions.push({
        startIso: new Date(segStartMs).toISOString(),
        endIso: isSegmentOpenNow ? null : new Date(segEndMs).toISOString(),
        startLabel: formatClockHHMM(segStartMs, timeZone),
        endLabel: isSegmentOpenNow
          ? "Aktif"
          : segEndMs === bucket.endMs && interval.endMs > bucket.endMs
          ? "24:00"
          : formatClockHHMM(segEndMs, timeZone),
        durationMinutes: isSegmentOpenNow
          ? Math.max(0, Math.round((segEndMs - segStartMs) / 60_000))
          : Math.max(1, Math.round((segEndMs - segStartMs) / 60_000)),
        startSource: interval.startSource,
      });
    }
  }

  const dailySummaries: DailyOsActivitySummary[] = dateKeys.map((dateKey) => {
    const bucket = dayRanges.get(dateKey)!;
    return {
      dateKey,
      totalActiveSeconds: bucket.totalActiveSeconds,
      totalActiveMinutes: Math.floor(bucket.totalActiveSeconds / 60),
      sessions: bucket.sessions,
    };
  });

  return {
    dateKeys,
    dailySummaries,
  };
}

/**
 * Mengestimasi durasi "Tidur Semalam" dari jeda event OFF terakhir di jendela malam/dini hari
 * (19:00 kemarin s/d 05:00 hari ini) menuju event ON pertama pagi/siang hari ini.
 * Mengembalikan `null` jika tidak ada event OFF malam atau durasi jeda di luar batas wajar (2–14 jam).
 */
export function estimateOvernightSleepFromOsEvents(
  rawEvents: readonly RawOsPowerEvent[],
  options: {
    nowMs: number;
    timeZone?: string;
    todayKey?: string;
  }
): OvernightSleepEstimate | null {
  const timeZone = options.timeZone || "Asia/Jakarta";
  const nowMs = options.nowMs;
  const todayKey = options.todayKey || getLocalDateKey(nowMs, timeZone);
  const yesterdayKey = shiftDateKey(todayKey, -1);

  const nightWindowStartMs = zonedWallTimeToUtcMs(yesterdayKey, 19, 0, 0, timeZone);
  const nightWindowEndMs = Math.min(nowMs, zonedWallTimeToUtcMs(todayKey, 5, 0, 0, timeZone));

  const sorted = rawEvents
    .filter((ev) => Number.isFinite(ev.timestampMs) && ev.timestampMs <= nowMs)
    .sort((a, b) => a.timestampMs - b.timestampMs);

  const eveningOffEvents = sorted.filter(
    (ev) =>
      ev.kind === "OFF" &&
      ev.timestampMs >= nightWindowStartMs &&
      ev.timestampMs <= nightWindowEndMs
  );

  if (eveningOffEvents.length === 0) {
    return null;
  }

  const lastOff = eveningOffEvents[eveningOffEvents.length - 1];

  // Cari event ON pertama setelah `lastOff` yang jatuh di hari ini (`todayKey`)
  const firstWake = sorted.find(
    (ev) =>
      ev.kind === "ON" &&
      ev.timestampMs > lastOff.timestampMs &&
      getLocalDateKey(ev.timestampMs, timeZone) === todayKey
  );

  if (!firstWake) {
    return null;
  }

  const rawGapHours = (firstWake.timestampMs - lastOff.timestampMs) / 3_600_000;
  if (rawGapHours < MIN_PLAUSIBLE_SLEEP_HOURS || rawGapHours > MAX_PLAUSIBLE_SLEEP_HOURS) {
    return null;
  }

  const isHardwareOff =
    lastOff.source === "Masuk Mode Sleep" || lastOff.source === "OS Shutdown";
  const isHardwareOn =
    firstWake.source === "Bangun dari Sleep" || firstWake.source === "OS Boot";
  const confidence: "HIGH" | "MEDIUM" =
    isHardwareOff && isHardwareOn ? "HIGH" : "MEDIUM";

  return {
    dateKey: todayKey,
    bedTime: formatClockHHMM(lastOff.timestampMs, timeZone),
    wakeTime: formatClockHHMM(firstWake.timestampMs, timeZone),
    lastOffIso: new Date(lastOff.timestampMs).toISOString(),
    firstWakeIso: new Date(firstWake.timestampMs).toISOString(),
    lastOffMs: lastOff.timestampMs,
    firstWakeMs: firstWake.timestampMs,
    rawGapHours: Number(rawGapHours.toFixed(2)),
    estimatedSleepHours: Number(rawGapHours.toFixed(1)),
    confidence,
    source: "OS_POWER_LOG",
  };
}

async function fetchRawOsPowerEventsSince(
  sinceUtc: Date
): Promise<{
  supported: boolean;
  sourceLabel: string;
  events: RawOsPowerEvent[];
  lastBootIso: string | null;
}> {
  if (process.platform === "win32") {
    const startIso = sinceUtc.toISOString();
    const ps = `
$ErrorActionPreference = 'SilentlyContinue'
$start = [DateTime]::Parse('${startIso}').ToLocalTime()
$events = Get-WinEvent -FilterHashtable @{
  LogName = 'System'
  StartTime = $start
  ProviderName = @('Microsoft-Windows-Kernel-General','Microsoft-Windows-Power-Troubleshooter','Microsoft-Windows-Kernel-Power','Microsoft-Windows-Winlogon')
  Id = @(1, 12, 13, 41, 42, 7001, 7002)
} | ForEach-Object {
  [PSCustomObject]@{
    ts = ([DateTimeOffset]$_.TimeCreated).ToUnixTimeMilliseconds()
    id = $_.Id
    provider = $_.ProviderName
  }
}
$lastBoot = (Get-CimInstance Win32_OperatingSystem).LastBootUpTime
$lastBootMs = if ($lastBoot) { ([DateTimeOffset]$lastBoot).ToUnixTimeMilliseconds() } else { $null }
[PSCustomObject]@{
  lastBootMs = $lastBootMs
  events = @($events)
} | ConvertTo-Json -Compress -Depth 3
`;
    const out = await execCommandAsync(
      "powershell",
      ["-NoProfile", "-NonInteractive", "-Command", ps],
      7500,
      8 * 1024 * 1024
    );

    if (!out) {
      return {
        supported: true,
        sourceLabel: "Windows System Event Log",
        events: [],
        lastBootIso: null,
      };
    }

    try {
      const parsed = JSON.parse(out) as {
        lastBootMs?: number | null;
        events?:
          | Array<{ ts?: number; id?: number; provider?: string }>
          | { ts?: number; id?: number; provider?: string };
      };
      const rawList = Array.isArray(parsed.events)
        ? parsed.events
        : parsed.events
        ? [parsed.events]
        : [];
      const mapped: RawOsPowerEvent[] = [];
      for (const item of rawList) {
        if (typeof item?.ts !== "number" || typeof item?.id !== "number" || !item?.provider) {
          continue;
        }
        const transition = mapWindowsEventToTransition(item.provider, item.id);
        if (transition) {
          mapped.push({
            timestampMs: item.ts,
            kind: transition.kind,
            source: transition.source,
          });
        }
      }

      return {
        supported: true,
        sourceLabel: "Windows System Event Log",
        events: mapped,
        lastBootIso:
          typeof parsed.lastBootMs === "number" && Number.isFinite(parsed.lastBootMs)
            ? new Date(parsed.lastBootMs).toISOString()
            : null,
      };
    } catch {
      return {
        supported: true,
        sourceLabel: "Windows System Event Log",
        events: [],
        lastBootIso: null,
      };
    }
  }

  if (process.platform === "darwin") {
    const out = await execCommandAsync("pmset", ["-g", "log"], 6500, 16 * 1024 * 1024);
    const events = parseMacOsPmsetLog(out, sinceUtc.getTime());
    const lastBootEvent = [...events].reverse().find((ev) => ev.kind === "ON");
    return {
      supported: true,
      sourceLabel: "macOS Power Management Log",
      events,
      lastBootIso: lastBootEvent ? new Date(lastBootEvent.timestampMs).toISOString() : null,
    };
  }

  return {
    supported: false,
    sourceLabel: "Real-Time OS Idle Sensor",
    events: [],
    lastBootIso: null,
  };
}

/**
 * Mengambil riwayat boot/wake/sleep hari ini dari OS host (Windows System Event Log / macOS pmset).
 */
export async function queryOsBootHistoryToday(
  dayStartUtc: Date,
  timeZone: string
): Promise<OsBootHistorySummary> {
  const nowMs = Date.now();
  const dayStartMs = dayStartUtc.getTime();
  const raw = await fetchRawOsPowerEventsSince(dayStartUtc);

  if (!raw.supported) {
    return {
      supported: false,
      sourceLabel: raw.sourceLabel,
      historyActiveSeconds: 0,
      sessionsToday: [],
      lastBootIso: null,
    };
  }

  const { historyActiveSeconds, sessionsToday } = computeScreenTimeFromOsEvents(
    raw.events,
    nowMs,
    dayStartMs,
    timeZone
  );

  return {
    supported: true,
    sourceLabel: raw.sourceLabel,
    historyActiveSeconds,
    sessionsToday,
    lastBootIso: raw.lastBootIso,
  };
}

/**
 * Mengambil riwayat aktivitas desktop (ON->OFF) untuk N hari terakhir (default 7 hari)
 * beserta estimasi otomatis durasi "Tidur Semalam" dari gap OFF malam -> ON pagi.
 */
export async function queryOsBootHistoryRange(
  days = 7,
  timeZone = "Asia/Jakarta"
): Promise<OsBootHistoryRangeSummary> {
  const safeDays = Math.max(1, Math.min(30, Math.round(days)));
  const nowMs = Date.now();
  const todayKey = getLocalDateKey(nowMs, timeZone);
  const startDateKey = shiftDateKey(todayKey, -(safeDays - 1));
  const { startUtc } = getLocalDayUtcRange(startDateKey, timeZone);

  const raw = await fetchRawOsPowerEventsSince(startUtc);

  if (!raw.supported) {
    const emptySummaries: DailyOsActivitySummary[] = [];
    for (let i = safeDays - 1; i >= 0; i -= 1) {
      emptySummaries.push({
        dateKey: shiftDateKey(todayKey, -i),
        totalActiveSeconds: 0,
        totalActiveMinutes: 0,
        sessions: [],
      });
    }
    return {
      supported: false,
      sourceLabel: raw.sourceLabel,
      days: safeDays,
      timeZone,
      historyActiveSeconds: 0,
      sessionsToday: [],
      lastBootIso: null,
      dailySummaries: emptySummaries,
      overnightSleepEstimate: null,
    };
  }

  const { dailySummaries } = computeDailyScreenTimeFromOsEvents(raw.events, {
    nowMs,
    days: safeDays,
    timeZone,
  });

  const todaySummary =
    dailySummaries.find((d) => d.dateKey === todayKey) ??
    dailySummaries[dailySummaries.length - 1];

  const overnightSleepEstimate = estimateOvernightSleepFromOsEvents(raw.events, {
    nowMs,
    timeZone,
    todayKey,
  });

  return {
    supported: true,
    sourceLabel: raw.sourceLabel,
    days: safeDays,
    timeZone,
    historyActiveSeconds: todaySummary?.totalActiveSeconds ?? 0,
    sessionsToday: todaySummary?.sessions ?? [],
    lastBootIso: raw.lastBootIso,
    dailySummaries,
    overnightSleepEstimate,
  };
}
