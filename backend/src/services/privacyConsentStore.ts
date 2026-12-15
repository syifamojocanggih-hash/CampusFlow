import fs from "node:fs";
import path from "node:path";
import type { PrivacyConsentPreferences } from "../../../shared/contracts/index.ts";

const PRIVACY_CONSENT_FILE = path.resolve(
  process.cwd(),
  "node_modules",
  ".cache",
  "privacy-consent.json"
);

class PrivacyConsentStore {
  private byUser = new Map<string, PrivacyConsentPreferences>();
  private loaded = false;

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    if (process.env.NODE_ENV === "test" || process.env.NODE_TEST_CONTEXT) return;
    try {
      if (fs.existsSync(PRIVACY_CONSENT_FILE)) {
        const raw = fs.readFileSync(PRIVACY_CONSENT_FILE, "utf-8");
        const parsed = JSON.parse(raw) as Record<string, PrivacyConsentPreferences>;
        if (parsed && typeof parsed === "object") {
          for (const [userId, prefs] of Object.entries(parsed)) {
            if (prefs && typeof prefs === "object" && typeof prefs.coreAccepted === "boolean") {
              this.byUser.set(userId, prefs);
            }
          }
        }
      }
    } catch {
      // Abaikan jika file cache rusak atau belum ada
    }
  }

  private persist(): void {
    if (process.env.NODE_ENV === "test" || process.env.NODE_TEST_CONTEXT) return;
    try {
      const dir = path.dirname(PRIVACY_CONSENT_FILE);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const obj = Object.fromEntries(this.byUser.entries());
      fs.writeFileSync(PRIVACY_CONSENT_FILE, JSON.stringify(obj, null, 2), "utf-8");
    } catch {
      // Non-fatal
    }
  }

  get(userId: string): PrivacyConsentPreferences | null {
    this.ensureLoaded();
    return this.byUser.get(userId) ?? null;
  }

  set(userId: string, prefs: PrivacyConsentPreferences): PrivacyConsentPreferences {
    this.ensureLoaded();
    const normalized: PrivacyConsentPreferences = {
      policyVersion: prefs.policyVersion,
      coreAccepted: Boolean(prefs.coreAccepted),
      osScreenTimeAndSleepEnabled: Boolean(prefs.osScreenTimeAndSleepEnabled),
      motionSensorEnabled: Boolean(prefs.motionSensorEnabled),
      pushNotificationsEnabled: Boolean(prefs.pushNotificationsEnabled),
      mode: prefs.mode === "basic_only" ? "basic_only" : "custom",
      updatedAt: prefs.updatedAt || new Date().toISOString(),
    };
    this.byUser.set(userId, normalized);
    this.persist();
    return normalized;
  }

  clear(userId: string): void {
    this.ensureLoaded();
    if (this.byUser.delete(userId)) {
      this.persist();
    }
  }

  isOsTrackingExplicitlyDisabled(userId: string): boolean {
    const prefs = this.get(userId);
    if (!prefs) return false;
    return prefs.osScreenTimeAndSleepEnabled === false;
  }
}

export const privacyConsentStore = new PrivacyConsentStore();
