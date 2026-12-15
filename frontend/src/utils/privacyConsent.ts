import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import {
  PRIVACY_POLICY_VERSION,
  createBasicOnlyConsent,
  createDefaultConsent,
  hasAcceptedCurrentPolicy,
  shouldAllowOsScreenTimeTracking,
  type PrivacyConsentPreferences,
} from "./privacyConsentRules";
import type { UserProfileDTO } from "@/types";

export {
  PRIVACY_POLICY_VERSION,
  createBasicOnlyConsent,
  createDefaultConsent,
  hasAcceptedCurrentPolicy,
  shouldAllowOsScreenTimeTracking,
  type PrivacyConsentPreferences,
};

const CONSENT_STORAGE_PREFIX = "cf_privacy_consent_user_";
const CONSENT_GLOBAL_KEY = "cf_privacy_consent_v1";

export type BrowserPermissionState = "granted" | "denied" | "default" | "unsupported";

function getStorageKey(userId?: string | null): string {
  const clean = userId?.trim();
  return clean ? `${CONSENT_STORAGE_PREFIX}${clean}` : CONSENT_GLOBAL_KEY;
}

class PrivacyConsentManager {
  private activeUserId: string | null = null;
  private consent: PrivacyConsentPreferences | null = null;
  private listeners = new Set<(prefs: PrivacyConsentPreferences | null) => void>();

  constructor() {
    this.activeUserId = this.readStoredUserId();
    this.consent = this.loadFromStorage(this.activeUserId);
  }

  private readStoredUserId(): string | null {
    if (typeof localStorage === "undefined") return null;
    try {
      const raw = localStorage.getItem("cf_user_profile");
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { id?: string };
      return typeof parsed?.id === "string" && parsed.id ? parsed.id : null;
    } catch {
      return null;
    }
  }

  private loadFromStorage(userId?: string | null): PrivacyConsentPreferences | null {
    if (typeof localStorage === "undefined") return null;
    const keys = userId ? [getStorageKey(userId), CONSENT_GLOBAL_KEY] : [CONSENT_GLOBAL_KEY];
    for (const key of keys) {
      try {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw) as PrivacyConsentPreferences;
        if (parsed && typeof parsed.coreAccepted === "boolean" && parsed.policyVersion) {
          return parsed;
        }
      } catch {
        // Abaikan storage korup
      }
    }
    return null;
  }

  private persistLocally(prefs: PrivacyConsentPreferences | null, userId?: string | null): void {
    if (typeof localStorage === "undefined") return;
    try {
      const userKey = getStorageKey(userId);
      if (prefs) {
        const serialized = JSON.stringify(prefs);
        localStorage.setItem(userKey, serialized);
        localStorage.setItem(CONSENT_GLOBAL_KEY, serialized);
      } else {
        localStorage.removeItem(userKey);
        localStorage.removeItem(CONSENT_GLOBAL_KEY);
      }
    } catch {
      // Abaikan kegagalan kuota penyimpanan
    }
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener(this.consent);
    }
  }

  getConsent(): PrivacyConsentPreferences | null {
    return this.consent;
  }

  setActiveUser(user: UserProfileDTO | null): void {
    const nextUserId = user?.id?.trim() || null;
    this.activeUserId = nextUserId;

    if (user?.privacyConsent && hasAcceptedCurrentPolicy(user.privacyConsent)) {
      this.consent = user.privacyConsent;
      this.persistLocally(user.privacyConsent, nextUserId);
      this.notify();
      return;
    }

    const stored = this.loadFromStorage(nextUserId);
    this.consent = stored;
    if (stored && nextUserId) {
      this.persistLocally(stored, nextUserId);
    }
    this.notify();
  }

  async savePreferences(prefs: PrivacyConsentPreferences): Promise<PrivacyConsentPreferences> {
    const normalized: PrivacyConsentPreferences = {
      ...prefs,
      policyVersion: PRIVACY_POLICY_VERSION,
      updatedAt: new Date().toISOString(),
    };
    this.consent = normalized;
    this.persistLocally(normalized, this.activeUserId);
    this.notify();

    const token = api.getToken();
    if (token && !token.startsWith("mock-jwt-")) {
      try {
        await api.updateUserProfile({ privacyConsent: normalized });
      } catch {
        // Offline-first fallback: tetap tersimpan lokal
      }
    }
    return normalized;
  }

  resetLocalConsent(): void {
    this.consent = null;
    this.persistLocally(null, this.activeUserId);
    this.notify();
  }

  isOsScreenTimeAllowed(): boolean {
    return shouldAllowOsScreenTimeTracking(this.consent);
  }

  isMotionSensorAllowed(): boolean {
    if (!hasAcceptedCurrentPolicy(this.consent)) return true;
    return Boolean(this.consent?.motionSensorEnabled);
  }

  isPushNotificationsAllowed(): boolean {
    if (!hasAcceptedCurrentPolicy(this.consent)) return false;
    return Boolean(this.consent?.pushNotificationsEnabled);
  }

  subscribe(listener: (prefs: PrivacyConsentPreferences | null) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export const privacyConsentManager = new PrivacyConsentManager();

export function usePrivacyConsent(): PrivacyConsentPreferences | null {
  const [prefs, setPrefs] = useState<PrivacyConsentPreferences | null>(() =>
    privacyConsentManager.getConsent()
  );

  useEffect(() => {
    setPrefs(privacyConsentManager.getConsent());
    return privacyConsentManager.subscribe(setPrefs);
  }, []);

  return prefs;
}

export function getNotificationPermissionState(): BrowserPermissionState {
  if (typeof window === "undefined" || typeof Notification === "undefined") {
    return "unsupported";
  }
  return Notification.permission as BrowserPermissionState;
}

export async function requestBrowserNotificationPermission(): Promise<BrowserPermissionState> {
  if (typeof window === "undefined" || typeof Notification === "undefined") {
    return "unsupported";
  }
  try {
    const status = await Notification.requestPermission();
    return status as BrowserPermissionState;
  } catch {
    return "denied";
  }
}

export function getMotionSensorSupportState(): "supported" | "requires_prompt" | "unsupported" {
  if (typeof window === "undefined" || !("DeviceMotionEvent" in window)) {
    return "unsupported";
  }
  const DeviceMotionAny = window.DeviceMotionEvent as unknown as {
    requestPermission?: () => Promise<"granted" | "denied">;
  };
  if (typeof DeviceMotionAny.requestPermission === "function") {
    return "requires_prompt";
  }
  return "supported";
}

export async function requestMotionSensorPermission(): Promise<"granted" | "denied" | "unsupported"> {
  if (typeof window === "undefined" || !("DeviceMotionEvent" in window)) {
    return "unsupported";
  }
  const DeviceMotionAny = window.DeviceMotionEvent as unknown as {
    requestPermission?: () => Promise<"granted" | "denied">;
  };
  if (typeof DeviceMotionAny.requestPermission === "function") {
    try {
      const result = await DeviceMotionAny.requestPermission();
      return result === "granted" ? "granted" : "denied";
    } catch {
      return "denied";
    }
  }
  return "granted";
}
