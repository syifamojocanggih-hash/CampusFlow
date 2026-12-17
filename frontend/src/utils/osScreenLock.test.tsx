import { afterEach, describe, expect, it, vi } from "vitest";

describe("osScreenLock — kunci ketat production", () => {
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.resetModules();
    localStorage.clear();
    window.history.replaceState({}, "", "/");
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
        sessionId: "lock-session-restore",
        reason: "Batas Screen Time Tercapai",
        lockedAt: new Date(now - 5_000).toISOString(),
        expiresAt: new Date(now + 60_000).toISOString(),
      })
    );

    const { osScreenLock } = await import("./osScreenLock");
    osScreenLock.init();

    expect(osScreenLock.getState().isLocked).toBe(true);
    expect(osScreenLock.getState().reason).toBe("Batas Screen Time Tercapai");
    expect(osScreenLock.getState().lockSessionId).toBe("lock-session-restore");

    // Keluar fullscreen via tombol X browser tidak boleh membuka lock
    document.dispatchEvent(new Event("fullscreenchange"));
    expect(osScreenLock.getState().isLocked).toBe(true);

    await osScreenLock.unlock("POSE_CAMERA_AI", "lock-session-restore");
    expect(osScreenLock.getState().isLocked).toBe(false);
    expect(osScreenLock.getState().lockSessionId).toBeNull();
    expect(localStorage.getItem("cf_os_lock_active")).toBeNull();
  });

  it("tidak mengunci ulang saat membuka history lama berisi ?os_lock=1 tanpa lock aktif", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, json: async () => ({}) }))
    );

    window.history.replaceState({}, "", "/?os_lock=1&tab=focus");

    const { osScreenLock } = await import("./osScreenLock");
    osScreenLock.init();

    expect(osScreenLock.getState().isLocked).toBe(false);
    expect(osScreenLock.getState().lockSessionId).toBeNull();
    expect(window.location.search).toBe("?tab=focus");
  });

  it("setelah unlock, membuka ulang entri history ?os_lock=1 tetap dalam kondisi normal", async () => {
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
        sessionId: "lock-session-done",
        reason: "Batas Screen Time Tercapai",
        lockedAt: new Date(now - 5_000).toISOString(),
        expiresAt: new Date(now + 60_000).toISOString(),
      })
    );

    const first = await import("./osScreenLock");
    first.osScreenLock.init();
    expect(first.osScreenLock.getState().isLocked).toBe(true);
    await first.osScreenLock.unlock("POSE_CAMERA_AI", "lock-session-done");
    expect(first.osScreenLock.getState().isLocked).toBe(false);

    // Simulasikan user membuka entri browser history lama.
    window.history.replaceState({}, "", "/?os_lock=1");
    vi.resetModules();
    const reloaded = await import("./osScreenLock");
    reloaded.osScreenLock.init();

    expect(reloaded.osScreenLock.getState().isLocked).toBe(false);
    expect(reloaded.osScreenLock.getState().lockSessionId).toBeNull();
    expect(window.location.search).toBe("");
  });

  it("tab lama dengan sessionId berbeda tidak bisa membuka lock sesi baru", async () => {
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
        sessionId: "lock-session-new",
        reason: "Batas Screen Time Tercapai",
        lockedAt: new Date(now - 5_000).toISOString(),
        expiresAt: new Date(now + 60_000).toISOString(),
      })
    );

    const { osScreenLock } = await import("./osScreenLock");
    osScreenLock.init();

    await osScreenLock.unlock("POSE_CAMERA_AI", "lock-session-old");

    expect(osScreenLock.getState().isLocked).toBe(true);
    expect(osScreenLock.getState().lockSessionId).toBe("lock-session-new");
    expect(localStorage.getItem("cf_os_lock_active")).not.toBeNull();
  });

  it("membersihkan overlay basi saat halaman kembali dari bfcache (pageshow) dan lock sudah selesai", async () => {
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
        sessionId: "lock-session-bfcache",
        reason: "Batas Screen Time Tercapai",
        lockedAt: new Date(now - 5_000).toISOString(),
        expiresAt: new Date(now + 60_000).toISOString(),
      })
    );

    const { osScreenLock } = await import("./osScreenLock");
    osScreenLock.init();
    expect(osScreenLock.getState().isLocked).toBe(true);

    // Lock sudah diselesaikan di tab lain / sesi lain, lalu tab ini restore dari bfcache.
    localStorage.removeItem("cf_os_lock_active");
    window.dispatchEvent(new Event("pageshow"));

    expect(osScreenLock.getState().isLocked).toBe(false);
    expect(osScreenLock.getState().lockSessionId).toBeNull();
  });
});
