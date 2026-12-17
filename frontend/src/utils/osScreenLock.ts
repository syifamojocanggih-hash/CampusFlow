import { useEffect, useState } from "react";
import { sound } from "@/utils/audioFeedback";
import { getUserScopedKey } from "@/utils/userScopedStorage";

export interface OsScreenLockState {
  isLocked: boolean;
  isArmed: boolean;
  reason: string;
  remainingSeconds: number | null;
  armedDurationSeconds: number | null;
  lockedAt: string | null;
  lockSessionId: string | null;
  enforcerTickCount: number;
  activeBrowser: string | null;
  isBackendConnected: boolean;
}

interface ElectronOsBridge {
  isElectron?: boolean;
  lockScreen?: (reason?: string) => Promise<void>;
  unlockScreen?: () => Promise<void>;
}

declare global {
  interface Window {
    campusFlowOS?: ElectronOsBridge;
  }
}

const BASE_LOCK_STORAGE_KEY = "cf_os_lock_active";
const getLockStorageKey = () => getUserScopedKey(BASE_LOCK_STORAGE_KEY);
const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL ||
  (import.meta.env.DEV ? "http://localhost:4100/api/v1" : "/api/v1");
// Batas aman agar lock yang tersimpan tidak menjadi lock loop permanen
// jika user menutup paksa browser dan tidak pernah menyelesaikan peregangan.
const LOCK_TTL_MS = 30 * 60_000;

type Listener = (state: OsScreenLockState) => void;

interface PersistedLock {
  sessionId: string;
  reason: string;
  lockedAt: string;
  expiresAt: string;
}

function createLockSessionId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch {
    // Fallback di bawah untuk browser lama / insecure context
  }
  return `lock-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

class OsScreenLockController {
  private state: OsScreenLockState = {
    isLocked: false,
    isArmed: false,
    reason: "Batas Waktu Screen Time Tercapai — Wajib Peregangan Aktif",
    remainingSeconds: null,
    armedDurationSeconds: null,
    lockedAt: null,
    lockSessionId: null,
    enforcerTickCount: 0,
    activeBrowser: null,
    isBackendConnected: false,
  };

  private listeners = new Set<Listener>();
  private armedUntilTimestamp: number | null = null;
  private localTickInterval: number | null = null;
  private statusPollInterval: number | null = null;
  private isInitialized = false;
  private stateVersion = 0;
  private lastUnlockedAt = 0;

  private readPersistedLock(raw: string | null): PersistedLock | null {
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as {
        isLocked?: boolean;
        sessionId?: unknown;
        reason?: unknown;
        lockedAt?: unknown;
        expiresAt?: unknown;
      };
      if (!parsed || parsed.isLocked !== true) return null;

      const parsedLockedAt =
        typeof parsed.lockedAt === "string" ? Date.parse(parsed.lockedAt) : NaN;
      const lockedAtMs = Number.isFinite(parsedLockedAt) ? parsedLockedAt : Date.now();
      const parsedExpiresAt =
        typeof parsed.expiresAt === "string" ? Date.parse(parsed.expiresAt) : NaN;
      const expiresAtMs = Number.isFinite(parsedExpiresAt)
        ? parsedExpiresAt
        : lockedAtMs + LOCK_TTL_MS;
      if (expiresAtMs <= Date.now()) return null;

      const sessionId =
        typeof parsed.sessionId === "string" && parsed.sessionId.trim()
          ? parsed.sessionId.trim()
          : `legacy-${lockedAtMs}`;
      const reason =
        typeof parsed.reason === "string" && parsed.reason.trim()
          ? parsed.reason
          : this.state.reason;
      return {
        sessionId,
        reason,
        lockedAt: new Date(lockedAtMs).toISOString(),
        expiresAt: new Date(expiresAtMs).toISOString(),
      };
    } catch {
      return null;
    }
  }

  private clearPersistedLock() {
    try {
      localStorage.removeItem(getLockStorageKey());
      localStorage.removeItem(BASE_LOCK_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  /**
   * `?os_lock=1` hanyalah penanda lama dari OS enforcer. Status lock yang
   * sebenarnya selalu berasal dari sesi lock yang tersimpan, bukan dari URL.
   * Query dibersihkan agar membuka entri history lama tidak mengunci ulang.
   */
  private stripLockQueryFromUrl() {
    if (typeof window === "undefined") return;
    try {
      const url = new URL(window.location.href);
      if (!url.searchParams.has("os_lock")) return;
      url.searchParams.delete("os_lock");
      const nextUrl = `${url.pathname}${url.search}${url.hash}`;
      window.history.replaceState(window.history.state ?? {}, "", nextUrl);
    } catch {
      // History API may be unavailable
    }
  }

  private applyUnlockedState(releaseFullscreen = true) {
    this.armedUntilTimestamp = null;
    if (typeof document !== "undefined") {
      document.title = "CampusFlow — Active Wellbeing PWA";
    }
    this.updateState({
      isLocked: false,
      isArmed: false,
      remainingSeconds: null,
      armedDurationSeconds: null,
      lockedAt: null,
      lockSessionId: null,
    });
    if (releaseFullscreen) {
      void this.releaseFullscreenAndKeyboardLock();
    }
  }

  /**
   * Dipakai saat tab kembali dari bfcache / event storage. State React bisa
   * tertinggal dari localStorage, jadi sesi lock aktif yang tersimpan menjadi
   * sumber kebenaran. Jika sudah tidak ada lock, overlay dan kamera dimatikan.
   */
  private reconcileWithPersistedLock() {
    const savedRaw = localStorage.getItem(getLockStorageKey());
    const persisted = this.readPersistedLock(savedRaw);
    if (!persisted) {
      if (savedRaw) {
        this.clearPersistedLock();
      }
      if (this.state.isLocked) {
        this.stateVersion += 1;
        this.lastUnlockedAt = Date.now();
        this.applyUnlockedState(true);
      }
      return;
    }

    if (
      !this.state.isLocked ||
      this.state.lockSessionId !== persisted.sessionId
    ) {
      this.activateLocalLockState(persisted.reason, {
        sessionId: persisted.sessionId,
        lockedAt: persisted.lockedAt,
        expiresAt: persisted.expiresAt,
        persist: false,
      });
    }
  }

  private reassertBackendLock() {
    if (typeof window === "undefined") return;
    void fetch(`${API_BASE_URL}/os-lock/lock`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reason: this.state.reason,
        targetUrl: window.location.origin,
      }),
    })
      .then(async (res) => {
        if (!res.ok) return;
        const json = await res.json();
        if (json?.data) {
          this.updateState({
            isBackendConnected: true,
            activeBrowser: json.data.activeBrowser ?? this.state.activeBrowser,
            enforcerTickCount: json.data.enforcerTickCount ?? this.state.enforcerTickCount,
          });
        }
      })
      .catch(() => {});
  }

  init() {
    if (this.isInitialized || typeof window === "undefined") return;
    this.isInitialized = true;

    // Kunci ketat: pulihkan lock aktif yang masih valid setelah refresh/reopen.
    // URL `?os_lock=1` tidak pernah menjadi sumber lock; history lama tidak
    // boleh memicu lock ulang setelah sesi sebelumnya selesai.
    const savedRaw = localStorage.getItem(getLockStorageKey());
    const persisted = this.readPersistedLock(savedRaw);
    this.stripLockQueryFromUrl();

    if (persisted) {
      this.activateLocalLockState(persisted.reason, {
        sessionId: persisted.sessionId,
        lockedAt: persisted.lockedAt,
        expiresAt: persisted.expiresAt,
      });
    } else if (savedRaw) {
      this.clearPersistedLock();
    }

    if (this.state.isLocked) {
      this.reassertBackendLock();
    }

    this.attachBrowserGuards();
    this.startLoops();
    void this.syncWithBackend();
  }

  subscribe(listener: Listener): () => void {
    this.init();
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getState(): OsScreenLockState {
    return this.state;
  }

  async armTimer(durationSeconds: number, reason?: string): Promise<void> {
    this.init();
    this.stateVersion += 1;
    const cleanDuration = Math.max(1, Math.round(durationSeconds));
    const lockReason =
      reason ||
      `Batas Waktu Screen Time (${
        cleanDuration < 60 ? `${cleanDuration} Detik` : `${Math.round(cleanDuration / 60)} Menit`
      }) Tercapai`;

    this.armedUntilTimestamp = Date.now() + cleanDuration * 1000;
    this.updateState({
      isArmed: true,
      reason: lockReason,
      armedDurationSeconds: cleanDuration,
      remainingSeconds: cleanDuration,
    });

    try {
      const res = await fetch(`${API_BASE_URL}/os-lock/arm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          durationSeconds: cleanDuration,
          reason: lockReason,
          targetUrl: window.location.origin,
        }),
      });
      if (res.ok) {
        const json = await res.json();
        if (json?.data) {
          this.updateState({
            isBackendConnected: true,
            activeBrowser: json.data.activeBrowser ?? this.state.activeBrowser,
          });
        }
      }
    } catch {
      // Local timer continues even if backend request fails
    }
  }

  async disarmTimer(): Promise<void> {
    this.stateVersion += 1;
    this.armedUntilTimestamp = null;
    this.updateState({
      isArmed: false,
      remainingSeconds: null,
      armedDurationSeconds: null,
    });

    try {
      await fetch(`${API_BASE_URL}/os-lock/disarm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
    } catch {
      // Ignore network error on disarm
    }
  }

  resetOnAuthChange(): void {
    this.stateVersion += 1;
    this.lastUnlockedAt = Date.now();
    this.armedUntilTimestamp = null;
    this.clearPersistedLock();
    this.stripLockQueryFromUrl();
    this.applyUnlockedState(true);
  }

  async triggerLock(reason?: string): Promise<void> {
    this.init();
    this.reconcileWithPersistedLock();
    if (this.state.isLocked) {
      // Jangan membuat sesi lock baru saat lock yang sama masih aktif.
      sound.playSlouchWarning();
      void this.requestFullscreenAndKeyboardLock();
      return;
    }
    this.stateVersion += 1;
    const lockReason = reason || this.state.reason;
    this.activateLocalLockState(lockReason, {
      sessionId: createLockSessionId(),
    });

    sound.playSlouchWarning();
    void this.requestFullscreenAndKeyboardLock();

    if (window.campusFlowOS?.lockScreen) {
      void window.campusFlowOS.lockScreen(lockReason);
    }

    try {
      const res = await fetch(`${API_BASE_URL}/os-lock/lock`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: lockReason,
          targetUrl: window.location.origin,
        }),
      });
      if (res.ok) {
        const json = await res.json();
        if (json?.data) {
          this.updateState({
            isBackendConnected: true,
            activeBrowser: json.data.activeBrowser ?? this.state.activeBrowser,
            enforcerTickCount: json.data.enforcerTickCount ?? this.state.enforcerTickCount,
          });
        }
      }
    } catch {
      // Local lock overlay remains active
    }
  }

  async unlock(
    verificationSource = "POSE_CAMERA_AI",
    expectedSessionId?: string
  ): Promise<void> {
    const persisted =
      typeof localStorage !== "undefined"
        ? this.readPersistedLock(localStorage.getItem(getLockStorageKey()))
        : null;

    if (expectedSessionId) {
      const activeSessionId = persisted?.sessionId ?? this.state.lockSessionId;
      if (activeSessionId && activeSessionId !== expectedSessionId) {
        // Tab lama tidak boleh membuka lock baru yang dibuat tab lain.
        return;
      }
    }

    this.stateVersion += 1;
    this.lastUnlockedAt = Date.now();
    this.armedUntilTimestamp = null;
    this.clearPersistedLock();
    this.stripLockQueryFromUrl();
    this.applyUnlockedState(true);

    if (window.campusFlowOS?.unlockScreen) {
      void window.campusFlowOS.unlockScreen();
    }

    try {
      await fetch(`${API_BASE_URL}/os-lock/unlock`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ verificationSource }),
      });
    } catch {
      // Ignore network error on unlock
    }
  }

  private activateLocalLockState(
    reason: string,
    options?: {
      sessionId?: string;
      lockedAt?: string;
      expiresAt?: string;
      persist?: boolean;
    }
  ) {
    this.armedUntilTimestamp = null;
    const lockedAt = options?.lockedAt || this.state.lockedAt || new Date().toISOString();
    const expiresAt =
      options?.expiresAt || new Date(Date.parse(lockedAt) + LOCK_TTL_MS).toISOString();
    const sessionId =
      options?.sessionId || this.state.lockSessionId || createLockSessionId();
    if (options?.persist !== false) {
      try {
        localStorage.setItem(
          getLockStorageKey(),
          JSON.stringify({ isLocked: true, sessionId, reason, lockedAt, expiresAt })
        );
      } catch {
        // Ignore storage errors (mode privat / kuota penuh)
      }
    }
    if (typeof document !== "undefined") {
      document.title = "[TERKUNCI] CampusFlow — Wajib Peregangan Aktif";
    }

    this.updateState({
      isLocked: true,
      isArmed: false,
      reason,
      remainingSeconds: 0,
      lockedAt,
      lockSessionId: sessionId,
    });
  }

  private updateState(partial: Partial<OsScreenLockState>) {
    this.state = { ...this.state, ...partial };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  private startLoops() {
    if (this.localTickInterval === null) {
      this.localTickInterval = window.setInterval(() => {
        if (this.state.isArmed && this.armedUntilTimestamp) {
          const remaining = Math.max(
            0,
            Math.ceil((this.armedUntilTimestamp - Date.now()) / 1000)
          );
          if (remaining !== this.state.remainingSeconds) {
            this.updateState({ remainingSeconds: remaining });
          }
          if (remaining <= 0) {
            void this.triggerLock(this.state.reason);
          }
        }
      }, 250);
    }

    if (this.statusPollInterval === null) {
      this.statusPollInterval = window.setInterval(() => {
        if (this.state.isArmed || this.state.isLocked) {
          void this.syncWithBackend();
        }
      }, 1000);
    }
  }

  private async syncWithBackend(): Promise<void> {
    const versionAtStart = this.stateVersion;
    try {
      const res = await fetch(`${API_BASE_URL}/os-lock/status`);
      if (!res.ok) return;
      const json = await res.json();
      const data = json?.data;
      if (!data || this.stateVersion !== versionAtStart) return;

      const patch: Partial<OsScreenLockState> = {
        isBackendConnected: true,
        activeBrowser: data.activeBrowser ?? this.state.activeBrowser,
        enforcerTickCount: data.enforcerTickCount ?? this.state.enforcerTickCount,
      };

      const isLocalEnforcer =
        API_BASE_URL.includes("localhost") ||
        API_BASE_URL.includes("127.0.0.1") ||
        Boolean(window.campusFlowOS?.isElectron);

      const recentlyUnlocked = Date.now() - this.lastUnlockedAt < 2500;
      if (isLocalEnforcer && data.isLocked && !this.state.isLocked && !recentlyUnlocked) {
        const serverSessionId =
          typeof data.lockedAt === "string" && data.lockedAt.trim()
            ? `server-${data.lockedAt}`
            : undefined;
        this.activateLocalLockState(data.reason || this.state.reason, {
          sessionId: serverSessionId,
        });
        sound.playSlouchWarning();
        void this.requestFullscreenAndKeyboardLock();
      } else if (isLocalEnforcer && !data.isLocked && this.state.isLocked && localStorage.getItem(getLockStorageKey())) {
        // Re-assert lock to backend if local backend restarted while frontend was locked
        void fetch(`${API_BASE_URL}/os-lock/lock`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            reason: this.state.reason,
            targetUrl: window.location.origin,
          }),
        }).catch(() => {});
      }

      this.updateState(patch);
    } catch {
      this.updateState({ isBackendConnected: false });
    }
  }

  private async requestFullscreenAndKeyboardLock(): Promise<void> {
    if (typeof document === "undefined") return;
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Fullscreen requires user interaction in some browsers; retried on click/keydown
    }

    try {
      const navWithKeyboard = navigator as Navigator & {
        keyboard?: { lock?: (keys?: string[]) => Promise<void> };
      };
      if (navWithKeyboard.keyboard?.lock) {
        await navWithKeyboard.keyboard.lock([
          "Escape",
          "F11",
          "Tab",
          "MetaLeft",
          "MetaRight",
          "AltLeft",
          "AltRight",
        ]);
      }
    } catch {
      // Keyboard lock is optional enhancement in Chromium
    }
  }

  private async releaseFullscreenAndKeyboardLock(): Promise<void> {
    if (typeof document === "undefined") return;
    try {
      const navWithKeyboard = navigator as Navigator & {
        keyboard?: { unlock?: () => void };
      };
      navWithKeyboard.keyboard?.unlock?.();
    } catch {
      // Ignore
    }

    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore
    }
  }

  private attachBrowserGuards() {
    window.addEventListener("beforeunload", (e) => {
      if (this.state.isLocked) {
        e.preventDefault();
        e.returnValue = "Selesaikan prosedur peregangan aktif terlebih dahulu.";
      }
    });

    window.addEventListener(
      "keydown",
      (e) => {
        if (!this.state.isLocked) return;

        // Re-assert fullscreen on any key press
        if (!document.fullscreenElement) {
          void this.requestFullscreenAndKeyboardLock();
        }

        const blockedKeys = ["Escape", "F11", "F5"];
        const isCloseOrSwitchCombo =
          (e.metaKey || e.ctrlKey || e.altKey) &&
          ["w", "q", "t", "n", "h", "m", "r", "Tab", "F4"].includes(e.key);

        if (blockedKeys.includes(e.key) || isCloseOrSwitchCombo) {
          e.preventDefault();
          e.stopPropagation();
          sound.playSlouchWarning();
        }
      },
      true
    );

    window.addEventListener(
      "click",
      () => {
        if (this.state.isLocked && !document.fullscreenElement) {
          void this.requestFullscreenAndKeyboardLock();
        }
      },
      true
    );

    document.addEventListener("fullscreenchange", () => {
      if (this.state.isLocked && !document.fullscreenElement) {
        // Keluar fullscreen lewat tombol X browser TIDAK membuka lock.
        // Overlay tetap menutupi layar; fullscreen diminta ulang pada gesture berikutnya.
        sound.playSlouchWarning();
      }
    });

    // Navigasi history (back/forward) tidak boleh membuat lock baru.
    // Cukup rekonsiliasi dengan sesi lock yang benar-benar masih tersimpan.
    window.addEventListener("popstate", () => {
      this.stripLockQueryFromUrl();
      this.reconcileWithPersistedLock();
    });

    // Tab yang kembali dari bfcache bisa membawa state React lama (masih lock).
    window.addEventListener("pageshow", () => {
      this.reconcileWithPersistedLock();
    });

    window.addEventListener("storage", (event) => {
      if (event.key !== null && event.key !== getLockStorageKey()) return;
      if (!event.newValue) {
        if (this.state.isLocked) {
          this.stateVersion += 1;
          this.lastUnlockedAt = Date.now();
          this.applyUnlockedState(true);
        } else {
          this.reconcileWithPersistedLock();
        }
        return;
      }

      const persisted = this.readPersistedLock(event.newValue);
      if (!persisted) {
        this.reconcileWithPersistedLock();
        return;
      }
      if (this.state.isLocked && this.state.lockSessionId === persisted.sessionId) {
        return;
      }
      this.activateLocalLockState(persisted.reason, {
        sessionId: persisted.sessionId,
        lockedAt: persisted.lockedAt,
        expiresAt: persisted.expiresAt,
        persist: false,
      });
      sound.playSlouchWarning();
    });

    const handleFocusLostWhileLocked = () => {
      if (!this.state.isLocked) return;
      sound.playSlouchWarning();
      window.focus();
      void fetch(`${API_BASE_URL}/os-lock/lock`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: this.state.reason,
          targetUrl: window.location.origin,
        }),
      }).catch(() => {});
    };

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        handleFocusLostWhileLocked();
      } else {
        this.reconcileWithPersistedLock();
      }
    });

    window.addEventListener("blur", () => {
      handleFocusLostWhileLocked();
    });
  }
}

export const osScreenLock = new OsScreenLockController();

export function useOsScreenLock(): OsScreenLockState {
  const [state, setState] = useState<OsScreenLockState>(() => osScreenLock.getState());

  useEffect(() => {
    return osScreenLock.subscribe(setState);
  }, []);

  return state;
}

