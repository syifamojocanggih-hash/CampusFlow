import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CheckinView } from "./CheckinView";
import { api } from "@/lib/api";

describe("CheckinView — Konsistensi Tanggal Lokal 00:00-06:59 WIB", () => {
  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  it("mengirim logDate tanggal lokal WIB (bukan UTC kemarin) saat check-in pukul 00:30 WIB dan 06:59 WIB", async () => {
    const submitSpy = vi.spyOn(api, "submitDailyWellbeing").mockResolvedValue({
      data: { saved: true },
      meta: { timestamp: new Date().toISOString(), version: "v1.0" },
    } as never);

    // 1. 00:30 WIB (2026-12-01T17:30:00.000Z)
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-01T17:30:00.000Z"));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const firstRender = render(<CheckinView />);
    await user.click(screen.getByRole("button", { name: /Simpan & Analisis Rekomendasi AI Coach/i }));
    await waitFor(() => expect(submitSpy).toHaveBeenCalledTimes(1));
    expect(submitSpy.mock.calls[0][0].logDate).toBe("2026-12-02");
    firstRender.unmount();

    // 2. 06:59 WIB (2026-12-01T23:59:00.000Z)
    vi.setSystemTime(new Date("2026-12-01T23:59:00.000Z"));
    render(<CheckinView />);
    await user.click(screen.getByRole("button", { name: /Simpan & Analisis Rekomendasi AI Coach/i }));
    await waitFor(() => expect(submitSpy).toHaveBeenCalledTimes(2));
    expect(submitSpy.mock.calls[1][0].logDate).toBe("2026-12-02");
    expect(localStorage.getItem("campusflow_last_checkin_date")).toBe("2026-12-02");
  });
});
