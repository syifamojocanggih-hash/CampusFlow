import assert from "node:assert/strict";
import test from "node:test";
import { zonedWallTimeToUtcMs } from "../../../shared/date/localDate.ts";
import {
  computeDailyScreenTimeFromOsEvents,
  computeScreenTimeFromOsEvents,
  estimateOvernightSleepFromOsEvents,
  mapWindowsEventToTransition,
  parseMacOsPmsetLog,
  type RawOsPowerEvent,
} from "./osEventLogParser.ts";

const TZ = "Asia/Jakarta";

function atLocal(dateKey: string, hour: number, minute: number, second = 0): number {
  return zonedWallTimeToUtcMs(dateKey, hour, minute, second, TZ);
}

test("mapWindowsEventToTransition maps Windows System Event Log ON/OFF transitions cleanly", () => {
  assert.deepEqual(mapWindowsEventToTransition("Microsoft-Windows-Kernel-General", 12), {
    kind: "ON",
    source: "OS Boot",
  });
  assert.deepEqual(mapWindowsEventToTransition("Microsoft-Windows-Kernel-General", 13), {
    kind: "OFF",
    source: "OS Shutdown",
  });
  assert.deepEqual(mapWindowsEventToTransition("Microsoft-Windows-Power-Troubleshooter", 1), {
    kind: "ON",
    source: "Bangun dari Sleep",
  });
  assert.deepEqual(mapWindowsEventToTransition("Microsoft-Windows-Kernel-Power", 42), {
    kind: "OFF",
    source: "Masuk Mode Sleep",
  });
  assert.equal(mapWindowsEventToTransition("Microsoft-Windows-Unknown", 99), null);
});

test("parseMacOsPmsetLog parses Wake/Start/Sleep/Shutdown and ignores DarkWake Maintenance Sleep", () => {
  const sample = [
    "2026-04-09 22:30:00 +0700 Sleep               Entering Sleep state due to 'Clamshell Sleep': Using BATT",
    "2026-04-10 02:15:00 +0700 DarkWake            DarkWake from Deep Idle [CDNPB]",
    "2026-04-10 02:16:00 +0700 Sleep               Entering Sleep state due to 'Maintenance Sleep'",
    "2026-04-10 06:45:00 +0700 Wake                Wake from Deep Idle [CDNVA] : due to EC.LidOpen/Lid Open",
    "2026-04-10 09:00:00 +0700 Shutdown            Shutdown cause 5",
  ].join("\n");

  const parsed = parseMacOsPmsetLog(sample);
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0]?.kind, "OFF");
  assert.equal(parsed[0]?.source, "Masuk Mode Sleep");
  assert.equal(parsed[1]?.kind, "ON");
  assert.equal(parsed[1]?.source, "Bangun dari Sleep");
  assert.equal(parsed[2]?.kind, "OFF");
  assert.equal(parsed[2]?.source, "OS Shutdown");
});

test("computeDailyScreenTimeFromOsEvents splits multi-day closed sessions cleanly across midnight", () => {
  const events: RawOsPowerEvent[] = [
    // Hari ke-5 (2026-04-08): 09:00 - 11:00 (2 jam = 7200s)
    { timestampMs: atLocal("2026-04-08", 9, 0), kind: "ON", source: "OS Boot" },
    { timestampMs: atLocal("2026-04-08", 11, 0), kind: "OFF", source: "Masuk Mode Sleep" },
    // Lintas tengah malam: 2026-04-09 22:30 -> 2026-04-10 01:30 (1.5j kemarin + 1.5j hari ini)
    { timestampMs: atLocal("2026-04-09", 22, 30), kind: "ON", source: "Bangun dari Sleep" },
    { timestampMs: atLocal("2026-04-10", 1, 30), kind: "OFF", source: "OS Shutdown" },
    // Sesi hari ini yang masih aktif: 08:00 -> nowMs 09:30 (1.5j = 5400s)
    { timestampMs: atLocal("2026-04-10", 8, 0), kind: "ON", source: "OS Boot" },
  ];

  const nowMs = atLocal("2026-04-10", 9, 30);
  const { dailySummaries } = computeDailyScreenTimeFromOsEvents(events, {
    nowMs,
    days: 7,
    timeZone: TZ,
  });

  assert.equal(dailySummaries.length, 7);

  const dayApr08 = dailySummaries.find((d) => d.dateKey === "2026-04-08");
  const dayApr09 = dailySummaries.find((d) => d.dateKey === "2026-04-09");
  const dayApr10 = dailySummaries.find((d) => d.dateKey === "2026-04-10");

  assert.equal(dayApr08?.totalActiveSeconds, 7200);
  assert.equal(dayApr08?.sessions.length, 1);

  assert.equal(dayApr09?.totalActiveSeconds, 5400);
  assert.equal(dayApr09?.sessions[0]?.startLabel, "22:30");
  assert.equal(dayApr09?.sessions[0]?.endLabel, "24:00");

  // 00:00-01:30 (5400s) + 08:00-09:30 (5400s) = 10800s (180 menit)
  assert.equal(dayApr10?.totalActiveSeconds, 10800);
  assert.equal(dayApr10?.totalActiveMinutes, 180);
  assert.equal(dayApr10?.sessions.length, 2);
  assert.equal(dayApr10?.sessions[0]?.startLabel, "00:00");
  assert.equal(dayApr10?.sessions[0]?.endLabel, "01:30");
  assert.equal(dayApr10?.sessions[1]?.endIso, null);
  assert.equal(dayApr10?.sessions[1]?.endLabel, "Aktif");
});

test("unclosed overnight session without OFF event never inflates today screen time", () => {
  const events: RawOsPowerEvent[] = [
    // Laptop dinyalakan kemarin pukul 22:00 dan TIDAK ada event OFF semalaman
    { timestampMs: atLocal("2026-04-09", 22, 0), kind: "ON", source: "OS Boot" },
  ];

  const nowMs = atLocal("2026-04-10", 9, 0);
  const todayStartMs = atLocal("2026-04-10", 0, 0);

  const todayOnly = computeScreenTimeFromOsEvents(events, nowMs, todayStartMs, TZ);
  assert.equal(todayOnly.historyActiveSeconds, 0);
  assert.equal(todayOnly.sessionsToday.length, 0);

  const { dailySummaries } = computeDailyScreenTimeFromOsEvents(events, {
    nowMs,
    days: 7,
    timeZone: TZ,
  });

  const yesterday = dailySummaries.find((d) => d.dateKey === "2026-04-09");
  const today = dailySummaries.find((d) => d.dateKey === "2026-04-10");

  // Kemarin dibatasi maksimal hingga tengah malam (2 jam = 7200s), hari ini tetap 0 detik
  assert.equal(yesterday?.totalActiveSeconds, 7200);
  assert.equal(today?.totalActiveSeconds, 0);
  assert.equal(today?.sessions.length, 0);
});

test("estimateOvernightSleepFromOsEvents computes overnight OFF -> ON gap accurately", () => {
  const events: RawOsPowerEvent[] = [
    { timestampMs: atLocal("2026-04-09", 21, 0), kind: "OFF", source: "Masuk Mode Sleep" },
    { timestampMs: atLocal("2026-04-09", 22, 0), kind: "ON", source: "Bangun dari Sleep" },
    { timestampMs: atLocal("2026-04-09", 23, 15), kind: "OFF", source: "Masuk Mode Sleep" },
    { timestampMs: atLocal("2026-04-10", 6, 45), kind: "ON", source: "Bangun dari Sleep" },
  ];

  const estimate = estimateOvernightSleepFromOsEvents(events, {
    nowMs: atLocal("2026-04-10", 8, 0),
    timeZone: TZ,
    todayKey: "2026-04-10",
  });

  assert.ok(estimate);
  assert.equal(estimate.dateKey, "2026-04-10");
  assert.equal(estimate.bedTime, "23:15");
  assert.equal(estimate.wakeTime, "06:45");
  assert.equal(estimate.rawGapHours, 7.5);
  assert.equal(estimate.estimatedSleepHours, 7.5);
  assert.equal(estimate.confidence, "HIGH");
  assert.equal(estimate.source, "OS_POWER_LOG");
});

test("estimateOvernightSleepFromOsEvents handles early morning OFF and rejects missing or implausible gaps", () => {
  // OFF dini hari 01:00 -> ON 07:30 => 6.5 jam
  const lateSleeper = estimateOvernightSleepFromOsEvents(
    [
      { timestampMs: atLocal("2026-04-10", 1, 0), kind: "OFF", source: "User Logoff / Sleep" },
      { timestampMs: atLocal("2026-04-10", 7, 30), kind: "ON", source: "User Logon" },
    ],
    { nowMs: atLocal("2026-04-10", 9, 0), timeZone: TZ, todayKey: "2026-04-10" }
  );
  assert.ok(lateSleeper);
  assert.equal(lateSleeper.estimatedSleepHours, 6.5);
  assert.equal(lateSleeper.confidence, "MEDIUM");

  // Edge case tanpa event OFF malam -> null
  const noOff = estimateOvernightSleepFromOsEvents(
    [{ timestampMs: atLocal("2026-04-10", 7, 0), kind: "ON", source: "OS Boot" }],
    { nowMs: atLocal("2026-04-10", 9, 0), timeZone: TZ, todayKey: "2026-04-10" }
  );
  assert.equal(noOff, null);

  // Jeda terlalu singkat (< 2 jam) -> null
  const tooShort = estimateOvernightSleepFromOsEvents(
    [
      { timestampMs: atLocal("2026-04-10", 4, 30), kind: "OFF", source: "Masuk Mode Sleep" },
      { timestampMs: atLocal("2026-04-10", 5, 45), kind: "ON", source: "Bangun dari Sleep" },
    ],
    { nowMs: atLocal("2026-04-10", 9, 0), timeZone: TZ, todayKey: "2026-04-10" }
  );
  assert.equal(tooShort, null);

  // Jeda melebihi batas wajar (> 14 jam) -> null
  const tooLong = estimateOvernightSleepFromOsEvents(
    [
      { timestampMs: atLocal("2026-04-09", 19, 30), kind: "OFF", source: "OS Shutdown" },
      { timestampMs: atLocal("2026-04-10", 11, 0), kind: "ON", source: "OS Boot" },
    ],
    { nowMs: atLocal("2026-04-10", 12, 0), timeZone: TZ, todayKey: "2026-04-10" }
  );
  assert.equal(tooLong, null);
});
