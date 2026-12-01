import { expect, test, type Page } from "@playwright/test";
import { getLocalDateKey, getLocalDayOfWeek } from "../shared/date/localDate.ts";

function createStatefulApiMock(page: Page) {
  let verifiedCount = 0;
  let sleepHours = 7.5;
  let xpPoints = 100;
  const schedules = [
    {
      id: "sched-e2e-1",
      dayOfWeek: getLocalDayOfWeek(),
      subjectName: "Rekayasa Perangkat Lunak",
      creditHours: 4,
      isPracticum: true,
      isExamWeek: true,
      classType: "praktikum",
      startTime: "08:00",
      endTime: "10:30",
    },
  ];

  const user = {
    id: "e2e-demo-user",
    name: "Tiara Demo E2E",
    nim: "4.33.24.0.01",
    email: "demo@campusflow.id",
    department: "Teknik Informatika",
    weeklyMetsTarget: 1500,
    targetRecoveryScore: 80,
    currentStreakDays: 3,
    xpPoints,
    postureBaselineJson: null,
  };

  const ok = (data: unknown) =>
    JSON.stringify({
      data,
      meta: { timestamp: new Date().toISOString(), version: "v1.0" },
    });

  return page.route("**/api/v1/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname.replace(/^\/api\/v1/, "");
    const method = req.method();

    if (pathname === "/auth/demo" && method === "POST") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: ok({ token: "e2e-real-jwt-token", user }),
      });
    }

    if (pathname === "/users/me" && method === "GET") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: ok({ ...user, xpPoints }),
      });
    }

    if ((pathname === "/academic-schedule" || pathname === "/schedule") && method === "GET") {
      return route.fulfill({ status: 200, contentType: "application/json", body: ok(schedules) });
    }

    if (pathname === "/active-break/today" && method === "GET") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: ok({
          verifiedCount,
          totalRecoveryPoints: verifiedCount * 10,
          items: [],
        }),
      });
    }

    if (pathname === "/active-break/verify" && method === "POST") {
      verifiedCount += 1;
      xpPoints += 15;
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: ok({
          verifiedCount,
          xpAwarded: 15,
          recoveryPointsAdded: 10,
          updatedBurnout: {
            verifiedBreakCount: verifiedCount,
            burnoutIndex: Math.max(0, 42 - verifiedCount * 8),
          },
        }),
      });
    }

    if (pathname === "/wellbeing/daily" && method === "POST") {
      const body = req.postDataJSON() as { sleepHours?: number };
      if (typeof body?.sleepHours === "number") {
        sleepHours = body.sleepHours;
      }
      return route.fulfill({ status: 201, contentType: "application/json", body: ok({ saved: true }) });
    }

    if (pathname === "/wellbeing/auto-sleep" && (method === "GET" || method === "POST")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: ok({
          logDate: getLocalDateKey(),
          sleepHours,
          sleepQualityScore: 4,
          bedTime: "23:30",
          wakeTime: "06:30",
          sleepLatencyMins: 15,
          clinicalStatus: sleepHours < 7 ? "DEFICIT_WARNING" : "OPTIMAL",
          source: "MANUAL_OVERRIDE",
          confidence: "MANUAL",
          recoveryPoints: Math.min(40, Math.round((sleepHours / 8) * 40)),
          isConfirmed: true,
        }),
      });
    }

    if (pathname === "/burnout/history" && method === "GET") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: ok({ days: 14, count: 0, items: [] }),
      });
    }

    if (pathname === "/burnout/calculate-today" && method === "POST") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: ok({
          burnoutIndex: Math.max(0, 40 - verifiedCount * 8),
          verifiedBreakCount: verifiedCount,
          status: "LOW",
        }),
      });
    }

    if (pathname === "/notifications" && method === "GET") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: ok({ unreadCount: 0, items: [] }),
      });
    }

    if (pathname.startsWith("/os-lock/")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: ok({ isLocked: false, isArmed: false, remainingSeconds: null }),
      });
    }

    if (pathname === "/dashboard/daily-summary" || pathname === "/dashboard/triad") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: ok({
          user: { name: user.name },
          activeBreaks: { verifiedCount },
          activity: { mvpaMinutes: 20, steps: 2000 },
          burnout: { totalScreenTimeMins: 120 },
          today: { triadPillarsMet: 2 },
        }),
      });
    }

    return route.fulfill({ status: 200, contentType: "application/json", body: ok({}) });
  });
}

test.describe("CampusFlow E2E Alur Utama", () => {
  test("Alur lengkap: Login Demo -> Check-in Harian -> Active Break (kamera dimock) -> Skor Burnout berubah", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      (window as unknown as Record<string, unknown>).__getUserMediaAttempts = 0;
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: {
          getUserMedia: async () => {
            (window as unknown as Record<string, number>).__getUserMediaAttempts += 1;
            throw new DOMException("Mock camera hardware unavailable", "NotFoundError");
          },
        },
      });
    });

    await createStatefulApiMock(page);
    await page.goto("/");

    // 1. Login Demo via LandingPage -> AuthModal
    await page.getByRole("button", { name: /Masuk/i }).first().click();
    await page.getByRole("button", { name: /Masuk Cepat \(Akun Demo Mahasiswa\)/i }).click();

    await expect(page.getByRole("heading", { name: "Burnout Risk Index", exact: true })).toBeVisible();
    const scoreLocator = page.locator(".sensor-num").first();
    const initialScore = Number(await scoreLocator.innerText());

    // 2. Navigasi ke Aktivitas & Check-in -> Kuis Evaluasi Diri -> ubah tidur menjadi 4 jam -> Submit Check-in
    await page.getByRole("button", { name: /Aktivitas & Check-in/i }).first().click();
    await page.getByRole("button", { name: /Kuis Evaluasi Diri/i }).click();

    const sleepInput = page.getByLabel("Ketik durasi tidur dalam jam");
    await sleepInput.fill("4");
    await sleepInput.blur();

    await page.getByRole("button", { name: /Simpan & Analisis Rekomendasi AI Coach/i }).click();
    await expect(page.getByText("Check-in Berhasil Disimpan!")).toBeVisible();

    // Kembali ke Dashboard -> cek skor meningkat akibat defisit tidur
    await page.getByRole("button", { name: /Dashboard/i }).first().click();
    await expect(page.getByRole("heading", { name: "Burnout Risk Index", exact: true })).toBeVisible();
    const scoreAfterCheckin = Number(await scoreLocator.innerText());
    expect(scoreAfterCheckin).toBeGreaterThan(initialScore);

    // 3. Jalankan Active Break (kamera dimock -> fallback darurat -> POST /active-break/verify)
    await page.getByRole("button", { name: /Kunci Layar Sekarang/i }).click();
    await expect(page.getByText(/Akses Kamera Terkendala/i)).toBeVisible();

    const mediaAttempts = await page.evaluate(
      () => (window as unknown as Record<string, number>).__getUserMediaAttempts
    );
    expect(mediaAttempts).toBeGreaterThanOrEqual(1);

    await page
      .getByRole("button", { name: /Darurat: Buka Kunci Karena Kamera Tidak Terdeteksi/i })
      .click();

    // Kunci terbuka & Dashboard ter-update -> skor berubah turun karena Active Break terverifikasi (+10 Recovery, -8 Index)
    await expect(
      page.getByRole("button", { name: /Darurat: Buka Kunci Karena Kamera Tidak Terdeteksi/i })
    ).toBeHidden();

    // Navigasi ulang untuk memicu sinkronisasi clean state pada TriadDashboard
    await page.getByRole("button", { name: /Riwayat/i }).first().click();
    await page.getByRole("button", { name: /Dashboard/i }).first().click();

    await expect(async () => {
      const scoreAfterBreak = Number(await scoreLocator.innerText());
      expect(scoreAfterBreak).toBeLessThan(scoreAfterCheckin);
    }).toPass({ timeout: 10_000 });
  });

  test("Zero Continuous Camera E2E: stream kamera mock (real MediaStream) dihentikan otomatis saat pagehide/keluar", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      (window as unknown as Record<string, number>).__openedStreams = 0;
      (window as unknown as Record<string, number>).__stoppedTracks = 0;
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: {
          getUserMedia: async () => {
            (window as unknown as Record<string, number>).__openedStreams += 1;
            const canvas = document.createElement("canvas");
            canvas.width = 320;
            canvas.height = 240;
            const ctx = canvas.getContext("2d");
            if (ctx) {
              ctx.fillStyle = "#2F3A2E";
              ctx.fillRect(0, 0, 320, 240);
            }
            const realStream = canvas.captureStream(15);
            for (const track of realStream.getTracks()) {
              const origStop = track.stop.bind(track);
              track.stop = () => {
                (window as unknown as Record<string, number>).__stoppedTracks += 1;
                return origStop();
              };
            }
            return realStream;
          },
        },
      });
    });

    await createStatefulApiMock(page);
    await page.goto("/");

    await page.getByRole("button", { name: /Masuk/i }).first().click();
    await page.getByRole("button", { name: /Masuk Cepat \(Akun Demo Mahasiswa\)/i }).click();
    await expect(page.getByRole("heading", { name: "Burnout Risk Index", exact: true })).toBeVisible();

    await page.getByRole("button", { name: /Kunci Layar Sekarang/i }).click();
    await expect(page.getByText("Kunci Layar Level OS Aktif")).toBeVisible();

    await expect(async () => {
      const opened = await page.evaluate(
        () => (window as unknown as Record<string, number>).__openedStreams
      );
      expect(opened).toBeGreaterThanOrEqual(1);
    }).toPass({ timeout: 10_000 });

    // Simulasikan penutupan halaman (pagehide) -> VisionGuard wajib menghentikan semua MediaStreamTrack
    await page.evaluate(() => {
      window.dispatchEvent(new Event("pagehide"));
    });

    await expect(async () => {
      const stopped = await page.evaluate(
        () => (window as unknown as Record<string, number>).__stoppedTracks
      );
      expect(stopped).toBeGreaterThanOrEqual(1);
    }).toPass({ timeout: 5_000 });
  });
});
