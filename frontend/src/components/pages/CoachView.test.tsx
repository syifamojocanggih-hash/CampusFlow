import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CoachView, resetCoachChatSession, inferCoachActionRoute } from "./CoachView";
import { api } from "@/lib/api";

vi.mock("@/lib/api", () => ({
  api: {
    getDailySummary: vi.fn(),
    getAcademicSchedules: vi.fn(),
    generateAiCoachInsight: vi.fn(),
  },
}));

vi.mock("@/utils/screenTimeTracker", () => ({
  screenTimeTracker: {
    getTodayScreenTimeHours: vi.fn(() => 5.5),
  },
}));

vi.mock("@/utils/autoSleepTracker", () => ({
  useAutoSleep: vi.fn(() => ({
    sleepHours: 6.5,
    bedTime: "23:30",
    wakeTime: "06:00",
    sleepQualityScore: 4,
    sleepLatencyMins: 15,
    clinicalStatus: "DEFICIT_WARNING",
  })),
}));

const mockedApi = vi.mocked(api);

describe("CoachView", () => {
  beforeEach(() => {
    localStorage.clear();
    resetCoachChatSession();
    vi.clearAllMocks();

    mockedApi.getDailySummary.mockResolvedValue({
      data: {
        user: { name: "Tiara Dewanda" },
        activeBreaks: { verifiedCount: 1 },
        activity: { mvpaMinutes: 25, steps: 3200 },
        burnout: { totalScreenTimeMins: 330 },
      },
      meta: { timestamp: new Date().toISOString(), version: "v1.0" },
    } as never);

    mockedApi.getAcademicSchedules.mockResolvedValue({
      data: [
        { id: "s1", dayOfWeek: 1, subjectName: "Algoritma", creditHours: 3, isPracticum: false },
        { id: "s2", dayOfWeek: 2, subjectName: "Basis Data", creditHours: 3, isPracticum: true },
      ],
      meta: { timestamp: new Date().toISOString(), version: "v1.0" },
    } as never);
  });

  it("menjalankan alur chat normal dan menampilkan disclaimer non-diagnostik", async () => {
    mockedApi.generateAiCoachInsight.mockResolvedValue({
      data: {
        id: "insight-1",
        diagnosisSummary: "Kamu sudah duduk cukup lama di depan laptop.",
        isotemporalActionPlan: "Berdiri dan berjalan santai selama 5 menit.",
        guidance: ["Berdiri dari kursi", "Renggangkan bahu 10 kali"],
        movementOptions: ["Jalan Santai", "Peregangan Leher"],
        escalationFlag: false,
      },
      meta: { timestamp: new Date().toISOString(), version: "v1.0" },
    } as never);

    const user = userEvent.setup();
    render(<CoachView />);

    const input = screen.getByPlaceholderText("Ceritakan yang sedang kamu rasakan...");
    await user.type(input, "Punggungku pegal habis belajar 4 jam");
    await user.click(screen.getByTitle("Kirim pesan"));

    await waitFor(() => {
      expect(mockedApi.generateAiCoachInsight).toHaveBeenCalledWith(
        expect.objectContaining({ notes: "Punggungku pegal habis belajar 4 jam" })
      );
    });

    expect((await screen.findAllByText("Punggungku pegal habis belajar 4 jam")).length).toBeGreaterThanOrEqual(1);
    expect(
      await screen.findByText(/Kamu sudah duduk cukup lama di depan laptop/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/Berdiri dari kursi/i)).toBeInTheDocument();
    expect(
      screen.getByText(/bukan alat diagnosis medis\/psikologis/i)
    ).toBeInTheDocument();
  });

  it("menampilkan rujukan Crisis Gateway (Hotline 119 / healing119.id) saat terdeteksi distres berat", async () => {
    mockedApi.generateAiCoachInsight.mockResolvedValue({
      data: {
        id: "crisis-1",
        diagnosisSummary:
          "Keselamatanmu adalah prioritas utama. Hubungi Hotline Kemenkes 119 (ekstensi 8) atau kunjungi https://healing119.id segera.",
        isotemporalActionPlan:
          "Jangan hadapi sendirian; segera hubungi layanan konseling atau orang terdekat.",
        guidance: ["Hubungi 119 ext 8 atau healing119.id", "Temui orang tepercaya sekarang"],
        escalationFlag: true,
        generationSource: "CRISIS_GATEWAY",
      },
      meta: { timestamp: new Date().toISOString(), version: "v1.0" },
    } as never);

    const user = userEvent.setup();
    render(<CoachView />);

    const input = screen.getByPlaceholderText("Ceritakan yang sedang kamu rasakan...");
    await user.type(input, "Aku capek hidup dan gak kuat lagi");
    await user.click(screen.getByTitle("Kirim pesan"));

    expect(await screen.findByText(/Hotline Kemenkes 119/i)).toBeInTheDocument();
    expect(screen.getAllByText(/healing119\.id/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Hubungi 119 ext 8 atau healing119\.id/i)).toBeInTheDocument();
  });

  it("menampilkan respons fallback kontekstual ketika server AI gagal merespons", async () => {
    mockedApi.generateAiCoachInsight.mockRejectedValue(new Error("HTTP 503 Service Unavailable"));

    const user = userEvent.setup();
    render(<CoachView />);

    await waitFor(() => {
      expect(mockedApi.getAcademicSchedules).toHaveBeenCalled();
    });

    const input = screen.getByPlaceholderText("Ceritakan yang sedang kamu rasakan...");
    await user.type(input, "Bagaimana mengatur beban kuliah dan tugas minggu ini?");
    await user.click(screen.getByTitle("Kirim pesan"));

    expect(
      await screen.findByText(/Dengan beban aktif 6 SKS \(2 mata kuliah\), strategi terbaik/i)
    ).toBeInTheDocument();
  });

  it("menampilkan pesan batas kuota ramah saat backend mengembalikan 429 RATE_LIMITED", async () => {
    const rateErr = Object.assign(
      new Error("Batas 20 pesan AI Coach per jam untuk akunmu sudah tercapai."),
      { status: 429, code: "RATE_LIMITED" }
    );
    mockedApi.generateAiCoachInsight.mockRejectedValue(rateErr);

    const user = userEvent.setup();
    render(<CoachView />);

    const input = screen.getByPlaceholderText("Ceritakan yang sedang kamu rasakan...");
    await user.type(input, "Halo coach");
    await user.click(screen.getByTitle("Kirim pesan"));

    expect(
      await screen.findByText(/Batas 20 pesan AI Coach per jam untuk akunmu sudah tercapai/i)
    ).toBeInTheDocument();
  });

  it("menyimpan dan memulihkan riwayat obrolan melalui localStorage lintas sesi", async () => {
    mockedApi.generateAiCoachInsight.mockResolvedValue({
      data: {
        id: "insight-ls",
        diagnosisSummary: "Istirahat mikro membantu menjaga fokus kuliah.",
        isotemporalActionPlan: "Ambil jeda 2 menit.",
      },
      meta: { timestamp: new Date().toISOString(), version: "v1.0" },
    } as never);

    const user = userEvent.setup();
    const { unmount } = render(<CoachView />);

    const input = screen.getByPlaceholderText("Ceritakan yang sedang kamu rasakan...");
    await user.type(input, "Pesan tersimpan untuk uji localStorage");
    await user.click(screen.getByTitle("Kirim pesan"));

    expect(await screen.findByText(/Istirahat mikro membantu menjaga fokus kuliah/i)).toBeInTheDocument();

    const savedSessionsRaw = localStorage.getItem("campusflow_coach_chat_history_v1");
    expect(savedSessionsRaw).toBeTruthy();
    const savedSessions = JSON.parse(savedSessionsRaw!);
    expect(savedSessions.length).toBeGreaterThanOrEqual(1);
    expect(savedSessions[0].messages.some((m: any) => m.text.includes("uji localStorage"))).toBe(true);

    // 1. Simulasikan pindah halaman di dalam aplikasi (tanpa page refresh) -> tetap melanjutkan obrolan aktif
    unmount();
    const { unmount: unmountAfterSwitch } = render(<CoachView />);
    expect(screen.getAllByText("Pesan tersimpan untuk uji localStorage").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Istirahat mikro membantu menjaga fokus kuliah/i)).toBeInTheDocument();

    // 2. Simulasikan page refresh (memori direset, tetapi localStorage riwayat obrolan tetap ada) -> kembali ke tampilan default
    unmountAfterSwitch();
    resetCoachChatSession();
    render(<CoachView />);
    expect(screen.queryByText(/Istirahat mikro membantu menjaga fokus kuliah/i)).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText("Ceritakan yang sedang kamu rasakan...")).toBeInTheDocument();
  });

  it("menyambungkan tombol aksi rekomendasi jalan sore ke Pedometer HP dan peregangan leher ke Vision AI", async () => {
    const onNavigateToActivity = vi.fn();
    const onNavigateToVision = vi.fn();
    const onNavigateToFocus = vi.fn();

    mockedApi.generateAiCoachInsight
      .mockResolvedValueOnce({
        data: {
          id: "insight-walk",
          diagnosisSummary: "Coba jalan sore santai 15 menit untuk meredakan penat kuliah.",
          isotemporalActionPlan: "Jalan sore 15 menit di sekitar kampus.",
        },
        meta: { timestamp: new Date().toISOString(), version: "v1.0" },
      } as never)
      .mockResolvedValueOnce({
        data: {
          id: "insight-neck",
          diagnosisSummary: "Leher terasa kaku karena menatap layar. Lakukan peregangan leher perlahan.",
          isotemporalActionPlan: "Peregangan leher samping selama 2 menit.",
        },
        meta: { timestamp: new Date().toISOString(), version: "v1.0" },
      } as never);

    const user = userEvent.setup();
    render(
      <CoachView
        onNavigateToActivity={onNavigateToActivity}
        onNavigateToVision={onNavigateToVision}
        onNavigateToFocus={onNavigateToFocus}
      />
    );

    const input = screen.getByPlaceholderText("Ceritakan yang sedang kamu rasakan...");
    await user.type(input, "Aku butuh saran jalan sore");
    await user.click(screen.getByTitle("Kirim pesan"));

    const pedometerBtn = await screen.findByRole("button", {
      name: /Buka Pedometer & Aktivitas HP/i,
    });
    await user.click(pedometerBtn);
    expect(onNavigateToActivity).toHaveBeenCalledWith(
      "pedometer",
      expect.objectContaining({
        steps: expect.any(Array),
      })
    );

    await user.type(input, "Leherku pegal habis nugas");
    await user.click(screen.getByTitle("Kirim pesan"));

    const visionBtn = await screen.findByRole("button", {
      name: /Mulai Peregangan Leher di Vision AI/i,
    });
    await user.click(visionBtn);
    expect(onNavigateToVision).toHaveBeenCalledWith("NECK_LATERAL_STRETCH");

    const headStretchRoute = inferCoachActionRoute(
      "Silakan lakukan peregangan kepala ke samping selama 2 menit untuk meredakan ketegangan."
    );
    expect(headStretchRoute?.presetStretch).toBe("NECK_LATERAL_STRETCH");
  });
});
