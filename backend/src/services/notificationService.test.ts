import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.ts";
import {
  _resetNotificationSchedulerStateForTest,
  isUserPushConsentEnabled,
  isValidPushSubscription,
  runScheduledPushSweep,
  syncDailyNotificationsForUser,
} from "./notificationService.ts";

function withPrismaStubs(
  stubs: Record<string, Record<string, unknown>>,
  fn: () => Promise<void>
): Promise<void> {
  const originals: Array<{ target: Record<string, unknown>; key: string; value: unknown }> = [];
  for (const [modelName, methods] of Object.entries(stubs)) {
    const target = (prisma as unknown as Record<string, Record<string, unknown>>)[modelName];
    for (const [key, impl] of Object.entries(methods)) {
      originals.push({ target, key, value: target[key] });
      target[key] = impl;
    }
  }
  return fn().finally(() => {
    for (const entry of originals.reverse()) {
      entry.target[entry.key] = entry.value;
    }
  });
}

beforeEach(() => {
  _resetNotificationSchedulerStateForTest();
});

test("isValidPushSubscription & isUserPushConsentEnabled memvalidasi struktur dan opt-out", () => {
  assert.equal(
    isValidPushSubscription({
      endpoint: "https://fcm.googleapis.com/fcm/send/abc",
      keys: { p256dh: "k1", auth: "a1" },
    }),
    true
  );
  assert.equal(isValidPushSubscription({ endpoint: "invalid" }), false);
  assert.equal(
    isUserPushConsentEnabled({ privacyConsent: { pushNotificationsEnabled: false } }),
    false
  );
  assert.equal(
    isUserPushConsentEnabled({ privacyConsent: { pushNotificationsEnabled: true } }),
    true
  );
});

test("runScheduledPushSweep melewati jam tenang (03:00 WIB) dan mengirim push pada siang hari (10:00 WIB)", async () => {
  const createdRows: unknown[] = [];
  const pushedPayloads: Array<{ endpoint: string; title: string; url?: string }> = [];
  const userSub = {
    endpoint: "https://fcm.googleapis.com/fcm/send/device-1",
    keys: { p256dh: "p256", auth: "auth" },
  };

  await withPrismaStubs(
    {
      user: {
        findMany: async () => [
          {
            id: "u-1",
            timezone: "Asia/Jakarta",
            pushSubscription: userSub,
            postureBaselineJson: { privacyConsent: { pushNotificationsEnabled: true } },
          },
        ],
        findUnique: async () => ({
          timezone: "Asia/Jakarta",
          currentStreakDays: 4,
          pushSubscription: userSub,
          postureBaselineJson: { privacyConsent: { pushNotificationsEnabled: true } },
        }),
      },
      userNotification: {
        count: async () => createdRows.length,
        createMany: async (args: { data: unknown[] }) => {
          createdRows.push(...args.data);
          return { count: args.data.length };
        },
      },
      academicSchedule: { findMany: async () => [] },
      dailyWellbeingLog: { findUnique: async () => null },
      dailyFussionLog: { findUnique: async () => null },
    },
    async () => {
      // 03:00 WIB = 20:00 UTC hari sebelumnya -> harus dilewati
      const quietRes = await runScheduledPushSweep({
        now: new Date("2026-12-14T20:00:00.000Z"),
        pushFn: async (sub, payload) => {
          pushedPayloads.push({ endpoint: sub.endpoint, title: payload.title, url: payload.url });
          return { sent: true };
        },
      });
      assert.equal(quietRes.pushedUsers, 0);
      assert.equal(pushedPayloads.length, 0);

      // 10:00 WIB = 03:00 UTC -> mengirim tepat 1 push harian
      const dayRes = await runScheduledPushSweep({
        now: new Date("2026-12-15T03:00:00.000Z"),
        pushFn: async (sub, payload) => {
          pushedPayloads.push({ endpoint: sub.endpoint, title: payload.title, url: payload.url });
          return { sent: true };
        },
      });
      assert.equal(dayRes.pushedUsers, 1);
      assert.equal(pushedPayloads.length, 1);
      assert.equal(pushedPayloads[0].title, "Check-in Harian Belum Diisi");
      assert.equal(pushedPayloads[0].url, "/?tab=activity");

      // Sapuan berikutnya di hari yang sama tidak mengirim dobel
      const repeatRes = await runScheduledPushSweep({
        now: new Date("2026-12-15T05:00:00.000Z"),
        pushFn: async (sub, payload) => {
          pushedPayloads.push({ endpoint: sub.endpoint, title: payload.title, url: payload.url });
          return { sent: true };
        },
      });
      assert.equal(repeatRes.pushedUsers, 0);
      assert.equal(pushedPayloads.length, 1);
    }
  );
});

test("syncDailyNotificationsForUser membersihkan pushSubscription saat endpoint kedaluwarsa (410 Gone)", async () => {
  const userUpdates: unknown[] = [];
  const expiredSub = {
    endpoint: "https://fcm.googleapis.com/fcm/send/expired",
    keys: { p256dh: "p", auth: "a" },
  };

  await withPrismaStubs(
    {
      user: {
        findUnique: async () => ({
          timezone: "Asia/Jakarta",
          currentStreakDays: 0,
          pushSubscription: expiredSub,
          postureBaselineJson: null,
        }),
        update: async (args: unknown) => {
          userUpdates.push(args);
          return {};
        },
      },
      userNotification: {
        count: async () => 0,
        createMany: async (args: { data: unknown[] }) => ({ count: args.data.length }),
      },
      academicSchedule: { findMany: async () => [] },
      dailyWellbeingLog: { findUnique: async () => null },
      dailyFussionLog: { findUnique: async () => null },
    },
    async () => {
      const result = await syncDailyNotificationsForUser("u-expired", {
        now: new Date("2026-12-15T03:00:00.000Z"),
        timeZone: "Asia/Jakarta",
        sendPush: true,
        pushFn: async () => ({ sent: false, expired: true, reason: "Gone" }),
      });

      assert.equal(result.pushSent, false);
      assert.equal(userUpdates.length, 1);
      assert.deepEqual(userUpdates[0], {
        where: { id: "u-expired" },
        data: { pushSubscription: Prisma.DbNull },
      });
    }
  );
});
