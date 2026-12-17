import { execFile, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { getLocalDateKey } from "../../../shared/date/localDate.ts";
import { allowedCorsOrigins, env } from "../config/env.ts";
import {
  queryOsBootHistoryRange,
  type OsBootHistoryRangeSummary,
  type OsBootHistorySummary,
  type OvernightSleepEstimate,
} from "./osEventLogParser.ts";
import { privacyConsentStore } from "./privacyConsentStore.ts";

function resolveDefaultFrontendUrl(): string {
  const candidate = env.FRONTEND_URL || allowedCorsOrigins[0];
  if (candidate) {
    try {
      const u = new URL(candidate);
      return `${u.protocol}//${u.host}`;
    } catch {
      // Ignore malformed candidate
    }
  }
  return `http://localhost:${process.env.FRONTEND_PORT || 5180}`;
}

export interface OsScreenTimeState {
  dateKey: string;
  osActiveSeconds: number;
  osActiveMinutes: number;
  osActiveHours: number;
  osIdleSeconds: number;
  isOsActive: boolean;
  idleThresholdSeconds: number;
  trackingMode: "OS_LEVEL";
  platform: NodeJS.Platform;
  bootHistory?: OsBootHistorySummary;
  overnightSleepEstimate?: OvernightSleepEstimate | null;
}

export interface OsLockState {
  isLocked: boolean;
  isArmed: boolean;
  reason: string;
  lockedAt: string | null;
  targetUrl: string;
  armedDurationSeconds: number | null;
  armedAt: number | null;
  remainingSeconds: number | null;
  enforcerTickCount: number;
  platform: NodeJS.Platform;
  activeBrowser: string | null;
  lastUnlockSource: string | null;
  lastUnlockedAt: string | null;
  screenTime?: OsScreenTimeState;
}

const CHROMIUM_BROWSERS: Array<{ name: string; appPaths: string[] }> = [
  {
    name: "Brave Browser",
    appPaths: ["/Applications/Brave Browser.app"],
  },
  {
    name: "Google Chrome",
    appPaths: ["/Applications/Google Chrome.app"],
  },
  {
    name: "Microsoft Edge",
    appPaths: ["/Applications/Microsoft Edge.app"],
  },
  {
    name: "Arc",
    appPaths: ["/Applications/Arc.app"],
  },
  {
    name: "Vivaldi",
    appPaths: ["/Applications/Vivaldi.app"],
  },
  {
    name: "Opera",
    appPaths: ["/Applications/Opera.app"],
  },
];

const FIREFOX_PATHS = [
  "/Applications/Firefox.app",
  "/Applications/Firefox Developer Edition.app",
];

const SAFARI_PATHS = [
  "/Applications/Safari.app",
  "/System/Volumes/Preboot/Cryptexes/App/System/Applications/Safari.app",
];

function isFirefoxInstalled(): boolean {
  return FIREFOX_PATHS.some((p) => {
    try {
      return fs.existsSync(p);
    } catch {
      return false;
    }
  });
}

function detectInstalledChromiumBrowsers(): string[] {
  return CHROMIUM_BROWSERS.filter((b) =>
    b.appPaths.some((p) => {
      try {
        return fs.existsSync(p);
      } catch {
        return false;
      }
    })
  ).map((b) => b.name);
}

function isSafariInstalled(): boolean {
  return SAFARI_PATHS.some((p) => {
    try {
      return fs.existsSync(p);
    } catch {
      return false;
    }
  });
}

function runCommandAsync(cmd: string, args: string[], timeoutMs = 2000): Promise<string> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs }, (err, stdout) => {
      if (err) {
        resolve("");
        return;
      }
      resolve((stdout || "").trim());
    });
  });
}

function getLocalTodayDateKey(d: Date = new Date()): string {
  return getLocalDateKey(d, env.APP_TIMEZONE);
}

const OS_IDLE_THRESHOLD_SECONDS = 180; // 3 menit tanpa input mouse/keyboard di seluruh OS = Idle
const USER_ACTIVE_WINDOW_MS = 20_000; // Akun hanya mengakumulasi detik OS jika aktif polling dalam 20 detik terakhir
const OS_SCREENTIME_STATE_FILE = path.resolve(
  process.cwd(),
  "node_modules",
  ".cache",
  "os-screentime-by-user.json"
);

interface UserScreenTimeEntry {
  dateKey: string;
  timeZone: string;
  seconds: number;
  lastSeenMs: number;
}

class OsLockService {
  private isLocked = false;
  private isArmed = false;
  private reason = "Batas Waktu Screen Time Tercapai — Wajib Peregangan Aktif";
  private lockedAt: string | null = null;
  private targetUrl = resolveDefaultFrontendUrl();
  private armedDurationSeconds: number | null = null;
  private armedAt: number | null = null;
  private enforcerTickCount = 0;
  private activeBrowser: string | null = null;
  private lastUnlockSource: string | null = null;
  private lastUnlockedAt: string | null = null;

  private enforcerInterval: ReturnType<typeof setInterval> | null = null;
  private windowsEnforcerProc: ChildProcess | null = null;
  private armedTimeout: ReturnType<typeof setTimeout> | null = null;
  private isEnforcing = false;

  private installedChromiumBrowsers: string[] = detectInstalledChromiumBrowsers();
  private safariAvailable: boolean = isSafariInstalled();
  private firefoxAvailable: boolean = isFirefoxInstalled();
  private skipHostEnforcer = false;

  // OS-Level Screen Time Tracking State (terisolasi per userId, bukan per device global)
  private userScreenTime = new Map<string, UserScreenTimeEntry>();
  private osIdleSeconds = 0;
  private lastScreenTimeTickMs: number = Date.now();
  private lastScreenTimePersistMs = 0;
  private screenTimeInterval: ReturnType<typeof setInterval> | null = null;
  private isPollingIdle = false;
  private bootHistory: OsBootHistorySummary = {
    supported: process.platform === "win32",
    sourceLabel:
      process.platform === "win32" ? "Windows System Event Log" : "Real-Time OS Idle Sensor",
    historyActiveSeconds: 0,
    sessionsToday: [],
    lastBootIso: null,
  };
  private lastBootHistoryFetchMs = 0;
  private bootHistoryPromise: Promise<OsBootHistorySummary> | null = null;
  private bootHistoryRange: OsBootHistoryRangeSummary | null = null;
  private lastBootHistoryRangeKey = "";
  private lastBootHistoryRangeFetchMs = 0;
  private bootHistoryRangePromise: Promise<OsBootHistoryRangeSummary> | null = null;

  constructor() {
    this.loadPersistedScreenTime();
    this.startScreenTimeDaemon();
  }

  private loadPersistedScreenTime(): void {
    try {
      if (fs.existsSync(OS_SCREENTIME_STATE_FILE)) {
        const raw = fs.readFileSync(OS_SCREENTIME_STATE_FILE, "utf-8");
        const parsed = JSON.parse(raw) as {
          users?: Record<string, Partial<UserScreenTimeEntry>>;
        };
        if (parsed?.users && typeof parsed.users === "object") {
          for (const [userId, entry] of Object.entries(parsed.users)) {
            if (!userId || !entry || typeof entry !== "object") continue;
            const timeZone =
              typeof entry.timeZone === "string" && entry.timeZone.trim()
                ? entry.timeZone.trim()
                : env.APP_TIMEZONE;
            const todayKey = getLocalDateKey(new Date(), timeZone);
            if (entry.dateKey === todayKey && typeof entry.seconds === "number") {
              this.userScreenTime.set(userId, {
                dateKey: todayKey,
                timeZone,
                seconds: Math.max(0, Math.floor(entry.seconds)),
                lastSeenMs: 0,
              });
            }
          }
        }
      }
    } catch {
      // Ignore corrupt or missing local cache file
    }
  }

  private persistScreenTime(force = false): void {
    if (process.env.NODE_ENV === "test" || process.env.NODE_TEST_CONTEXT) return;
    const now = Date.now();
    if (!force && now - this.lastScreenTimePersistMs < 10_000) return;
    this.lastScreenTimePersistMs = now;
    try {
      const dir = path.dirname(OS_SCREENTIME_STATE_FILE);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const usersObj: Record<string, UserScreenTimeEntry> = {};
      for (const [userId, entry] of this.userScreenTime.entries()) {
        usersObj[userId] = entry;
      }
      fs.writeFileSync(
        OS_SCREENTIME_STATE_FILE,
        JSON.stringify({
          users: usersObj,
          updatedAt: new Date(now).toISOString(),
        }),
        "utf-8"
      );
    } catch {
      // Non-fatal
    }
  }

  private getOrInitUserScreenEntry(
    userId: string,
    timeZone = env.APP_TIMEZONE
  ): UserScreenTimeEntry {
    const tz = timeZone?.trim() || env.APP_TIMEZONE;
    const todayKey = getLocalDateKey(new Date(), tz);
    const existing = this.userScreenTime.get(userId);
    if (!existing || existing.dateKey !== todayKey) {
      const fresh: UserScreenTimeEntry = {
        dateKey: todayKey,
        timeZone: tz,
        seconds: 0,
        lastSeenMs: 0,
      };
      this.userScreenTime.set(userId, fresh);
      return fresh;
    }
    if (existing.timeZone !== tz) {
      existing.timeZone = tz;
    }
    return existing;
  }

  startScreenTimeDaemon(): void {
    if (process.env.NODE_ENV === "test" || process.env.NODE_TEST_CONTEXT) return;
    if (this.screenTimeInterval) return;

    this.lastScreenTimeTickMs = Date.now();

    // Di Windows, PowerShell startup sedikit lebih berat sehingga interval 6 detik menjaga CPU tetap ringan
    const intervalMs = process.platform === "win32" ? 6000 : 3000;
    this.screenTimeInterval = setInterval(() => {
      void this.tickOsScreenTime();
    }, intervalMs);
  }

  async refreshBootHistoryRange(
    days = 7,
    timeZone = env.APP_TIMEZONE,
    force = false
  ): Promise<OsBootHistoryRangeSummary> {
    const safeDays = Math.max(1, Math.min(30, Math.round(days)));
    const cacheKey = `${safeDays}:${timeZone}`;

    if (process.env.NODE_ENV === "test" || process.env.NODE_TEST_CONTEXT) {
      return (
        this.bootHistoryRange ?? {
          supported: this.bootHistory.supported,
          sourceLabel: this.bootHistory.sourceLabel,
          days: safeDays,
          timeZone,
          historyActiveSeconds: this.bootHistory.historyActiveSeconds,
          sessionsToday: this.bootHistory.sessionsToday,
          lastBootIso: this.bootHistory.lastBootIso,
          dailySummaries: [],
          overnightSleepEstimate: null,
        }
      );
    }

    const now = Date.now();
    if (
      !force &&
      this.bootHistoryRange &&
      this.lastBootHistoryRangeKey === cacheKey &&
      now - this.lastBootHistoryRangeFetchMs < 5 * 60_000
    ) {
      return this.bootHistoryRange;
    }

    if (this.bootHistoryRangePromise && this.lastBootHistoryRangeKey === cacheKey) {
      return this.bootHistoryRangePromise;
    }

    this.lastBootHistoryRangeKey = cacheKey;
    this.bootHistoryRangePromise = queryOsBootHistoryRange(safeDays, timeZone)
      .then((rangeSummary) => {
        this.bootHistoryRange = rangeSummary;
        this.lastBootHistoryRangeFetchMs = Date.now();
        this.bootHistory = {
          supported: rangeSummary.supported,
          sourceLabel: rangeSummary.sourceLabel,
          historyActiveSeconds: rangeSummary.historyActiveSeconds,
          sessionsToday: rangeSummary.sessionsToday,
          lastBootIso: rangeSummary.lastBootIso,
        };
        this.lastBootHistoryFetchMs = this.lastBootHistoryRangeFetchMs;
        return rangeSummary;
      })
      .finally(() => {
        this.bootHistoryRangePromise = null;
      });

    return this.bootHistoryRangePromise;
  }

  async refreshBootHistory(force = false): Promise<OsBootHistorySummary> {
    if (process.env.NODE_ENV === "test" || process.env.NODE_TEST_CONTEXT) {
      return this.bootHistory;
    }
    const now = Date.now();
    if (!force && now - this.lastBootHistoryFetchMs < 5 * 60_000) {
      return this.bootHistory;
    }
    if (this.bootHistoryPromise) {
      return this.bootHistoryPromise;
    }

    this.bootHistoryPromise = this.refreshBootHistoryRange(7, env.APP_TIMEZONE, force)
      .then((rangeSummary) => ({
        supported: rangeSummary.supported,
        sourceLabel: rangeSummary.sourceLabel,
        historyActiveSeconds: rangeSummary.historyActiveSeconds,
        sessionsToday: rangeSummary.sessionsToday,
        lastBootIso: rangeSummary.lastBootIso,
      }))
      .finally(() => {
        this.bootHistoryPromise = null;
      });

    return this.bootHistoryPromise;
  }

  private async queryOsIdleSeconds(): Promise<number> {
    try {
      if (process.platform === "darwin") {
        // Baca HIDIdleTime langsung dari kernel macOS IOHIDSystem (dalam nanodetik)
        const out = await runCommandAsync("ioreg", ["-c", "IOHIDSystem", "-d", "4"], 1200);
        const match = out.match(/"HIDIdleTime"\s*=\s*(\d+)/);
        if (match && match[1]) {
          return Math.max(0, Math.floor(Number(match[1]) / 1_000_000_000));
        }
      } else if (process.platform === "win32") {
        const ps = `
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class IdleTime {
  [StructLayout(LayoutKind.Sequential)]
  struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
  [DllImport("user32.dll")]
  static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);
  public static uint GetIdleSeconds() {
    LASTINPUTINFO lii = new LASTINPUTINFO();
    lii.cbSize = (uint)Marshal.SizeOf(lii);
    GetLastInputInfo(ref lii);
    return ((uint)Environment.TickCount - lii.dwTime) / 1000;
  }
}
'@
[IdleTime]::GetIdleSeconds()
`;
        const out = await runCommandAsync(
          "powershell",
          ["-NoProfile", "-NonInteractive", "-Command", ps],
          1500
        );
        const parsed = parseInt(out, 10);
        if (!isNaN(parsed) && parsed >= 0) return parsed;
      } else if (process.platform === "linux") {
        // Coba X11 xprintidle terlebih dahulu
        const out = await runCommandAsync("xprintidle", [], 1000);
        const parsed = parseInt(out, 10);
        if (!isNaN(parsed) && parsed >= 0) return Math.floor(parsed / 1000);

        // Fallback Wayland / GNOME Mutter IdleMonitor
        const gdbusOut = await runCommandAsync(
          "gdbus",
          [
            "call",
            "--session",
            "--dest",
            "org.gnome.Mutter.IdleMonitor",
            "--object-path",
            "/org/gnome/Mutter/IdleMonitor/Core",
            "--method",
            "org.gnome.Mutter.IdleMonitor.GetIdletime",
          ],
          1000
        );
        const match = gdbusOut.match(/(\d+)/);
        if (match && match[1]) {
          return Math.max(0, Math.floor(Number(match[1]) / 1000));
        }
      }
    } catch {
      // Fallback to 0 (active)
    }
    return 0;
  }

  private async tickOsScreenTime(): Promise<void> {
    if (this.isPollingIdle) return;
    this.isPollingIdle = true;

    try {
      const now = Date.now();
      const elapsedSeconds = Math.max(0, Math.round((now - this.lastScreenTimeTickMs) / 1000));
      this.lastScreenTimeTickMs = now;

      const idleSec = await this.queryOsIdleSeconds();
      this.osIdleSeconds = idleSec;

      let changed = false;
      for (const [userId, entry] of this.userScreenTime.entries()) {
        const userTodayKey = getLocalDateKey(new Date(now), entry.timeZone);
        if (entry.dateKey !== userTodayKey) {
          entry.dateKey = userTodayKey;
          entry.seconds = 0;
          changed = true;
        }

        // Hanya akumulasi waktu layar untuk akun user yang aktif terhubung baru-baru ini & mengizinkan tracking
        const isUserActiveSession =
          entry.lastSeenMs > 0 && now - entry.lastSeenMs <= USER_ACTIVE_WINDOW_MS;
        if (
          isUserActiveSession &&
          !privacyConsentStore.isOsTrackingExplicitlyDisabled(userId) &&
          elapsedSeconds > 0 &&
          elapsedSeconds <= 30 &&
          idleSec < OS_IDLE_THRESHOLD_SECONDS
        ) {
          entry.seconds += elapsedSeconds;
          changed = true;
        }
      }

      if (changed) {
        this.persistScreenTime(false);
      }
    } finally {
      this.isPollingIdle = false;
    }
  }

  setUserScreenTimeSeconds(
    userId: string,
    totalSeconds: number,
    timeZone = env.APP_TIMEZONE
  ): void {
    const entry = this.getOrInitUserScreenEntry(userId, timeZone);
    const clean = Math.max(0, Math.floor(totalSeconds));
    if (clean > entry.seconds) {
      entry.seconds = clean;
      this.persistScreenTime(true);
    }
  }

  clearUserScreenTime(userId: string): void {
    if (this.userScreenTime.delete(userId)) {
      this.persistScreenTime(true);
    }
  }

  getScreenTimeStateForUser(
    userId: string,
    clientSeedSeconds?: number,
    timeZone = env.APP_TIMEZONE
  ): OsScreenTimeState {
    const entry = this.getOrInitUserScreenEntry(userId, timeZone);
    entry.lastSeenMs = Date.now();

    if (
      typeof clientSeedSeconds === "number" &&
      Number.isFinite(clientSeedSeconds) &&
      clientSeedSeconds > entry.seconds
    ) {
      entry.seconds = Math.floor(clientSeedSeconds);
      this.persistScreenTime(true);
    }

    const osActiveMinutes = Math.floor(entry.seconds / 60);
    const osActiveHours = Number((entry.seconds / 3600).toFixed(2));

    return {
      dateKey: entry.dateKey,
      osActiveSeconds: entry.seconds,
      osActiveMinutes,
      osActiveHours,
      osIdleSeconds: this.osIdleSeconds,
      isOsActive: this.osIdleSeconds < OS_IDLE_THRESHOLD_SECONDS,
      idleThresholdSeconds: OS_IDLE_THRESHOLD_SECONDS,
      trackingMode: "OS_LEVEL",
      platform: process.platform,
    };
  }

  getScreenTimeState(clientSeedSeconds?: number): OsScreenTimeState {
    const todayKey = getLocalTodayDateKey();
    const safeSeconds =
      typeof clientSeedSeconds === "number" && Number.isFinite(clientSeedSeconds)
        ? Math.max(0, Math.floor(clientSeedSeconds))
        : 0;
    const osActiveMinutes = Math.floor(safeSeconds / 60);
    const osActiveHours = Number((safeSeconds / 3600).toFixed(2));

    return {
      dateKey: todayKey,
      osActiveSeconds: safeSeconds,
      osActiveMinutes,
      osActiveHours,
      osIdleSeconds: this.osIdleSeconds,
      isOsActive: this.osIdleSeconds < OS_IDLE_THRESHOLD_SECONDS,
      idleThresholdSeconds: OS_IDLE_THRESHOLD_SECONDS,
      trackingMode: "OS_LEVEL",
      platform: process.platform,
    };
  }

  getStatus(): OsLockState {
    let remainingSeconds: number | null = null;
    if (this.isArmed && this.armedAt && this.armedDurationSeconds) {
      const elapsed = Math.floor((Date.now() - this.armedAt) / 1000);
      remainingSeconds = Math.max(0, this.armedDurationSeconds - elapsed);
    } else if (this.isLocked) {
      remainingSeconds = 0;
    }

    return {
      isLocked: this.isLocked,
      isArmed: this.isArmed,
      reason: this.reason,
      lockedAt: this.lockedAt,
      targetUrl: this.targetUrl,
      armedDurationSeconds: this.armedDurationSeconds,
      armedAt: this.armedAt,
      remainingSeconds,
      enforcerTickCount: this.enforcerTickCount,
      platform: process.platform,
      activeBrowser: this.activeBrowser,
      lastUnlockSource: this.lastUnlockSource,
      lastUnlockedAt: this.lastUnlockedAt,
      screenTime: this.getScreenTimeState(),
    };
  }

  armTimer(options: {
    durationSeconds: number;
    reason?: string;
    targetUrl?: string;
    preferredBrowser?: string;
    isMobileClient?: boolean;
  }): OsLockState {
    this.clearArmedTimer();

    const duration = Math.max(1, Math.round(options.durationSeconds));
    this.isArmed = true;
    this.armedDurationSeconds = duration;
    this.armedAt = Date.now();
    this.skipHostEnforcer = Boolean(options.isMobileClient);
    if (options.reason) {
      this.reason = options.reason;
    }
    if (options.targetUrl) {
      this.targetUrl = this.sanitizeTargetUrl(options.targetUrl);
    }
    if (options.preferredBrowser) {
      this.activeBrowser = options.preferredBrowser;
    }

    this.armedTimeout = setTimeout(() => {
      this.armedTimeout = null;
      if (this.isArmed) {
        this.lockScreen({
          reason: this.reason,
          targetUrl: this.targetUrl,
          preferredBrowser: this.activeBrowser || undefined,
          isMobileClient: this.skipHostEnforcer,
        });
      }
    }, duration * 1000);

    return this.getStatus();
  }

  disarmTimer(): OsLockState {
    this.clearArmedTimer();
    this.isArmed = false;
    this.armedDurationSeconds = null;
    this.armedAt = null;
    this.skipHostEnforcer = false;
    return this.getStatus();
  }

  lockScreen(options?: {
    reason?: string;
    targetUrl?: string;
    preferredBrowser?: string;
    isMobileClient?: boolean;
  }): OsLockState {
    this.clearArmedTimer();
    this.isArmed = false;
    this.armedDurationSeconds = null;
    this.armedAt = null;
    this.skipHostEnforcer = Boolean(options?.isMobileClient);

    if (options?.reason) {
      this.reason = options.reason;
    }
    if (options?.targetUrl) {
      this.targetUrl = this.sanitizeTargetUrl(options.targetUrl);
    }
    if (options?.preferredBrowser) {
      this.activeBrowser = options.preferredBrowser;
    }

    if (!this.isLocked) {
      this.isLocked = true;
      this.lockedAt = new Date().toISOString();
      this.enforcerTickCount = 0;
    }

    // Enforcer host (AppleScript/PowerShell/wmctrl) hanya valid saat backend berjalan
    // di perangkat yang sama dengan target (localhost/Electron). Di production/serverless
    // target-nya bukan mesin user, jadi loop enforcer tidak boleh dijalankan.
    const allowHostEnforcer =
      !this.skipHostEnforcer && this.isLocalHostTarget(this.targetUrl);
    if (allowHostEnforcer) {
      this.startEnforcerLoop();
      void this.enforceOsFocus();
    } else {
      this.stopEnforcerLoop();
    }

    return this.getStatus();
  }

  unlockScreen(verificationSource = "POSE_CAMERA_AI"): OsLockState {
    this.clearArmedTimer();
    this.stopEnforcerLoop();

    this.isLocked = false;
    this.isArmed = false;
    this.lockedAt = null;
    this.armedDurationSeconds = null;
    this.armedAt = null;
    this.lastUnlockSource = verificationSource;
    this.lastUnlockedAt = new Date().toISOString();

    return this.getStatus();
  }

  private isLocalHostTarget(rawUrl: string): boolean {
    try {
      const host = new URL(rawUrl).hostname.toLowerCase();
      return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
    } catch {
      return false;
    }
  }

  private sanitizeTargetUrl(rawUrl: string): string {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return `${parsed.protocol}//${parsed.host}`;
      }
    } catch {
      // Fallback to default local frontend URL
    }
    return resolveDefaultFrontendUrl();
  }

  private clearArmedTimer(): void {
    if (this.armedTimeout) {
      clearTimeout(this.armedTimeout);
      this.armedTimeout = null;
    }
  }

  private startEnforcerLoop(): void {
    this.stopEnforcerLoop();
    if (process.env.NODE_ENV === "test" || process.env.NODE_TEST_CONTEXT) return;

    if (process.platform === "win32") {
      this.startWindowsOverlayEnforcer();
      return;
    }

    this.enforcerInterval = setInterval(() => {
      if (!this.isLocked) {
        this.stopEnforcerLoop();
        return;
      }
      void this.enforceOsFocus();
    }, 500);
  }

  private stopEnforcerLoop(): void {
    if (this.enforcerInterval) {
      clearInterval(this.enforcerInterval);
      this.enforcerInterval = null;
    }
    this.stopWindowsOverlayEnforcer();
  }

  private stopWindowsOverlayEnforcer(): void {
    if (this.windowsEnforcerProc) {
      try {
        this.windowsEnforcerProc.kill();
      } catch {
        // Ignore already-exited process
      }
      this.windowsEnforcerProc = null;
      if (process.platform === "win32" && !process.env.NODE_TEST_CONTEXT && process.env.NODE_ENV !== "test") {
        void this.exitWindowsFullscreenIfNeeded();
      }
    }
  }

  private async exitWindowsFullscreenIfNeeded(): Promise<void> {
    const ps = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public class WinRectExit {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
}
'@
$fg = [WinRectExit]::GetForegroundWindow()
$sb = New-Object System.Text.StringBuilder 256
[void][WinRectExit]::GetWindowText($fg, $sb, $sb.Capacity)
if ($sb.ToString() -like '*CampusFlow*') {
  $r = New-Object WinRectExit+RECT
  if ([WinRectExit]::GetWindowRect($fg, [ref]$r)) {
    $scr = [System.Windows.Forms.Screen]::FromHandle($fg).Bounds
    if (($r.Right - $r.Left) -ge $scr.Width -and ($r.Bottom - $r.Top) -ge $scr.Height) {
      [System.Windows.Forms.SendKeys]::SendWait('{F11}')
    }
  }
}
`.trim();
    const encoded = Buffer.from(ps, "utf16le").toString("base64");
    await runCommandAsync(
      "powershell",
      ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-EncodedCommand", encoded],
      1800
    );
  }

  private async enforceOsFocus(): Promise<void> {
    if (!this.isLocked || this.isEnforcing) return;
    if (!this.isLocalHostTarget(this.targetUrl)) return;
    if (process.env.NODE_ENV === "test" || process.env.NODE_TEST_CONTEXT) return;

    this.isEnforcing = true;
    this.enforcerTickCount += 1;

    try {
      if (process.platform === "darwin") {
        await this.enforceMacOsFocus();
      } else if (process.platform === "win32") {
        await this.enforceWindowsFocus();
      } else if (process.platform === "linux") {
        await this.enforceLinuxFocus();
      }
    } catch {
      // Ignore transient OS script errors so the loop continues reliably
    } finally {
      this.isEnforcing = false;
    }
  }

  private async resolveRunningMacBrowsers(): Promise<string[]> {
    const running: string[] = [];
    for (const browserName of this.installedChromiumBrowsers) {
      const pid = await runCommandAsync("pgrep", ["-x", browserName], 800);
      if (pid) {
        running.push(browserName);
      }
    }

    if (this.activeBrowser && running.includes(this.activeBrowser)) {
      return [
        this.activeBrowser,
        ...running.filter((b) => b !== this.activeBrowser),
      ];
    }

    if (running.length > 0) {
      return running;
    }

    if (this.installedChromiumBrowsers.length > 0) {
      return [this.installedChromiumBrowsers[0]];
    }

    return [];
  }

  private buildChromiumAppleScript(browserName: string, reopenIfMissing: boolean): string {
    const reopenUrl = `${this.targetUrl}/?os_lock=1`;
    let hostPattern = "localhost:5174";
    try {
      hostPattern = new URL(this.targetUrl).host;
    } catch {
      hostPattern = "localhost:5174";
    }

    return `
tell application "${browserName}"
  activate
  if (count of windows) is 0 then
    ${
      reopenIfMissing
        ? `make new window
    set URL of active tab of front window to "${reopenUrl}"
    return "REOPENED_WINDOW"`
        : `return "NO_WINDOW"`
    }
  end if

  try
    set frontUrl to URL of active tab of front window
    set frontTitle to title of active tab of front window
    if (frontUrl contains "${hostPattern}" or frontUrl contains "localhost:5174" or frontUrl contains "localhost:5173" or frontTitle contains "CampusFlow") then
      if minimized of front window is true then
        set minimized of front window to false
      end if
      return "ALREADY_FOCUSED"
    end if
  end try

  repeat with w in (every window)
    set tabIdx to 1
    repeat with t in (every tab of w)
      set tUrl to URL of t
      set tTitle to title of t
      if (tUrl contains "${hostPattern}" or tUrl contains "localhost:5174" or tUrl contains "localhost:5173" or tTitle contains "CampusFlow") then
        if minimized of w is true then
          set minimized of w to false
        end if
        if active tab index of w is not tabIdx then
          set active tab index of w to tabIdx
        end if
        if index of w is not 1 then
          set index of w to 1
        end if
        activate
        return "SWITCHED_TAB"
      end if
      set tabIdx to tabIdx + 1
    end repeat
  end repeat

  ${
    reopenIfMissing
      ? `if minimized of front window is true then
    set minimized of front window to false
  end if
  tell front window
    make new tab at end of tabs with properties {URL:"${reopenUrl}"}
  end tell
  activate
  return "REOPENED_TAB"`
      : `return "NOT_FOUND"`
  }
end tell
`.trim();
  }

  private buildSafariAppleScript(reopenIfMissing: boolean): string {
    const reopenUrl = `${this.targetUrl}/?os_lock=1`;
    let hostPattern = "localhost:5174";
    try {
      hostPattern = new URL(this.targetUrl).host;
    } catch {
      hostPattern = "localhost:5174";
    }

    return `
tell application "Safari"
  activate
  if (count of windows) is 0 then
    ${
      reopenIfMissing
        ? `make new document with properties {URL:"${reopenUrl}"}
    return "REOPENED_WINDOW"`
        : `return "NO_WINDOW"`
    }
  end if

  repeat with w in (every window)
    repeat with t in (every tab of w)
      set tUrl to URL of t
      set tName to name of t
      if (tUrl contains "${hostPattern}" or tUrl contains "localhost:5174" or tUrl contains "localhost:5173" or tName contains "CampusFlow") then
        if miniaturized of w is true then
          set miniaturized of w to false
        end if
        set current tab of w to t
        set index of w to 1
        activate
        return "SWITCHED_TAB"
      end if
    end repeat
  end repeat

  ${
    reopenIfMissing
      ? `tell front window
    set newTab to make new tab with properties {URL:"${reopenUrl}"}
    set current tab to newTab
  end tell
  activate
  return "REOPENED_TAB"`
      : `return "NOT_FOUND"`
  }
end tell
`.trim();
  }

  private async enforceMacOsFocus(): Promise<void> {
    const candidates = await this.resolveRunningMacBrowsers();

    // Pass 1: Look for an existing CampusFlow tab in running Chromium browsers
    for (const browserName of candidates) {
      const script = this.buildChromiumAppleScript(browserName, candidates.length === 1);
      const result = await runCommandAsync("osascript", ["-e", script], 1800);
      if (
        result === "ALREADY_FOCUSED" ||
        result === "SWITCHED_TAB" ||
        result === "REOPENED_TAB" ||
        result === "REOPENED_WINDOW"
      ) {
        this.activeBrowser = browserName;
        return;
      }
    }

    // Pass 2: Check Safari if installed and running
    if (this.safariAvailable) {
      const safariPid = await runCommandAsync("pgrep", ["-x", "Safari"], 800);
      if (safariPid) {
        const safariResult = await runCommandAsync(
          "osascript",
          ["-e", this.buildSafariAppleScript(candidates.length === 0)],
          1800
        );
        if (
          safariResult === "SWITCHED_TAB" ||
          safariResult === "REOPENED_TAB" ||
          safariResult === "REOPENED_WINDOW"
        ) {
          this.activeBrowser = "Safari";
          return;
        }
      }
    }

    // Pass 2.5: Check Firefox if installed and running on macOS
    if (this.firefoxAvailable) {
      const ffPid = await runCommandAsync("pgrep", ["-x", "firefox"], 800);
      if (ffPid) {
        await runCommandAsync("osascript", ["-e", 'tell application "Firefox" to activate'], 1500);
        this.activeBrowser = "Firefox";
        return;
      }
    }

    // Pass 3: Reopen tab in primary candidate browser if user closed the tab
    if (candidates.length > 0) {
      const primary = candidates[0];
      const script = this.buildChromiumAppleScript(primary, true);
      await runCommandAsync("osascript", ["-e", script], 1800);
      this.activeBrowser = primary;
    }
  }

  private startWindowsOverlayEnforcer(): void {
    this.stopWindowsOverlayEnforcer();
    const safeReason = this.reason.replace(/'/g, "''");
    const baseUrl = this.targetUrl.replace(/\/+$/, "");
    const lockUrl = `${baseUrl}/?os_lock=1`.replace(/'/g, "''");

    const psScript = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public class WinLockNative {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  public static void ForceForeground(IntPtr hWnd) {
    if (hWnd == IntPtr.Zero) return;
    if (IsIconic(hWnd)) ShowWindowAsync(hWnd, 9);
    keybd_event(0x12, 0, 0, UIntPtr.Zero);
    keybd_event(0x12, 0, 2, UIntPtr.Zero);
    uint fgPid;
    IntPtr fg = GetForegroundWindow();
    uint fgThread = GetWindowThreadProcessId(fg, out fgPid);
    uint curThread = GetCurrentThreadId();
    if (fgThread != curThread && fgThread != 0) AttachThreadInput(curThread, fgThread, true);
    SetForegroundWindow(hWnd);
    if (fgThread != curThread && fgThread != 0) AttachThreadInput(curThread, fgThread, false);
  }
}
'@

[void][WinLockNative]::SetProcessDPIAware()
$browserNames = @('msedge','chrome','brave','firefox','vivaldi','opera','arc')
function Focus-CampusFlow {
  $procs = Get-Process -ErrorAction SilentlyContinue | Where-Object {
    $_.MainWindowHandle -ne 0 -and $browserNames -contains $_.ProcessName.ToLower()
  }
  $target = $procs | Where-Object { $_.MainWindowTitle -like '*CampusFlow*' } | Select-Object -First 1
  if ($target) {
    [WinLockNative]::ForceForeground($target.MainWindowHandle)
    return $true
  }
  return $false
}

function Open-CampusFlowWindow {
  $url = '${lockUrl}'
  foreach ($exe in @('msedge.exe','chrome.exe','brave.exe')) {
    try {
      Start-Process $exe "--app=$url --start-maximized" -ErrorAction Stop
      return
    } catch {}
  }
  Start-Process $url
}

# Try bringing existing CampusFlow tab/window to front right away
$null = Focus-CampusFlow

$forms = @()
$screens = [System.Windows.Forms.Screen]::AllScreens
for ($i = 0; $i -lt $screens.Length; $i++) {
  $scr = $screens[$i]
  $f = New-Object System.Windows.Forms.Form
  $f.Text = 'CF_ScreenGuard_Overlay'
  $f.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
  $f.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual
  $f.Bounds = $scr.Bounds
  $f.TopMost = $true
  $f.ShowInTaskbar = $false
  $f.BackColor = [System.Drawing.Color]::FromArgb(243, 245, 238)
  $f.add_FormClosing({ param($s,$e) $e.Cancel = $true })

  if ($i -eq 0) {
    $card = New-Object System.Windows.Forms.Panel
    $card.Size = New-Object System.Drawing.Size(560, 270)
    $card.BackColor = [System.Drawing.Color]::FromArgb(252, 251, 248)
    $card.Location = New-Object System.Drawing.Point(
      [int](($scr.Bounds.Width - 560) / 2),
      [int](($scr.Bounds.Height - 270) / 2)
    )

    $title = New-Object System.Windows.Forms.Label
    $title.Text = 'Layar Terkunci - Istirahat Aktif (Level OS)'
    $title.Font = New-Object System.Drawing.Font('Segoe UI', 16, [System.Drawing.FontStyle]::Bold)
    $title.ForeColor = [System.Drawing.Color]::FromArgb(29, 49, 39)
    $title.AutoSize = $false
    $title.TextAlign = [System.Drawing.ContentAlignment]::MiddleCenter
    $title.Size = New-Object System.Drawing.Size(520, 42)
    $title.Location = New-Object System.Drawing.Point(20, 32)

    $desc = New-Object System.Windows.Forms.Label
    $desc.Text = '${safeReason}' + [Environment]::NewLine + 'Selesaikan peregangan di CampusFlow untuk membuka kembali seluruh layar.'
    $desc.Font = New-Object System.Drawing.Font('Segoe UI', 10.5)
    $desc.ForeColor = [System.Drawing.Color]::FromArgb(82, 96, 83)
    $desc.AutoSize = $false
    $desc.TextAlign = [System.Drawing.ContentAlignment]::MiddleCenter
    $desc.Size = New-Object System.Drawing.Size(500, 68)
    $desc.Location = New-Object System.Drawing.Point(30, 84)

    $btn = New-Object System.Windows.Forms.Button
    $btn.Text = 'Kembali ke CampusFlow Sekarang'
    $btn.Font = New-Object System.Drawing.Font('Segoe UI', 11, [System.Drawing.FontStyle]::Bold)
    $btn.BackColor = [System.Drawing.Color]::FromArgb(36, 59, 46)
    $btn.ForeColor = [System.Drawing.Color]::White
    $btn.FlatStyle = [System.Windows.Forms.FlatStyle]::Flat
    $btn.FlatAppearance.BorderSize = 0
    $btn.Size = New-Object System.Drawing.Size(300, 46)
    $btn.Location = New-Object System.Drawing.Point(130, 178)
    $btn.Cursor = [System.Windows.Forms.Cursors]::Hand
    $btn.Add_Click({
      if (-not (Focus-CampusFlow)) {
        Open-CampusFlowWindow
      }
      foreach ($ov in $forms) { $ov.Hide() }
    })

    $card.Controls.Add($title)
    $card.Controls.Add($desc)
    $card.Controls.Add($btn)
    $f.Controls.Add($card)
  }

  $forms += $f
}

$script:lastF11At = [DateTime]::MinValue
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 200
$timer.Add_Tick({
  $fg = [WinLockNative]::GetForegroundWindow()
  $sb = New-Object System.Text.StringBuilder 512
  [void][WinLockNative]::GetWindowText($fg, $sb, $sb.Capacity)
  $fgTitle = $sb.ToString()

  if ($fgTitle -like '*CampusFlow*') {
    foreach ($ov in $forms) {
      if ($ov.Visible) { $ov.Hide() }
    }
    $r = New-Object WinLockNative+RECT
    if ([WinLockNative]::GetWindowRect($fg, [ref]$r)) {
      $scr = [System.Windows.Forms.Screen]::FromHandle($fg).Bounds
      $notFullscreen = ($r.Bottom -lt ($scr.Bottom - 10)) -or (($r.Right - $r.Left) -lt $scr.Width)
      if ($notFullscreen -and ([DateTime]::UtcNow - $script:lastF11At).TotalSeconds -ge 3) {
        $script:lastF11At = [DateTime]::UtcNow
        [System.Windows.Forms.SendKeys]::SendWait('{F11}')
      }
    }
  } elseif ($fg -eq $forms[0].Handle) {
    foreach ($ov in $forms) {
      if (-not $ov.Visible) { $ov.Show() }
      $ov.TopMost = $true
    }
  } else {
    foreach ($ov in $forms) {
      if (-not $ov.Visible) { $ov.Show() }
      $ov.TopMost = $true
      $ov.BringToFront()
    }
    [WinLockNative]::ForceForeground($forms[0].Handle)
  }
})
$timer.Start()

[System.Windows.Forms.Application]::Run()
`.trim();

    const encoded = Buffer.from(psScript, "utf16le").toString("base64");
    const child = spawn(
      "powershell",
      ["-STA", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-EncodedCommand", encoded],
      { stdio: "ignore", windowsHide: true }
    );
    child.on("error", () => {});
    child.on("exit", () => {
      if (this.windowsEnforcerProc === child) {
        this.windowsEnforcerProc = null;
      }
    });
    this.windowsEnforcerProc = child;
  }

  private async enforceWindowsFocus(): Promise<void> {
    if (!this.windowsEnforcerProc && this.isLocked) {
      this.startWindowsOverlayEnforcer();
    }
    this.activeBrowser = this.activeBrowser || "Windows OS Lock";
  }

  private async enforceLinuxFocus(): Promise<void> {
    const res = await runCommandAsync("wmctrl", ["-a", "CampusFlow"], 1200);
    if (!res) {
      await runCommandAsync(
        "xdotool",
        ["search", "--name", "CampusFlow", "windowactivate"],
        1200
      );
    }
  }
}

export const osLockService = new OsLockService();
