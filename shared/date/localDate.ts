export const DEFAULT_APP_TIMEZONE = "Asia/Jakarta";

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})/;

const formatterCache = new Map<string, Intl.DateTimeFormat>();
let runtimeDefaultTimeZone: string | null = null;

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Mengatur preferensi zona waktu default aktif (mis. saat profil user dimuat di frontend). */
export function setDefaultTimeZone(timeZone?: string | null): void {
  const cleaned = timeZone?.trim();
  if (!cleaned) {
    runtimeDefaultTimeZone = null;
  } else if (isValidTimeZone(cleaned)) {
    runtimeDefaultTimeZone = cleaned;
  }
  try {
    const ls = (globalThis as { localStorage?: Storage }).localStorage;
    if (ls) {
      if (cleaned && isValidTimeZone(cleaned)) {
        ls.setItem("cf_user_timezone", cleaned);
      } else if (timeZone === null) {
        ls.removeItem("cf_user_timezone");
      }
    }
  } catch {
    // Abaikan di environment non-DOM
  }
}

function getFormatter(timeZone: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const cacheKey = `${timeZone}:${JSON.stringify(options)}`;
  let fmt = formatterCache.get(cacheKey);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      ...options,
    });
    formatterCache.set(cacheKey, fmt);
  }
  return fmt;
}

/**
 * Mengembalikan zona waktu IANA yang valid.
 * Urutan prioritas: argumen eksplisit -> profil/runtime user -> env (APP_TIMEZONE / VITE_APP_TIMEZONE) -> Asia/Jakarta.
 */
export function resolveTimeZone(timeZone?: string | null): string {
  let storedTz: string | null = null;
  try {
    storedTz = (globalThis as { localStorage?: Storage }).localStorage?.getItem("cf_user_timezone") ?? null;
  } catch {
    storedTz = null;
  }

  const envTz =
    typeof globalThis !== "undefined" &&
    typeof (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ===
      "object"
      ? (globalThis as { process: { env: Record<string, string | undefined> } }).process.env
          .APP_TIMEZONE ||
        (globalThis as { process: { env: Record<string, string | undefined> } }).process.env
          .VITE_APP_TIMEZONE
      : undefined;

  const candidate =
    (timeZone ?? runtimeDefaultTimeZone ?? storedTz ?? envTz ?? DEFAULT_APP_TIMEZONE).trim() ||
    DEFAULT_APP_TIMEZONE;
  try {
    getFormatter(candidate, { year: "numeric" });
    return candidate;
  } catch {
    return DEFAULT_APP_TIMEZONE;
  }
}

export interface ZonedDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekdayIndexSun0: number; // 0 = Minggu ... 6 = Sabtu
  isoDayOfWeek: number; // 1 = Senin ... 7 = Minggu
}

const WEEKDAY_SUN0: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function toValidDate(input: Date | string | number = new Date()): Date {
  if (input instanceof Date) {
    return Number.isNaN(input.getTime()) ? new Date() : input;
  }
  const parsed = new Date(input);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

/**
 * Memecah instant `Date` ke komponen kalender dan jam pada `timeZone` target
 * menggunakan `Intl.DateTimeFormat` tanpa bergantung pada `TZ` sistem OS/browser.
 */
export function getZonedDateParts(
  input: Date | string | number = new Date(),
  timeZone?: string | null
): ZonedDateParts {
  const tz = resolveTimeZone(timeZone);
  const date = toValidDate(input);
  const parts = getFormatter(tz, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    weekday: "short",
    hourCycle: "h23",
  }).formatToParts(date);

  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== "literal") {
      map[part.type] = part.value;
    }
  }

  const rawHour = Number(map.hour ?? "0");
  const hour = rawHour === 24 ? 0 : rawHour;
  const weekdayIndexSun0 = WEEKDAY_SUN0[map.weekday ?? "Mon"] ?? 1;
  const isoDayOfWeek = weekdayIndexSun0 === 0 ? 7 : weekdayIndexSun0;

  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour,
    minute: Number(map.minute ?? "0"),
    second: Number(map.second ?? "0"),
    weekdayIndexSun0,
    isoDayOfWeek,
  };
}

/**
 * Mengembalikan kunci tanggal lokal `YYYY-MM-DD` berdasarkan `timeZone` (default `Asia/Jakarta`).
 * Jika `input` sudah berbentuk string tanggal kalender murni (`YYYY-MM-DD`), nilainya langsung dinormalisasi.
 */
export function getLocalDateKey(
  input: Date | string | number = new Date(),
  timeZone?: string | null
): string {
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed;
    }
  }
  const p = getZonedDateParts(input, timeZone);
  return `${String(p.year).padStart(4, "0")}-${String(p.month).padStart(2, "0")}-${String(
    p.day
  ).padStart(2, "0")}`;
}

/**
 * Mengekstrak kunci tanggal kalender `YYYY-MM-DD` dari nilai kolom `@db.Date` Prisma/MySQL
 * (yang selalu dikembalikan pada midnight UTC) maupun input tanggal biasa.
 */
export function formatCalendarDateKey(
  input: Date | string,
  timeZone?: string | null
): string {
  if (typeof input === "string") {
    const match = input.trim().match(DATE_ONLY_REGEX);
    if (match && (/^\d{4}-\d{2}-\d{2}$/.test(input.trim()) || input.includes("T00:00:00"))) {
      return `${match[1]}-${match[2]}-${match[3]}`;
    }
    return getLocalDateKey(input, timeZone);
  }
  return input.toISOString().slice(0, 10);
}

/**
 * Mengonversi tanggal atau instant menjadi objek `Date` midnight UTC (`YYYY-MM-DDT00:00:00.000Z`)
 * yang merepresentasikan tanggal kalender lokal user untuk penyimpanan aman ke kolom MySQL `@db.Date`.
 */
export function toCalendarDateOnly(
  input: Date | string | number = new Date(),
  timeZone?: string | null
): Date {
  if (typeof input === "string") {
    const match = input.trim().match(DATE_ONLY_REGEX);
    if (match && (/^\d{4}-\d{2}-\d{2}$/.test(input.trim()) || input.includes("T00:00:00"))) {
      return new Date(`${match[1]}-${match[2]}-${match[3]}T00:00:00.000Z`);
    }
  }
  const dateKey = getLocalDateKey(input, timeZone);
  return new Date(`${dateKey}T00:00:00.000Z`);
}

/** Menggeser string `YYYY-MM-DD` sebanyak `deltaDays` hari kalender (aman lintas bulan & tahun). */
export function shiftDateKey(dateKey: string, deltaDays: number): string {
  const match = dateKey.trim().match(DATE_ONLY_REGEX);
  const base = match
    ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + deltaDays)
    : Date.now() + deltaDays * MS_PER_DAY;
  return new Date(base).toISOString().slice(0, 10);
}

/** Mengembalikan nomor hari ISO lokal (1 = Senin .. 7 = Minggu) pada `timeZone`. */
export function getLocalDayOfWeek(
  input: Date | string | number = new Date(),
  timeZone?: string | null
): number {
  if (typeof input === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.trim())) {
    const d = new Date(`${input.trim()}T12:00:00.000Z`);
    return getZonedDateParts(d, "UTC").isoDayOfWeek;
  }
  return getZonedDateParts(input, timeZone).isoDayOfWeek;
}

/**
 * Mengonversi wall-clock (`YYYY-MM-DD` + `hour:minute:second`) pada `timeZone`
 * ke timestamp epoch UTC (milidetik) tanpa ketergantungan pada `TZ` sistem OS.
 */
export function zonedWallTimeToUtcMs(
  dateKey: string,
  hour: number,
  minute: number,
  second = 0,
  timeZone?: string | null
): number {
  const tz = resolveTimeZone(timeZone);
  const match = dateKey.trim().match(DATE_ONLY_REGEX);
  if (!match) {
    return Date.now();
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const targetUtcAsWall = Date.UTC(year, month - 1, day, hour, minute, second);

  const measureOffset = (utcMs: number): number => {
    const zp = getZonedDateParts(utcMs, tz);
    const zonedAsUtc = Date.UTC(zp.year, zp.month - 1, zp.day, zp.hour, zp.minute, zp.second);
    return zonedAsUtc - utcMs;
  };

  const firstOffset = measureOffset(targetUtcAsWall);
  const candidate = targetUtcAsWall - firstOffset;
  const secondOffset = measureOffset(candidate);
  return targetUtcAsWall - secondOffset;
}

/**
 * Mengembalikan batas awal dan akhir UTC `[startUtc, endUtc)` untuk satu hari kalender lokal user,
 * dipakai untuk query kolom `DateTime` (`startTime`, `createdAt`, dll.) di database.
 */
export function getLocalDayUtcRange(
  dateOrKey: Date | string | number = new Date(),
  timeZone?: string | null
): { dateKey: string; startUtc: Date; endUtc: Date } {
  const tz = resolveTimeZone(timeZone);
  const dateKey =
    typeof dateOrKey === "string" && DATE_ONLY_REGEX.test(dateOrKey.trim())
      ? dateOrKey.trim().slice(0, 10)
      : getLocalDateKey(dateOrKey, tz);
  const nextDateKey = shiftDateKey(dateKey, 1);
  return {
    dateKey,
    startUtc: new Date(zonedWallTimeToUtcMs(dateKey, 0, 0, 0, tz)),
    endUtc: new Date(zonedWallTimeToUtcMs(nextDateKey, 0, 0, 0, tz)),
  };
}

/** Format jam `HH:mm` dalam `timeZone`. */
export function formatLocalTimeHHMM(
  input: Date | string | number = new Date(),
  timeZone?: string | null
): string {
  const p = getZonedDateParts(input, timeZone);
  return `${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`;
}

/** Mengembalikan timestamp epoch (ms) untuk tengah malam berikutnya (00:00 besok) pada `timeZone`. */
export function getNextLocalMidnightMs(
  now: Date | number = Date.now(),
  timeZone?: string | null
): number {
  const tz = resolveTimeZone(timeZone);
  const todayKey = getLocalDateKey(now, tz);
  const tomorrowKey = shiftDateKey(todayKey, 1);
  return zonedWallTimeToUtcMs(tomorrowKey, 0, 0, 0, tz);
}
