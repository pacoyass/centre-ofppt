/*
 * TOPOS service worker.
 *
 * Its only job is to receive Web Push messages — "new login detected" security
 * alerts sent by the backend through `AuthService.sendPushNotification` — and
 * surface them as notifications.
 *
 * There is deliberately no `fetch` handler and no cache: an offline cache would
 * change what the application serves without anyone asking for it, and a push
 * subscription does not need one.
 *
 * The worker is registered on demand, from the security dashboard, and never on
 * page load.
 */

self.addEventListener("push", (event) => {
  if (!event.data) return;

  let payload = {
    title: "TOPOS",
    body: "New activity on your account.",
  };

  try {
    payload = { ...payload, ...event.data.json() };
  } catch {
    // A malformed payload must still reach the user rather than vanish.
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: "/images/hero.png",
      tag: "topos-security",
      renotify: true,
      data: { url: "/account/security" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const target = event.notification.data?.url || "/account/security";

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clients) => {
        for (const client of clients) {
          if (client.url.includes(target) && "focus" in client) {
            return client.focus();
          }
        }
        // `/account/security` is the one URL every role can enter: the page
        // redirects a non-USER session to its own security dashboard.
        return self.clients.openWindow(target);
      }),
  );
});
