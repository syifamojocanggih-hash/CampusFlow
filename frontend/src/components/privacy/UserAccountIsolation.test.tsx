import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screenTimeTracker } from "@/utils/screenTimeTracker";
import { autoSleepTracker } from "@/utils/autoSleepTracker";
import { createDefaultConsent, privacyConsentManager } from "@/utils/privacyConsent";
import { loadBaselineFromStorage, saveBaselineToStorage } from "@/utils/poseHeuristics";
import { getUserScopedKey } from "@/utils/userScopedStorage";
import type { UserProfileDTO } from "@/types";

function makeUser(id: string, email: string): UserProfileDTO {
  return {
    id,
    name: `User ${id}`,
    nim: "43324001",
    email,
    department: "Teknik Informatika",
    weeklyMetsTarget: 1500,
    currentStreakDays: 0,
    xpPoints: 0,
    postureBaselineJson: null,
  };
}

describe("Isolasi Data & Screen Time Per Akun User (Bukan Per Device)", () => {
  beforeEach(() => {
    localStorage.clear();
    screenTimeTracker.setActiveUser(null);
    autoSleepTracker.setActiveUser(null);
    privacyConsentManager.setActiveUser(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    screenTimeTracker.setActiveUser(null);
    autoSleepTracker.setActiveUser(null);
    privacyConsentManager.setActiveUser(null);
  });

  it("memisahkan hitungan screenTimeTracker per userId saat berganti akun di perangkat yang sama", () => {
    localStorage.setItem("cf_user_profile", JSON.stringify(makeUser("user-a", "a@campusflow.id")));
    screenTimeTracker.setActiveUser("user-a");
    screenTimeTracker.addSecondsToToday(3600);
    expect(screenTimeTracker.getTodayScreenTimeSeconds()).toBe(3600);

    // Pindah ke akun User B di browser/perangkat yang sama -> harus mulai dari 0
    localStorage.setItem("cf_user_profile", JSON.stringify(makeUser("user-b", "b@campusflow.id")));
    screenTimeTracker.setActiveUser("user-b");
    expect(screenTimeTracker.getTodayScreenTimeSeconds()).toBe(0);

    screenTimeTracker.addSecondsToToday(120);
    expect(screenTimeTracker.getTodayScreenTimeSeconds()).toBe(120);

    // Kembali ke User A -> catatan 3600 detik tetap utuh dan tidak tercampur User B
    localStorage.setItem("cf_user_profile", JSON.stringify(makeUser("user-a", "a@campusflow.id")));
    screenTimeTracker.setActiveUser("user-a");
    expect(screenTimeTracker.getTodayScreenTimeSeconds()).toBe(3600);
  });

  it("memisahkan preferensi privacyConsent, tidur otomatis, dan baseline postur per akun", async () => {
    const userA = makeUser("user-a", "a@campusflow.id");
    const userB = makeUser("user-b", "b@campusflow.id");

    localStorage.setItem("cf_user_profile", JSON.stringify(userA));
    privacyConsentManager.setActiveUser(userA);
    await privacyConsentManager.savePreferences(createDefaultConsent());
    expect(privacyConsentManager.getConsent()?.coreAccepted).toBe(true);

    saveBaselineToStorage({
      shoulderWidth: 0.42,
      shoulderY: 0.55,
      neckVerticalDist: 0.14,
      torsoNeckAngle: 92,
      timestamp: Date.now(),
    });
    expect(loadBaselineFromStorage()?.shoulderWidth).toBe(0.42);

    autoSleepTracker.setActiveUser("user-a");
    await autoSleepTracker.overrideSleepHours(8);
    expect(autoSleepTracker.getRecord().sleepHours).toBe(8);

    // Login sebagai User B -> consent harus kosong (wajib persetujuan sendiri), tidur 0, baseline null
    localStorage.setItem("cf_user_profile", JSON.stringify(userB));
    privacyConsentManager.setActiveUser(userB);
    expect(privacyConsentManager.getConsent()).toBeNull();

    autoSleepTracker.setActiveUser("user-b");
    expect(autoSleepTracker.getRecord().sleepHours).toBe(0);

    expect(loadBaselineFromStorage()).toBeNull();
    expect(getUserScopedKey("campusflow_coach_chat_history_v1")).toBe(
      "campusflow_coach_chat_history_v1_user-b"
    );
  });
});
