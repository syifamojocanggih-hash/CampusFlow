import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeScreenTimeFromOsEvents,
  mapWindowsEventToTransition,
} from "./osEventLogParser.ts";

describe("osEventLogParser — Riwayat Nyala Laptop dari Windows System Event Log", () => {
  it("memetakan event Windows Boot/Wake/Logon vs Sleep/Shutdown/Logoff dengan akurat", () => {
    assert.deepStrictEqual(mapWindowsEventToTransition("Microsoft-Windows-Kernel-General", 12), {
      kind: "ON",
      source: "OS Boot",
    });
    assert.deepStrictEqual(
      mapWindowsEventToTransition("Microsoft-Windows-Power-Troubleshooter", 1),
      { kind: "ON", source: "Bangun dari Sleep" }
    );
    assert.deepStrictEqual(mapWindowsEventToTransition("Microsoft-Windows-Winlogon", 7001), {
      kind: "ON",
      source: "User Logon",
    });
    assert.deepStrictEqual(mapWindowsEventToTransition("Microsoft-Windows-Kernel-Power", 42), {
      kind: "OFF",
      source: "Masuk Mode Sleep",
    });
    assert.deepStrictEqual(mapWindowsEventToTransition("Microsoft-Windows-Kernel-General", 13), {
      kind: "OFF",
      source: "OS Shutdown",
    });
    // Event ID 107 (artefak sleep transition Kernel-Power) tidak dianggap wake palsu
    assert.equal(mapWindowsEventToTransition("Microsoft-Windows-Kernel-Power", 107), null);
  });

  it("menghitung sesi nyala sebelum CampusFlow dibuka dan mengabaikan sesi sleep sebelum logon pertama", () => {
    const dayStartMs = Date.parse("2026-12-06T00:00:00+07:00");
    const nowMs = Date.parse("2026-12-06T11:45:00+07:00");

    const events = [
      // Sleep pagi sebelum bangun (tidak ada ON hari ini sebelumnya -> tidak dihitung sebagai waktu layar semalaman)
      { timestampMs: Date.parse("2026-12-06T08:46:00+07:00"), kind: "OFF" as const, source: "User Logoff / Sleep" },
      { timestampMs: Date.parse("2026-12-06T08:46:03+07:00"), kind: "OFF" as const, source: "Masuk Mode Sleep" },
      // Laptop nyala pagi jam 09:09 (Power-Troubleshooter + Winlogon 1 detik setelahnya digabung jadi 1 sesi)
      { timestampMs: Date.parse("2026-12-06T09:09:14+07:00"), kind: "ON" as const, source: "Bangun dari Sleep" },
      { timestampMs: Date.parse("2026-12-06T09:09:15+07:00"), kind: "ON" as const, source: "User Logon" },
      // Sempat sleep sebentar 10:09 -> 10:15 (6 menit tidur laptop tidak dihitung)
      { timestampMs: Date.parse("2026-12-06T10:09:14+07:00"), kind: "OFF" as const, source: "Masuk Mode Sleep" },
      { timestampMs: Date.parse("2026-12-06T10:15:00+07:00"), kind: "ON" as const, source: "Bangun dari Sleep" },
    ];

    const result = computeScreenTimeFromOsEvents(events, nowMs, dayStartMs, "Asia/Jakarta");

    // Sesi 1: 09:09:14 -> 10:09:14 = 3600 detik (60 menit)
    // Sesi 2: 10:15:00 -> 11:45:00 = 5400 detik (90 menit)
    // Total = 9000 detik (150 menit / 2.5 jam)
    assert.equal(result.sessionsToday.length, 2);
    assert.equal(result.sessionsToday[0].durationMinutes, 60);
    assert.equal(result.sessionsToday[1].durationMinutes, 90);
    assert.equal(result.sessionsToday[1].endLabel, "Aktif");
    assert.equal(result.historyActiveSeconds, 9000);
  });
});
