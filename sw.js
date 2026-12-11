const CACHE_NAME = 'alisms-pwa-v8';
const ASSETS_TO_CACHE = [
  './',
  './index.html',
  './manifest.webmanifest?v=4',
  './icon.svg',
  './pwa-192x192.png?v=4',
  './pwa-512x512.png?v=4',
  './pwa-maskable-512x512.png?v=4',
  './apple-touch-icon.png?v=4',
  './favicon.png?v=4',
  './notification-badge.png?v=3',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(
        ASSETS_TO_CACHE.map((assetUrl) =>
          cache.add(new Request(assetUrl, { cache: 'reload' }))
        )
      )
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (
    url.pathname.includes('/api/') ||
    url.hostname.includes('supabase.co') ||
    event.request.method !== 'GET'
  ) {
    return;
  }
  event.respondWith(
    fetch(event.request).catch(() =>
      caches.match(event.request).then((cached) => cached || caches.match('./index.html'))
    )
  );
});

let customPlatformIcon = './pwa-192x192.png?v=4';
const recentShownTags = new Map();

function shouldSkipDuplicateTag(tag) {
  if (!tag) return false;
  const now = Date.now();
  // Prune old entries
  for (const [k, ts] of recentShownTags.entries()) {
    if (now - ts > 180000) recentShownTags.delete(k);
  }
  const prev = recentShownTags.get(tag);
  if (prev && now - prev < 180000) {
    return true;
  }
  recentShownTags.set(tag, now);
  return false;
}

function sanitizeOtpCode(raw) {
  const clean = String(raw || '').trim();
  if (!clean || !/^[A-Za-z0-9\-]{2,32}$/.test(clean)) return '';
  return clean;
}

function buildNotificationOptions(payload) {
  const otpCode = sanitizeOtpCode(payload.otpCode);
  const icon = payload.icon || customPlatformIcon || './pwa-192x192.png';
  const badge = payload.badge || './notification-badge.png?v=3';
  const tag = String(payload.tag || (otpCode ? `alisim-otp-${otpCode}` : `alisim-${Date.now()}`));
  const opts = {
    body: String(payload.body || ''),
    icon,
    badge,
    tag,
    renotify: false,
    requireInteraction: Boolean(otpCode),
    vibrate: [140, 60, 140],
    data: {
      url: String(payload.url || './'),
      otpCode: otpCode || undefined,
    },
  };
  if (otpCode) {
    opts.actions = [
      {
        action: 'copy_otp',
        title: `نسخ الكود (${otpCode})`,
      },
    ];
  }
  return { opts, tag };
}

async function showDeduplicatedNotification(title, payload) {
  const { opts, tag } = buildNotificationOptions(payload);
  if (shouldSkipDuplicateTag(tag)) {
    return;
  }
  try {
    await self.registration.showNotification(title, opts);
  } catch {
    // Fallback without actions on browsers that reject actions property
    const fallbackOpts = { ...opts };
    delete fallbackOpts.actions;
    await self.registration.showNotification(title, fallbackOpts);
  }
}

// Web Push Notification listener (works even when the site/browser tab is 100% closed)
self.addEventListener('push', (event) => {
  let payload = {
    title: 'alisim',
    body: 'لديك إشعار جديد',
    icon: customPlatformIcon,
    badge: './notification-badge.png?v=3',
    tag: '',
    url: './',
    otpCode: '',
  };
  try {
    if (event.data) {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    }
  } catch {
    if (event.data) {
      payload.body = event.data.text();
    }
  }

  event.waitUntil(showDeduplicatedNotification(String(payload.title || 'alisim'), payload));
});

// Client-triggered OS notification via Service Worker (for reliable PWA alerts)
self.addEventListener('message', (event) => {
  const data = event.data;
  if (data && data.type === 'SET_PLATFORM_ICON' && data.icon) {
    customPlatformIcon = String(data.icon);
    return;
  }
  if (data && data.type === 'SHOW_PUSH_NOTIFICATION') {
    event.waitUntil(
      showDeduplicatedNotification(String(data.title || 'alisim'), {
        body: data.body,
        icon: data.icon,
        badge: data.badge,
        tag: data.tag,
        url: data.url,
        otpCode: data.otpCode,
      })
    );
  }
});

// Handle tapping the notification or tapping the "Copy Code" action button directly from the notification bar
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const notifData = (event.notification && event.notification.data) || {};
  const otpCode = sanitizeOtpCode(notifData.otpCode);
  const baseTargetUrl = String(notifData.url || './');

  if (event.action === 'copy_otp' && otpCode) {
    event.waitUntil(
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
        for (const client of clientList) {
          if ('postMessage' in client) {
            client.postMessage({ type: 'COPY_OTP_FROM_NOTIFICATION', otpCode });
          }
          if ('focus' in client) {
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          const sep = baseTargetUrl.includes('?') ? '&' : '?';
          return self.clients.openWindow(
            `${baseTargetUrl}${sep}copy_otp=${encodeURIComponent(otpCode)}`
          );
        }
        return undefined;
      })
    );
    return;
  }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (otpCode && 'postMessage' in client) {
          client.postMessage({ type: 'OPEN_OTP_FROM_NOTIFICATION', otpCode });
        }
        if ('focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        const sep = baseTargetUrl.includes('?') ? '&' : '?';
        const urlToOpen = otpCode
          ? `${baseTargetUrl}${sep}copy_otp=${encodeURIComponent(otpCode)}`
          : baseTargetUrl;
        return self.clients.openWindow(urlToOpen);
      }
      return undefined;
    })
  );
});
