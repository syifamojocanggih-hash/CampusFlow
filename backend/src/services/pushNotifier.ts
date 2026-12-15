import webpush from "web-push";
import { env } from "../config/env.ts";

let vapidConfigured = false;

export function ensureVapidConfigured(): boolean {
  if (vapidConfigured) return true;
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) {
    return false;
  }
  webpush.setVapidDetails(env.VAPID_SUBJECT, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
  vapidConfigured = true;
  return true;
}

export interface InterventionPushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  actionTab?: string | null;
}

export async function sendInterventionPush(
  subscription: webpush.PushSubscription,
  payload: InterventionPushPayload
): Promise<{ sent: boolean; expired?: boolean; reason?: string }> {
  if (!ensureVapidConfigured()) {
    return {
      sent: false,
      reason: "VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY belum dikonfigurasi di backend/.env",
    };
  }

  const targetUrl =
    payload.url ?? (payload.actionTab ? `/?tab=${encodeURIComponent(payload.actionTab)}` : "/?tab=focus");

  try {
    await webpush.sendNotification(
      subscription,
      JSON.stringify({
        title: payload.title,
        body: payload.body,
        url: targetUrl,
        actionTab: payload.actionTab ?? "focus",
        tag: payload.tag ?? "campusflow-wellbeing",
      })
    );
    return { sent: true };
  } catch (err: unknown) {
    const statusCode =
      typeof err === "object" && err !== null && "statusCode" in err
        ? Number((err as { statusCode?: number }).statusCode)
        : 0;
    const isExpired = statusCode === 410 || statusCode === 404;
    return {
      sent: false,
      expired: isExpired,
      reason: isExpired
        ? "Langganan Web Push pengguna sudah kedaluwarsa dan perlu didaftarkan ulang."
        : "Gagal mengirim Web Push ke layanan browser.",
    };
  }
}

