import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TriadDashboard } from "./TriadDashboard";
import { api } from "@/lib/api";
import { calculateBurnoutRiskIndex } from "@/utils/burnoutCalculator";

vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="mock-recharts-container">{children}</div>
  ),
  AreaChart: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Area: () => null,
  XAxis: () => null,
  YAxis: () => null,
  Tooltip: () => null,
}));

vi.mock("@/lib/api", () => ({
  api: {
    getAcademicSchedules: vi.fn(),
    getTodayActiveBreaks: vi.fn(),
    getBurnoutHistory: vi.fn(),
    calculateBurnout: vi.fn(),
    uploadKrsPdfPreview: vi.fn(),
    confirmAcademicSchedules: vi.fn(),
    createAcademicSchedule: vi.fn(),
    deleteAcademicSchedule: vi.fn(),
  },
}));

vi.mock("@/utils/screenTimeTracker", () => ({
  useOsScreenTime: vi.fn(() => ({
    totalHours: 6.0,
    totalMinutes: 360,
    sessionsCount: 1,
    isTracking: false,
  })),
}));

vi.mock("@/utils/autoSleepTracker", () => ({
  autoSleepTracker: {
    overrideSleepHours: vi.fn(),
    overrideBedWakeWindow: vi.fn(),
  },
  useAutoSleep: vi.fn(() => ({
    sleepHours: 7.5,
    bedTime: "23:00",
    wakeTime: "06:30",
    sleepQualityScore: 4,
    sleepLatencyMins: 15,
    clinicalStatus: "OPTIMAL",
    source: "SMART_BASELINE",
    confidence: "HIGH",
    recoveryPoints: 37.5,
  })),
  getSleepSourceLabel: vi.fn(() => "Smart Baseline"),
  getSleepClinicalMeta: vi.fn(() => ({
    label: "Optimal",
    color: "#4E8B57",
    bgClass: "bg-[#E7EEE2]",
    textClass: "text-[#1E2E24]",
  })),
}));

vi.mock("@/utils/burnoutCalculator", () => ({
  calculateBurnoutRiskIndex: vi.fn(),
}));

const mockedApi = vi.mocked(api);
const mockedCalcBurnout = vi.mocked(calculateBurnoutRiskIndex);

describe("TriadDashboard — Zona Warna Burnout & Smart Academic Planner", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();

    mockedApi.getAcademicSchedules.mockResolvedValue({
      data: [],
      meta: { timestamp: new Date().toISOString(), version: "v1.0" },
    } as never);
    mockedApi.getTodayActiveBreaks.mockResolvedValue({
      data: { verifiedCount: 0, sessions: [] },
      meta: { timestamp: new Date().toISOString(), version: "v1.0" },
    } as never);
    mockedApi.getBurnoutHistory.mockResolvedValue({
      data: { days: 14, count: 0, items: [] },
      meta: { timestamp: new Date().toISOString(), version: "v1.0" },
    } as never);
    mockedApi.calculateBurnout.mockResolvedValue({
      data: { burnoutIndex: 30, status: "LOW" },
      meta: { timestamp: new Date().toISOString(), version: "v1.0" },
    } as never);
  });

  it.each([
    {
      score: 39,
      status: "LOW" as const,
      expectedDesc: /berada di zona aman/i,
      expectedRingColor: "#4E8B57",
      expectedBgToken: "from-[#E7EEE2]",
    },
    {
      score: 40,
      status: "MODERATE" as const,
      expectedDesc: /Beban belajar mulai mendominasi/i,
      expectedRingColor: "#D98A1C",
      expectedBgToken: "from-[#EFECE0]",
    },
    {
      score: 75,
      status: "MODERATE" as const,
      expectedDesc: /Beban belajar mulai mendominasi/i,
      expectedRingColor: "#D98A1C",
      expectedBgToken: "from-[#EFECE0]",
    },
    {
      score: 76,
      status: "HIGH" as const,
      expectedDesc: /Kelelahan kognitif kritis/i,
      expectedRingColor: "#DC2626",
      expectedBgToken: "from-[#F1E6E3]",
    },
  ])(
    "merender zona warna dan label tepat pada batas skor $score ($status)",
    ({ score, status, expectedDesc, expectedRingColor, expectedBgToken }) => {
      mockedCalcBurnout.mockReturnValue({
        academicLoadScore: 6,
        screenFatigueScore: 0,
        recoveryScore: 40,
        burnoutIndex: score,
        status,
        floorApplied: false,
        floorReason: null,
      });

      const { container } = render(
        <TriadDashboard onStartPanicRelief={vi.fn()} onNavigateToFocus={vi.fn()} />
      );

      expect(screen.getByText(String(score))).toBeInTheDocument();
      expect(screen.getByText(expectedDesc)).toBeInTheDocument();

      const heroCard = container.querySelector('div[class*="rounded-[1.75rem]"]');
      expect(heroCard).not.toBeNull();
      expect(heroCard?.className).toContain(expectedBgToken);

      const ringCircle = container.querySelector(`circle[stroke="${expectedRingColor}"]`);
      expect(ringCircle).not.toBeNull();
      const ringIndicatorDot = container.querySelector(`circle[fill="${expectedRingColor}"]`);
      expect(ringIndicatorDot).not.toBeNull();
    }
  );

  it("menampilkan alasan safety floor secara sederhana saat floorApplied aktif", () => {
    mockedCalcBurnout.mockReturnValue({
      academicLoadScore: 2,
      screenFatigueScore: 0,
      recoveryScore: 47.5,
      burnoutIndex: 40,
      status: "MODERATE",
      floorApplied: true,
      floorReason: "Zona dinaikkan karena tidur < 4 jam",
    });

    render(<TriadDashboard onStartPanicRelief={vi.fn()} onNavigateToFocus={vi.fn()} />);

    const banner = screen.getByTestId("safety-floor-banner");
    expect(banner).toHaveTextContent("Zona dinaikkan karena tidur < 4 jam");
  });

  it("menjalankan alur Smart Academic Planner: Upload PDF (Preview) -> Koreksi Item -> Confirm Simpan", async () => {
    mockedCalcBurnout.mockReturnValue({
      academicLoadScore: 0,
      screenFatigueScore: 0,
      recoveryScore: 40,
      burnoutIndex: 12,
      status: "LOW",
      floorApplied: false,
      floorReason: null,
    });

    mockedApi.uploadKrsPdfPreview.mockResolvedValue({
      data: {
        source: "GEMINI_API",
        items: [
          {
            day_of_week: "Senin",
            subject_name: "Kecerdasan Buatan",
            credit_hours: 3,
            class_type: "teori",
            start_time: "08:00",
            end_time: "10:30",
            is_exam_week: false,
          },
          {
            day_of_week: "Selasa",
            subject_name: "Mata Kuliah Salah",
            credit_hours: 2,
            class_type: "teori",
            start_time: "13:00",
            end_time: "14:40",
            is_exam_week: false,
          },
        ],
      },
      meta: { timestamp: new Date().toISOString(), version: "v1.0" },
    } as never);

    mockedApi.confirmAcademicSchedules.mockResolvedValue({
      data: { savedCount: 1, updatedBurnout: { burnoutIndex: 25 } },
      meta: { timestamp: new Date().toISOString(), version: "v1.0" },
    } as never);

    mockedApi.getAcademicSchedules
      .mockResolvedValueOnce({
        data: [],
        meta: { timestamp: new Date().toISOString(), version: "v1.0" },
      } as never)
      .mockResolvedValueOnce({
        data: [
          {
            id: "sch-new-1",
            dayOfWeek: 1,
            subjectName: "Kecerdasan Buatan Lanjut",
            creditHours: 4,
            isPracticum: true,
          },
        ],
        meta: { timestamp: new Date().toISOString(), version: "v1.0" },
      } as never);

    const user = userEvent.setup();
    const { container } = render(
      <TriadDashboard onStartPanicRelief={vi.fn()} onNavigateToFocus={vi.fn()} />
    );

    // Buka modal Smart Academic Planner
    await user.click(screen.getByRole("button", { name: /Tambah \/ Edit KRS/i }));
    expect(screen.getByText("Smart Academic Planner")).toBeInTheDocument();

    // 1. PREVIEW: unggah file PDF KRS
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).not.toBeNull();
    const pdfFile = new File(["%PDF-1.4\n1 0 obj"], "krs_semester5.pdf", {
      type: "application/pdf",
    });
    await user.upload(fileInput, pdfFile);

    await waitFor(() => {
      expect(mockedApi.uploadKrsPdfPreview).toHaveBeenCalledWith(pdfFile);
    });
    expect(await screen.findByText(/2 Mata Kuliah Berhasil Diekstrak/i)).toBeInTheDocument();
    expect(screen.getByText(/Google Gemini AI OCR/i)).toBeInTheDocument();

    // 2. KOREKSI: hapus item kedua ("Mata Kuliah Salah"), lalu ubah nama, SKS, dan tipe item pertama
    const deleteButtons = screen.getAllByTitle("Hapus baris ini");
    await user.click(deleteButtons[1]);
    expect(screen.getByText(/1 Mata Kuliah Berhasil Diekstrak/i)).toBeInTheDocument();

    const nameInput = screen.getByPlaceholderText("Nama Mata Kuliah") as HTMLInputElement;
    await user.clear(nameInput);
    await user.type(nameInput, "Kecerdasan Buatan Lanjut");

    const selects = container.querySelectorAll("select");
    // select[0] = hari, select[1] = SKS, select[2] = class_type
    fireEvent.change(selects[1], { target: { value: "4" } });
    fireEvent.change(selects[2], { target: { value: "praktikum" } });

    // 3. CONFIRM: simpan jadwal hasil koreksi ke backend
    const confirmBtn = screen.getByRole("button", { name: /Simpan 1 Mata Kuliah/i });
    await user.click(confirmBtn);

    await waitFor(() => {
      expect(mockedApi.confirmAcademicSchedules).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            subject_name: "Kecerdasan Buatan Lanjut",
            credit_hours: 4,
            class_type: "praktikum",
          }),
        ],
        true
      );
    });
  });
});
