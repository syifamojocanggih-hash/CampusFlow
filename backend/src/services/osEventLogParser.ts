import { execFile } from "node:child_process";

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

export interface OsBootHistorySummary {
  supported: boolean;
  sourceLabel: string;
  historyActiveSeconds: number;
  sessionsToday: OsPowerSession[];
  lastBootIso: string | null;
}

function execCommandAsync(cmd: string, args: string[], timeoutMs = 4500): Promise<string> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout) => {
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
 * Menghitung daftar sesi laptop menyala dan total detik aktif hari ini dari daftar event OS.
 * Hanya sesi yang dimulai hari ini (`>= dayStartMs`) yang dihitung agar laptop yang lupa dimatikan semalaman
 * tidak otomatis menggembungkan durasi tidur malam menjadi waktu layar.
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

/**
 * Mengambil riwayat boot/wake/sleep hari ini dari OS host (Windows System Event Log / macOS pmset).
 */
export async function queryOsBootHistoryToday(
  dayStartUtc: Date,
  timeZone: string
): Promise<OsBootHistorySummary> {
  const nowMs = Date.now();
  const dayStartMs = dayStartUtc.getTime();

  if (process.platform === "win32") {
    const startIso = dayStartUtc.toISOString();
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
      5000
    );

    if (!out) {
      return {
        supported: true,
        sourceLabel: "Windows System Event Log",
        historyActiveSeconds: 0,
        sessionsToday: [],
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

      const { historyActiveSeconds, sessionsToday } = computeScreenTimeFromOsEvents(
        mapped,
        nowMs,
        dayStartMs,
        timeZone
      );
      return {
        supported: true,
        sourceLabel: "Windows System Event Log",
        historyActiveSeconds,
        sessionsToday,
        lastBootIso:
          typeof parsed.lastBootMs === "number" && Number.isFinite(parsed.lastBootMs)
            ? new Date(parsed.lastBootMs).toISOString()
            : null,
      };
    } catch {
      return {
        supported: true,
        sourceLabel: "Windows System Event Log",
        historyActiveSeconds: 0,
        sessionsToday: [],
        lastBootIso: null,
      };
    }
  }

  return {
    supported: false,
    sourceLabel: "Real-Time OS Idle Sensor",
    historyActiveSeconds: 0,
    sessionsToday: [],
    lastBootIso: null,
  };
}
