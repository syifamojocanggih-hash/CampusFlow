import assert from "node:assert/strict";
import type { Server } from "node:http";
import test, { after, before, describe } from "node:test";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { getLocalDateKey } from "../../../shared/date/localDate.ts";
import { createApp } from "../app.ts";
import { env } from "../config/env.ts";
import { prisma } from "../lib/prisma.ts";
import { signAuthToken } from "../middleware/auth.ts";
import { authLoginLimiter, authRegisterLimiter } from "./auth.ts";

describe("Backend QA: Zod Validation, JWT Auth, Anti-IDOR, dan Rate Limiter", () => {
  let server: Server;
  let baseUrl: string;
  let tokenA: string;
  let tokenB: string;

  const USER_A_ID = "qa-validation-user-a";
  const USER_B_ID = "qa-validation-user-b";
  const USER_A_EMAIL = "qa-user-a@campusflow.id";
  const USER_B_EMAIL = "qa-user-b@campusflow.id";

  before(async () => {
    authLoginLimiter.reset();
    authRegisterLimiter.reset();

    const passwordHash = await bcrypt.hash("ValidPass123!", 10);
    await prisma.user.upsert({
      where: { id: USER_A_ID },
      update: { email: USER_A_EMAIL, passwordHash, name: "QA User A" },
      create: {
        id: USER_A_ID,
        name: "QA User A",
        nim: "QA.001.A",
        email: USER_A_EMAIL,
        passwordHash,
        department: "Teknik Informatika",
      },
    });
    await prisma.user.upsert({
      where: { id: USER_B_ID },
      update: { email: USER_B_EMAIL, passwordHash, name: "QA User B" },
      create: {
        id: USER_B_ID,
        name: "QA User B",
        nim: "QA.002.B",
        email: USER_B_EMAIL,
        passwordHash,
        department: "Sistem Informasi",
      },
    });

    tokenA = signAuthToken({ sub: USER_A_ID, email: USER_A_EMAIL });
    tokenB = signAuthToken({ sub: USER_B_ID, email: USER_B_EMAIL });

    await new Promise<void>((resolve) => {
      server = createApp().listen(0, () => {
        const address = server.address();
        if (address && typeof address === "object") {
          baseUrl = `http://127.0.0.1:${address.port}/api/v1`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    authLoginLimiter.reset();
    authRegisterLimiter.reset();

    for (const uid of [USER_A_ID, USER_B_ID]) {
      await prisma.academicSchedule.deleteMany({ where: { userId: uid } });
      await prisma.focusTask.deleteMany({ where: { userId: uid } });
      await prisma.userNotification.deleteMany({ where: { userId: uid } });
      await prisma.aiCoachingInsight.deleteMany({ where: { userId: uid } });
      await prisma.sedentarySession.deleteMany({ where: { userId: uid } });
      await prisma.physicalActivity.deleteMany({ where: { userId: uid } });
      await prisma.dailyWellbeingLog.deleteMany({ where: { userId: uid } });
      await prisma.dailyFussionLog.deleteMany({ where: { userId: uid } });
      await prisma.activeBreakSession.deleteMany({ where: { userId: uid } });
      await prisma.user.deleteMany({ where: { id: uid } });
    }

    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  describe("1. Autentikasi JWT (tanpa token, rusak, salah secret, kedaluwarsa, sub kosong)", () => {
    const protectedUrl = () => `${baseUrl}/users/me`;

    test("Menolak request tanpa Authorization header atau tanpa skema Bearer dengan 401", async () => {
      const rNoAuth = await fetch(protectedUrl());
      assert.equal(rNoAuth.status, 401);
      const b1: any = await rNoAuth.json();
      assert.equal(b1.error.code, "UNAUTHORIZED");

      const rWrongScheme = await fetch(protectedUrl(), {
        headers: { Authorization: "Basic dXNlcjpwYXNz" },
      });
      assert.equal(rWrongScheme.status, 401);
    });

    test("Menolak token rusak (malformed) dan token yang ditandatangani secret palsu dengan 401", async () => {
      const rMalformed = await fetch(protectedUrl(), {
        headers: { Authorization: "Bearer not-a-valid.jwt.token" },
      });
      assert.equal(rMalformed.status, 401);

      const forged = jwt.sign({ sub: USER_A_ID, email: USER_A_EMAIL }, "wrong-secret-key", {
        expiresIn: "1h",
      });
      const rForged = await fetch(protectedUrl(), {
        headers: { Authorization: `Bearer ${forged}` },
      });
      assert.equal(rForged.status, 401);
    });

    test("Menolak token kedaluwarsa (expired) dan payload tanpa sub dengan 401", async () => {
      const expired = jwt.sign({ sub: USER_A_ID, email: USER_A_EMAIL }, env.JWT_SECRET, {
        expiresIn: -30,
      });
      const rExpired = await fetch(protectedUrl(), {
        headers: { Authorization: `Bearer ${expired}` },
      });
      assert.equal(rExpired.status, 401);

      const emptySub = jwt.sign({ sub: "", email: USER_A_EMAIL }, env.JWT_SECRET, {
        expiresIn: "1h",
      });
      const rEmptySub = await fetch(protectedUrl(), {
        headers: { Authorization: `Bearer ${emptySub}` },
      });
      assert.equal(rEmptySub.status, 401);
    });
  });

  describe("2. Validasi Zod Menyeluruh untuk Semua Endpoint (kosong, tipe salah, terlalu panjang)", () => {
    async function postExpect400(path: string, body: unknown, token?: string) {
      const res = await fetch(`${baseUrl}${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      });
      assert.equal(res.status, 400, `Expected 400 on POST ${path}, got ${res.status}`);
      const json: any = await res.json();
      assert.equal(json.error?.code, "VALIDATION_ERROR");
      assert.ok(typeof json.error?.message === "string" && json.error.message.length > 0);
      return json;
    }

    async function patchExpect400(path: string, body: unknown, token: string) {
      const res = await fetch(`${baseUrl}${path}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      });
      assert.equal(res.status, 400, `Expected 400 on PATCH ${path}, got ${res.status}`);
      const json: any = await res.json();
      assert.equal(json.error?.code, "VALIDATION_ERROR");
      assert.ok(typeof json.error?.message === "string" && json.error.message.length > 0);
      return json;
    }

    test("Auth (/auth/register & /auth/login) menolak input kosong, email invalid, dan string terlalu panjang", async () => {
      await postExpect400("/auth/register", {});
      await postExpect400("/auth/register", {
        name: "Budi",
        nim: "1234",
        email: "bukan-email",
        password: "123",
      });
      await postExpect400("/auth/register", {
        name: "N".repeat(101),
        nim: "1234",
        email: "valid@campusflow.id",
        password: "password123",
      });

      await postExpect400("/auth/login", {});
      await postExpect400("/auth/login", { email: "invalid", password: 12345 });
      // Reset register limiter setelah percobaan invalid (register limiter tidak pakai skipSuccessfulRequests)
      authRegisterLimiter.reset();
      authLoginLimiter.reset();
    });

    test("Auth (/auth/register) menolak NIM duplikat dengan 409 tanpa mengubah NIM tersimpan", async () => {
      authRegisterLimiter.reset();
      const res = await fetch(`${baseUrl}/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Pendaftar Duplikat",
          nim: "QA.001.A",
          email: "qa-dup-nim@campusflow.id",
          password: "password123",
        }),
      });
      assert.equal(res.status, 409);
      const json: any = await res.json();
      assert.equal(json.error?.code, "VALIDATION_ERROR");
      assert.match(json.error?.message ?? "", /NIM sudah terdaftar/i);

      const existing = await prisma.user.findUnique({ where: { id: USER_A_ID } });
      assert.equal(existing?.nim, "QA.001.A");
      const created = await prisma.user.findUnique({
        where: { email: "qa-dup-nim@campusflow.id" },
      });
      assert.equal(created, null);
      authRegisterLimiter.reset();
    });

    test("Users (/users/me, /users/me/password, /vision/baseline) menolak tipe salah & batas rentang", async () => {
      await patchExpect400("/users/me", { weeklyMetsTarget: "seribu", name: "A" }, tokenA);
      await patchExpect400("/users/me", { targetRecoveryScore: 150 }, tokenA);
      await patchExpect400("/users/me/password", { currentPassword: "", newPassword: "123" }, tokenA);
      await patchExpect400("/vision/baseline", { shoulderWidth: -1, torsoNeckAngle: "tegak" }, tokenA);
    });

    test("Sedentary & Activities menolak payload kosong, enum tidak dikenal, dan notes terlalu panjang", async () => {
      await postExpect400("/sedentary/sessions", {}, tokenA);
      await postExpect400(
        "/sedentary/sessions",
        {
          startTime: "bukan-iso",
          endTime: new Date().toISOString(),
          durationMinutes: 0,
          verificationSource: "UNKNOWN_SOURCE",
        },
        tokenA
      );

      await postExpect400("/activities", {}, tokenA);
      await postExpect400(
        "/activities",
        {
          activityDate: "2026",
          intensityType: "SWIMMING",
          durationMinutes: 999,
          notes: "a".repeat(256),
        },
        tokenA
      );
    });

    test("Wellbeing (/wellbeing/checkin, /wellbeing/auto-sleep, /assessments/pss10) menolak skor di luar rentang & tipe salah", async () => {
      await postExpect400("/wellbeing/checkin", {}, tokenA);
      await postExpect400(
        "/wellbeing/checkin",
        {
          logDate: "2026-12-01",
          sleepHours: 30,
          sleepQualityScore: 6,
          pss4Answers: [0, 1, 2, 9],
        },
        tokenA
      );
      await postExpect400(
        "/wellbeing/auto-sleep",
        { bedTime: "invalid", sleepHours: 0.1 },
        tokenA
      );
      await postExpect400(
        "/assessments/pss10",
        { rawAnswers: [1, 2, 3], notes: "x".repeat(1001) },
        tokenA
      );
    });

    test("Focus Tasks, Academic Schedule, Burnout, Active Break, AI Coach, & Notifications menolak input tidak valid", async () => {
      await postExpect400("/focus-tasks", { text: "" }, tokenA);
      await postExpect400("/focus-tasks", { text: "T".repeat(256) }, tokenA);
      await postExpect400("/focus-tasks", { text: "Valid", tag: "X".repeat(41) }, tokenA);

      await postExpect400("/schedule", {}, tokenA);
      await postExpect400(
        "/schedule",
        { dayOfWeek: 9, subjectName: "S".repeat(121), creditHours: 10, startTime: "25:99" },
        tokenA
      );
      await postExpect400("/schedule/bulk", { items: [] }, tokenA);
      await postExpect400("/schedule/confirm", { items: [] }, tokenA);

      await postExpect400(
        "/burnout/calculate-today",
        { logDate: "01/12/2026", totalScreenTimeMins: -5 },
        tokenA
      );
      await postExpect400(
        "/active-break/verify",
        { durationMins: 0, poseType: "" },
        tokenA
      );
      await postExpect400(
        "/ai-coach/generate",
        { notes: "n".repeat(2001), moodScore: 10 },
        tokenA
      );
      await postExpect400(
        "/notifications/subscribe",
        { endpoint: "not-a-url", keys: { p256dh: "", auth: "" } },
        tokenA
      );
    });
  });

  describe("3. Otorisasi & Anti-IDOR (User B tidak boleh baca/ubah/hapus milik User A)", () => {
    test("User B ditolak mengakses/mengubah/menghapus schedule, focusTask, notification, dan insight milik User A", async () => {
      const todayUtc = new Date();
      todayUtc.setUTCHours(0, 0, 0, 0);

      const scheduleA = await prisma.academicSchedule.create({
        data: {
          userId: USER_A_ID,
          dayOfWeek: 1,
          subjectName: "Keamanan Informasi",
          creditHours: 3,
          isPracticum: false,
          classType: "teori",
        },
      });
      const taskA = await prisma.focusTask.create({
        data: { userId: USER_A_ID, text: "Tugas Rahasia A", tag: "KRS" },
      });
      const notifA = await prisma.userNotification.create({
        data: {
          userId: USER_A_ID,
          category: "break",
          title: "Notif A",
          message: "Milik A",
          logDate: todayUtc,
        },
      });
      const insightA = await prisma.aiCoachingInsight.create({
        data: {
          userId: USER_A_ID,
          dominantMediator: "SEDENTARY_OVERLOAD",
          diagnosisSummary: "Ringkasan A",
          isotemporalActionPlan: "Langkah A",
          recommendedMetsToday: 120,
          scientificCitationNote: "WHO",
          isCompleted: false,
        },
      });

      // 1. AcademicSchedule IDOR check
      const patchSched = await fetch(`${baseUrl}/schedule/${scheduleA.id}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${tokenB}`, "Content-Type": "application/json" },
        body: JSON.stringify({ subjectName: "Dibajak B" }),
      });
      assert.equal(patchSched.status, 404);

      await fetch(`${baseUrl}/schedule/${scheduleA.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${tokenB}` },
      });
      const stillSched = await prisma.academicSchedule.findUnique({ where: { id: scheduleA.id } });
      assert.ok(stillSched, "Jadwal User A tidak boleh terhapus oleh User B");

      // 2. FocusTask IDOR check
      const patchTask = await fetch(`${baseUrl}/focus-tasks/${taskA.id}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${tokenB}`, "Content-Type": "application/json" },
        body: JSON.stringify({ isCompleted: true }),
      });
      assert.equal(patchTask.status, 404);

      const delTask = await fetch(`${baseUrl}/focus-tasks/${taskA.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${tokenB}` },
      });
      const delTaskJson: any = await delTask.json();
      assert.equal(delTaskJson.data.deleted, false);
      const stillTask = await prisma.focusTask.findUnique({ where: { id: taskA.id } });
      assert.ok(stillTask, "FocusTask User A tidak boleh terhapus oleh User B");

      // 3. Notification IDOR check
      const patchNotif = await fetch(`${baseUrl}/notifications/${notifA.id}/read`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${tokenB}` },
      });
      assert.equal(patchNotif.status, 404);

      await fetch(`${baseUrl}/notifications/${notifA.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${tokenB}` },
      });
      const stillNotif = await prisma.userNotification.findUnique({ where: { id: notifA.id } });
      assert.ok(stillNotif, "Notifikasi User A tidak boleh terhapus oleh User B");

      // 4. AI Coach Insight IDOR check
      const patchInsight = await fetch(`${baseUrl}/ai-coach/${insightA.id}/complete`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${tokenB}` },
      });
      assert.equal(patchInsight.status, 404);

      // 5. Isolation GET lists
      const listTasksB = await fetch(`${baseUrl}/focus-tasks`, {
        headers: { Authorization: `Bearer ${tokenB}` },
      });
      const listTasksBJson: any = await listTasksB.json();
      assert.equal(listTasksBJson.data.some((t: any) => t.id === taskA.id), false);
    });
  });

  describe("4. Rate Limiter End-to-End pada Endpoint Autentikasi", () => {
    test("authLoginLimiter memblokir percobaan gagal ke-11 untuk IP+email sama (429), mengisolasi email lain, & menghormati skipSuccessfulRequests", async () => {
      authLoginLimiter.reset();

      // Login sukses tidak boleh mengonsumsi kuota gagal
      const okRes = await fetch(`${baseUrl}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: USER_A_EMAIL, password: "ValidPass123!" }),
      });
      assert.equal(okRes.status, 200);

      // 10 kali password salah untuk USER_A_EMAIL -> masih diproses 401
      for (let i = 0; i < 10; i++) {
        const failRes = await fetch(`${baseUrl}/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: USER_A_EMAIL, password: "SalahPassword!" }),
        });
        assert.equal(failRes.status, 401, `Percobaan gagal #${i + 1} harus mengembalikan 401`);
      }

      // Percobaan ke-11 untuk USER_A_EMAIL -> wajib 429 RATE_LIMITED
      const blockedRes = await fetch(`${baseUrl}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: USER_A_EMAIL, password: "SalahPassword!" }),
      });
      assert.equal(blockedRes.status, 429);
      const blockedBody: any = await blockedRes.json();
      assert.equal(blockedBody.error.code, "RATE_LIMITED");

      // Email lain pada IP yang sama tetap diizinkan login
      const otherEmailRes = await fetch(`${baseUrl}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: USER_B_EMAIL, password: "ValidPass123!" }),
      });
      assert.equal(otherEmailRes.status, 200);

      authLoginLimiter.reset();
    });
  });

  describe("5. Cakupan Endpoint Risiko Tinggi (Dashboard Triad, Sedentary, Activities, FocusTasks, Notifications)", () => {
    test("POST/GET sedentary/sessions, activities, focus-tasks, notifications, & GET /dashboard/triad berjalan konsisten", async () => {
      const now = new Date();
      const start = new Date(now.getTime() - 45 * 60_000).toISOString();
      const end = now.toISOString();
      const todayStr = getLocalDateKey(now);

      // 1. Sedentary session +xp + burnout sync
      const sedPost = await fetch(`${baseUrl}/sedentary/sessions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenA}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          startTime: start,
          endTime: end,
          durationMinutes: 45,
          slouchCount: 2,
          tooCloseCount: 1,
          avgNeckRatio: 0.92,
          breakCompleted: true,
          breakDurationMins: 2,
          verificationSource: "POSE_CAMERA_AI",
        }),
      });
      assert.equal(sedPost.status, 201);

      const sedGet = await fetch(`${baseUrl}/sedentary/sessions?days=7`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      assert.equal(sedGet.status, 200);
      const sedList: any = await sedGet.json();
      assert.ok(sedList.data.length >= 1);

      // 2. Physical activities
      const actPost = await fetch(`${baseUrl}/activities`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenA}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          activityDate: todayStr,
          intensityType: "MODERATE",
          durationMinutes: 30,
          stepsCount: 3500,
          avgCadenceSpm: 115,
          source: "WEB_SENSOR_API",
        }),
      });
      assert.equal(actPost.status, 201);

      const actGet = await fetch(`${baseUrl}/activities?days=7`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      assert.equal(actGet.status, 200);

      // 3. Focus tasks create -> toggle -> delete
      const ftPost = await fetch(`${baseUrl}/focus-tasks`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenA}`, "Content-Type": "application/json" },
        body: JSON.stringify({ text: "Selesaikan modul QA", tag: "Skripsi" }),
      });
      assert.equal(ftPost.status, 201);
      const ftJson: any = await ftPost.json();
      const ftId = ftJson.data.id;

      const ftPatch = await fetch(`${baseUrl}/focus-tasks/${ftId}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${tokenA}`, "Content-Type": "application/json" },
        body: JSON.stringify({ isCompleted: true }),
      });
      assert.equal(ftPatch.status, 200);

      const ftDel = await fetch(`${baseUrl}/focus-tasks/${ftId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      assert.equal(ftDel.status, 200);

      // 4. Notifications list + read-all
      const notifGet = await fetch(`${baseUrl}/notifications`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      assert.equal(notifGet.status, 200);

      const notifReadAll = await fetch(`${baseUrl}/notifications/read-all`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      assert.equal(notifReadAll.status, 200);

      // 5. Dashboard triad aggregation
      const triadRes = await fetch(`${baseUrl}/dashboard/triad?days=14`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      assert.equal(triadRes.status, 200);
      const triadJson: any = await triadRes.json();
      assert.ok(typeof triadJson.data?.today?.triadPillarsMet === "number");
    });
  });
});
