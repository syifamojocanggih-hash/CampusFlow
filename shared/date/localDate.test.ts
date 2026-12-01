import assert from "node:assert/strict";
import test from "node:test";
import {
  formatLocalTimeHHMM,
  getLocalDateKey,
  getLocalDayOfWeek,
  getLocalDayUtcRange,
  getNextLocalMidnightMs,
  shiftDateKey,
  toCalendarDateOnly,
  zonedWallTimeToUtcMs,
} from "./localDate.ts";

test("getLocalDateKey dengan fake timer akurat pada seluruh titik batas UTC vs WIB", (t) => {
  // Titik rawan yang ditentukan:
  const cases = [
    { label: "16:59 UTC = 23:59 WIB (masih 1 Des)", iso: "2026-12-01T16:59:00.000Z", wib: "2026-12-01", utc: "2026-12-01" },
    { label: "17:00 UTC = 00:00 WIB (tengah malam WIB -> 2 Des)", iso: "2026-12-01T17:00:00.000Z", wib: "2026-12-02", utc: "2026-12-01" },
    { label: "23:30 WIB (16:30 UTC)", iso: "2026-12-01T16:30:00.000Z", wib: "2026-12-01", utc: "2026-12-01" },
    { label: "00:30 WIB (17:30 UTC)", iso: "2026-12-01T17:30:00.000Z", wib: "2026-12-02", utc: "2026-12-01" },
    { label: "06:59 WIB (23:59 UTC)", iso: "2026-12-01T23:59:00.000Z", wib: "2026-12-02", utc: "2026-12-01" },
    { label: "07:00 WIB (00:00 UTC -> sama-sama 2 Des)", iso: "2026-12-02T00:00:00.000Z", wib: "2026-12-02", utc: "2026-12-02" },
    { label: "Pergantian bulan 31 Mar 23:59 WIB", iso: "2026-03-31T16:59:59.000Z", wib: "2026-03-31", utc: "2026-03-31" },
    { label: "Pergantian bulan 01 Apr 00:00 WIB", iso: "2026-03-31T17:00:00.000Z", wib: "2026-04-01", utc: "2026-03-31" },
    { label: "Pergantian tahun 31 Des 23:59 WIB", iso: "2026-12-31T16:59:59.000Z", wib: "2026-12-31", utc: "2026-12-31" },
    { label: "Pergantian tahun 01 Jan 00:00 WIB", iso: "2026-12-31T17:00:00.000Z", wib: "2027-01-01", utc: "2026-12-31" },
  ];

  t.mock.timers.enable({ apis: ["Date"] });
  for (const c of cases) {
    t.mock.timers.setTime(Date.parse(c.iso));
    assert.equal(getLocalDateKey(new Date(), "Asia/Jakarta"), c.wib, `WIB gagal: ${c.label}`);
    assert.equal(getLocalDateKey(new Date(), "UTC"), c.utc, `UTC gagal: ${c.label}`);
  }
});

test("shiftDateKey, getLocalDayOfWeek, toCalendarDateOnly, dan getLocalDayUtcRange konsisten", () => {
  assert.equal(shiftDateKey("2026-03-31", 1), "2026-04-01");
  assert.equal(shiftDateKey("2026-12-31", 1), "2027-01-01");
  assert.equal(shiftDateKey("2027-01-01", -1), "2026-12-31");

  // 2026-12-01T17:30:00Z = Rabu, 2 Desember 2026 pukul 00:30 WIB (ISO dow = 3)
  assert.equal(getLocalDayOfWeek("2026-12-01T17:30:00.000Z", "Asia/Jakarta"), 3);
  assert.equal(getLocalDayOfWeek("2026-12-01T17:30:00.000Z", "UTC"), 2);

  // @db.Date target untuk 00:30 WIB 2 Des 2026 harus midnight UTC 2026-12-02
  const dbDate = toCalendarDateOnly(new Date("2026-12-01T17:30:00.000Z"), "Asia/Jakarta");
  assert.equal(dbDate.toISOString(), "2026-12-02T00:00:00.000Z");

  // Rentang UTC hari lokal 2 Des 2026 WIB: [2026-12-01T17:00:00Z, 2026-12-02T17:00:00Z)
  const range = getLocalDayUtcRange("2026-12-02", "Asia/Jakarta");
  assert.equal(range.startUtc.toISOString(), "2026-12-01T17:00:00.000Z");
  assert.equal(range.endUtc.toISOString(), "2026-12-02T17:00:00.000Z");

  // Wall clock & next midnight
  const wallMs = zonedWallTimeToUtcMs("2026-12-02", 6, 45, 0, "Asia/Jakarta");
  assert.equal(new Date(wallMs).toISOString(), "2026-12-01T23:45:00.000Z");
  assert.equal(formatLocalTimeHHMM(wallMs, "Asia/Jakarta"), "06:45");

  const nextMidnight = getNextLocalMidnightMs(Date.parse("2026-12-01T16:30:00.000Z"), "Asia/Jakarta");
  assert.equal(new Date(nextMidnight).toISOString(), "2026-12-01T17:00:00.000Z");
});
