import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InitialConsentModal } from "./InitialConsentModal";
import {
  PRIVACY_POLICY_VERSION,
  createBasicOnlyConsent,
  hasAcceptedCurrentPolicy,
  privacyConsentManager,
} from "@/utils/privacyConsent";
import { screenTimeTracker } from "@/utils/screenTimeTracker";

describe("InitialConsentModal", () => {
  beforeEach(() => {
    localStorage.clear();
    privacyConsentManager.resetLocalConsent();
  });

  afterEach(() => {
    cleanup();
  });

  it("supports granular toggles, saves custom preferences, and marks current policy accepted", () => {
    const onComplete = vi.fn(async (prefs) => {
      await privacyConsentManager.savePreferences(prefs);
    });
    const onOpenPrivacy = vi.fn();

    render(
      <InitialConsentModal
        isOpen={true}
        onComplete={onComplete}
        onOpenPrivacyPolicy={onOpenPrivacy}
      />
    );

    // Camera zero-continuous note is clearly communicated
    expect(screen.getByText(/Catatan Khusus Izin Kamera/i)).toBeInTheDocument();
    expect(screen.getByText(/Active Break \(2 Menit\)/i)).toBeInTheDocument();

    // Toggle OS Screen Time OFF, Motion Sensor OFF, Push Notifications ON
    const osSwitch = screen.getByRole("switch", {
      name: /Toggle Pelacakan Aktivitas Layar & Log Daya OS/i,
    });
    const motionSwitch = screen.getByRole("switch", {
      name: /Toggle Akses Sensor Gerak dan Pedometer/i,
    });
    const pushSwitch = screen.getByRole("switch", {
      name: /Toggle Notifikasi Pengingat Jeda Aktif/i,
    });

    fireEvent.click(osSwitch);
    fireEvent.click(motionSwitch);
    fireEvent.click(pushSwitch);

    fireEvent.click(screen.getByRole("button", { name: /Baca Kebijakan Privasi Lengkap/i }));
    expect(onOpenPrivacy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Simpan Preferensi & Mulai/i }));

    expect(onComplete).toHaveBeenCalledTimes(1);
    const saved = onComplete.mock.calls[0][0];
    expect(saved.coreAccepted).toBe(true);
    expect(saved.policyVersion).toBe(PRIVACY_POLICY_VERSION);
    expect(saved.mode).toBe("custom");
    expect(saved.osScreenTimeAndSleepEnabled).toBe(false);
    expect(saved.motionSensorEnabled).toBe(false);
    expect(saved.pushNotificationsEnabled).toBe(true);

    // After saving, modal condition should treat current policy as accepted (will not re-open)
    expect(hasAcceptedCurrentPolicy(saved)).toBe(true);
  });

  it("prevents saving custom preferences when required core consent is unchecked", () => {
    const onComplete = vi.fn();

    render(
      <InitialConsentModal
        isOpen={true}
        onComplete={onComplete}
        onOpenPrivacyPolicy={() => {}}
      />
    );

    const coreCheckbox = screen.getByRole("checkbox", {
      name: /Persetujuan Kebijakan Privasi & Fungsi Inti/i,
    });
    fireEvent.click(coreCheckbox);
    fireEvent.click(screen.getByRole("button", { name: /Simpan Preferensi & Mulai/i }));

    expect(onComplete).not.toHaveBeenCalled();
    expect(
      screen.getByText(/Persetujuan fungsi inti & Kebijakan Privasi diperlukan/i)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Hanya Fitur Dasar/i }));
    expect(onComplete).not.toHaveBeenCalled();
  });

  it("allows rejecting all optional tracking with 'Hanya Fitur Dasar' and enforces OS consent", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const onComplete = vi.fn(async (prefs) => {
      await privacyConsentManager.savePreferences(prefs);
    });

    render(
      <InitialConsentModal
        isOpen={true}
        onComplete={onComplete}
        onOpenPrivacyPolicy={() => {}}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Hanya Fitur Dasar/i }));

    expect(onComplete).toHaveBeenCalledTimes(1);
    const basic = onComplete.mock.calls[0][0];
    expect(basic.coreAccepted).toBe(true);
    expect(basic.mode).toBe("basic_only");
    expect(basic.osScreenTimeAndSleepEnabled).toBe(false);
    expect(basic.motionSensorEnabled).toBe(false);
    expect(basic.pushNotificationsEnabled).toBe(false);
    expect(hasAcceptedCurrentPolicy(basic)).toBe(true);

    await privacyConsentManager.savePreferences(createBasicOnlyConsent());
    await screenTimeTracker.syncWithOsDaemon(true);
    const range = await screenTimeTracker.refreshBootHistoryRange(7, true);
    expect(range).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
