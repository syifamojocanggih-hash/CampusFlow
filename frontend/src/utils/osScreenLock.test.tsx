import { afterEach, describe, expect, it, vi } from "vitest";

describe("osScreenLock — kunci ketat production", () => {
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.resetModules();
    localStorage.clear();
  });

  it("memulihkan lock dari localStorage setelah reload dan tidak membuka lock saat keluar fullscreen", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, json: async () => ({}) }))
    );

    const now = Date.now();
    localStorage.setItem(
      "cf_os_lock_active",
      JSON.stringify({
        isLocked: true,
        reason: "Batas Screen Time Tercapai",
        lockedAt: new Date(now - 5_000).toISOString(),
        expiresAt: new Date(now + 60_000).toISOString(),
      })
    );

    const { osScreenLock } = await import("./osScreenLock");
    osScreenLock.init();

    expect(osScreenLock.getState().isLocked).toBe(true);
    expect(osScreenLock.getState().reason).toBe("Batas Screen Time Tercapai");

    // Keluar fullscreen via tombol X browser tidak boleh membuka lock
    document.dispatchEvent(new Event("fullscreenchange"));
    expect(osScreenLock.getState().isLocked).toBe(true);

    await osScreenLock.unlock("POSE_CAMERA_AI");
    expect(osScreenLock.getState().isLocked).toBe(false);
    expect(localStorage.getItem("cf_os_lock_active")).toBeNull();
  });
});
