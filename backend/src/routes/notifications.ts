import { Prisma } from "@prisma/client";
import { Router } from "express";
import type webpush from "web-push";
import { z } from "zod";
import { env } from "../config/env.ts";
import { prisma } from "../lib/prisma.ts";
import { AppError, sendSuccess } from "../lib/response.ts";
import { requireAuth, type AuthenticatedRequest } from "../middleware/auth.ts";
import { syncDailyNotificationsForUser } from "../services/notificationService.ts";
import { sendInterventionPush } from "../services/pushNotifier.ts";

export const notificationsRouter = Router();

const subscriptionSchema = z.object({
  endpoint: z.string().url(),
  keys: z.object({
    p256dh: z.string().min(1),
    auth: z.string().min(1),
  }),
});

/**
 * GET /api/v1/notifications
 * Mengambil notifikasi harian user dari database MySQL.
 * Jika hari ini belum ada notifikasi, secara dinamis menghasilkan pengingat kontekstual
 * berdasarkan data nyata user hari ini (jadwal kuliah, tidur, active break, check-in).
 */
notificationsRouter.get("/", requireAuth, async (req: AuthenticatedRequest, res) => {
  const userId = req.user!.sub;
  await syncDailyNotificationsForUser(userId, { sendPush: false });

  const items = await prisma.userNotification.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 30,
  });

  const unreadCount = items.filter((item) => !item.isRead).length;
  sendSuccess(res, { unreadCount, items });
});

notificationsRouter.patch("/read-all", requireAuth, async (req: AuthenticatedRequest, res) => {
  const result = await prisma.userNotification.updateMany({
    where: { userId: req.user!.sub, isRead: false },
    data: { isRead: true },
  });
  sendSuccess(res, { updatedCount: result.count });
});

notificationsRouter.patch("/:id/read", requireAuth, async (req: AuthenticatedRequest, res) => {
  const id = String(req.params.id);
  const existing = await prisma.userNotification.findFirst({
    where: { id, userId: req.user!.sub },
  });
  if (!existing) {
    throw new AppError(404, "NOT_FOUND", "Notifikasi tidak ditemukan.");
  }
  const updated = await prisma.userNotification.update({
    where: { id: existing.id },
    data: { isRead: true },
  });
  sendSuccess(res, updated);
});

notificationsRouter.delete("/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
  const id = String(req.params.id);
  const deleted = await prisma.userNotification.deleteMany({
    where: { id, userId: req.user!.sub },
  });
  sendSuccess(res, { deleted: deleted.count > 0 });
});

notificationsRouter.get("/vapid-public-key", (_req, res) => {
  sendSuccess(res, {
    publicKey: env.VAPID_PUBLIC_KEY || null,
    configured: Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY),
  });
});

notificationsRouter.post("/subscribe", requireAuth, async (req: AuthenticatedRequest, res) => {
  const subscription = subscriptionSchema.parse(req.body);
  await prisma.user.update({
    where: { id: req.user!.sub },
    data: { pushSubscription: subscription },
  });
  sendSuccess(res, { subscribed: true }, 201);
});

notificationsRouter.delete("/subscribe", requireAuth, async (req: AuthenticatedRequest, res) => {
  await prisma.user.update({
    where: { id: req.user!.sub },
    data: { pushSubscription: Prisma.DbNull },
  });
  sendSuccess(res, { subscribed: false });
});

notificationsRouter.post("/test", requireAuth, async (req: AuthenticatedRequest, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user!.sub },
    select: { pushSubscription: true },
  });
  if (!user?.pushSubscription) {
    throw new AppError(404, "NOT_FOUND", "Langganan Web Push pengguna belum terdaftar.");
  }

  const result = await sendInterventionPush(
    user.pushSubscription as unknown as webpush.PushSubscription,
    {
      title: "CampusFlow — Waktunya Jeda Aktif!",
      body: "Notifikasi Web Push aktif di perangkat Anda. Ketuk untuk membuka sesi jeda aktif 2 menit.",
      url: "/?tab=focus",
      actionTab: "focus",
      tag: "campusflow-test",
    }
  );
  if (result.expired) {
    await prisma.user.update({
      where: { id: req.user!.sub },
      data: { pushSubscription: Prisma.DbNull },
    });
  }
  sendSuccess(res, result);
});
