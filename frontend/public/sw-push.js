// CampusFlow Web Push & Notification Click Service Worker Extension

self.addEventListener("push", (event) => {
  if (!event) return;

  let payload = {
    title: "CampusFlow — Pengingat Keseimbangan",
    body: "Waktunya melakukan jeda aktif singkat atau check-in harian Anda.",
    url: "/?tab=focus",
    actionTab: "focus",
    tag: "campusflow-wellbeing",
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === "object") {
        payload = {
          title: typeof parsed.title === "string" && parsed.title ? parsed.title : payload.title,
          body: typeof parsed.body === "string" && parsed.body ? parsed.body : payload.body,
          url: typeof parsed.url === "string" && parsed.url ? parsed.url : payload.url,
          actionTab:
            typeof parsed.actionTab === "string" && parsed.actionTab
              ? parsed.actionTab
              : payload.actionTab,
          tag: typeof parsed.tag === "string" && parsed.tag ? parsed.tag : payload.tag,
        };
      }
    } catch {
      try {
        const text = event.data.text();
        if (text) payload.body = text;
      } catch {
        // Fallback default payload
      }
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: "/favicon.svg",
      badge: "/favicon.svg",
      tag: payload.tag,
      renotify: true,
      data: {
        url: payload.url,
        actionTab: payload.actionTab,
      },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  if (!event) return;
  event.notification.close();

  const data = (event.notification && event.notification.data) || {};
  const targetUrl = typeof data.url === "string" && data.url ? data.url : "/?tab=focus";
  const actionTab = typeof data.actionTab === "string" ? data.actionTab : "focus";

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ("focus" in client) {
          client.focus();
          client.postMessage({
            type: "CAMPUSFLOW_OPEN_TAB",
            tab: actionTab,
            url: targetUrl,
          });
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
