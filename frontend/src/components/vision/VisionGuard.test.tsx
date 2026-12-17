import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VisionGuard } from "./VisionGuard";

const closeSpy = vi.fn();
const detectForVideoSpy = vi.fn(() => ({ landmarks: [] }));

vi.mock("@mediapipe/tasks-vision", () => ({
  FilesetResolver: {
    forVisionTasks: vi.fn(async () => ({})),
  },
  PoseLandmarker: {
    createFromOptions: vi.fn(async () => ({
      close: closeSpy,
      detectForVideo: detectForVideoSpy,
    })),
  },
}));

vi.mock("@/lib/api", () => ({
  api: {
    getCurrentUser: vi.fn().mockResolvedValue({ data: { postureBaselineJson: null } }),
    savePostureBaseline: vi.fn().mockResolvedValue({ data: {} }),
    logSedentarySession: vi.fn().mockResolvedValue({ data: {} }),
    verifyActiveBreak: vi.fn().mockResolvedValue({ data: { updatedBurnout: { burnoutIndex: 30 } } }),
  },
}));

vi.mock("@/utils/osScreenLock", () => ({
  osScreenLock: {
    getState: vi.fn(() => ({ isLocked: false, isArmed: false, remainingSeconds: null })),
    subscribe: vi.fn(() => () => {}),
    onLockTriggered: vi.fn(() => () => {}),
    triggerLock: vi.fn().mockResolvedValue(undefined),
    armTimer: vi.fn().mockResolvedValue(undefined),
    disarmTimer: vi.fn().mockResolvedValue(undefined),
    unlock: vi.fn().mockResolvedValue(undefined),
  },
  useOsScreenLock: vi.fn(() => ({
    isLocked: false,
    isArmed: false,
    remainingSeconds: null,
  })),
}));

vi.mock("@/utils/audioFeedback", () => ({
  sound: {
    getMuted: vi.fn(() => false),
    setMuted: vi.fn(),
    playSlouchWarning: vi.fn(),
    playRepetitionTick: vi.fn(),
    playBreakSuccess: vi.fn(),
    playCompletionChime: vi.fn(),
    playAlert: vi.fn(),
  },
}));

describe("VisionGuard — Zero Continuous Camera Lifecycle", () => {
  let trackStopSpy: ReturnType<typeof vi.fn>;
  let mockStream: MediaStream;

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    vi.useFakeTimers({ shouldAdvanceTime: false });

    trackStopSpy = vi.fn();
    const fakeTrack = {
      stop: trackStopSpy,
      readyState: "live",
      kind: "video",
    } as unknown as MediaStreamTrack;

    mockStream = {
      getTracks: () => [fakeTrack],
      getVideoTracks: () => [fakeTrack],
    } as unknown as MediaStream;

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      writable: true,
      value: {
        getUserMedia: vi.fn(async () => mockStream),
      },
    });

    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false })));
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("mematikan seluruh track kamera secara otomatis setelah batas maksimum 2 menit (120.000 ms)", async () => {
    render(<VisionGuard autoStartCamera={true} />);

    // Biarkan promise inisialisasi MediaPipe + getUserMedia selesai
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledTimes(1);
    expect(trackStopSpy).not.toHaveBeenCalled();

    // Sebelum 120 detik (119 detik) kamera belum dimatikan oleh timeout
    act(() => {
      vi.advanceTimersByTime(119_000);
    });
    expect(trackStopSpy).not.toHaveBeenCalled();

    // Mencapai tepat 120 detik (2 menit) -> stopCamera() wajib memanggil track.stop()
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(trackStopSpy).toHaveBeenCalledTimes(1);
  });

  it("mematikan track kamera dan menutup PoseLandmarker saat komponen unmount", async () => {
    const { unmount } = render(<VisionGuard autoStartCamera={true} />);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledTimes(1);
    expect(trackStopSpy).not.toHaveBeenCalled();

    unmount();

    expect(trackStopSpy).toHaveBeenCalledTimes(1);
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it("menampilkan pesan error kamera saat getUserMedia ditolak dan tidak meninggalkan stream aktif", async () => {
    vi.useRealTimers();
    (navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>).mockRejectedValue(
      new DOMException("Permission denied", "NotAllowedError")
    );

    render(<VisionGuard />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Mulai Atur Posisi/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Mulai Atur Posisi/i }));

    expect(await screen.findByText("Akses Kamera Terkendala")).toBeInTheDocument();
    expect(
      screen.getByText(/Izin akses kamera ditolak atau kamera tidak ditemukan/i)
    ).toBeInTheDocument();
    expect(trackStopSpy).not.toHaveBeenCalled();
  });

  it("mengunci gerakan peregangan sesuai arahan AI Coach (lockToPreset=true) dan membebaskan pilihan saat mode manual", async () => {
    vi.useRealTimers();

    const { rerender } = render(
      <VisionGuard
        forceBreakLock={true}
        initialStretch="NECK_LATERAL_STRETCH"
        lockToPreset={true}
      />
    );

    expect(await screen.findByText(/Arahan AI Coach · Terkunci/i)).toBeInTheDocument();
    expect(screen.getByText(/Prosedur: Lateral Neck Stretch/i)).toBeInTheDocument();
    expect(screen.getByText(/Indeks Pemulihan: \+11 Poin/i)).toBeInTheDocument();

    const chestBtnLocked = screen.getByRole("button", { name: /Buka Dada & Bahu/i });
    expect(chestBtnLocked).toBeDisabled();
    fireEvent.click(chestBtnLocked);
    // Tetap terkunci di Lateral Neck Stretch
    expect(screen.getByText(/Prosedur: Lateral Neck Stretch/i)).toBeInTheDocument();

    // Saat dibuka lewat tombol manual (lockToPreset=false), user bebas memilih gerakan lain
    rerender(
      <VisionGuard
        forceBreakLock={true}
        initialStretch="OVERHEAD_STRETCH"
        lockToPreset={false}
      />
    );
    expect(screen.queryByText(/Arahan AI Coach · Terkunci/i)).not.toBeInTheDocument();

    const chestBtnManual = screen.getByRole("button", { name: /Buka Dada & Bahu/i });
    expect(chestBtnManual).not.toBeDisabled();
    fireEvent.click(chestBtnManual);
    expect(screen.getByText(/Prosedur: Chest Opener \(W-Stretch\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Indeks Pemulihan: \+12 Poin/i)).toBeInTheDocument();
  });

  it("menyalakan kembali kamera saat tab kembali terlihat selama lock aktif", async () => {
    vi.useRealTimers();

    const hiddenDescriptor = Object.getOwnPropertyDescriptor(document, "hidden");
    let isHidden = false;
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => isHidden,
    });

    try {
      const { unmount } = render(
        <VisionGuard autoStartCamera={true} forceBreakLock={true} />
      );

      await waitFor(() => {
        expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledTimes(1);
      });

      // Tab disembunyikan / user pindah aplikasi -> kamera dimatikan
      isHidden = true;
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await waitFor(() => {
        expect(trackStopSpy).toHaveBeenCalled();
      });

      // Tab kembali terlihat -> kamera MediaPipe harus menyala lagi
      isHidden = false;
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await waitFor(() => {
        expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledTimes(2);
      });

      unmount();
    } finally {
      if (hiddenDescriptor) {
        Object.defineProperty(document, "hidden", hiddenDescriptor);
      } else {
        delete (document as unknown as { hidden?: boolean }).hidden;
      }
    }
  });
});
