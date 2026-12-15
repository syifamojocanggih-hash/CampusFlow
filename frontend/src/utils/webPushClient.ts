import { api } from "@/lib/api";
import { privacyConsentManager } from "./privacyConsent";
import {
  arrayBufferToBase64Url,
  isIosSafariNeedingPwaInstall,
  urlBase64ToUint8Array,
} from "./webPushHelpers";

export { isIosSafariNeedingPwaInstall, urlBase64ToUint8Array };

export type WebPushSubscribeStatus =
  | "subscribed"
  | "denied"
  | "unsupported"
  | "insecure_context"
  | "ios_install_required"
  | "not_configured"
  | "error";

export interface WebPushSubscribeResult {
  ok: boolean;
  status: WebPushSubscribeStatus;
  message: string;
  endpoint?: string;
}

async function ensurePushServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return null;
  }

  let reg = await navigator.serviceWorker.getRegistration("/");
  if (!reg) {
    const allRegs = await navigator.serviceWorker.getRegistrations();
    reg = allRegs[0];
  }

  if (!reg) {
    try {
      reg = await navigator.serviceWorker.register("/sw-push.js", { scope: "/" });
    } catch {
      return null;
    }
  }

  if (reg.active) return reg;

  try {
    const activeReg = reg;
    const timeoutPromise = new Promise<ServiceWorkerRegistration | null>((resolve) =>
      setTimeout(() => resolve(activeReg), 8000)
    );
    const readyReg = await Promise.race<ServiceWorkerRegistration | null>([
      navigator.serviceWorker.ready,
      timeoutPromise,
    ]);
    return readyReg ?? reg;
  } catch {
    return reg;
  }
}

/** Mendaftarkan perangkat saat ini ke Web Push server jika diizinkan oleh user & browser. */
export async function subscribeWebPush(
  options: { requestPermission?: boolean } = {}
): Promise<WebPushSubscribeResult> {
  if (typeof window === "undefined") {
    return { ok: false, status: "unsupported", message: "Lingkungan non-browser." };
  }

  if (!window.isSecureContext) {
    return {
      ok: false,
      status: "insecure_context",
      message: "Web Push membutuhkan koneksi HTTPS (atau localhost).",
    };
  }

  if (isIosSafariNeedingPwaInstall()) {
    return {
      ok: false,
      status: "ios_install_required",
      message:
        "Di iPhone/iPad (iOS), ketuk Share -> Add to Home Screen terlebih dahulu agar notifikasi push dapat diterima.",
    };
  }

  if (
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    typeof Notification === "undefined"
  ) {
    return {
      ok: false,
      status: "unsupported",
      message: "Browser perangkat ini belum mendukung Web Push Notification.",
    };
  }

  let permission: NotificationPermission = Notification.permission;
  if (permission === "default" && options.requestPermission) {
    try {
      permission = await Notification.requestPermission();
    } catch {
      permission = "denied";
    }
  }

  if (permission === "denied") {
    return {
      ok: false,
      status: "denied",
      message: "Izin notifikasi diblokir di pengaturan browser perangkat ini.",
    };
  }

  if (permission !== "granted") {
    return {
      ok: false,
      status: "denied",
      message: "Izin notifikasi browser belum diberikan.",
    };
  }

  const token = api.getToken();
  if (!token || token.startsWith("mock-jwt-")) {
    return {
      ok: false,
      status: "not_configured",
      message: "Izin browser aktif, menunggu koneksi sesi akun server.",
    };
  }

  let vapidKey = "";
  try {
    const res = await api.getVapidPublicKey();
    if (res?.data?.configured && res.data.publicKey) {
      vapidKey = res.data.publicKey;
    }
  } catch {
    // Fallback ke VITE_VAPID_PUBLIC_KEY jika ada
  }
  if (!vapidKey && import.meta.env.VITE_VAPID_PUBLIC_KEY) {
    vapidKey = import.meta.env.VITE_VAPID_PUBLIC_KEY;
  }
  if (!vapidKey) {
    return {
      ok: false,
      status: "not_configured",
      message: "VAPID key backend belum dikonfigurasi.",
    };
  }

  const registration = await ensurePushServiceWorker();
  if (!registration || !registration.pushManager) {
    return {
      ok: false,
      status: "error",
      message: "Service Worker belum siap menangani langganan push.",
    };
  }

  try {
    let subscription = await registration.pushManager.getSubscription();
    if (subscription) {
      const currentKey = arrayBufferToBase64Url(subscription.options?.applicationServerKey ?? null);
      if (currentKey && currentKey !== vapidKey.replace(/=+$/g, "")) {
        await subscription.unsubscribe().catch(() => {});
        subscription = null;
      }
    }

    if (!subscription) {
      const appKeyBytes = urlBase64ToUint8Array(vapidKey);
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appKeyBytes as unknown as BufferSource,
      });
    }

    const json = subscription.toJSON();
    await api.subscribePushNotification(json);

    return {
      ok: true,
      status: "subscribed",
      endpoint: json.endpoint,
      message: "Perangkat ini siap menerima notifikasi Web Push meski aplikasi ditutup.",
    };
  } catch {
    return {
      ok: false,
      status: "error",
      message: "Gagal mendaftarkan token Web Push perangkat ke server.",
    };
  }
}

/** Menghapus langganan Web Push perangkat saat user menonaktifkan notifikasi. */
export async function unsubscribeWebPush(): Promise<void> {
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
    try {
      const reg =
        (await navigator.serviceWorker.getRegistration("/")) ??
        (await navigator.serviceWorker.getRegistrations())[0];
      const existing = await reg?.pushManager?.getSubscription();
      if (existing) {
        await existing.unsubscribe().catch(() => {});
      }
    } catch {
      // Abaikan error browser
    }
  }

  const token = api.getToken();
  if (token && !token.startsWith("mock-jwt-")) {
    await api.unsubscribePushNotification().catch(() => {});
  }
}

/** Sinkronisasi senyap saat user membuka web bila sudah mengizinkan Web Push sebelumnya. */
export async function syncExistingWebPushIfConsented(): Promise<void> {
  if (!privacyConsentManager.isPushNotificationsAllowed()) {
    return;
  }
  if (typeof Notification === "undefined" || Notification.permission !== "granted") {
    return;
  }
  await subscribeWebPush({ requestPermission: false }).catch(() => {});
}

/**
 * Menampilkan notifikasi lokal kompatibel desktop & mobile Android Chrome
 * (mengutamakan `ServiceWorkerRegistration.showNotification` sebelum fallback `new Notification`).
 */
export async function showLocalBrowserNotification(
  title: string,
  options: NotificationOptions & { url?: string; actionTab?: string }
): Promise<boolean> {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") {
    return false;
  }

  try {
    const reg = await ensurePushServiceWorker();
    if (reg && typeof reg.showNotification === "function") {
      await reg.showNotification(title, {
        icon: "/favicon.svg",
        badge: "/favicon.svg",
        ...options,
        data: {
          url: options.url ?? "/?tab=activity",
          actionTab: options.actionTab ?? "activity",
        },
      });
      return true;
    }
  } catch {
    // Fallback ke Notification constructor untuk desktop non-SW
  }

  try {
    new Notification(title, options);
    return true;
  } catch {
    return false;
  }
}
